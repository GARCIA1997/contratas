import { startOfDay } from "date-fns";
import QRCode from "qrcode";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/session";
import { saldoActual } from "@/lib/services/deudores";
import { registrarBitacora } from "./bitacora";
import { normalizarTelefono } from "./telefono";
import { GASTA_CUPO, LATIDO_MAX_MS, MOTIVO_SIN_CONFIRMACION, MOTIVO_SIN_WHATSAPP, PRIORIDAD, VISIBLE_EN_MONITOR } from "./reglas";
import { ajustesDe, type AjustesEnvio } from "./ajustes-envio";
import { RECONEXIONES_ALERTA, eventosDeSesion } from "./sesion-alertas";

/**
 * Acciones y datos del monitor (solo administrador de la plataforma). El
 * worker ejecuta lo que requiere WhatsApp leyendo `solicitud`; aquí solo se
 * escribe el estado deseado.
 */

export const MAX_CUENTAS = 6;

/* ── Cuentas ─────────────────────────────────────────────────────────── */

export async function crearCuenta(ownerId: string, numero: string, actor: string) {
  const tel = normalizarTelefono(numero);
  if (!tel) throw new HttpError(400, "Número inválido (10 dígitos o con lada de país)");
  const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { id: true, workspaceOwnerId: true } });
  if (!owner || owner.workspaceOwnerId) throw new HttpError(400, "El usuario debe ser dueño de su espacio");
  if ((await prisma.cuentaWhatsApp.count()) >= MAX_CUENTAS) {
    throw new HttpError(400, `Máximo ${MAX_CUENTAS} números`);
  }
  if (await prisma.cuentaWhatsApp.findFirst({ where: { OR: [{ ownerId }, { numero: tel }] } })) {
    throw new HttpError(409, "Ese usuario ya tiene número o ese número ya está asignado");
  }
  const cuenta = await prisma.cuentaWhatsApp.create({ data: { ownerId, numero: tel } });
  await registrarBitacora({ cuentaId: cuenta.id, tipo: "cuenta_creada", detalle: { numero: tel, ownerId }, actor });
  return cuenta;
}

/**
 * Otro número para el mismo usuario: se desvincula el anterior, se cancela
 * lo pendiente y el número nuevo empieza de cero (calentamiento y
 * presentación propios). Los opt-out se conservan: la persona le dijo que
 * no a este usuario, no a un número.
 */
export async function cambiarNumero(cuentaId: string, numero: string, actor: string) {
  const tel = normalizarTelefono(numero);
  if (!tel) throw new HttpError(400, "Número inválido");
  const otra = await prisma.cuentaWhatsApp.findFirst({ where: { numero: tel, NOT: { id: cuentaId } } });
  if (otra) throw new HttpError(409, "Ese número ya está asignado a otro usuario");
  const ahora = new Date();
  await prisma.$transaction([
    prisma.cuentaWhatsApp.update({
      where: { id: cuentaId },
      data: {
        numero: tel,
        solicitud: "DESCONECTAR",
        solicitudEn: ahora,
        activo: false,
        qr: null,
        codigoVinculacion: null,
        waId: null,
      },
    }),
    prisma.mensajeWhatsApp.updateMany({
      where: { cuentaId, estado: "PENDIENTE" },
      data: { estado: "CANCELADO", motivo: "Cambio de número" },
    }),
    prisma.presentacionWhatsApp.deleteMany({ where: { cuentaId } }),
    prisma.campanaWhatsApp.updateMany({
      where: { cuentaId, estado: { in: ["ACTIVA", "PAUSADA"] } },
      data: { estado: "TERMINADA", terminadaEn: ahora, pausaMotivo: "Cambio de número" },
    }),
  ]);
  await registrarBitacora({ cuentaId, tipo: "numero_cambiado", detalle: { numero: tel }, actor });
}

export async function eliminarCuenta(cuentaId: string, actor: string) {
  // El worker detecta que ya no existe y cierra la sesión; las llaves se van en cascada.
  await prisma.cuentaWhatsApp.delete({ where: { id: cuentaId } });
  await registrarBitacora({ tipo: "cuenta_eliminada", detalle: { cuentaId }, actor });
}

