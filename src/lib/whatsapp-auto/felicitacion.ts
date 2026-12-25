import type { EstadoMensajeWhatsApp } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/session";
import { getConfig } from "@/lib/config";
import { mensajeFelicitacion } from "@/lib/mensajes-whatsapp";
import { destinatariosFelicitacion, festividadVigente, type FestividadVigente } from "@/lib/felicitaciones";
import { registrarBitacora, ultimaVinculacion } from "./bitacora";
import { esNumeroNuevo, LATIDO_MAX_MS, PRIORIDAD } from "./reglas";

/**
 * Campaña de felicitaciones por WhatsApp automático. Aquí solo se encola: el
 * worker la manda dentro del horario, una cada 10 s y fuera del cupo diario
 * (más despacio en un número recién vinculado: ver reglas.ts).
 */

export type EstadoFelicitacion = {
  /** El número está conectado, encendido y sin pausas, y el worker responde. */
  automatico: boolean;
  /** Número recién vinculado: salen más despacio. */
  numeroNuevo: boolean;
  mensajes: { clienteId: string | null; estado: EstadoMensajeWhatsApp }[];
};

/** Prefijo de las claves de dedupe: una felicitación por teléfono, fecha y cuenta. */
const prefijo = (cuentaId: string, campana: string) => `felicitacion:${cuentaId}:${campana}:`;

/**
 * Worker vivo y con el mismo código que la app. Tras un deploy el worker
 * tarda unos minutos en reconstruirse, y el anterior no conoce el tipo
 * FELICITACION: leerlo de la cola le fallaría y detendría también los recibos.
 */
function workerAlDia(control: { latidoEn: Date | null; latido: unknown } | null): boolean {
  if (!control?.latidoEn || Date.now() - control.latidoEn.getTime() > LATIDO_MAX_MS) return false;
  const huellaApp = process.env.WHATSAPP_HUELLA_APP;
  return !huellaApp || (control.latido as { huella?: string } | null)?.huella === huellaApp;
}

async function cuentaDisponible(ownerId: string) {
  const [cuenta, control] = await Promise.all([
    prisma.cuentaWhatsApp.findUnique({ where: { ownerId } }),
    prisma.controlWhatsApp.findUnique({ where: { id: "global" }, select: { paroGlobal: true, latidoEn: true, latido: true } }),
  ]);
  const disponible =
    cuenta !== null &&
    cuenta.activo &&
    cuenta.estado === "CONECTADO" &&
    !cuenta.pausadaPorUsuario &&
    !cuenta.pausadaPorAdmin &&
    !control?.paroGlobal &&
    workerAlDia(control);
  return { cuenta, disponible };
}

/** Falla si la app dejó abierta una campaña que ya terminó (o de otra fecha). */
function exigirVigente(campana: string): FestividadVigente {
  const festividad = festividadVigente();
  if (!festividad || festividad.id !== campana) throw new HttpError(409, "Esta campaña ya no está vigente");
  return festividad;
}

export async function estadoFelicitacion(ownerId: string, campana: string): Promise<EstadoFelicitacion> {
  const { cuenta, disponible } = await cuentaDisponible(ownerId);
  if (!cuenta) return { automatico: false, numeroNuevo: false, mensajes: [] };
  const vinculadaEn = await ultimaVinculacion(cuenta.id);
  const mensajes = await prisma.mensajeWhatsApp.findMany({
    where: {
      cuentaId: cuenta.id,
      ownerId,
      tipo: "FELICITACION",
      claveDedupe: { startsWith: prefijo(cuenta.id, campana) },
    },
    select: { clienteId: true, estado: true },
  });
  return { automatico: disponible, numeroNuevo: esNumeroNuevo(vinculadaEn, new Date()), mensajes };
}

async function destinatariosEnBase(ownerId: string, clienteIds: string[]) {
  const clientes = await prisma.cliente.findMany({
    where: { ownerId, id: { in: clienteIds } },
    select: {
      id: true,
      nombre: true,
      telefono: true,
      contratas: {
        where: { convertidaADeuda: false },
        select: {
          convertidaADeuda: true,
          pagos: { where: { pagado: false }, select: { pagado: true, fechaProgramada: true } },
        },
      },
    },
  });
  return destinatariosFelicitacion(clientes).destinatarios;
}

/**
 * Encola la felicitación de `clienteIds` (los que la pantalla mostró y aún no
 * se felicitan a mano). Se vuelve a filtrar contra la base: el teléfono pudo
 * tener datos viejos. Repetir la petición no duplica mensajes (clave única).
 */
export async function encolarFelicitaciones(
  ownerId: string,
  input: { campana: string; clienteIds: string[] },
  actor: string
): Promise<{ encolados: number }> {
  const festividad = exigirVigente(input.campana);
  const { cuenta, disponible } = await cuentaDisponible(ownerId);
  if (!cuenta || !disponible) throw new HttpError(409, "El WhatsApp automático no está disponible: envíalas a mano");

  const [destinatarios, config] = await Promise.all([
    destinatariosEnBase(ownerId, input.clienteIds),
    getConfig(ownerId),
  ]);
  if (destinatarios.length === 0) throw new HttpError(400, "No hay clientes que cumplan las condiciones");

  const { count } = await prisma.mensajeWhatsApp.createMany({
    data: destinatarios.map((d, orden) => ({
      cuentaId: cuenta.id,
      ownerId,
      tipo: "FELICITACION" as const,
      prioridad: PRIORIDAD.FELICITACION,
      telefono: d.telefono,
      destinatarioNombre: d.nombre,
      clienteId: d.clienteId,
      orden,
      claveDedupe: `${prefijo(cuenta.id, festividad.id)}${d.telefono}`,
      texto: mensajeFelicitacion({
        nombreApp: config.nombreApp,
        clienteNombre: d.nombre,
        titulo: festividad.titulo,
        icono: festividad.icono,
        plantilla: festividad.plantilla,
      }),
      datos: { hasta: festividad.hasta.toISOString() },
    })),
    skipDuplicates: true,
  });
  await registrarBitacora({
    cuentaId: cuenta.id,
    tipo: "felicitacion_encolada",
    detalle: { campana: festividad.id, encolados: count },
    actor,
  });
  return { encolados: count };
}

/**
 * Quita de la cola lo que aún no sale. Se borra en vez de cancelarse: un
 * CANCELADO seguiría ocupando la clave única y no dejaría volver a lanzarla.
 */
export async function detenerFelicitaciones(
  ownerId: string,
  campana: string,
  actor: string
): Promise<{ detenidos: number }> {
  const cuenta = await prisma.cuentaWhatsApp.findUnique({ where: { ownerId }, select: { id: true } });
  if (!cuenta) return { detenidos: 0 };
  const { count } = await prisma.mensajeWhatsApp.deleteMany({
    where: {
      cuentaId: cuenta.id,
      ownerId,
      tipo: "FELICITACION",
      estado: "PENDIENTE",
      claveDedupe: { startsWith: prefijo(cuenta.id, campana) },
    },
  });
  await registrarBitacora({
    cuentaId: cuenta.id,
    tipo: "felicitacion_detenida",
    detalle: { campana, detenidos: count },
    actor,
  });
  return { detenidos: count };
}
