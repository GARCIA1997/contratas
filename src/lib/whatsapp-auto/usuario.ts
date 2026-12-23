import { startOfDay } from "date-fns";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/session";
import { registrarBitacora } from "./bitacora";
import { normalizarTelefono } from "./telefono";
import { GASTA_CUPO, LATIDO_MAX_MS } from "./reglas";

/**
 * Lo que el usuario ve y controla de SU número en Configuración: estado,
 * enviados hoy, interruptores y pausa. No ve el historial de mensajes (eso
 * es solo del monitor) ni puede cambiar o quitar el número. Sí puede
 * vincularlo (o volver a vincularlo) con código, desde su propio celular.
 */

/** Vinculaciones que el usuario puede pedir por hora: muchas seguidas son señal de riesgo. */
export const VINCULACIONES_POR_HORA = 3;
/** Mensajes sin ningún acuse de WhatsApp (en 24 h) a partir de los que se sugiere revincular. */
const SIN_ACUSE_PARA_REVINCULAR = 3;

export async function cuentaDelUsuario(ownerId: string) {
  const cuenta = await prisma.cuentaWhatsApp.findUnique({ where: { ownerId } });
  if (!cuenta) return null;
  const ahora = Date.now();
  const [enviadosHoy, ultimo, control, sinAcuse] = await Promise.all([
    prisma.envioWhatsApp.count({ where: { cuentaId: cuenta.id, enviadoEn: { gte: startOfDay(new Date()) }, ...GASTA_CUPO } }),
    prisma.envioWhatsApp.findFirst({ where: { cuentaId: cuenta.id }, orderBy: { enviadoEn: "desc" }, select: { enviadoEn: true } }),
    prisma.controlWhatsApp.findUnique({ where: { id: "global" }, select: { paroGlobal: true } }),
    // Enviados hace más de 10 min que WhatsApp nunca confirmó: sesión dañada.
    prisma.envioWhatsApp.count({
      where: {
        cuentaId: cuenta.id,
        ack: null,
        enviadoEn: { gte: new Date(ahora - 24 * 3600_000), lte: new Date(ahora - 10 * 60_000) },
      },
    }),
  ]);
  const esperando = cuenta.estado === "ESPERANDO_VINCULACION";
  const codigoVigente =
    esperando && cuenta.codigoVinculacion && (!cuenta.vinculacionExpira || cuenta.vinculacionExpira.getTime() > ahora);
  return {
    numero: cuenta.numero,
    conectado: cuenta.estado === "CONECTADO",
    estado: cuenta.estado,
    activo: cuenta.activo,
    aceptoRiesgoEn: cuenta.aceptoRiesgoEn,
    recibos: cuenta.recibos,
    porVencer: cuenta.porVencer,
    vencidas: cuenta.vencidas,
    deudores: cuenta.deudores,
    pausadaPorUsuario: cuenta.pausadaPorUsuario,
    pausadaPorAdmin: cuenta.pausadaPorAdmin || (control?.paroGlobal ?? false),
    numeroManual: cuenta.numeroManual,
    enviadosHoy,
    cupo: cuenta.cupoDiario,
    ultimoEnvio: ultimo?.enviadoEn ?? null,
    codigoVinculacion: codigoVigente ? cuenta.codigoVinculacion : null,
    vinculacionExpira: codigoVigente ? cuenta.vinculacionExpira : null,
    ultimoError: cuenta.ultimoError,
    /** El usuario puede vincular desde la app (no si WhatsApp la bloqueó: eso lo ve el monitor). */
    puedeVincular: cuenta.estado !== "BLOQUEADO",
    necesitaRevincular:
      cuenta.estado === "DESCONECTADO" || (cuenta.estado === "CONECTADO" && sinAcuse >= SIN_ACUSE_PARA_REVINCULAR),
  };
}

export type CambioCuentaUsuario = {
  activo?: boolean;
  aceptoRiesgo?: boolean;
  recibos?: boolean;
  porVencer?: boolean;
  vencidas?: boolean;
  deudores?: boolean;
  pausada?: boolean;
  numeroManual?: string | null;
  confirmoMismoNumero?: boolean;
};

export async function actualizarCuentaUsuario(ownerId: string, cambio: CambioCuentaUsuario, actor: string) {
  const cuenta = await prisma.cuentaWhatsApp.findUnique({ where: { ownerId } });
  if (!cuenta) throw new HttpError(404, "Tu espacio no tiene un número de WhatsApp asignado");

  const data: Record<string, unknown> = {};
  if (cambio.activo === true && !cuenta.activo) {
    if (cuenta.estado !== "CONECTADO") throw new HttpError(400, "El número todavía no está conectado");
    if (!cambio.aceptoRiesgo && !cuenta.aceptoRiesgoEn) {
      throw new HttpError(400, "Debes aceptar el riesgo de bloqueo del número");
    }
    data.activo = true;
    if (cambio.aceptoRiesgo) data.aceptoRiesgoEn = new Date();
  } else if (cambio.activo === false) {
    data.activo = false;
  }
  for (const k of ["recibos", "porVencer", "vencidas", "deudores"] as const) {
    if (typeof cambio[k] === "boolean") data[k] = cambio[k];
  }
  if (typeof cambio.pausada === "boolean") {
    data.pausadaPorUsuario = cambio.pausada;
    data.pausadaPorUsuarioEn = cambio.pausada ? new Date() : null;
  }
  if (cambio.numeroManual !== undefined) {
    const manual = cambio.numeroManual ? normalizarTelefono(cambio.numeroManual) : null;
    if (cambio.numeroManual && !manual) throw new HttpError(400, "Número manual inválido");
    if (manual && manual === cuenta.numero && !cambio.confirmoMismoNumero) {
      throw new HttpError(400, "El número manual es el mismo que el automático: confirma que lo entiendes");
    }
    data.numeroManual = manual;
    data.numeroManualConfirmadoEn = manual && manual === cuenta.numero ? new Date() : null;
  }
  await prisma.cuentaWhatsApp.update({ where: { id: cuenta.id }, data });
  await registrarBitacora({ cuentaId: cuenta.id, tipo: "config_usuario", detalle: JSON.parse(JSON.stringify(cambio)), actor });
}