export async function solicitar(
  cuentaId: string,
  solicitud: "VINCULAR_QR" | "VINCULAR_CODIGO" | "DESCONECTAR",
  actor: string
) {
  await prisma.cuentaWhatsApp.update({
    where: { id: cuentaId },
    data: {
      solicitud,
      solicitudEn: new Date(),
      qr: null,
      codigoVinculacion: null,
      ultimoError: null,
      ...(solicitud === "DESCONECTAR" ? {} : { estado: "ESPERANDO_VINCULACION" as const }),
    },
  });
  await registrarBitacora({ cuentaId, tipo: `solicitud_${solicitud.toLowerCase()}`, actor });
}

export async function pausarComoAdmin(cuentaId: string, pausada: boolean, actor: string) {
  const cuenta = await prisma.cuentaWhatsApp.findUniqueOrThrow({ where: { id: cuentaId } });
  await prisma.cuentaWhatsApp.update({
    where: { id: cuentaId },
    data: {
      pausadaPorAdmin: pausada,
      pausadaPorAdminEn: pausada ? new Date() : null,
      pausaMotivo: pausada ? `Pausado por ${actor}` : null,
      // Reanudar una cuenta bloqueada la deja lista para volver a conectar.
      ...(!pausada && cuenta.estado === "BLOQUEADO" ? { estado: "DESCONECTADO" as const } : {}),
    },
  });
  await registrarBitacora({ cuentaId, tipo: pausada ? "pausa_admin" : "reanudar_admin", actor });
}

/**
 * Ajustes de envío de una cuenta (cuándo y cuánto se manda). Los valida
 * `esquemaAjustes` en la ruta del monitor. Lo que ya estaba en la cola sale
 * como se programó; los cambios cuentan desde la siguiente programación.
 */
export async function guardarAjustesEnvio(cuentaId: string, ajustes: AjustesEnvio, actor: string) {
  const cuenta = await prisma.cuentaWhatsApp.findUniqueOrThrow({ where: { id: cuentaId } });
  await prisma.cuentaWhatsApp.update({ where: { id: cuentaId }, data: ajustes });
  await registrarBitacora({ cuentaId, tipo: "ajustes_envio", detalle: { antes: ajustesDe(cuenta), despues: ajustes }, actor });
}

export async function paroGlobal(activo: boolean, actor: string) {
  await prisma.controlWhatsApp.upsert({
    where: { id: "global" },
    create: { id: "global", paroGlobal: activo, paroPor: actor, paroEn: new Date() },
    update: { paroGlobal: activo, paroPor: actor, paroEn: new Date() },
  });
  await registrarBitacora({ tipo: activo ? "paro_global" : "paro_global_quitado", actor });
}

/* ── Mensajes ────────────────────────────────────────────────────────── */

/**
 * Un envío de WhatsApp puede juntar varios avisos (un recordatorio con 3
 * contratas son 3 renglones en la cola). Reenviar o cancelar uno actúa sobre
 * todos los de ese mismo envío: tocar los 3 mandaba el mensaje otra vez.
 */
async function idsDelMismoEnvio(id: string): Promise<string[]> {
  const m = await prisma.mensajeWhatsApp.findUnique({ where: { id }, select: { envioId: true } });
  if (!m?.envioId) return [id];
  const todos = await prisma.mensajeWhatsApp.findMany({ where: { envioId: m.envioId }, select: { id: true } });
  return todos.map((x) => x.id);
}

export async function cancelarMensaje(id: string, actor: string) {
  const r = await prisma.mensajeWhatsApp.updateMany({
    where: { id: { in: await idsDelMismoEnvio(id) }, estado: { in: ["PENDIENTE", "FALLIDO", "REVISAR"] } },
    data: { estado: "CANCELADO", motivo: `Cancelado por ${actor}` },
  });
  if (r.count === 0) throw new HttpError(409, "El mensaje ya no se puede cancelar");
}

/**
 * FALLIDO, REVISAR (el administrador confirmó que no salió) o un "Por
 * revisar" que se dio por enviado: no se sabe si llegó, así que debe poder
 * reenviarse si el cliente dice que no le llegó.
 */
export async function reintentarMensaje(id: string, actor: string) {
  // Solo se reenvía el MENSAJE: el cobro ya quedó guardado y no se toca.
  const m = await prisma.mensajeWhatsApp.findUnique({ where: { id }, select: { tipo: true, texto: true } });
  if (m?.tipo === "RECIBO" && !m.texto) {
    throw new HttpError(409, "Este recibo no se pudo preparar, no hay texto que reenviar: mándalo a mano desde la app");
  }
  const r = await prisma.mensajeWhatsApp.updateMany({
    where: {
      id: { in: await idsDelMismoEnvio(id) },
      OR: [{ estado: { in: ["FALLIDO", "REVISAR"] } }, { estado: "ENVIADO", motivo: MOTIVO_SIN_CONFIRMACION }],
    },
    data: { estado: "PENDIENTE", motivo: `Reintento por ${actor}`, programadoPara: new Date() },
  });
  if (r.count === 0) throw new HttpError(409, "Solo se reintentan mensajes fallidos o por revisar");
}

