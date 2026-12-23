import { differenceInCalendarDays, format, startOfDay } from "date-fns";
import { es } from "date-fns/locale";
import type { TipoContrata } from "@prisma/client";
import { formatMoneda } from "@/lib/utils";
import { anclarFechaCliente } from "@/lib/fechas";
import { primerNombre } from "@/lib/whatsapp-auto/textos";

/**
 * Todos los mensajes de WhatsApp que la app le manda al cliente, en un solo
 * lugar.
 *
 * Antes vivían repartidos en seis componentes, cada uno con su propio
 * formato: unos abrían con el nombre del negocio y otros lo firmaban al
 * final, los emojis cambiaban de un mensaje a otro, y el mismo dato ("cuota
 * 7 de 10") se escribía de tres maneras. Para el cliente que recibe varios
 * a lo largo de una contrata, eso no se lee como una empresa — se lee como
 * mensajes sueltos de alguien distinto cada vez.
 *
 * Reglas que sigue todo mensaje de aquí:
 *
 *  1. La marca abre y cierra SIEMPRE. Es lo único que el cliente ve de la
 *     empresa, así que es donde se construye el reconocimiento.
 *  2. Un emoji por línea, como columna: en la pantalla angosta de WhatsApp
 *     hace que el mensaje se recorra como una tabla y no como un párrafo.
 *  3. El recibo confirma, no regaña. El atraso solo aparece en el
 *     recordatorio, que es donde el cliente puede hacer algo al respecto.
 *  4. Las listas largas se resumen: las primeras, el hueco explícito, y la
 *     última. Un plan de 52 semanas no se manda completo.
 *
 * Son funciones puras (texto entra, texto sale) a propósito: así se pueden
 * probar sin navegador — ver mensajes-whatsapp.test.ts.
 */

const TIPO_LABEL: Record<TipoContrata, string> = {
  SEMANAL: "Semanal",
  QUINCENAL: "Quincenal",
  MENSUAL: "Mensual",
};

const LINEA = "━━━━━━━━━━━━━━━";

/** La marca va en MAYÚSCULAS: es el único elemento que se repite en todos
 *  los mensajes, y así destaca sobre el resto del texto. */
function marca(nombreApp: string) {
  return nombreApp.toUpperCase();
}

function fechaLarga(d: Date) {
  return format(d, "d 'de' MMMM 'de' yyyy", { locale: es });
}

function fechaCorta(d: Date) {
  return format(d, "d MMM yyyy", { locale: es });
}

/**
 * El armazón común: encabezado con la marca, el título del documento, el
 * cuerpo, y la firma. Ningún mensaje se construye sin pasar por aquí.
 */
