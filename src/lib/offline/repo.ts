import { addDays, startOfDay } from "date-fns";
import type { TipoContrata } from "@prisma/client";
import { normalizarNombre } from "@/lib/beneficiarios";
import { esDePersonas } from "@/lib/cobro-por-persona";
import { db, type ContrataLocal, type PagoLocal } from "@/lib/offline/db";
import { reintentarSiCursorInvalido } from "@/lib/offline/dexie-retry";
import {
  estadoContrata,
  saldoPendiente,
  montoVencidoOVigente,
  calcularScorePago,
  construirHistorial,
  DIAS_PROXIMO_VENCIMIENTO,
  type ResultadoScorePago,
  type EventoHistorial,
} from "@/lib/contrata";
import { anclarFechaCliente } from "@/lib/fechas";
import {
  aggregateKpis,
  aggregateTendencia,
  type FiltroDashboard,
  type Kpis,
  type MesTendencia,
} from "@/lib/services/dashboard";
import type { ContrataResumen } from "@/components/contratas/tipos";
import { aggregarRutaDelDia, type ParadaRuta } from "@/lib/services/ruta";
import {
  agruparCobroPorContrata,
  type CuotaVencidaItem,
  type ResultadoCobroVencidas,
} from "@/lib/services/cobros";
import type { ContrataParaAbono } from "@/lib/services/abono";
import {
  aggregarEstadoResultados,
  type EstadoResultados,
  type PeriodoEstado,
} from "@/lib/services/estado-resultados";
import { citasPendientesOrdenadas } from "@/lib/citas";
import type { ClienteParaFelicitar } from "@/lib/felicitaciones";
import type { CitaLocal } from "@/lib/offline/db";

/**
 * Capa de lectura offline: espejo de src/lib/services/*.ts pero leyendo
 * IndexedDB en vez de Prisma. Todo query filtra explícitamente por
 * `ownerId` — nunca leer un store de dominio sin scope, es el único punto
 * de control de multi-tenancy en el cliente.
 */

async function pagosDeContrata(contrataId: string): Promise<PagoLocal[]> {
  if (!db) return [];
  // Se llama una vez POR CONTRATA en cada pantalla (listas, detalle, estado
  // de cuenta) — el punto de mayor volumen de queries de toda la capa
  // offline, y por lo mismo el que más veces topa con el bug de cursor de
  // WebKit reportado en producción (ver dexie-retry.ts).
  const pagos = await reintentarSiCursorInvalido(() =>
    db!.pagos.where("contrataId").equals(contrataId).toArray()
  );
  return pagos.sort((a, b) => a.numeroCuota - b.numeroCuota);
}

export async function getContratas(
  ownerId: string,
  tipo?: TipoContrata
): Promise<ContrataResumen[]> {
  if (!db) return [];
  let contratas = await db.contratas.where("ownerId").equals(ownerId).toArray();
  contratas = contratas.filter((c) => !c._deletedAt);
  if (tipo) contratas = contratas.filter((c) => c.tipo === tipo);

  const resumenes: ContrataResumen[] = [];
  for (const c of contratas) {
    const pagos = await pagosDeContrata(c.id);
    const pagosParaCalculo = pagos.map((p) => ({
      ...p,
      fechaProgramada: new Date(p.fechaProgramada),
    }));
    resumenes.push({
      id: c.id,
      clienteNombre: c.clienteNombre,
      tipo: c.tipo,
      monto: c.monto,
      abono: c.abono,
      pagados: pagos.filter((p) => p.pagado).length,
      total: pagos.length,
      saldo: c.convertidaADeuda ? 0 : saldoPendiente(pagosParaCalculo, c.abono),
      estado: c.convertidaADeuda ? "EN_DEUDA" : estadoContrata(pagosParaCalculo),
      creadoEn: c.creadoEn,
    });
  }
  resumenes.sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
  return resumenes;
}

export type ContrataDetalleLocal = {
  id: string;
  clienteId: string;
  clienteNombre: string;
  clienteTelefono: string | null;
  tipo: TipoContrata;
  monto: number;
  abono: number;
  numCuotas: number;
  fechaInicio: string;
  notas: string | null;
  convertidaADeuda: boolean;
  creadoEn: string;
  /** A nombre de quién está (función "beneficiarios"); null = del cliente. */
  beneficiarioId: string | null;
  beneficiarioNombre: string | null;
  pagos: {
    numeroCuota: number;
    fechaProgramada: string;
    fechaPago: string | null;
    pagado: boolean;
    montoAbonado: number;
  }[];
};

