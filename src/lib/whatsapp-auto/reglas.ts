import type { Prisma, TipoMensajeWhatsApp } from "@prisma/client";

/**
 * Reglas de envío del WhatsApp automático (docs/whatsapp.md, sección 5).
 * Funciones puras: el worker las aplica y las pruebas las cubren sin BD.
 */

/**
 * Tope diario por número, por defecto (cada cuenta puede tener el suyo: ver
 * ajustes-envio.ts). Los recibos cuentan pero nunca se bloquean.
 */
export const CUPO_DIARIO = 200;

/**
 * Filtro de los envíos que gastan cupo. Las felicitaciones van aparte: ni las
 * frena el tope ni le quitan lugar a los recordatorios del día.
 */
export const GASTA_CUPO = { tipo: { not: "FELICITACION" } } as const;

/** Menor = sale primero. */
export const PRIORIDAD: Record<TipoMensajeWhatsApp, number> = {
  CONFIRMACION_BAJA: 0,
  PRUEBA: 0,
  RECIBO: 0,
  POR_VENCER: 1,
  VENCIDA: 1,
  DEUDOR: 2,
  COBRANZA: 2,
  PRESENTACION: 3,
  FELICITACION: 3,
};

/**
 * Recibos, respuesta a quien pidió la baja y pruebas del monitor: salen a
 * cualquier hora y aunque se pase del cupo.
 */
export function esTransaccional(tipo: TipoMensajeWhatsApp): boolean {
  return tipo === "RECIBO" || tipo === "CONFIRMACION_BAJA" || tipo === "PRUEBA";
}

/**
 * Ventana para recordatorios, deudores y presentación, por defecto
 * 9:00–22:00 (hora local del worker: America/Mexico_City). Cada cuenta puede
 * tener la suya (ajustes-envio.ts).
 */
export const HORA_INICIO = 9;
export const HORA_FIN = 22;

export function enHorario(ahora: Date, inicio = HORA_INICIO, fin = HORA_FIN): boolean {
  const h = ahora.getHours();
  return h >= inicio && h < fin;
}

/** Siguiente momento en que abre la ventana (para reprogramar lo que no cupo). */
export function siguienteApertura(ahora: Date, inicio = HORA_INICIO, fin = HORA_FIN): Date {
  const d = new Date(ahora);
  if (ahora.getHours() >= fin) d.setDate(d.getDate() + 1);
  d.setHours(inicio, 0, 0, 0);
  return d;
}

/**
 * Un cobro de varias cuotas (la Ruta manda una operación por cuota) o una
 * sincronización traen varios recibos del mismo cliente en segundos: se
 * esperan estos segundos para mandarlos en un solo mensaje. Corto a
 * propósito: el recibo debe llegar mientras el cobrador sigue ahí.
 */
export const VENTANA_AGRUPACION_RECIBOS_MS = 5_000;

/**
 * Lo que se hizo sin señal sube operación por operación al sincronizar, y
 * con red lenta entre una y otra pasan más de 5 s: esos recibos esperan
 * esto para salir juntos, en un solo mensaje, igual que con señal.
 */
export const VENTANA_SINCRONIZACION_MS = 30_000;
/** Una operación capturada hace más que esto llegó por la cola offline. */
export const CAPTURA_TARDIA_MS = 60_000;

/**
 * Cuándo pueden salir los recibos de cada teléfono: hasta que pase la
 * ventana del ÚLTIMO recibo pendiente (incluidos los que aún esperan su
 * `programadoPara`). Así un recibo que llega después reinicia la espera de
 * todos y salen en un solo mensaje.
 */
export function recibosListosEn(
  pendientes: { telefono: string; creadoEn: Date; programadoPara: Date }[],
  ventanaMs: number = VENTANA_AGRUPACION_RECIBOS_MS
): Map<string, number> {
  const listo = new Map<string, number>();
  for (const r of pendientes) {
    const t = Math.max(r.creadoEn.getTime() + ventanaMs, r.programadoPara.getTime());
    listo.set(r.telefono, Math.max(listo.get(r.telefono) ?? 0, t));
  }
  return listo;
}

/** Ritmo de la campaña de felicitaciones: una cada 10 segundos. */
export const FELICITACION_CADA_MS = 10_000;

/**
 * Días en que un número cuenta como recién vinculado. El 24-dic-2026 WhatsApp
 * desvinculó una cuenta a los 4 minutos de vincularla, tras 12 felicitaciones
 * a una cada 10 s: en estos días van más espaciadas.
 */
export const DIAS_NUMERO_NUEVO = 7;

/** Ritmo promedio en un número recién vinculado: una cada 30 segundos. */
export const FELICITACION_NUMERO_NUEVO_CADA_MS = 30_000;

/** El worker revisa la cola cada 5 s: en promedio esto se suma a cada pausa. */
const ESPERA_DE_REVISION_MS = 2_500;

/** `vinculadaEn` null = no hay registro de la vinculación: es un número antiguo. */
export function esNumeroNuevo(vinculadaEn: Date | null, ahora: Date): boolean {
  return vinculadaEn !== null && ahora.getTime() - vinculadaEn.getTime() < DIAS_NUMERO_NUEVO * 24 * 60 * 60_000;
}

