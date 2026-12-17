import { differenceInCalendarDays, format, startOfDay } from "date-fns";
import { es } from "date-fns/locale";
import { z } from "zod";
import { anclarFechaCliente } from "@/lib/fechas";
import { formatMoneda } from "@/lib/utils";
import { telefonoDeJid } from "./telefono";

/**
 * Cobranza insistente: mensajes firmes y recurrentes a un deudor, con el
 * intervalo, el nivel y el final que elige el dueño. Todo lo de aquí es puro
 * (sin BD) para poder probarlo; el worker y la API lo usan.
 */

export const NIVELES = [
  { nivel: 1, nombre: "Firme" },
  { nivel: 2, nombre: "Urgente" },
  { nivel: 3, nombre: "Requerimiento formal" },
] as const;

export const DIAS_POSIBLES = [1, 2, 3, 5, 7] as const;
/** Intervalos cortos: el worker revisa cada minuto; siguen el horario y el cupo de envío de la cuenta. */
export const MINUTOS_POSIBLES = [15, 30, 60, 120, 240] as const;

/** "cada 30 minutos" / "cada 2 horas" / "cada 3 días" / "diario". */
export function etiquetaIntervalo(c: { cadaDias: number; cadaMinutos?: number | null }): string {
  if (c.cadaMinutos) {
    if (c.cadaMinutos % 60 === 0) {
      const h = c.cadaMinutos / 60;
      return h === 1 ? "cada hora" : `cada ${h} horas`;
    }
    return `cada ${c.cadaMinutos} minutos`;
  }
  return c.cadaDias === 1 ? "diario" : `cada ${c.cadaDias} días`;
}

export const esquemaCobranza = z
  .object({
    cadaDias: z.number().int().refine((d) => (DIAS_POSIBLES as readonly number[]).includes(d), "Intervalo no válido"),
    cadaMinutos: z
      .number()
      .int()
      .refine((m) => (MINUTOS_POSIBLES as readonly number[]).includes(m), "Intervalo no válido")
      .nullable()
      .optional(),
    nivelInicial: z.number().int().min(1).max(3),
    escalarCada: z.number().int().min(1).max(10).nullable(),
    /** "fecha" | "mensajes" | "manual" */
    fin: z.enum(["fecha", "mensajes", "manual"]),
    terminaEn: z.coerce.date().nullable().optional(),
    maxMensajes: z.number().int().min(1).max(60).nullable().optional(),
    pausarAlResponder: z.boolean(),
  })
  .refine((c) => c.fin !== "fecha" || !!c.terminaEn, { message: "Elige la fecha en que se detiene", path: ["terminaEn"] })
  .refine((c) => c.fin !== "mensajes" || !!c.maxMensajes, { message: "Elige cuántos mensajes", path: ["maxMensajes"] })
  .transform((c) => ({
    cadaDias: c.cadaDias,
    cadaMinutos: c.cadaMinutos ?? null,
    nivelInicial: c.nivelInicial,
    escalarCada: c.nivelInicial < 3 ? c.escalarCada : null,
    terminaEn: c.fin === "fecha" ? c.terminaEn ?? null : null,
    maxMensajes: c.fin === "mensajes" ? c.maxMensajes ?? null : null,
    pausarAlResponder: c.pausarAlResponder,
  }));

export type ConfigCobranza = z.output<typeof esquemaCobranza>;

type EstadoParaPlan = {
  estado: "ACTIVA" | "PAUSADA" | "TERMINADA";
  cadaDias: number;
  cadaMinutos?: number | null;
  nivelInicial: number;
  escalarCada: number | null;
  terminaEn: Date | null;
  maxMensajes: number | null;
  enviados: number;
  ultimoEnvio: Date | null;
};

/** Nivel del siguiente mensaje: el inicial, más uno cada `escalarCada` enviados (tope 3). */
export function nivelSiguiente(c: Pick<EstadoParaPlan, "nivelInicial" | "escalarCada" | "enviados">): number {
  const extra = c.escalarCada ? Math.floor(c.enviados / c.escalarCada) : 0;
  return Math.min(3, c.nivelInicial + extra);
}

export type DecisionCobranza = { accion: "enviar"; nivel: number } | { accion: "esperar" } | { accion: "terminar"; motivo: string };

/** Qué toca hoy con una cobranza. */
export function decidirCobranza(c: EstadoParaPlan, saldo: number, hoy: Date): DecisionCobranza {
  if (saldo <= 0.009) return { accion: "terminar", motivo: "La deuda quedó liquidada" };
  if (c.maxMensajes && c.enviados >= c.maxMensajes) return { accion: "terminar", motivo: `Se enviaron los ${c.maxMensajes} mensajes programados` };
  if (c.terminaEn && startOfDay(hoy) > startOfDay(anclarFechaCliente(c.terminaEn))) {
    return { accion: "terminar", motivo: "Llegó la fecha de fin" };
  }
  if (c.estado !== "ACTIVA") return { accion: "esperar" };
  if (c.ultimoEnvio) {
    const falta = c.cadaMinutos
      ? hoy.getTime() - c.ultimoEnvio.getTime() < c.cadaMinutos * 60_000
      : differenceInCalendarDays(hoy, c.ultimoEnvio) < c.cadaDias;
    if (falta) return { accion: "esperar" };
  }
  return { accion: "enviar", nivel: nivelSiguiente(c) };
}