/**
 * Da por enviados TODOS los "Por revisar" de la cuenta sin mandar nada otra
 * vez (p. ej. una cuenta que no recibe acuses aparta mensajes que sí
 * llegaron). Cada uno conserva el botón Reenviar por si un cliente dice que
 * no le llegó.
 */
export async function marcarRevisarComoEnviados(cuentaId: string, actor: string) {
  const r = await prisma.mensajeWhatsApp.updateMany({
    where: { cuentaId, estado: "REVISAR" },
    data: { estado: "ENVIADO", motivo: MOTIVO_SIN_CONFIRMACION },
  });
  await registrarBitacora({ cuentaId, tipo: "revisar_marcados_enviados", detalle: { mensajes: r.count }, actor });
}

export async function atenderRevertido(id: string) {
  await prisma.mensajeWhatsApp.update({ where: { id }, data: { revertido: false } });
}

/* ── Mensaje de prueba ───────────────────────────────────────────────── */

export const MAX_PRUEBAS_POR_HORA = 5;

/**
 * Encola un mensaje de prueba a cualquier teléfono: sale por la cola normal
 * (worker → WhatsApp → acuse), así que comprueba el camino completo. No
 * depende de que el usuario haya encendido el automático, pero sí respeta
 * pausas y paro global. Límite por hora para no quemar el número.
 */
export async function enviarPrueba(cuentaId: string, telefono: string, texto: string | null, actor: string) {
  const tel = normalizarTelefono(telefono);
  if (!tel) throw new HttpError(400, "Teléfono inválido (10 dígitos o con lada de país)");
  const cuenta = await prisma.cuentaWhatsApp.findUniqueOrThrow({
    where: { id: cuentaId },
    include: { owner: { select: { configuracion: { select: { nombreApp: true } } } } },
  });
  if (cuenta.estado !== "CONECTADO") throw new HttpError(400, "El número debe estar conectado para mandar la prueba");
  const recientes = await prisma.mensajeWhatsApp.count({
    where: { cuentaId, tipo: "PRUEBA", creadoEn: { gte: new Date(Date.now() - 60 * 60_000) } },
  });
  if (recientes >= MAX_PRUEBAS_POR_HORA) {
    throw new HttpError(429, `Máximo ${MAX_PRUEBAS_POR_HORA} mensajes de prueba por hora por número`);
  }
  const app = cuenta.owner.configuracion?.nombreApp ?? "Kredired";
  const hora = new Date().toLocaleString("es-MX", { timeZone: "America/Mexico_City", dateStyle: "short", timeStyle: "short" });
  const cuerpo = texto?.trim() || `✅ Mensaje de prueba de ${app}, enviado desde el monitor (${hora}). Si lo recibiste, el envío automático funciona.`;
  const m = await prisma.mensajeWhatsApp.create({
    data: {
      cuentaId,
      ownerId: cuenta.ownerId,
      tipo: "PRUEBA",
      prioridad: PRIORIDAD.PRUEBA,
      telefono: tel,
      destinatarioNombre: `Prueba ${tel}`,
      claveDedupe: `prueba:${cuentaId}:${globalThis.crypto.randomUUID()}`,
      texto: cuerpo.slice(0, 1000),
    },
  });
  await prisma.$executeRaw`SELECT pg_notify('whatsapp_salida', '')`.catch(() => undefined);
  await registrarBitacora({ cuentaId, tipo: "prueba_encolada", detalle: { telefono: tel, mensajeId: m.id }, actor });
  return m;
}

/* ── Campaña de presentación ─────────────────────────────────────────── */

export type DestinatarioPresentacion = {
  telefono: string;
  nombre: string;
  clienteId?: string;
  deudorId?: string;
  ultimoPago: Date | null;
};

/**
 * Clientes con al menos una contrata activa (cuota sin pagar, no pasada a
 * deuda) y deudores con saldo, con teléfono y sin presentar.
 * Un mensaje por teléfono. Primero quienes pagaron más recientemente: ya
 * reconocen el negocio y responden, lo que da reputación al número.
 */