/** `undefined` mientras useLiveQuery sigue resolviendo; `null` si se confirma que no existe. */
export async function getContrata(
  ownerId: string,
  id: string
): Promise<ContrataDetalleLocal | null> {
  if (!db) return null;
  const c = await db.contratas.get(id);
  if (!c || c.ownerId !== ownerId || c._deletedAt) return null;
  const pagos = await pagosDeContrata(id);
  return {
    id: c.id,
    clienteId: c.clienteId,
    clienteNombre: c.clienteNombre,
    clienteTelefono: c.clienteTelefono,
    tipo: c.tipo,
    monto: c.monto,
    abono: c.abono,
    numCuotas: c.numCuotas,
    fechaInicio: c.fechaInicio,
    notas: c.notas,
    convertidaADeuda: c.convertidaADeuda,
    creadoEn: c.creadoEn,
    beneficiarioId: c.beneficiarioId ?? null,
    beneficiarioNombre: c.beneficiarioNombre ?? null,
    pagos: pagos.map((p) => ({
      numeroCuota: p.numeroCuota,
      fechaProgramada: p.fechaProgramada,
      fechaPago: p.fechaPago,
      pagado: p.pagado,
      montoAbonado: p.montoAbonado,
    })),
  };
}

export type ContrataConSaldoLocal = {
  id: string;
  tipo: TipoContrata;
  saldo: number;
  /** Cuota más alta ya pagada — para mostrar el progreso "8/10" al elegir
   * cuál contrata renovar. No es "cuántas cuotas están pagadas": si se
   * salta la 3 y se paga la 4, debe mostrar 4/10, no 1/10. */
  cuotaPagadaMax: number;
  numCuotas: number;
  /** A nombre de quién está (beneficiario); null = del titular. */
  beneficiarioNombre: string | null;
};

async function contratasDelClienteParaSaldo(
  ownerId: string,
  clienteId: string,
  excluirId?: string
) {
  if (!db) return [];
  const contratas = (
    await db.contratas.where("clienteId").equals(clienteId).toArray()
  ).filter(
    (c) =>
      !c._deletedAt &&
      c.ownerId === ownerId &&
      !c.convertidaADeuda &&
      c.id !== excluirId
  );
  return Promise.all(
    contratas.map(async (c) => ({
      contrata: c,
      pagos: await pagosDeContrata(c.id),
    }))
  );
}

/** Cuota más alta ya pagada — 0 si ninguna. */
function cuotaPagadaMax(pagos: { numeroCuota: number; pagado: boolean }[]) {
  return pagos.filter((p) => p.pagado).reduce((max, p) => Math.max(max, p.numeroCuota), 0);
}

/** Espejo offline de `contratasConSaldo` (usado por "unificar"): saldo total restante. */
export async function getContratasConSaldo(
  ownerId: string,
  clienteId: string,
  excluirId?: string
): Promise<ContrataConSaldoLocal[]> {
  const conPagos = await contratasDelClienteParaSaldo(ownerId, clienteId, excluirId);
  return conPagos
    .map(({ contrata, pagos }) => ({
      id: contrata.id,
      tipo: contrata.tipo,
      cuotaPagadaMax: cuotaPagadaMax(pagos),
      numCuotas: contrata.numCuotas,
      beneficiarioNombre: contrata.beneficiarioNombre ?? null,
      saldo: saldoPendiente(
        pagos.map((p) => ({ ...p, fechaProgramada: new Date(p.fechaProgramada) })),
        contrata.abono
      ),
    }))
    .filter((c) => c.saldo > 0);
}

/** Espejo offline de `contratasConVencido` (usado por "renovar"): vencido, vigente y próximo a vencer. */
export async function getContratasConVencido(
  ownerId: string,
  clienteId: string,
  excluirId?: string,
  hoy: Date = new Date()
): Promise<ContrataConSaldoLocal[]> {
  const conPagos = await contratasDelClienteParaSaldo(ownerId, clienteId, excluirId);
  return conPagos
    .map(({ contrata, pagos }) => ({
      id: contrata.id,
      tipo: contrata.tipo,
      cuotaPagadaMax: cuotaPagadaMax(pagos),
      numCuotas: contrata.numCuotas,
      beneficiarioNombre: contrata.beneficiarioNombre ?? null,
      saldo: montoVencidoOVigente(
        pagos.map((p) => ({
          ...p,
          fechaProgramada: new Date(p.fechaProgramada),
        })),
        contrata.abono,
        hoy
      ),
    }))
    .filter((c) => c.saldo > 0);
}