/** Pausa tras una felicitación: fija, o con ±20 % al azar si el número es nuevo. */
export function espaciadoFelicitacionMs(
  vinculadaEn: Date | null,
  ahora: Date,
  azar: () => number = Math.random
): number {
  if (!esNumeroNuevo(vinculadaEn, ahora)) return FELICITACION_CADA_MS;
  return Math.round((FELICITACION_NUMERO_NUEVO_CADA_MS - ESPERA_DE_REVISION_MS) * (0.8 + azar() * 0.4));
}

/** Pausa aleatoria entre un mensaje y el siguiente del mismo número, en ms. */
export function espaciadoMs(tipo: TipoMensajeWhatsApp, azar: () => number = Math.random): number {
  const [min, max] =
    tipo === "PRESENTACION"
      ? [4 * 60_000, 10 * 60_000]
      : tipo === "FELICITACION"
        ? [FELICITACION_CADA_MS, FELICITACION_CADA_MS]
        : esTransaccional(tipo)
          ? [10_000, 30_000]
          : [30_000, 3 * 60_000];
  return Math.round(min + azar() * (max - min));
}

/* ── Campaña de presentación ─────────────────────────────────────────── */

/** Días con envíos de la campaña tras los cuales sube la rampa. */
export const DIAS_RAMPA_INICIAL = 3;

export function cupoPresentacion(diasConEnvio: number): number {
  return diasConEnvio < DIAS_RAMPA_INICIAL ? 20 : 30;
}

/* ── Pausas ──────────────────────────────────────────────────────────── */

/**
 * Recibos y comprobantes siguen siendo válidos aunque salgan tarde (worker
 * caído, número desconectado o pausado): se mandan al reanudar. Solo pasado
 * este tiempo se cancelan para mandarlos a mano.
 */
export const RECIBO_VIGENCIA_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * WhatsApp confirma cada mensaje en segundos, pero tras un corte de conexión
 * el acuse puede llegar minutos después (pasó: 3 min era poco y se reenvió un
 * recordatorio que sí había llegado). Uno "enviado" que pasó este tiempo sin
 * acuse se aparta para revisarlo; si el acuse llega después, vuelve solo a
 * "Enviado" (sesion.ts).
 */
export const SIN_ACUSE_MS = 15 * 60 * 1000;

/** Motivo con el que se apartan los que no tuvieron acuse (se reconoce al llegar tarde). */
/** "Por revisar" que el administrador dio por enviado sin reenviar: sigue pudiendo reenviarse. */
export const MOTIVO_SIN_CONFIRMACION = "Marcado como enviado sin confirmación de WhatsApp";

export const MOTIVO_SIN_ACUSE = "WhatsApp no confirmó la recepción: revisa el chat antes de reenviar";

/** Recibo que el worker no manda solo (ver primer-recibo.ts). La pantalla del cobro lo reconoce por este texto. */
export const MOTIVO_PRIMER_RECIBO = "Primer mensaje a este cliente: mándalo a mano";

/** Un ENVIANDO más viejo que esto significa que el worker murió a medio envío. */
export const ENVIANDO_ABANDONADO_MS = 5 * 60 * 1000;

/** Sin latido del worker por más que esto se considera caído (monitor, push y aviso de la app). */
export const LATIDO_MAX_MS = 2 * 60 * 1000;

/**
 * Tras horas sin mandar nada, la conexión con WhatsApp puede quedar "medio
 * muerta": el worker la ve abierta y el primer mensaje sale de nuestro lado,
 * pero WhatsApp nunca lo recibe (pasó el 5 y el 8 de noviembre: primer envío
 * tras 22 h y 12.5 h, sin un solo acuse; el siguiente sí llegó). Si hay algo
 * que mandar y la conexión lleva esto sin uso, primero se reconecta.
 */
export const INACTIVIDAD_PARA_CALENTAR_MS = 60 * 60 * 1000;

/** Recién abierta la conexión se espera esto antes de mandar: WhatsApp aún entrega lo pendiente. */
export const ASENTAR_CONEXION_MS = 10_000;

/**
 * Qué hacer antes de mandar un mensaje: mandarlo, esperar a que la conexión
 * recién abierta se asiente, o reconectar primero porque lleva mucho sin uso.
 * `ultimoUso`: último envío, o cuando arrancó o se calentó la conexión.
 */
export function antesDeEnviar(
  ahora: number,
  abiertaDesde: number | null,
  ultimoUso: number
): "listo" | "asentando" | "calentar" {
  if (abiertaDesde !== null && ahora - abiertaDesde < ASENTAR_CONEXION_MS) return "asentando";
  if (ahora - ultimoUso > INACTIVIDAD_PARA_CALENTAR_MS) return "calentar";
  return "listo";
}

/** Final del motivo con el que el worker marca FALLIDO a un número sin cuenta de WhatsApp. */
export const MOTIVO_SIN_WHATSAPP = "no tiene WhatsApp";

/**
 * Mensajes que muestra y cuenta el monitor: todos menos los fallidos porque
 * el número no tiene WhatsApp (dato del cliente, no una falla del envío). Las
 * pruebas sí se ven: el administrador busca ahí su resultado. `motivo: null`
 * va explícito porque en SQL negar un LIKE sobre null descarta el renglón.
 */
export const VISIBLE_EN_MONITOR = {
  OR: [
    { estado: { not: "FALLIDO" } },
    { tipo: "PRUEBA" },
    { motivo: null },
    { motivo: { not: { endsWith: MOTIVO_SIN_WHATSAPP } } },
  ],
} satisfies Prisma.MensajeWhatsAppWhereInput;