/** Fecha aproximada del siguiente mensaje (para mostrarla), o null si no hay. */
export function proximoEnvio(c: EstadoParaPlan, hoy: Date): Date | null {
  if (c.estado !== "ACTIVA") return null;
  if (c.cadaMinutos) {
    if (!c.ultimoEnvio) return hoy;
    const t = new Date(c.ultimoEnvio.getTime() + c.cadaMinutos * 60_000);
    return t < hoy ? hoy : t;
  }
  if (!c.ultimoEnvio) return startOfDay(hoy);
  const d = startOfDay(c.ultimoEnvio);
  d.setDate(d.getDate() + c.cadaDias);
  return d < startOfDay(hoy) ? startOfDay(hoy) : d;
}

/** Un mensaje por envío: el número de envío va en la clave, así nunca sale dos veces. */
export function claveCobranza(cobranzaId: string, numero: number): string {
  return `cobranza:${cobranzaId}:${numero}`;
}

const fechaLarga = (d: Date) => format(anclarFechaCliente(d), "d 'de' MMMM", { locale: es });

/** Texto de cada nivel (los elegidos por el dueño: 1B, 2A y 3B). */
export function textoCobranza(opts: {
  nivel: number;
  nombre: string;
  saldo: number;
  ultimoAbono: Date | null;
  /** Desde cuándo debe, si nunca ha abonado (alta del deudor). */
  deudaDesde: Date;
  hoy: Date;
}): string {
  const nombre = `*${opts.nombre.trim()}*`;
  const saldo = `*${formatMoneda(opts.saldo)}*`;
  if (opts.nivel <= 1) {
    const ultimo = opts.ultimoAbono
      ? `Tu último abono fue el *${fechaLarga(opts.ultimoAbono)}*.`
      : `No hemos recibido abonos desde el *${fechaLarga(opts.deudaDesde)}*.`;
    return `${nombre}, te recordamos tu adeudo de ${saldo}.\n${ultimo} Te pedimos ponerte al corriente esta semana.`;
  }
  if (opts.nivel === 2) {
    const desde = opts.ultimoAbono ?? opts.deudaDesde;
    const dias = Math.max(1, differenceInCalendarDays(startOfDay(opts.hoy), anclarFechaCliente(desde)));
    return `${nombre}, tu adeudo de ${saldo} lleva *${dias} día${dias === 1 ? "" : "s"}* sin abonos.\nEs necesario que pagues o nos digas hoy mismo cuándo lo harás.`;
  }
  return `${nombre}, tu saldo de ${saldo} sigue sin pagarse a pesar de nuestros recordatorios.\nNecesitamos resolverlo ya: responde para acordar cómo vas a pagar.`;
}

/** Texto legible de un mensaje entrante de WhatsApp (o qué tipo de archivo es). */
export function textoEntrante(m: Record<string, unknown> | null | undefined): string | null {
  if (!m) return null;
  const msg = m as {
    conversation?: string;
    extendedTextMessage?: { text?: string };
    imageMessage?: { caption?: string };
    videoMessage?: { caption?: string };
    documentMessage?: { caption?: string; fileName?: string };
    audioMessage?: unknown;
    stickerMessage?: unknown;
    locationMessage?: unknown;
    contactMessage?: unknown;
    ephemeralMessage?: { message?: Record<string, unknown> };
    viewOnceMessage?: { message?: Record<string, unknown> };
    viewOnceMessageV2?: { message?: Record<string, unknown> };
    editedMessage?: { message?: Record<string, unknown> };
    protocolMessage?: unknown;
    reactionMessage?: unknown;
  };
  const interno = msg.ephemeralMessage?.message ?? msg.viewOnceMessage?.message ?? msg.viewOnceMessageV2?.message;
  if (interno) return textoEntrante(interno);
  if (msg.protocolMessage || msg.reactionMessage || msg.editedMessage) return null;
  const texto = msg.conversation ?? msg.extendedTextMessage?.text;
  if (texto?.trim()) return texto.trim();
  if (msg.imageMessage) return msg.imageMessage.caption?.trim() || "📷 Foto";
  if (msg.videoMessage) return msg.videoMessage.caption?.trim() || "🎥 Video";
  if (msg.documentMessage) return msg.documentMessage.caption?.trim() || `📄 ${msg.documentMessage.fileName ?? "Documento"}`;
  if (msg.audioMessage) return "🎤 Nota de voz";
  if (msg.stickerMessage) return "Sticker";
  if (msg.locationMessage) return "📍 Ubicación";
  if (msg.contactMessage) return "👤 Contacto";
  return null;
}

/** Teléfono del remitente: con LID, WhatsApp manda el número real en `remoteJidAlt`. Grupos y canales no cuentan. */
export function telefonoRemitente(key: { remoteJid?: string | null; remoteJidAlt?: string | null }): string | null {
  const jid = key.remoteJid ?? "";
  if (!jid || jid.endsWith("@g.us") || jid.endsWith("@broadcast") || jid.endsWith("@newsletter")) return null;
  const real = [key.remoteJidAlt, jid].find((j) => j?.endsWith("@s.whatsapp.net"));
  return telefonoDeJid(real ?? null);
}