function envolver(opts: {
  nombreApp: string;
  icono: string;
  titulo: string;
  cuerpo: string[];
  cierre?: string[];
}) {
  const m = marca(opts.nombreApp);
  return [
    `🧾 *${m}*`,
    LINEA,
    `${opts.icono} *${opts.titulo.toUpperCase()}*`,
    ``,
    ...opts.cuerpo,
    LINEA,
    ...(opts.cierre ?? []),
    `_Enviado por_ *${m}*`,
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

/** "Te atendió: X" — solo si se sabe quién. */
function atendio(hechoPor?: string | null) {
  return hechoPor ? [`🧑‍💼 Te atendió: ${hechoPor}`] : [];
}

/* ── Recibo de pago ─────────────────────────────────────────────────────── */

export type CobroContrata = {
  /** Para juntar en un bloque dos cobros de la MISMA contrata (recibo automático). */
  contrataId?: string;
  /**
   * Opcional porque Ruta cobra cuotas sueltas y no arrastra el tipo de cada
   * contrata. Sin él simplemente no se pone encabezado de grupo — mejor eso
   * que un rótulo inventado en un documento que ve el cliente.
   */
  tipo?: TipoContrata;
  numCuotas: number;
  /** Capital prestado — el "de cuánto es la contrata". */
  montoContrata?: number;
  /** Lo que queda por pagar tras este cobro. */
  saldoTrasCobro?: number;
  cuotas: {
    numeroCuota: number;
    monto: number;
    /**
     * El pago NO alcanzó a cubrir la cuota. Sin esto, un abono parcial se
     * imprimía con el mismo ✅ que un pago completo y el cliente entendía
     * que su cuota ya estaba cubierta — el problema que este campo arregla.
     */
    parcial?: boolean;
    /** Lo que le sigue faltando a esa cuota. Solo tiene sentido con `parcial`. */
    faltante?: number;
  }[];
  subtotal: number;
  /**
   * Cuotas ya vencidas que siguen sin pagar o a medias (sin contar las de este
   * cobro). "Cuota 7 de 20" sola hacía creer al cliente que iba al corriente.
   */
  pendientes?: { numeroCuota: number; falta: number }[];
  /** A nombre de quién está la contrata cuando no es del propio cliente. */
  beneficiario?: string | null;
};

/** Cuotas vencidas antes de hoy que no están cubiertas (con lo que les falta), excepto `excluir`. */
export function cuotasPendientesAtrasadas(
  pagos: { numeroCuota: number; montoAbonado: number; pagado?: boolean; fechaProgramada?: Date | string }[],
  abono: number,
  excluir: number[],
  hoy: Date = new Date()
): { numeroCuota: number; falta: number }[] {
  const base = startOfDay(hoy);
  return pagos
    .filter(
      (p) =>
        !p.pagado &&
        p.fechaProgramada !== undefined &&
        !excluir.includes(p.numeroCuota) &&
        abono - p.montoAbonado > 0.009 &&
        anclarFechaCliente(p.fechaProgramada) < base
    )
    .map((p) => ({ numeroCuota: p.numeroCuota, falta: Math.round((abono - p.montoAbonado) * 100) / 100 }))
    .sort((a, b) => a.numeroCuota - b.numeroCuota);
}

export function mensajeCobro(opts: {
  nombreApp: string;
  clienteNombre: string;
  total: number;
  contratas: CobroContrata[];
  fecha?: Date;
  hechoPor?: string | null;
}): string {
  const fecha = opts.fecha ?? new Date();
  const detalle: string[] = [];

  for (const c of opts.contratas) {
    const contexto = [
      c.montoContrata !== undefined ? `préstamo de ${formatMoneda(c.montoContrata)}` : "",
      c.beneficiario ? `de ${c.beneficiario}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const conEncabezado = Boolean(c.tipo) || Boolean(contexto);
    if (c.tipo) {
      detalle.push(`🔹 *${TIPO_LABEL[c.tipo]}*${contexto ? ` · ${contexto}` : ""}`);
    } else if (contexto) {
      detalle.push(`🔹 ${contexto}`);
    }
    // La sangría solo tiene sentido colgando de un encabezado de grupo. Sin
    // él (Ruta, que no arrastra el tipo de contrata) las cuotas quedaban
    // indentadas bajo nada, como si faltara una línea.
    const sangria = conEncabezado ? "     " : "";
    for (const q of c.cuotas) {
      // 🟡 y la palabra "abono" para lo parcial; ✅ solo cuando la cuota
      // de verdad quedó cubierta. Mismo código visual que las "cuotas
      // incompletas" del estado de cuenta y del detalle de contrata, para
      // que el cliente lo lea igual en los tres documentos.
      if (q.parcial) {
        detalle.push(
          `${sangria}🟡 Cuota ${q.numeroCuota} de ${c.numCuotas} — abono de ${formatMoneda(q.monto)}` +
            (q.faltante !== undefined
              ? `, le falta *${formatMoneda(q.faltante)}*`
              : ` _(cuota incompleta)_`)
        );
      } else {
        detalle.push(
          `${sangria}✅ Cuota ${q.numeroCuota} de ${c.numCuotas} — ${formatMoneda(q.monto)}`
        );
      }
    }
    if (c.pendientes && c.pendientes.length > 0) {
      // Pendientes e incompletas juntas; el monto es lo que de verdad falta.
      const varias = c.pendientes.length > 1;
      const falta = Math.round(c.pendientes.reduce((s, p) => s + p.falta, 0) * 100) / 100;
      detalle.push(
        `${sangria}⚠️ ${varias ? "Atrasadas: cuotas" : "Atrasada: cuota"} ${c.pendientes.map((p) => p.numeroCuota).join(", ")} (${formatMoneda(falta)})`
      );
    }
    if (c.saldoTrasCobro !== undefined) {
      detalle.push(
        c.saldoTrasCobro > 0
          ? `${sangria}💠 Te resta por pagar: *${formatMoneda(c.saldoTrasCobro)}*`
          : `${sangria}🎉 *¡Contrata liquidada!*`
      );
    }
    detalle.push(``);
  }

  // Con varias contratas cada bloque trae su propio "te resta"; además se
  // suma, para que el cliente vea de un vistazo cuánto debe en total de ellas.
  const conSaldo = opts.contratas.filter((c) => c.saldoTrasCobro !== undefined);
  if (opts.contratas.length > 1 && conSaldo.length === opts.contratas.length) {
    const saldoTotal = Math.round(conSaldo.reduce((s, c) => s + (c.saldoTrasCobro ?? 0), 0) * 100) / 100;
    if (saldoTotal > 0) {
      detalle.push(`💠 *Saldo total de estas ${opts.contratas.length} contratas: ${formatMoneda(saldoTotal)}*`, ``);
    }
  }

  // Si alguna cuota quedó a medias, se dice con todas sus letras. El
  // renglón 🟡 ya lo indica, pero este documento es el comprobante del
  // cliente: vale más una línea de más que un reclamo después por creer
  // que una cuota estaba saldada.
  const hayParciales = opts.contratas.some((c) => c.cuotas.some((q) => q.parcial));
  const nota = hayParciales
    ? [
        `🟡 _Las cuotas marcadas en amarillo recibieron un abono parcial:_`,
        `_se registró tu pago, pero esa cuota todavía no queda cubierta._`,
        ``,
      ]
    : [];

  return envolver({
    nombreApp: opts.nombreApp,
    // El ✅ del encabezado también comunica "quedó saldado". En un recibo
    // donde alguna cuota quedó a medias se cambia por el mismo 🟡 de los
    // renglones parciales: era justo la señal que hacía leer el documento
    // como un pago completo.
    icono: hayParciales ? "🟡" : "✅",
    titulo: hayParciales ? "Recibo de abono" : "Recibo de pago",
    cuerpo: [
      `👤 *${opts.clienteNombre}*`,
      `📅 ${fechaLarga(fecha)}`,
      ...atendio(opts.hechoPor),
      ``,
      `💵 *TOTAL ${hayParciales ? "RECIBIDO" : "COBRADO"}: ${formatMoneda(opts.total)}*`,
      ``,
      LINEA,
      `📋 *DETALLE*`,
      ``,
      ...detalle,
      ...nota,
    ],
    cierre: [`🙏 *¡Gracias por tu pago!*`, `💾 Conserva este mensaje como comprobante.`, ``],
  });
}

/* ── Presentación a un cliente nuevo ───────────────────────────────────── */

/**
 * Mensaje que se ofrece al registrar un cliente: quién le escribe y para qué
 * usará este número. Se manda a mano y está para todos (con o sin WhatsApp
 * automático): es el primer contacto, el que hace que el cliente guarde el
 * número y reconozca los recibos que vendrán.
 */
export function mensajePresentacionCliente(opts: {
  nombreApp: string;
  clienteNombre: string;
  /** Primer nombre de quien registra (ya depurado: sin correos ni números). */
  remitente?: string | null;
}): string {
  const nombre = opts.clienteNombre.trim().split(/\s+/)[0] ?? "";
  const saludo = nombre ? `Hola ${nombre.charAt(0).toUpperCase()}${nombre.slice(1).toLowerCase()} 👋` : "Hola 👋";
  return envolver({
    nombreApp: opts.nombreApp,
    icono: "👋",
    titulo: "Bienvenida",
    cuerpo: [
      saludo,
      ``,
      opts.remitente
        ? `Le escribe *${opts.remitente}* de *${opts.nombreApp}*. Ya forma parte de nuestros clientes.`
        : `Le escribimos de *${opts.nombreApp}*. Ya forma parte de nuestros clientes.`,
      ``,
      `📲 Por este número le enviaremos sus *comprobantes de pago*, el *detalle de sus préstamos* y *avisos* de sus próximos pagos.`,
      ``,
      `💾 Le recomendamos *guardar este número* en sus contactos para reconocer nuestros mensajes.`,
      ``,
    ],
    cierre: [`🙏 *¡Gracias por su confianza!*`, ``],
  });
}

/* ── Felicitación en fechas festivas ───────────────────────────────────── */

/**
 * La plantilla la puede editar el usuario; `{nombre}` y `{negocio}` se
 * sustituyen por cliente. La marca que abre y cierra no es editable.
 */
export function mensajeFelicitacion(opts: {
  nombreApp: string;
  clienteNombre: string;
  titulo: string;
  icono: string;
  plantilla: string;
}): string {
  // Con función y no con texto: un "$&" en el nombre del negocio se
  // interpretaría como patrón de reemplazo.
  const texto = opts.plantilla
    .trim()
    .replace(/\{nombre\}/gi, () => primerNombre(opts.clienteNombre))
    .replace(/\{negocio\}/gi, () => opts.nombreApp);
  return envolver({
    nombreApp: opts.nombreApp,
    icono: opts.icono,
    titulo: opts.titulo,
    cuerpo: [texto, ``],
  });
}

/* ── Comprobante de entrega ─────────────────────────────────────────────── */

/** Fechas que se listan al inicio antes de resumir (ver regla 4 arriba). */
const FECHAS_AL_INICIO = 3;

/**
 * Lo que se descuenta del monto de la contrata al entregarla: el cliente no
 * recibe el monto completo cuando con él se liquida su contrata anterior
 * (renovar / unificar) o se cobran cuotas de sus otras contratas.
 */
export type DescuentosEntrega = {
  /** Saldo de la(s) contrata(s) que esta sustituye. */
  liquidacionAnterior?: number;
  /** Cuántas contratas se liquidaron (2+ al unificar). */
  contratasAnteriores?: number;
  /** Cuotas cobradas de sus otras contratas (van detalladas en su propio recibo). */
  cobroOtras?: number;
};

/** Lo que el cliente recibe en mano; null si no hay nada que descontar. */
export function enManoDeEntrega(monto: number, d?: DescuentosEntrega | null): number | null {
  const descuento = (d?.liquidacionAnterior ?? 0) + (d?.cobroOtras ?? 0);
  if (descuento <= 0) return null;
  return Math.max(0, Math.round((monto - descuento) * 100) / 100);
}

export function mensajeEntrega(opts: {
  nombreApp: string;
  clienteNombre: string;
  tipo: TipoContrata;
  monto: number;
  abono: number;
  numCuotas: number;
  pagos: { numeroCuota: number; fecha: Date }[];
  fecha?: Date;
  hechoPor?: string | null;
  /** A nombre de quién está la contrata cuando no es del propio cliente. */
  beneficiario?: string | null;
  descuentos?: DescuentosEntrega | null;
}): string {
  const fecha = opts.fecha ?? new Date();
  const total = Math.round(opts.abono * opts.numCuotas * 100) / 100;

  // Sin descuentos (cliente sin otras contratas, entrega simple) el monto
  // de la contrata ES lo entregado. Con ellos se desglosa: decir "monto
  // entregado" por el total sería afirmar por escrito que recibió dinero
  // que en realidad se quedó cubriendo lo que ya debía.
  const enMano = enManoDeEntrega(opts.monto, opts.descuentos);
  const d = opts.descuentos;
  const varias = (d?.contratasAnteriores ?? 1) > 1;
  const montos =
    enMano === null
      ? [`💵 *MONTO ENTREGADO: ${formatMoneda(opts.monto)}*`]
      : [
          `💵 *MONTO DE LA CONTRATA: ${formatMoneda(opts.monto)}*`,
          ...(d?.liquidacionAnterior
            ? [
                `➖ Liquidación de ${varias ? `tus ${d.contratasAnteriores} contratas anteriores` : "tu contrata anterior"}: ${formatMoneda(d.liquidacionAnterior)}`,
              ]
            : []),
          ...(d?.cobroOtras ? [`➖ Cobro de tus otras contratas: ${formatMoneda(d.cobroOtras)}`] : []),
          `🤝 *RECIBES EN MANO: ${formatMoneda(enMano)}*`,
        ];
  const ordenados = [...opts.pagos].sort((a, b) => a.numeroCuota - b.numeroCuota);

  // Con 4 o menos caben todas: resumir escondería una sola fecha, que
  // confunde más de lo que ayuda.
  const resumir = ordenados.length > FECHAS_AL_INICIO + 1;
  const primeras = resumir ? ordenados.slice(0, FECHAS_AL_INICIO) : ordenados;
  const ocultas = resumir ? ordenados.slice(FECHAS_AL_INICIO, -1) : [];
  const ultima = resumir ? ordenados[ordenados.length - 1] : null;

  const calendario = primeras.map(
    (p, i) =>
      `📌 Pago ${p.numeroCuota} de ${opts.numCuotas} → *${fechaCorta(p.fecha)}*` +
      (i === 0 ? `  _(tu primer pago)_` : "")
  );

  if (ocultas.length > 0) {
    calendario.push(
      `        ⋯ *${ocultas.length} pago${ocultas.length === 1 ? "" : "s"} más*` +
        (ocultas.length === 1
          ? ` el ${fechaCorta(ocultas[0].fecha)}`
          : ` entre el ${fechaCorta(ocultas[0].fecha)} y el ${fechaCorta(ocultas[ocultas.length - 1].fecha)}`)
    );
  }
  if (ultima) {
    calendario.push(
      `🏁 Pago ${ultima.numeroCuota} de ${opts.numCuotas} → *${fechaCorta(ultima.fecha)}*  _(último — aquí queda liquidada)_`
    );
  }

  return envolver({
    nombreApp: opts.nombreApp,
    icono: "📦",
    titulo: "Comprobante de entrega",
    cuerpo: [
      `👤 *${opts.clienteNombre}*`,
      ...(opts.beneficiario ? [`👥 A nombre de: *${opts.beneficiario}*`] : []),
      `📅 Entregado el ${fechaLarga(fecha)}`,
      ...atendio(opts.hechoPor),
      ``,
      ...montos,
      ``,
      LINEA,
      `📊 *TU PLAN DE PAGOS*`,
      ``,
      `📋 Tipo: *${TIPO_LABEL[opts.tipo]}*`,
      `🔢 Número de pagos: *${opts.numCuotas}*`,
      `💰 Cada pago: *${formatMoneda(opts.abono)}*`,
      `🧮 Total a pagar: *${formatMoneda(total)}*`,
      ``,
      `📅 *CALENDARIO*`,
      ``,
      ...calendario,
      ``,
    ],
    cierre: [`🙏 *¡Gracias por tu confianza!*`, `💾 Guarda este mensaje para consultar tus fechas.`, ``],
  });
}

/* ── Recordatorio ───────────────────────────────────────────────────────── */

export type CuotaPendiente = {
  numeroCuota: number;
  numCuotas: number;
  pendiente: number;
  /** Positivo = vencida hace N días · 0 = hoy · negativo = vence en N días. */
  diasAtraso: number;
  /** A nombre de quién está la contrata cuando no es del propio cliente. */
  beneficiario?: string | null;
  /** Solo para agrupar; no se muestra. */
  contrataId?: string;
};

function frasePlazo(dias: number) {
  if (dias > 0) return `${dias} día${dias === 1 ? "" : "s"} de atraso`;
  if (dias === 0) return `vence hoy`;
  return `vence en ${-dias} día${-dias === 1 ? "" : "s"}`;
}

export type ContrataDelAviso = {
  abono: number;
  numCuotas: number;
  beneficiario: string | null;
  pagos: { numeroCuota: number; montoAbonado: number; pagado: boolean; fechaProgramada: Date | string }[];
};

/**
 * Un aviso automático es de UNA cuota (la que acaba de vencer o está por
 * vencer), pero el cliente puede deber otras anteriores de esa contrata: se
 * agregan al detalle y al total. Antes el mensaje decía "Cuota 8 — $351" a
 * quien debía de la 1 a la 8 (dic-2026).
 */
export function otrasCuotasAtrasadas(
  yaEnAviso: CuotaPendiente[],
  contratas: Map<string, ContrataDelAviso>,
  ahora: Date
): CuotaPendiente[] {
  const extra: CuotaPendiente[] = [];
  for (const [contrataId, c] of Array.from(contratas)) {
    const incluidas = yaEnAviso.filter((q) => q.contrataId === contrataId).map((q) => q.numeroCuota);
    for (const a of cuotasPendientesAtrasadas(c.pagos, c.abono, incluidas, ahora)) {
      const p = c.pagos.find((x) => x.numeroCuota === a.numeroCuota)!;
      extra.push({
        numeroCuota: a.numeroCuota,
        numCuotas: c.numCuotas,
        pendiente: a.falta,
        diasAtraso: differenceInCalendarDays(startOfDay(ahora), anclarFechaCliente(p.fechaProgramada)),
        beneficiario: c.beneficiario,
        contrataId,
      });
    }
  }
  return extra;
}

/** Más de esto en un recordatorio se resume en "… y N más" (el total sí las incluye todas). */
const MAX_CUOTAS_DETALLE = 8;

export function mensajeRecordatorio(opts: {
  nombreApp: string;
  clienteNombre: string;
  total: number;
  diasAtrasoMax: number;
  cuotas?: CuotaPendiente[];
}): string {
  const d = opts.diasAtrasoMax;
  const vencidas = (opts.cuotas ?? []).filter((q) => q.diasAtraso > 0).length;
  const encabezado =
    vencidas > 1
      ? `⚠️ Tienes *${vencidas} pagos vencidos*; el más antiguo, hace *${d} día${d === 1 ? "" : "s"}*`
      : d > 0
      ? `⚠️ Tienes un pago vencido hace *${d} día${d === 1 ? "" : "s"}*`
      : d === 0
        ? `📆 Hoy vence tu pago`
        : `🔔 Tu próximo pago vence en *${-d} día${-d === 1 ? "" : "s"}*`;

  const detalle =
    opts.cuotas && opts.cuotas.length > 0
      ? [
          `📋 *DETALLE*`,
          ``,
          ...opts.cuotas.slice(0, MAX_CUOTAS_DETALLE).map(
            (q) =>
              `🔸 Cuota ${q.numeroCuota} de ${q.numCuotas}${q.beneficiario ? ` (${q.beneficiario})` : ""} — ${formatMoneda(q.pendiente)}  _(${frasePlazo(q.diasAtraso)})_`
          ),
          ...(opts.cuotas.length > MAX_CUOTAS_DETALLE
            ? [`🔸 … y ${opts.cuotas.length - MAX_CUOTAS_DETALLE} cuota${opts.cuotas.length - MAX_CUOTAS_DETALLE === 1 ? "" : "s"} más (incluidas en el total)`]
            : []),
          ``,
        ]
      : [];

  return envolver({
    nombreApp: opts.nombreApp,
    icono: "🔔",
    titulo: "Recordatorio de pago",
    cuerpo: [
      `👋 Hola *${opts.clienteNombre}*`,
      ``,
      encabezado,
      `💵 *TOTAL A PAGAR: ${formatMoneda(opts.total)}*`,
      ``,
      ...(detalle.length > 0 ? [LINEA, ...detalle] : []),
    ],
    cierre: [
      `💬 Si ya realizaste este pago, ignora este mensaje.`,
      `🙏 ¡Gracias por tu preferencia!`,
      ``,
    ],
  });
}

/* ── Estado de cuenta del cliente ───────────────────────────────────────── */

export type ContrataEstado = {
  tipo: TipoContrata;
  montoContrata: number;
  cuotasPagadas: number;
  numCuotas: number;
  saldo: number;
  atrasada: boolean;
  /**
   * Qué números de cuota exactos están atrasados o con abono parcial —
   * no solo que la contrata "está atrasada" en general. Un cliente con 3
   * cuotas sueltas atrasadas de hace meses necesita saber CUÁLES para
   * poder ponerse al corriente; "atrasada" a secas lo obliga a llamar
   * para preguntar, que es justo lo que este mensaje debería evitarle.
   */
  atrasadas?: { numeroCuota: number }[];
  incompletas?: { numeroCuota: number; montoAbonado: number; faltante: number }[];
};

export function mensajeEstadoCuenta(opts: {
  nombreApp: string;
  clienteNombre: string;
  capitalPrestado: number;
  totalAbonado: number;
  saldoPendiente: number;
  contratas: ContrataEstado[];
  fecha?: Date;
}): string {
  const fecha = opts.fecha ?? new Date();
  // Se deriva en vez de recibirse: así siempre cierra con las otras dos.
  const totalAPagar = Math.round((opts.totalAbonado + opts.saldoPendiente) * 100) / 100;

  const detalle =
    opts.contratas.length === 0
      ? [`✨ No tienes contratas activas en este momento.`, ``]
      : opts.contratas.flatMap((c) => [
          `🔹 *${TIPO_LABEL[c.tipo]}* · préstamo de ${formatMoneda(c.montoContrata)}` +
            (c.atrasada ? `  ⚠️ _atrasada_` : ""),
          `     ✅ ${c.cuotasPagadas} de ${c.numCuotas} cuotas pagadas`,
          `     💠 Te resta por pagar: *${formatMoneda(c.saldo)}*`,
          ...(c.atrasadas && c.atrasadas.length > 0
            ? [
                `     ⚠️ Cuotas atrasadas: ${c.atrasadas.map((a) => a.numeroCuota).join(", ")}`,
              ]
            : []),
          ...(c.incompletas && c.incompletas.length > 0
            ? c.incompletas.map(
                (i) =>
                  `     🔸 Cuota ${i.numeroCuota} incompleta — abonado ${formatMoneda(i.montoAbonado)}, falta ${formatMoneda(i.faltante)}`
              )
            : []),
          ``,
        ]);

  return envolver({
    nombreApp: opts.nombreApp,
    icono: "📊",
    titulo: "Estado de cuenta",
    cuerpo: [
      `👤 *${opts.clienteNombre}*`,
      `📅 Corte al ${fechaLarga(fecha)}`,
      ``,
      `💵 *SALDO PENDIENTE: ${formatMoneda(opts.saldoPendiente)}*`,
      ``,
      // Las tres cifras tienen que cuadrar a la vista: antes se ponía el
      // capital prestado (sin intereses) junto al abonado y al saldo (que sí
      // los incluyen), y la resta no daba. El cliente saca la calculadora
      // justo en este documento, y una cuenta que no cierra le cuesta la
      // credibilidad a todo lo demás. El capital se muestra aparte, como
      // referencia de cuánto se le entregó.
      `🧮 Total a pagar: ${formatMoneda(totalAPagar)}`,
      `✅ Total abonado: ${formatMoneda(opts.totalAbonado)}`,
      `📌 _(de ${formatMoneda(opts.capitalPrestado)} que se te entregaron)_`,
      ``,
      LINEA,
      `📋 *${opts.contratas.length === 1 ? "TU CONTRATA ACTIVA" : "TUS CONTRATAS ACTIVAS"}*`,
      ``,
      ...detalle,
    ],
    cierre: [`🙏 ¡Gracias por tu preferencia!`, ``],
  });
}

/* ── Estado de cuenta de un deudor ──────────────────────────────────────── */

/** Abonos que se listan antes de resumir. */
const MAX_ABONOS = 8;

export function mensajeEstadoCuentaDeudor(opts: {
  nombreApp: string;
  nombre: string;
  deudaInicial: number;
  saldoActual: number;
  abonos: { fecha: Date; monto: number; restante: number }[];
  fecha?: Date;
}): string {
  const fecha = opts.fecha ?? new Date();
  const abonado = Math.round((opts.deudaInicial - opts.saldoActual) * 100) / 100;

  // Los más recientes primero: es lo que el deudor quiere confirmar.
  const recientes = [...opts.abonos].reverse();
  const visibles = recientes.slice(0, MAX_ABONOS);
  const restantes = recientes.length - visibles.length;

  const historial =
    visibles.length === 0
      ? [`📭 Todavía no hay abonos registrados.`, ``]
      : [
          ...visibles.map(
            (a) =>
              `✅ ${fechaCorta(a.fecha)} — *${formatMoneda(a.monto)}*  _(restante ${formatMoneda(a.restante)})_`
          ),
          ...(restantes > 0
            ? [`        ⋯ y ${restantes} abono${restantes === 1 ? "" : "s"} más`]
            : []),
          ``,
        ];

  return envolver({
    nombreApp: opts.nombreApp,
    icono: "📊",
    titulo: "Estado de cuenta",
    cuerpo: [
      `👤 *${opts.nombre}*`,
      `📅 Corte al ${fechaLarga(fecha)}`,
      ``,
      opts.saldoActual > 0
        ? `💵 *SALDO RESTANTE: ${formatMoneda(opts.saldoActual)}*`
        : `🎉 *¡DEUDA LIQUIDADA!*`,
      ``,
      `💰 Deuda inicial: ${formatMoneda(opts.deudaInicial)}`,
      `✅ Total abonado: ${formatMoneda(abonado)}`,
      ``,
      LINEA,
      `📋 *HISTORIAL DE ABONOS*`,
      ``,
      ...historial,
    ],
    cierre: [`🙏 ¡Gracias por tu preferencia!`, ``],
  });
}

/* ── Recordatorio de abono para deudores ────────────────────────────────── */

/**
 * Recordatorio a un deudor para que siga abonando.
 *
 * Una deuda no tiene calendario (a diferencia de una contrata), así que el
 * mensaje no habla de "atraso" ni de fechas de vencimiento: recuerda el
 * saldo, reconoce lo que ya abonó y lo invita a dar el siguiente abono, del
 * monto que pueda. El tono es cordial a propósito — nada de amenazas ni
 * lenguaje de cobranza agresiva: el objetivo es que responda, y un
 * mensaje que se siente como regaño se ignora (y en México la cobranza
 * intimidatoria además está regulada).
 */
export function mensajeRecordatorioAbono(opts: {
  nombreApp: string;
  nombre: string;
  deudaInicial: number;
  saldoActual: number;
  ultimoAbono?: { fecha: Date; monto: number } | null;
  hoy?: Date;
}): string {
  const hoy = opts.hoy ?? new Date();
  const abonado = Math.round((opts.deudaInicial - opts.saldoActual) * 100) / 100;
  const ultimo = opts.ultimoAbono;
  const dias = ultimo ? differenceInCalendarDays(hoy, ultimo.fecha) : null;
  const haceCuanto =
    dias === null
      ? ""
      : dias <= 0
        ? " _(hoy)_"
        : ` _(hace ${dias} día${dias === 1 ? "" : "s"})_`;

  return envolver({
    nombreApp: opts.nombreApp,
    icono: "🤝",
    titulo: "Recordatorio de abono",
    cuerpo: [
      `👋 Hola *${opts.nombre}*`,
      ``,
      `Te escribimos para recordarte el saldo que tienes pendiente con nosotros.`,
      ``,
      `💵 *SALDO PENDIENTE: ${formatMoneda(opts.saldoActual)}*`,
      ``,
      ...(abonado > 0
        ? [`✅ Llevas abonado: ${formatMoneda(abonado)} de ${formatMoneda(opts.deudaInicial)}`]
        : []),
      ultimo
        ? `📅 Tu último abono: *${formatMoneda(ultimo.monto)}* el ${fechaCorta(ultimo.fecha)}${haceCuanto}`
        : `📭 Aún no tenemos abonos registrados.`,
      ``,
      LINEA,
      `💡 Cualquier abono, por pequeño que sea, te acerca a liquidar.`,
      `📲 Responde este mensaje para acordar tu próximo abono.`,
      ``,
    ],
    cierre: [
      `💬 Si ya realizaste un abono, ignora este mensaje.`,
      `🙏 ¡Gracias por tu confianza!`,
      ``,
    ],
  });
}

/* ── Recibo de abono de un deudor ───────────────────────────────────────── */

export function mensajeReciboAbonoDeudor(opts: {
  nombreApp: string;
  nombre: string;
  monto: number;
  restante: number;
  fecha: Date;
}): string {
  return envolver({
    nombreApp: opts.nombreApp,
    icono: "✅",
    titulo: "Recibo de abono",
    cuerpo: [
      `👤 *${opts.nombre}*`,
      `📅 ${fechaLarga(opts.fecha)}`,
      ``,
      `💵 *ABONO RECIBIDO: ${formatMoneda(opts.monto)}*`,
      ``,
      opts.restante > 0
        ? `💠 Saldo restante: *${formatMoneda(opts.restante)}*`
        : `🎉 *¡DEUDA LIQUIDADA!*`,
      ``,
    ],
    cierre: [`🙏 *¡Gracias por tu abono!*`, `💾 Conserva este mensaje como comprobante.`, ``],
  });
}

/* ── Detalle de una contrata ────────────────────────────────────────────── */

export function mensajeDetalleContrata(opts: {
  nombreApp: string;
  clienteNombre: string;
  tipo: TipoContrata;
  monto: number;
  abono: number;
  cuotasPagadas: number;
  numCuotas: number;
  saldo: number;
  atrasadas: { numeroCuota: number; fecha: Date }[];
  incompletas: { numeroCuota: number; montoAbonado: number; faltante: number }[];
  fecha?: Date;
}): string {
  const fecha = opts.fecha ?? new Date();
  const pendientes: string[] = [];

  if (opts.atrasadas.length > 0) {
    pendientes.push(LINEA, `⚠️ *CUOTAS ATRASADAS*`, ``);
    for (const a of opts.atrasadas) {
      pendientes.push(`🔸 Cuota ${a.numeroCuota} de ${opts.numCuotas} — venció el ${fechaCorta(a.fecha)}`);
    }
    pendientes.push(``);
  }

  if (opts.incompletas.length > 0) {
    pendientes.push(LINEA, `🟡 *CUOTAS INCOMPLETAS*`, ``);
    for (const i of opts.incompletas) {
      pendientes.push(
        `🔸 Cuota ${i.numeroCuota} de ${opts.numCuotas} — abonado ${formatMoneda(i.montoAbonado)}, falta *${formatMoneda(i.faltante)}*`
      );
    }
    pendientes.push(``);
  }

  return envolver({
    nombreApp: opts.nombreApp,
    icono: "📄",
    titulo: "Detalle de tu contrata",
    cuerpo: [
      `👤 *${opts.clienteNombre}*`,
      `📅 Corte al ${fechaLarga(fecha)}`,
      ``,
      opts.saldo > 0
        ? `💵 *TE RESTA POR PAGAR: ${formatMoneda(opts.saldo)}*`
        : `🎉 *¡CONTRATA LIQUIDADA!*`,
      ``,
      `📋 Tipo: *${TIPO_LABEL[opts.tipo]}*`,
      `💰 Monto prestado: ${formatMoneda(opts.monto)}`,
      `📆 Abono por cuota: ${formatMoneda(opts.abono)}`,
      `✅ Cuotas pagadas: *${opts.cuotasPagadas} de ${opts.numCuotas}*`,
      ``,
      ...pendientes,
    ],
    cierre: [`🙏 ¡Gracias por tu preferencia!`, ``],
  });
}
