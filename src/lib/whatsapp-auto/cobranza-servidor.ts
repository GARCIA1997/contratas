import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/session";
import { notificar } from "@/lib/services/notificaciones";
import { saldoActual } from "@/lib/services/deudores";
import { rutas } from "@/lib/rutas";
import { registrarBitacora } from "./bitacora";
import { proximoEnvio, type ConfigCobranza } from "./cobranza";
import { normalizarTelefono } from "./telefono";

/** Lo que ve el panel de "Cobranza insistente" en el detalle del deudor. */
export async function estadoCobranza(ownerId: string, deudorId: string) {
  const deudor = await prisma.deudor.findFirst({
    where: { id: deudorId, ownerId },
    include: {
      abonos: true,
      cobranza: true,
      respuestas: { orderBy: { recibidaEn: "desc" }, take: 20 },
    },
  });
  if (!deudor) throw new HttpError(404, "Deudor no encontrado");
  const cuenta = await prisma.cuentaWhatsApp.findUnique({ where: { ownerId }, select: { activo: true, estado: true } });
  const saldo = saldoActual(deudor);
  const impedimento = !cuenta
    ? "Tu espacio no tiene WhatsApp automático"
    : !normalizarTelefono(deudor.telefono)
      ? "El deudor no tiene un teléfono válido"
      : saldo <= 0.009
        ? "El deudor no tiene saldo pendiente"
        : null;
  const aviso = cuenta && (!cuenta.activo || cuenta.estado !== "CONECTADO")
    ? "El WhatsApp automático está apagado o desconectado: los mensajes saldrán cuando vuelva a funcionar."
    : null;
  const c = deudor.cobranza;
  return {
    impedimento,
    aviso,
    deudaDesde: deudor.creadoEn,
    cobranza: c && {
      estado: c.estado,
      cadaDias: c.cadaDias,
      cadaMinutos: c.cadaMinutos,
      nivelInicial: c.nivelInicial,
      escalarCada: c.escalarCada,
      terminaEn: c.terminaEn,
      maxMensajes: c.maxMensajes,
      pausarAlResponder: c.pausarAlResponder,
      enviados: c.enviados,
      ultimoEnvio: c.ultimoEnvio,
      motivo: c.motivo,
      proximo: proximoEnvio(c, new Date()),
    },
    respuestas: deudor.respuestas.map((r) => ({ id: r.id, texto: r.texto, recibidaEn: r.recibidaEn, leida: r.leida })),
  };
}

export async function guardarCobranza(ownerId: string, deudorId: string, config: ConfigCobranza, actor: string) {
  const estado = await estadoCobranza(ownerId, deudorId);
  if (estado.impedimento) throw new HttpError(400, estado.impedimento);
  const existente = await prisma.cobranzaDeudor.findUnique({ where: { deudorId } });
  const reinicia = !existente || existente.estado === "TERMINADA";
  await prisma.cobranzaDeudor.upsert({
    where: { deudorId },
    create: { ownerId, deudorId, ...config },
    update: {
      ...config,
      // Una cobranza terminada vuelve a empezar de cero; una activa o en pausa solo cambia su configuración.
      ...(reinicia ? { estado: "ACTIVA" as const, enviados: 0, ultimoEnvio: null, motivo: null, creadoEn: new Date() } : {}),
    },
  });
  const cuenta = await prisma.cuentaWhatsApp.findUnique({ where: { ownerId }, select: { id: true } });
  await registrarBitacora({
    cuentaId: cuenta?.id ?? null,
    tipo: reinicia ? "cobranza_iniciada" : "cobranza_editada",
    detalle: { deudorId, ...config, terminaEn: config.terminaEn?.toISOString() ?? null },
    actor,
  });
}

export type AccionCobranza = "pausar" | "reanudar" | "detener" | "leidas";

export async function accionCobranza(ownerId: string, deudorId: string, accion: AccionCobranza, actor: string) {
  if (accion === "leidas") {
    await prisma.respuestaDeudor.updateMany({ where: { ownerId, deudorId, leida: false }, data: { leida: true } });
    return;
  }
  const c = await prisma.cobranzaDeudor.findFirst({ where: { ownerId, deudorId } });
  if (!c || c.estado === "TERMINADA") throw new HttpError(400, "Este deudor no tiene una cobranza en curso");
  const data =
    accion === "pausar"
      ? { estado: "PAUSADA" as const, motivo: "Pausada por ti" }
      : accion === "reanudar"
        ? { estado: "ACTIVA" as const, motivo: null }
        : { estado: "TERMINADA" as const, motivo: "Detenida por ti" };
  await prisma.cobranzaDeudor.update({ where: { id: c.id }, data });
  if (accion !== "reanudar") {
    await prisma.mensajeWhatsApp.updateMany({
      where: { deudorId, tipo: "COBRANZA", estado: "PENDIENTE" },
      data: { estado: "CANCELADO", motivo: accion === "pausar" ? "Cobranza en pausa" : "Cobranza detenida" },
    });
  }
  const cuenta = await prisma.cuentaWhatsApp.findUnique({ where: { ownerId }, select: { id: true } });
  await registrarBitacora({ cuentaId: cuenta?.id ?? null, tipo: `cobranza_${accion}`, detalle: { deudorId }, actor });
}

/**
 * Push a los administradores del espacio por cada deudor que respondió
 * (lo llama el cron de alertas cada 5 min). Una notificación por deudor
 * aunque haya mandado varios mensajes.
 */
export async function avisarRespuestasDeudores(enviar = notificar) {
  const pendientes = await prisma.respuestaDeudor.findMany({
    where: { notificadaEn: null },
    orderBy: { recibidaEn: "asc" },
    include: { deudor: { select: { nombre: true, cobranza: { select: { estado: true } } } } },
  });
  if (pendientes.length === 0) return { respuestas: 0 };
  const porDeudor = new Map<string, typeof pendientes>();
  for (const r of pendientes) porDeudor.set(r.deudorId, [...(porDeudor.get(r.deudorId) ?? []), r]);

  const admins = new Map<string, string[]>();
  for (const [deudorId, lista] of Array.from(porDeudor.entries())) {
    const ownerId = lista[0].ownerId;
    if (!admins.has(ownerId)) {
      const usuarios = await prisma.user.findMany({
        where: { rol: "ADMIN", OR: [{ id: ownerId }, { workspaceOwnerId: ownerId }] },
        select: { id: true },
      });
      admins.set(ownerId, usuarios.map((u) => u.id));
    }
    const ultimo = lista[lista.length - 1];
    const pausada = ultimo.deudor.cobranza?.estado === "PAUSADA";
    const extracto = ultimo.texto.length > 90 ? `${ultimo.texto.slice(0, 90)}…` : ultimo.texto;
    await enviar(admins.get(ownerId) ?? [], {
      tipo: "RESPUESTA_DEUDOR",
      clave: `respuesta:${ultimo.id}`,
      title: `${ultimo.deudor.nombre} respondió`,
      body: `«${extracto}»${lista.length > 1 ? ` (+${lista.length - 1})` : ""}${pausada ? " · Cobranza en pausa" : ""}`,
      url: rutas.deudor(deudorId),
    }).catch(() => null);
    await prisma.respuestaDeudor.updateMany({ where: { id: { in: lista.map((r) => r.id) } }, data: { notificadaEn: new Date() } });
  }
  return { respuestas: pendientes.length };
}