export async function getKpis(
  ownerId: string,
  filtro: FiltroDashboard = "TODAS",
  hoy: Date = new Date()
): Promise<Kpis> {
  if (!db) {
    return aggregateKpis([], [], hoy);
  }
  const todas = (await db.contratas.where("ownerId").equals(ownerId).toArray()).filter(
    (c) => !c._deletedAt
  );
  // Ya no se excluye convertidaADeuda aquí: aggregateKpis necesita verlas
  // para contar su cobrado/ganancia histórico, y decide internamente qué
  // KPIs "hacia adelante" se saltan para ellas.
  const filtradas = todas.filter(
    (c) => filtro === "TODAS" || c.tipo === filtro
  );

  const conPagos = await Promise.all(
    filtradas.map(async (c) => ({
      tipo: c.tipo,
      monto: c.monto,
      abono: c.abono,
      numCuotas: c.numCuotas,
      fechaInicio: new Date(c.fechaInicio),
      convertidaADeuda: c.convertidaADeuda,
      pagos: (await pagosDeContrata(c.id)).map((p) => ({
        pagado: p.pagado,
        montoAbonado: p.montoAbonado,
        fechaProgramada: new Date(p.fechaProgramada),
        fechaPago: p.fechaPago ? new Date(p.fechaPago) : null,
      })),
    }))
  );

  const todasParaMonto = todas.map((c) => ({
    tipo: c.tipo,
    monto: c.monto,
    fechaInicio: new Date(c.fechaInicio),
  }));

  return aggregateKpis(conPagos, todasParaMonto, hoy);
}

/** Espejo offline de `computeTendencia`: mismos datos, leídos de IndexedDB. */
export async function getTendencia(
  ownerId: string,
  meses: number = 6,
  hoy: Date = new Date()
): Promise<MesTendencia[]> {
  if (!db) return aggregateTendencia([], meses, hoy);
  const todas = (
    await db.contratas.where("ownerId").equals(ownerId).toArray()
  ).filter((c) => !c._deletedAt);

  const conPagos = await Promise.all(
    todas.map(async (c) => ({
      monto: c.monto,
      fechaInicio: new Date(c.fechaInicio),
      pagos: (await pagosDeContrata(c.id)).map((p) => ({
        montoAbonado: p.montoAbonado,
        pagado: p.pagado,
        fechaPago: p.fechaPago ? new Date(p.fechaPago) : null,
      })),
    }))
  );

  return aggregateTendencia(conPagos, meses, hoy);
}

/**
 * Estado de resultados completo, calculado en el navegador sobre IndexedDB.
 * No tiene equivalente en el servidor a propósito: el agregador
 * (`services/estado-resultados.ts`) es puro y los datos ya están sincronizados
 * localmente, así que el reporte abre sin red y sin round-trip.
 */
export async function getEstadoResultados(
  ownerId: string,
  periodo: PeriodoEstado = "MES",
  hoy: Date = new Date()
): Promise<EstadoResultados> {
  if (!db) return aggregarEstadoResultados([], periodo, hoy);

  const contratas = (
    await db.contratas.where("ownerId").equals(ownerId).toArray()
  ).filter((c) => !c._deletedAt);

  const conPagos = await Promise.all(
    contratas.map(async (c) => ({
      clienteId: c.clienteId,
      clienteNombre: c.clienteNombre,
      tipo: c.tipo,
      monto: c.monto,
      abono: c.abono,
      numCuotas: c.numCuotas,
      fechaInicio: new Date(c.fechaInicio),
      convertidaADeuda: c.convertidaADeuda,
      pagos: (await pagosDeContrata(c.id)).map((p) => ({
        pagado: p.pagado,
        montoAbonado: p.montoAbonado,
        fechaProgramada: new Date(p.fechaProgramada),
        fechaPago: p.fechaPago ? new Date(p.fechaPago) : null,
      })),
    }))
  );

  return aggregarEstadoResultados(conPagos, periodo, hoy);
}