export async function destinatariosPresentacion(cuentaId: string): Promise<DestinatarioPresentacion[]> {
  const cuenta = await prisma.cuentaWhatsApp.findUniqueOrThrow({ where: { id: cuentaId } });
  const presentados = await prisma.presentacionWhatsApp.findMany({ where: { cuentaId }, select: { telefono: true } });
  const excluidos = new Set(presentados.map((x) => x.telefono));

  const clientes = await prisma.cliente.findMany({
    where: {
      ownerId: cuenta.ownerId,
      telefono: { not: null },
      contratas: { some: { convertidaADeuda: false, pagos: { some: { pagado: false } } } },
    },
    select: {
      id: true,
      nombre: true,
      telefono: true,
      contratas: { select: { pagos: { select: { fechaPago: true }, where: { fechaPago: { not: null } }, orderBy: { fechaPago: "desc" }, take: 1 } } },
    },
  });
  const deudores = await prisma.deudor.findMany({
    where: { ownerId: cuenta.ownerId, telefono: { not: null } },
    include: { abonos: { orderBy: { fecha: "asc" } } },
  });

  const porTelefono = new Map<string, DestinatarioPresentacion>();
  for (const c of clientes) {
    const tel = normalizarTelefono(c.telefono);
    if (!tel || excluidos.has(tel) || porTelefono.has(tel)) continue;
    const fechas = c.contratas.flatMap((k) => k.pagos.map((p) => p.fechaPago!));
    const ultimoPago = fechas.length ? fechas.reduce((a, b) => (b > a ? b : a)) : null;
    porTelefono.set(tel, { telefono: tel, nombre: c.nombre, clienteId: c.id, ultimoPago });
  }
  for (const d of deudores) {
    const tel = normalizarTelefono(d.telefono);
    if (!tel || excluidos.has(tel) || porTelefono.has(tel) || saldoActual(d) <= 0) continue;
    porTelefono.set(tel, { telefono: tel, nombre: d.nombre, deudorId: d.id, ultimoPago: d.abonos.at(-1)?.fecha ?? null });
  }
  return Array.from(porTelefono.values()).sort(
    (a, b) => (b.ultimoPago?.getTime() ?? 0) - (a.ultimoPago?.getTime() ?? 0)
  );
}

export async function iniciarCampana(cuentaId: string, totalConfirmado: number, actor: string) {
  const cuenta = await prisma.cuentaWhatsApp.findUniqueOrThrow({ where: { id: cuentaId } });
  if (cuenta.estado !== "CONECTADO") throw new HttpError(400, "El número debe estar conectado");
  if (await prisma.campanaWhatsApp.findFirst({ where: { cuentaId, estado: { in: ["ACTIVA", "PAUSADA"] } } })) {
    throw new HttpError(409, "Ya hay una campaña en curso para este número");
  }
  const lista = await destinatariosPresentacion(cuentaId);
  // La lista cambió desde que se mostró al administrador: que la vuelva a ver.
  if (lista.length !== totalConfirmado) {
    throw new HttpError(409, `La lista cambió (${lista.length} destinatarios). Revísala de nuevo.`);
  }
  if (lista.length === 0) throw new HttpError(400, "No hay destinatarios");
  return encolarCampana({ cuentaId, ownerId: cuenta.ownerId, lista, actor });
}

const claveDePresentacion = (cuentaId: string, telefono: string) => `presentacion:${cuentaId}:${telefono}`;

/**
 * Crea la campaña y encola un mensaje por destinatario.
 *
 * La clave `presentacion:{cuenta}:{teléfono}` es única, así que un mensaje
 * de una campaña anterior que se terminó (CANCELADO) seguiría ocupándola y
 * `createMany` lo omitiría en silencio: la campaña nueva se quedaba sin
 * mensajes y terminaba en segundos. Por eso:
 *  - los CANCELADO de esos teléfonos se reactivan (vuelven a PENDIENTE en
 *    esta campaña);
 *  - ENVIADO, ENVIANDO, REVISAR y FALLIDO no se tocan (no repetir algo que
 *    pudo haber llegado, ni reintentar solo un número sin WhatsApp);
 *  - si con destinatarios no entra ninguno a la cola, la campaña queda en
 *    ERROR y en la bitácora, nunca TERMINADA en silencio.
 */