/**
 * El dueño del espacio pide un código para vincular su número desde la app.
 * Es la misma orden que da el monitor ("Código de vinculación"): el worker
 * descarta la sesión anterior y genera un código de 8 caracteres.
 */
export async function vincularDesdeApp(ownerId: string, actor: string) {
  const cuenta = await prisma.cuentaWhatsApp.findUnique({ where: { ownerId } });
  if (!cuenta) throw new HttpError(404, "Tu espacio no tiene un número de WhatsApp asignado");
  if (cuenta.estado === "BLOQUEADO") {
    throw new HttpError(400, "WhatsApp restringió este número: el administrador tiene que revisarlo");
  }
  const recientes = await prisma.bitacoraWhatsApp.count({
    where: {
      cuentaId: cuenta.id,
      tipo: "solicitud_vincular_codigo",
      creadoEn: { gte: new Date(Date.now() - 3600_000) },
    },
  });
  if (recientes >= VINCULACIONES_POR_HORA) {
    throw new HttpError(429, "Ya pediste varios códigos en la última hora. Espera un rato antes de intentar de nuevo.");
  }
  await prisma.cuentaWhatsApp.update({
    where: { id: cuenta.id },
    data: {
      solicitud: "VINCULAR_CODIGO",
      solicitudEn: new Date(),
      qr: null,
      codigoVinculacion: null,
      vinculacionExpira: null,
      ultimoError: null,
      estado: "ESPERANDO_VINCULACION",
    },
  });
  await registrarBitacora({ cuentaId: cuenta.id, tipo: "solicitud_vincular_codigo", detalle: { desde: "app" }, actor });
}

export type EstadoRecibo = "enviando" | "enviado" | "fallo" | null;

/**
 * Por qué el recibo automático no va a salir ahora mismo (worker caído,
 * número desconectado o en pausa). `null` = el canal funciona.
 */
async function canalCaido(ownerId: string): Promise<string | null> {
  const [cuenta, control] = await Promise.all([
    prisma.cuentaWhatsApp.findUnique({ where: { ownerId }, select: { estado: true, pausadaPorAdmin: true, pausadaPorUsuario: true } }),
    prisma.controlWhatsApp.findUnique({ where: { id: "global" }, select: { latidoEn: true, paroGlobal: true } }),
  ]);
  if (!cuenta) return null;
  if (!control?.latidoEn || Date.now() - control.latidoEn.getTime() > LATIDO_MAX_MS) return "El servicio de WhatsApp no responde";
  if (control.paroGlobal || cuenta.pausadaPorAdmin || cuenta.pausadaPorUsuario) return "El envío automático está en pausa";
  if (cuenta.estado !== "CONECTADO") return "El WhatsApp del negocio está desconectado";
  return null;
}

/**
 * Resumen para la pantalla del cobro. `null` = el servidor todavía no tiene
 * recibo para esos cobros (aún no llegan, o no aplica). `canalCaido` avisa a
 * la pantalla que conviene ofrecer el envío manual sin esperar.
 */
export async function estadoDeRecibos(
  ownerId: string,
  claves: string[]
): Promise<{ estado: EstadoRecibo; motivo: string | null; canalCaido: string | null }> {
  if (claves.length === 0) return { estado: null, motivo: null, canalCaido: null };
  const filas = await prisma.mensajeWhatsApp.findMany({
    where: { ownerId, tipo: "RECIBO", claveDedupe: { in: claves.map((c) => `recibo:${c}`) } },
    select: { estado: true, motivo: true },
  });
  if (filas.length === 0) return { estado: null, motivo: null, canalCaido: null };
  const fallo = filas.find((f) => ["FALLIDO", "CANCELADO", "REVISAR"].includes(f.estado));
  if (fallo) return { estado: "fallo", motivo: fallo.motivo, canalCaido: null };
  if (filas.every((f) => f.estado === "ENVIADO")) return { estado: "enviado", motivo: null, canalCaido: null };
  return { estado: "enviando", motivo: null, canalCaido: await canalCaido(ownerId) };
}

/**
 * El usuario va a mandar el recibo a mano: el automático que sigue pendiente
 * se cancela para que al cliente no le llegue dos veces.
 */
export async function cancelarRecibosParaEnvioManual(ownerId: string, claves: string[]): Promise<number> {
  if (claves.length === 0) return 0;
  const r = await prisma.mensajeWhatsApp.updateMany({
    where: { ownerId, tipo: "RECIBO", estado: "PENDIENTE", claveDedupe: { in: claves.map((c) => `recibo:${c}`) } },
    data: { estado: "CANCELADO", motivo: "Se envió a mano desde la app" },
  });
  return r.count;
}