export function contrataLocalFromRow(c: ContrataLocal) {
  return c;
}

// ---------------------------------------------------------------------------
// Clientes
// ---------------------------------------------------------------------------

export async function getClientes(ownerId: string) {
  if (!db) return [];
  const clientes = (
    await db.clientes.where("ownerId").equals(ownerId).toArray()
  ).filter((c) => !c._deletedAt);
  const contratas = await db.contratas.where("ownerId").equals(ownerId).toArray();
  const conteo = new Map<string, number>();
  for (const c of contratas) {
    if (c._deletedAt) continue;
    conteo.set(c.clienteId, (conteo.get(c.clienteId) ?? 0) + 1);
  }
  return clientes
    .map((c) => ({
      id: c.id,
      nombre: c.nombre,
      telefono: c.telefono,
      numContratas: conteo.get(c.id) ?? 0,
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
}

export type ClientePerfilLocal = {
  id: string;
  nombre: string;
  telefono: string | null;
  direccion: string | null;
  referencia: string | null;
  notas: string | null;
  contratas: {
    id: string;
    tipo: TipoContrata;
    monto: number;
    abono: number;
    pagados: number;
    total: number;
    saldo: number;
    estado: ReturnType<typeof estadoContrata> | "EN_DEUDA";
    creadoEn: string;
    ultimaFechaPago: string | null;
  }[];
  totales: {
    capitalPrestado: number;
    contratasActivas: number;
    contratasLiquidadas: number;
    saldoPendiente: number;
  };
  scorePago: ResultadoScorePago;
};

/** Espejo de `ultimaFechaPago` en services/clientes.ts. */
function ultimaFechaPagoLocal(
  pagos: { pagado: boolean; fechaPago: Date | null }[]
): string | null {
  const fechas = pagos
    .filter((p) => p.pagado && p.fechaPago)
    .map((p) => (p.fechaPago as Date).getTime());
  if (fechas.length === 0) return null;
  return new Date(Math.max(...fechas)).toISOString();
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

/** `undefined` = cargando; `null` = confirmado ausente. */
export async function getClientePerfil(
  ownerId: string,
  clienteId: string
): Promise<ClientePerfilLocal | null> {
  if (!db) return null;
  const cliente = await db.clientes.get(clienteId);
  if (!cliente || cliente.ownerId !== ownerId || cliente._deletedAt) return null;

  const contratasRaw = (
    await db.contratas.where("clienteId").equals(clienteId).toArray()
  ).filter((c) => !c._deletedAt);

  const todosLosPagos: {
    pagado: boolean;
    fechaProgramada: Date;
    fechaPago: Date | null;
  }[] = [];

  const contratas = await Promise.all(
    contratasRaw.map(async (c) => {
      const pagos = await pagosDeContrata(c.id);
      const pagosParaCalculo = pagos.map((p) => ({
        ...p,
        fechaProgramada: new Date(p.fechaProgramada),
        fechaPago: p.fechaPago ? new Date(p.fechaPago) : null,
      }));
      todosLosPagos.push(...pagosParaCalculo);
      return {
        id: c.id,
        tipo: c.tipo,
        monto: c.monto,
        abono: c.abono,
        pagados: pagos.filter((p) => p.pagado).length,
        total: pagos.length,
        saldo: c.convertidaADeuda ? 0 : saldoPendiente(pagosParaCalculo, c.abono),
        estado: c.convertidaADeuda
          ? ("EN_DEUDA" as const)
          : estadoContrata(pagosParaCalculo),
        creadoEn: c.creadoEn,
        ultimaFechaPago: ultimaFechaPagoLocal(pagosParaCalculo),
        beneficiarioId: c.beneficiarioId ?? null,
        beneficiarioNombre: c.beneficiarioNombre ?? null,
      };
    })
  );
  // El orden real (por pestaña) lo decide HistorialContratas — este sort
  // solo da un orden estable de entrada; antes usaba localeCompare(id), que
  // no refleja fecha de creación de forma confiable.
  contratas.sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));

  const scorePago = calcularScorePago(todosLosPagos);

  const paraTotales = contratas.filter((c) => c.estado !== "EN_DEUDA");
  const totales = {
    capitalPrestado: round2(contratas.reduce((s, c) => s + c.monto, 0)),
    contratasActivas: paraTotales.filter((c) => c.estado !== "LIQUIDADA").length,
    contratasLiquidadas: paraTotales.filter((c) => c.estado === "LIQUIDADA")
      .length,
    saldoPendiente: round2(paraTotales.reduce((s, c) => s + c.saldo, 0)),
  };

  return {
    id: cliente.id,
    nombre: cliente.nombre,
    telefono: cliente.telefono,
    direccion: cliente.direccion,
    referencia: cliente.referencia,
    notas: cliente.notas,
    contratas,
    totales,
    scorePago,
  };
}

export type EstadoCuentaClienteLocal = {
  id: string;
  nombre: string;
  telefono: string | null;
  contratas: {
    id: string;
    tipo: TipoContrata;
    monto: number;
    abono: number;
    numCuotas: number;
    pagados: number;
    total: number;
    saldo: number;
    estado: ReturnType<typeof estadoContrata> | "EN_DEUDA";
    totalAbonado: number;
    pagos: {
      numeroCuota: number;
      fechaProgramada: string;
      fechaPago: string | null;
      pagado: boolean;
      montoAbonado: number;
    }[];
  }[];
  totales: {
    capitalPrestado: number;
    totalAbonado: number;
    saldoPendiente: number;
  };
};

/** Espejo offline de `getEstadoCuentaCliente`: mismos datos, leídos de IndexedDB. */
export async function getEstadoCuentaCliente(
  ownerId: string,
  clienteId: string
): Promise<EstadoCuentaClienteLocal | null> {
  if (!db) return null;
  const cliente = await db.clientes.get(clienteId);
  if (!cliente || cliente.ownerId !== ownerId || cliente._deletedAt) return null;

  const contratasRaw = (
    await db.contratas.where("clienteId").equals(clienteId).toArray()
  ).filter((c) => !c._deletedAt);

  const contratasConEstado = await Promise.all(
    contratasRaw.map(async (c) => {
      const pagos = await pagosDeContrata(c.id);
      const pagosParaCalculo = pagos.map((p) => ({
        ...p,
        fechaProgramada: new Date(p.fechaProgramada),
        fechaPago: p.fechaPago ? new Date(p.fechaPago) : null,
      }));
      return {
        id: c.id,
        tipo: c.tipo,
        monto: c.monto,
        abono: c.abono,
        numCuotas: c.numCuotas,
        pagados: pagos.filter((p) => p.pagado).length,
        total: pagos.length,
        saldo: c.convertidaADeuda ? 0 : saldoPendiente(pagosParaCalculo, c.abono),
        estado: c.convertidaADeuda
          ? ("EN_DEUDA" as const)
          : estadoContrata(pagosParaCalculo),
        totalAbonado: round2(pagos.reduce((s, p) => s + p.montoAbonado, 0)),
        pagos,
      };
    })
  );
  // Solo activas: mismo criterio que services/clientes.ts::getEstadoCuentaCliente
  // (el estado de cuenta es la foto de "cómo va" ahora mismo, no el histórico).
  const contratas = contratasConEstado.filter(
    (c) => c.estado !== "LIQUIDADA" && c.estado !== "EN_DEUDA"
  );
  contratas.sort((a, b) => b.id.localeCompare(a.id));

  return {
    id: cliente.id,
    nombre: cliente.nombre,
    telefono: cliente.telefono,
    contratas,
    totales: {
      capitalPrestado: round2(contratas.reduce((s, c) => s + c.monto, 0)),
      totalAbonado: round2(contratas.reduce((s, c) => s + c.totalAbonado, 0)),
      saldoPendiente: round2(contratas.reduce((s, c) => s + c.saldo, 0)),
    },
  };
}

/** Espejo offline de `getHistorialCliente`: mismos datos, leídos de IndexedDB. */
export async function getHistorialCliente(
  ownerId: string,
  clienteId: string
): Promise<{ id: string; nombre: string; eventos: EventoHistorial[] } | null> {
  if (!db) return null;
  const cliente = await db.clientes.get(clienteId);
  if (!cliente || cliente.ownerId !== ownerId || cliente._deletedAt) return null;

  const contratasRaw = (
    await db.contratas.where("clienteId").equals(clienteId).toArray()
  ).filter((c) => !c._deletedAt);

  const contratas = await Promise.all(
    contratasRaw.map(async (c) => ({
      id: c.id,
      tipo: c.tipo,
      monto: c.monto,
      fechaInicio: new Date(c.fechaInicio),
      pagos: (await pagosDeContrata(c.id)).map((p) => ({
        numeroCuota: p.numeroCuota,
        fechaPago: p.fechaPago ? new Date(p.fechaPago) : null,
        pagado: p.pagado,
        montoAbonado: p.montoAbonado,
      })),
    }))
  );

  return {
    id: cliente.id,
    nombre: cliente.nombre,
    eventos: construirHistorial(contratas),
  };
}

// ---------------------------------------------------------------------------
// Deudores
// ---------------------------------------------------------------------------

export async function getDeudores(ownerId: string) {
  if (!db) return { deudores: [], deudaViva: 0 };
  const deudores = (
    await db.deudores.where("ownerId").equals(ownerId).toArray()
  ).filter((d) => !d._deletedAt);
  const resumenes = deudores
    .map((d) => ({
      id: d.id,
      nombre: d.nombre,
      saldoActual: d.saldoActual,
      numAbonos: d.numAbonos,
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
  const deudaViva = round2(deudores.reduce((s, d) => s + d.saldoActual, 0));
  return { deudores: resumenes, deudaViva };
}

export type DeudorDetalleLocal = {
  id: string;
  nombre: string;
  telefono: string | null;
  deudaInicial: number;
  notas: string | null;
  saldoActual: number;
  abonos: {
    id: string;
    fecha: string;
    monto: number;
    restante: number;
    notas: string | null;
  }[];
};

export async function getDeudor(
  ownerId: string,
  id: string
): Promise<DeudorDetalleLocal | null> {
  if (!db) return null;
  const d = await db.deudores.get(id);
  if (!d || d.ownerId !== ownerId || d._deletedAt) return null;
  const abonos = (
    await db.abonosDeudor.where("deudorId").equals(id).toArray()
  ).sort((a, b) => a.fecha.localeCompare(b.fecha));
  return {
    id: d.id,
    nombre: d.nombre,
    telefono: d.telefono ?? null,
    deudaInicial: d.deudaInicial,
    notas: d.notas,
    saldoActual: d.saldoActual,
    abonos,
  };
}

// ---------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------

/**
 * Espejo offline de `previewCobroVencidas`: mismo umbral (vencidas +
 * próximas dentro de `DIAS_PROXIMO_VENCIMIENTO`), mismo anclaje de fecha
 * por día calendario (antes comparaba `Date` completos contra "ahora", lo
 * que con una ventana de varios días es más frágil ante desfases de hora).
 */
export async function itemsCobroVencido(
  ownerId: string,
  clienteId: string,
  hoy: Date,
  /** Solo las contratas de estas personas (función "beneficiarios"); sin lista = todas. */
  personas?: string[]
): Promise<CuotaVencidaItem[]> {
  if (!db) return [];
  const contratas = (
    await db.contratas.where("clienteId").equals(clienteId).toArray()
  ).filter(
    (c) => !c._deletedAt && !c.convertidaADeuda && c.ownerId === ownerId && esDePersonas(c.beneficiarioId, personas)
  );
  const base = startOfDay(hoy);
  const limite = addDays(base, DIAS_PROXIMO_VENCIMIENTO);
  const items: CuotaVencidaItem[] = [];

  for (const c of contratas) {
    const todosLosPagos = await pagosDeContrata(c.id);
    const pendientes = todosLosPagos.filter((p) => !p.pagado);
    for (const p of pendientes) {
      if (anclarFechaCliente(new Date(p.fechaProgramada)) > limite) continue;
      const pendiente = Math.round((c.abono - p.montoAbonado) * 100) / 100;
      if (pendiente <= 0) continue;
      items.push({
        contrataId: c.id,
        pagoId: p.id,
        tipo: c.tipo as TipoContrata,
        numeroCuota: p.numeroCuota,
        numCuotas: todosLosPagos.length,
        fechaProgramada: p.fechaProgramada,
        pendiente,
        montoContrata: c.monto,
        beneficiarioId: c.beneficiarioId ?? null,
        beneficiario: c.beneficiarioNombre ?? null,
        saldoContrata: Math.round(todosLosPagos.reduce((s, p) => s + (p.pagado ? 0 : Math.max(c.abono - p.montoAbonado, 0)), 0) * 100) / 100,
      });
    }
  }
  return items;
}

export async function getCobroVencidoPreview(
  ownerId: string,
  clienteId: string,
  hoy: Date = new Date()
): Promise<{ total: number; items: number }> {
  const items = await itemsCobroVencido(ownerId, clienteId, hoy);
  const total = Math.round(items.reduce((s, i) => s + i.pendiente, 0) * 100) / 100;
  return { total, items: items.length };
}

/**
 * El desglose completo del cobro — lo mismo que devuelve
 * `POST /cobrar-vencidas`, pero calculado desde IndexedDB.
 *
 * Existe para que cobrar sin señal también entregue recibo: antes, sin red
 * la app aplicaba el cobro y le decía al usuario que el recibo tendría que
 * mandarlo después, justo en el momento en que el cliente está enfrente
 * esperando su comprobante. Todos los datos ya estaban en el dispositivo.
 */
export async function getCobroVencidoDetalle(
  ownerId: string,
  clienteId: string,
  hoy: Date = new Date(),
  personas?: string[]
): Promise<ResultadoCobroVencidas | null> {
  if (!db) return null;
  const cliente = await db.clientes.get(clienteId);
  if (!cliente || cliente.ownerId !== ownerId || cliente._deletedAt) return null;

  const items = await itemsCobroVencido(ownerId, clienteId, hoy, personas);
  if (items.length === 0) return null;

  return {
    total: Math.round(items.reduce((s, i) => s + i.pendiente, 0) * 100) / 100,
    clienteNombre: cliente.nombre,
    clienteTelefono: cliente.telefono,
    contratas: agruparCobroPorContrata(items),
  };
}

/**
 * Todas las contratas activas del cliente con TODOS sus pagos (a diferencia
 * de `itemsCobroVencido`, que solo trae lo vencido/próximo) — el reparto de
 * un abono parcial puede llegar a adelantar cuotas futuras si el monto
 * alcanza para más de lo que hoy está vencido, así que necesita ver el
 * calendario completo de cada contrata. Se usa tanto para calcular la vista
 * previa en el modal (con o sin señal) como para aplicar el efecto
 * optimista offline en `offline/effects.ts`.
 */
export async function getContratasParaAbono(
  ownerId: string,
  clienteId: string
): Promise<ContrataParaAbono[]> {
  const conPagos = await contratasDelClienteParaSaldo(ownerId, clienteId);
  return conPagos.map(({ contrata, pagos }) => ({
      contrataId: contrata.id,
      beneficiario: contrata.beneficiarioNombre ?? null,
      beneficiarioId: contrata.beneficiarioId ?? null,
      tipo: contrata.tipo,
      monto: contrata.monto,
      abono: contrata.abono,
      numCuotas: pagos.length,
      pagos: pagos.map((p) => ({
        id: p.id,
        numeroCuota: p.numeroCuota,
        pagado: p.pagado,
        montoAbonado: p.montoAbonado,
        fechaProgramada: p.fechaProgramada,
      })),
    }));
}

export async function getConfiguracion(
  ownerId: string
): Promise<import("@/lib/config").ConfigView | null> {
  if (!db) return null;
  const cfg = await db.configuracion.get(ownerId);
  if (!cfg) return null;
  return {
    ...cfg,
    modoFechasQuincenal: cfg.modoFechasQuincenal as import("@prisma/client").ModoQuincenal,
  };
}

/**
 * Clientes con sus contratas y cuotas, para armar la campaña de
 * felicitaciones. Tres lecturas por `ownerId` y se cruza en memoria: una
 * consulta por contrata sería lenta en carteras grandes.
 */
export async function getClientesParaFelicitar(ownerId: string): Promise<ClienteParaFelicitar[]> {
  if (!db) return [];
  const [clientes, contratas, pagos] = await Promise.all([
    db.clientes.where("ownerId").equals(ownerId).toArray(),
    db.contratas.where("ownerId").equals(ownerId).toArray(),
    db.pagos.where("ownerId").equals(ownerId).toArray(),
  ]);
  const pagosDe = new Map<string, PagoLocal[]>();
  for (const p of pagos) {
    const lista = pagosDe.get(p.contrataId);
    if (lista) lista.push(p);
    else pagosDe.set(p.contrataId, [p]);
  }
  const contratasDe = new Map<string, ClienteParaFelicitar["contratas"]>();
  for (const c of contratas) {
    if (c._deletedAt) continue;
    const contrata = { convertidaADeuda: c.convertidaADeuda, pagos: pagosDe.get(c.id) ?? [] };
    const lista = contratasDe.get(c.clienteId);
    if (lista) lista.push(contrata);
    else contratasDe.set(c.clienteId, [contrata]);
  }
  return clientes
    .filter((c) => !c._deletedAt)
    .map((c) => ({ id: c.id, nombre: c.nombre, telefono: c.telefono, contratas: contratasDe.get(c.id) ?? [] }));
}

/** Espejo offline de `computeRutaDelDia`: mismos datos, leídos de IndexedDB. */
export async function getRutaDelDia(
  ownerId: string,
  hoy: Date = new Date()
): Promise<ParadaRuta[]> {
  if (!db) return aggregarRutaDelDia([], hoy);
  const clientes = (
    await db.clientes.where("ownerId").equals(ownerId).toArray()
  ).filter((c) => !c._deletedAt);

  const conContratas = await Promise.all(
    clientes.map(async (cliente) => {
      const contratasRaw = (
        await db!.contratas.where("clienteId").equals(cliente.id).toArray()
      ).filter((c) => !c._deletedAt);
      const contratas = await Promise.all(
        contratasRaw.map(async (c) => ({
          id: c.id,
          beneficiarioId: c.beneficiarioId ?? null,
          beneficiarioNombre: c.beneficiarioNombre ?? null,
          abono: c.abono,
          convertidaADeuda: c.convertidaADeuda,
          pagos: (await pagosDeContrata(c.id)).map((p) => ({
            numeroCuota: p.numeroCuota,
            fechaProgramada: new Date(p.fechaProgramada),
            pagado: p.pagado,
            montoAbonado: p.montoAbonado,
          })),
        }))
      );
      return {
        id: cliente.id,
        nombre: cliente.nombre,
        telefono: cliente.telefono,
        direccion: cliente.direccion,
        contratas,
      };
    })
  );

  return aggregarRutaDelDia(conContratas, hoy);
}

/** Todas las citas pendientes, ordenadas por fecha de entrega (pestaña "Entregar" en Ruta). */
export async function getCitasPendientes(ownerId: string): Promise<CitaLocal[]> {
  if (!db) return [];
  const citas = (
    await db.citas.where("ownerId").equals(ownerId).toArray()
  ).filter((c) => !c._deletedAt);
  return citasPendientesOrdenadas(citas);
}

/** Citas pendientes de un cliente puntual (para su perfil). */
export async function getCitasDeCliente(
  ownerId: string,
  clienteId: string
): Promise<CitaLocal[]> {
  if (!db) return [];
  return (await db.citas.where("clienteId").equals(clienteId).toArray())
    .filter((c) => !c._deletedAt && c.ownerId === ownerId && c.estado === "PENDIENTE")
    .sort((a, b) => a.fechaEntrega.localeCompare(b.fechaEntrega));
}

export async function getCita(
  ownerId: string,
  id: string
): Promise<CitaLocal | null> {
  if (!db) return null;
  const cita = await db.citas.get(id);
  if (!cita || cita._deletedAt || cita.ownerId !== ownerId) return null;
  return cita;
}

/**
 * Beneficiarios de un cliente que conoce el teléfono: los que mandó el
 * servidor más los de contratas creadas aquí y aún sin sincronizar (sin
 * duplicar por id ni por nombre).
 */
export async function getBeneficiariosCliente(
  ownerId: string,
  clienteId: string
): Promise<{ id: string; nombre: string }[]> {
  if (!db) return [];
  const cliente = await db.clientes.get(clienteId);
  if (!cliente || cliente.ownerId !== ownerId) return [];
  const lista = [...(cliente.beneficiarios ?? [])];
  const contratas = await db.contratas.where("clienteId").equals(clienteId).toArray();
  for (const c of contratas) {
    if (c._deletedAt || !c.beneficiarioId || !c.beneficiarioNombre) continue;
    const n = normalizarNombre(c.beneficiarioNombre);
    if (lista.some((b) => b.id === c.beneficiarioId || normalizarNombre(b.nombre) === n)) continue;
    lista.push({ id: c.beneficiarioId, nombre: c.beneficiarioNombre });
  }
  return lista.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}