export async function encolarCampana(opts: {
  cuentaId: string;
  ownerId: string;
  lista: DestinatarioPresentacion[];
  actor: string;
}) {
  const { cuentaId, ownerId, lista, actor } = opts;
  const resultado = await prisma.$transaction(async (tx) => {
    const campana = await tx.campanaWhatsApp.create({
      data: { cuentaId, total: lista.length, iniciadaPor: actor },
    });
    const claves = lista.map((d) => claveDePresentacion(cuentaId, d.telefono));
    const previos = await tx.mensajeWhatsApp.findMany({
      where: { cuentaId, tipo: "PRESENTACION", claveDedupe: { in: claves } },
      select: { id: true, claveDedupe: true, estado: true },
    });
    const porClave = new Map(previos.map((m) => [m.claveDedupe, m]));

    let reactivados = 0;
    const nuevos = [];
    const omitidos: { telefono: string; estado: string }[] = [];
    for (let i = 0; i < lista.length; i++) {
      const d = lista[i];
      const clave = claveDePresentacion(cuentaId, d.telefono);
      const previo = porClave.get(clave);
      if (!previo) {
        nuevos.push({
          cuentaId,
          ownerId,
          tipo: "PRESENTACION" as const,
          prioridad: PRIORIDAD.PRESENTACION,
          telefono: d.telefono,
          destinatarioNombre: d.nombre,
          clienteId: d.clienteId ?? null,
          deudorId: d.deudorId ?? null,
          campanaId: campana.id,
          orden: i,
          claveDedupe: clave,
        });
      } else if (previo.estado === "CANCELADO") {
        await tx.mensajeWhatsApp.update({
          where: { id: previo.id },
          data: {
            estado: "PENDIENTE",
            campanaId: campana.id,
            orden: i,
            destinatarioNombre: d.nombre,
            clienteId: d.clienteId ?? null,
            deudorId: d.deudorId ?? null,
            motivo: null,
            envioId: null,
            programadoPara: new Date(),
          },
        });
        reactivados++;
      } else {
        omitidos.push({ telefono: d.telefono, estado: previo.estado });
      }
    }
    const creados = nuevos.length
      ? (await tx.mensajeWhatsApp.createMany({ data: nuevos, skipDuplicates: true })).count
      : 0;
    const encolados = creados + reactivados;

    if (encolados === 0) {
      const motivo = `Error: ${lista.length} destinatario(s) pero no se encoló ningún mensaje`;
      await tx.campanaWhatsApp.update({
        where: { id: campana.id },
        data: { estado: "ERROR", pausaMotivo: motivo, terminadaEn: new Date() },
      });
      return { campanaId: campana.id, estado: "ERROR" as const, encolados, creados, reactivados, omitidos, motivo };
    }
    // El total es lo que de verdad quedó en la cola: así "enviados / total" cuadra.
    if (encolados !== lista.length) {
      await tx.campanaWhatsApp.update({ where: { id: campana.id }, data: { total: encolados } });
    }
    return { campanaId: campana.id, estado: "ACTIVA" as const, encolados, creados, reactivados, omitidos, motivo: null };
  });

  const detalle = {
    campanaId: resultado.campanaId,
    destinatarios: lista.length,
    encolados: resultado.encolados,
    nuevos: resultado.creados,
    reactivados: resultado.reactivados,
    omitidos: resultado.omitidos.length,
  };
  if (resultado.estado === "ERROR") {
    await registrarBitacora({ cuentaId, tipo: "alerta_campana_sin_mensajes", detalle: { ...detalle, motivo: resultado.motivo }, actor });
    throw new HttpError(409, `${resultado.motivo}. Revisa la bitácora del número.`);
  }
  await registrarBitacora({ cuentaId, tipo: "campana_iniciada", detalle, actor });
  return resultado;
}

export async function cambiarEstadoCampana(campanaId: string, accion: "pausar" | "reanudar" | "terminar", actor: string) {
  const campana = await prisma.campanaWhatsApp.findUniqueOrThrow({ where: { id: campanaId } });
  if (accion === "terminar") {
    await prisma.$transaction([
      prisma.campanaWhatsApp.update({
        where: { id: campanaId },
        data: { estado: "TERMINADA", terminadaEn: new Date(), pausaMotivo: `Terminada por ${actor}` },
      }),
      prisma.mensajeWhatsApp.updateMany({
        where: { campanaId, estado: "PENDIENTE" },
        data: { estado: "CANCELADO", motivo: "Campaña terminada" },
      }),
    ]);
  } else {
    await prisma.campanaWhatsApp.update({
      where: { id: campanaId },
      data: accion === "pausar" ? { estado: "PAUSADA", pausaMotivo: `Pausada por ${actor}` } : { estado: "ACTIVA", pausaMotivo: null },
    });
  }
  await registrarBitacora({ cuentaId: campana.cuentaId, tipo: `campana_${accion}`, actor });
}

/* ── Datos del panel ─────────────────────────────────────────────────── */

const SESION_CAIDA_MS = 10 * 60_000;
const MEMORIA_ALTA_MB = 300;

export type Alerta = { nivel: "error" | "aviso" | "info"; texto: string; cuentaId?: string };

export async function panelWhatsApp(cuentaSeleccionada?: string) {
  const ahora = Date.now();
  const hoy = startOfDay(new Date());
  const [control, cuentas, usuarios] = await Promise.all([
    prisma.controlWhatsApp.findUnique({ where: { id: "global" } }),
    prisma.cuentaWhatsApp.findMany({
      orderBy: { creadoEn: "asc" },
      include: { owner: { select: { id: true, nombre: true, email: true } } },
    }),
    prisma.user.findMany({
      where: { workspaceOwnerId: null, cuentaWhatsApp: null },
      select: { id: true, nombre: true, email: true },
      orderBy: { email: "asc" },
    }),
  ]);
  const latido = control?.latido as
    | { rssMb: number; heapMb: number; cpuPct: number; uptimeS: number; versionBaileys: string; huella?: string; iniciado?: string }
    | undefined;
  // Huella del código que usa el worker: la de esta app (al construirse) contra
  // la que reporta el worker (al arrancar). Ver worker/whatsapp/huella.mjs.
  const huellaApp = process.env.WHATSAPP_HUELLA_APP ?? null;
  const huellaWorker = latido?.huella ?? null;
  const workerVivo = Boolean(control?.latidoEn && ahora - control.latidoEn.getTime() < LATIDO_MAX_MS);

  const filas = await Promise.all(
    cuentas.map(async (c) => {
      const [enviadosHoy, pendientes, fallidosHoy, revisar, campana, recibosFallidos] = await Promise.all([
        prisma.envioWhatsApp.count({ where: { cuentaId: c.id, enviadoEn: { gte: hoy }, ...GASTA_CUPO } }),
        prisma.mensajeWhatsApp.count({ where: { cuentaId: c.id, estado: "PENDIENTE" } }),
        prisma.mensajeWhatsApp.count({ where: { cuentaId: c.id, estado: "FALLIDO", actualizadoEn: { gte: hoy }, ...VISIBLE_EN_MONITOR } }),
        prisma.mensajeWhatsApp.count({ where: { cuentaId: c.id, estado: "REVISAR" } }),
        prisma.campanaWhatsApp.findFirst({ where: { cuentaId: c.id }, orderBy: { iniciadaEn: "desc" } }),
        prisma.mensajeWhatsApp.count({
          where: {
            cuentaId: c.id,
            tipo: "RECIBO",
            estado: "FALLIDO",
            actualizadoEn: { gte: new Date(Date.now() - 48 * 3600_000) },
            ...VISIBLE_EN_MONITOR,
          },
        }),
      ]);
      return { ...c, enviadosHoy, pendientes, fallidosHoy, revisar, campana, recibosFallidos };
    })
  );

  const alertas: Alerta[] = [];
  const { cerradas, reconexiones, sinEntregar, sinAcuses, caidaDesde } = await eventosDeSesion(new Date(ahora));
  if (control?.paroGlobal) alertas.push({ nivel: "error", texto: `Paro global activo (${control.paroPor ?? "?"})` });
  if (cuentas.length > 0 && !workerVivo) {
    alertas.push({ nivel: "error", texto: "Worker caído: sin latido en más de 2 minutos" });
  }
  if (workerVivo && huellaApp && huellaWorker !== huellaApp) {
    alertas.push({
      nivel: "error",
      texto:
        `El worker de WhatsApp está desactualizado respecto a la app (cambió código que usa: app ${huellaApp} · worker ${huellaWorker ?? "?"}). ` +
        "Reconstrúyelo en el VPS: sudo docker compose --profile whatsapp build whatsapp && sudo docker compose --profile whatsapp up -d whatsapp",
    });
  }
  if (latido && latido.rssMb > MEMORIA_ALTA_MB * Math.max(1, cuentas.length)) {
    alertas.push({ nivel: "aviso", texto: `Memoria alta del worker: ${latido.rssMb} MB` });
  }
  for (const f of filas) {
    const etq = f.owner.nombre ?? f.owner.email;
    if (f.estado === "BLOQUEADO") alertas.push({ nivel: "error", cuentaId: f.id, texto: `${etq}: número restringido — ${f.ultimoError ?? ""}` });
    // Desde la última desconexión (no la última conexión): una reconexión de segundos no es "caída".
    if (f.estado === "DESCONECTADO" && f.ultimaConexion && ahora - (caidaDesde.get(f.id) ?? f.ultimaConexion).getTime() > SESION_CAIDA_MS) {
      alertas.push({ nivel: "error", cuentaId: f.id, texto: `${etq}: sesión caída hace más de 10 min` });
    }
    const cerrada = cerradas.find((x) => x.cuentaId === f.id);
    if (cerrada) {
      alertas.push({
        nivel: "error",
        cuentaId: f.id,
        texto: `${etq}: WhatsApp cerró la sesión${cerrada.motivo ? ` (${cerrada.motivo})` : ""}. Hay que volver a vincular`,
      });
    }
    const nReconex = reconexiones.get(f.id) ?? 0;
    if (nReconex >= RECONEXIONES_ALERTA) {
      alertas.push({ nivel: "aviso", cuentaId: f.id, texto: `${etq}: ${nReconex} desconexiones en la última hora` });
    }
    const nSinAcuses = sinAcuses.get(f.id) ?? 0;
    if (nSinAcuses > 0) {
      alertas.push({
        nivel: "error",
        cuentaId: f.id,
        texto: `${etq}: ${nSinAcuses} mensajes en 24 h sin una sola confirmación de WhatsApp. No se puede saber si llegaron; no los reenvíes en bloque`,
      });
    }
    const nSinEntregar = sinEntregar.get(f.id) ?? 0;
    if (nSinEntregar > 0) {
      alertas.push({
        nivel: "error",
        cuentaId: f.id,
        texto: `${etq}: ${nSinEntregar} mensaje(s) rechazados o sin confirmar por WhatsApp en la última hora — ver Cola`,
      });
    }
    if (f.enviadosHoy > f.cupoDiario) {
      alertas.push({ nivel: "aviso", cuentaId: f.id, texto: `${etq}: ${f.enviadosHoy} mensajes hoy (tope ${f.cupoDiario}, por recibos)` });
    }
    const totalHoy = f.enviadosHoy + f.fallidosHoy;
    if (totalHoy >= 10 && f.fallidosHoy / totalHoy > 0.02) {
      alertas.push({ nivel: "aviso", cuentaId: f.id, texto: `${etq}: ${f.fallidosHoy} fallidos hoy (>2 %)` });
    }
    if (f.campana?.estado === "ERROR") {
      alertas.push({ nivel: "error", cuentaId: f.id, texto: `${etq}: campaña de presentación con error — ${f.campana.pausaMotivo ?? ""}` });
    }
    if (f.recibosFallidos > 0) {
      alertas.push({
        nivel: "error",
        cuentaId: f.id,
        texto: `${etq}: ${f.recibosFallidos} recibo(s) automáticos fallaron (los cobros sí quedaron registrados) — reintentar o mandar a mano`,
      });
    }
    if (f.revisar > 0) alertas.push({ nivel: "aviso", cuentaId: f.id, texto: `${etq}: ${f.revisar} mensaje(s) por revisar` });
    if (f.ultimoError?.startsWith("Se vinculó")) alertas.push({ nivel: "error", cuentaId: f.id, texto: `${etq}: ${f.ultimoError}` });
  }
  const sel = cuentaSeleccionada ? filas.find((f) => f.id === cuentaSeleccionada) : undefined;
  return {
    paroGlobal: control?.paroGlobal ?? false,
    workerVivo,
    latidoEn: control?.latidoEn ?? null,
    latido: latido ?? null,
    huellaApp,
    huellaWorker,
    cuentas: filas,
    usuariosSinNumero: usuarios,
    alertas,
    detalle: sel ? await detalleCuenta(sel.id) : null,
  };
}

async function detalleCuenta(cuentaId: string) {
  const hoy = startOfDay(new Date());
  const hace7 = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const cuenta = await prisma.cuentaWhatsApp.findUniqueOrThrow({
    where: { id: cuentaId },
    include: { owner: { select: { nombre: true, email: true } } },
  });
  const [porTipoHoy, porEstado, mensajes, revertidos, campana, procesos, bitacora, reconexiones, proximo, acks] =
    await Promise.all([
      prisma.envioWhatsApp.groupBy({ by: ["tipo"], where: { cuentaId, enviadoEn: { gte: hoy } }, _count: true }),
      // Por MENSAJE, igual que la tabla de la cola: los avisos que salieron
      // juntos (varias cuotas en un recordatorio) cuentan como uno. El AND es
      // VISIBLE_EN_MONITOR en SQL.
      prisma.$queryRaw<{ estado: string; n: bigint }[]>`
        SELECT estado::text AS estado, COUNT(DISTINCT COALESCE("envioId", id))::bigint AS n
        FROM "MensajeWhatsApp" WHERE "cuentaId" = ${cuentaId}
          AND (estado = 'FALLIDO' AND tipo <> 'PRUEBA' AND motivo LIKE ${`%${MOTIVO_SIN_WHATSAPP}`}) IS NOT TRUE
        GROUP BY estado`,
      prisma.mensajeWhatsApp.findMany({
        where: { cuentaId, ...VISIBLE_EN_MONITOR },
        orderBy: { actualizadoEn: "desc" },
        take: 300,
        include: { envio: { select: { ack: true, enviadoEn: true, texto: true, conPresentacion: true } } },
      }),
      prisma.mensajeWhatsApp.findMany({ where: { cuentaId, revertido: true }, orderBy: { actualizadoEn: "desc" } }),
      prisma.campanaWhatsApp.findFirst({ where: { cuentaId }, orderBy: { iniciadaEn: "desc" } }),
      prisma.procesoWhatsApp.findMany({
        where: { OR: [{ cuentaId }, { cuentaId: null }] },
        orderBy: { inicio: "desc" },
        take: 40,
      }),
      prisma.bitacoraWhatsApp.findMany({
        where: { OR: [{ cuentaId }, { cuentaId: null }] },
        orderBy: { creadoEn: "desc" },
        take: 200,
      }),
      prisma.bitacoraWhatsApp.groupBy({
        by: ["tipo"],
        where: { cuentaId, tipo: "conectado", creadoEn: { gte: hace7 } },
        _count: true,
      }),
      prisma.mensajeWhatsApp.findFirst({
        where: { cuentaId, estado: "PENDIENTE" },
        orderBy: [{ prioridad: "asc" }, { programadoPara: "asc" }],
        select: { programadoPara: true, tipo: true },
      }),
      prisma.envioWhatsApp.groupBy({ by: ["ack"], where: { cuentaId, enviadoEn: { gte: hoy } }, _count: true }),
    ]);

  const reconexionesHoy = await prisma.bitacoraWhatsApp.count({ where: { cuentaId, tipo: "conectado", creadoEn: { gte: hoy } } });
  const pruebas = await prisma.mensajeWhatsApp.findMany({
    where: { cuentaId, tipo: "PRUEBA" },
    orderBy: { creadoEn: "desc" },
    take: 5,
    include: { envio: { select: { ack: true, enviadoEn: true } } },
  });

  let campanaInfo = null;
  if (campana) {
    const [enviados, faltan] = await Promise.all([
      prisma.mensajeWhatsApp.count({ where: { campanaId: campana.id, estado: "ENVIADO" } }),
      prisma.mensajeWhatsApp.count({ where: { campanaId: campana.id, estado: "PENDIENTE" } }),
    ]);
    campanaInfo = { ...campana, enviados, faltan };
  }

  const qrImagen = cuenta.qr ? await QRCode.toDataURL(cuenta.qr, { margin: 1, width: 280 }) : null;

  return {
    cuenta: { ...cuenta, qr: undefined },
    ajustes: ajustesDe(cuenta),
    qrImagen,
    porTipoHoy: porTipoHoy.map((x) => ({ tipo: x.tipo, n: x._count })),
    porEstado: porEstado.map((x) => ({ estado: x.estado, n: Number(x.n) })),
    acksHoy: acks.map((x) => ({ ack: x.ack, n: x._count })),
    mensajes,
    revertidos,
    campana: campanaInfo,
    procesos,
    bitacora,
    reconexiones7d: reconexiones[0]?._count ?? 0,
    reconexionesHoy,
    proximo,
    pruebas,
  };
}
