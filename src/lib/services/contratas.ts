import { format } from "date-fns";
import { es } from "date-fns/locale";
import type { Prisma, TipoContrata } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/session";
import { getConfig } from "@/lib/config";
import { calcularFechasPago } from "@/lib/fechas";
import { limpiarNombre, normalizarNombre } from "@/lib/beneficiarios";
import { saldoPendiente, montoVencidoOVigente, cuotasVencidasOVigentes, errorDeMontos } from "@/lib/contrata";
import type { ContrataResumenCobro } from "@/lib/services/cobros";
import {
  cobroDeContrata,
  encolarRecibosAparte,
  guardarCobro,
  prepararComprobanteEntrega,
  prepararReciboCobro,
  revertirRecibos,
} from "@/lib/whatsapp-auto/recibos";
import { anclarFechaCliente } from "@/lib/fechas";
import { repartirAbonoCuota, mensajeRechazoAbono } from "@/lib/abono-cuota";
import { mensajeEntrega, type DescuentosEntrega } from "@/lib/mensajes-whatsapp";

export type ContrataConDatos = Prisma.ContrataGetPayload<{
  include: { cliente: true; pagos: true; beneficiario: { select: { id: true; nombre: true } } };
}>;

const includeDatos = {
  cliente: true,
  pagos: { orderBy: { numeroCuota: "asc" } },
  beneficiario: { select: { id: true, nombre: true } },
} as const;

/** Todas las contratas del usuario, opcionalmente filtradas por tipo. */
export async function listContratas(
  ownerId: string,
  tipo?: TipoContrata
): Promise<ContrataConDatos[]> {
  return prisma.contrata.findMany({
    where: { ownerId, ...(tipo ? { tipo } : {}) },
    include: includeDatos,
    orderBy: { creadoEn: "desc" },
  });
}

/** Una contrata del usuario; lanza 404 si no existe o no le pertenece. */
export async function getContrata(
  ownerId: string,
  id: string
): Promise<ContrataConDatos> {
  const contrata = await prisma.contrata.findFirst({
    where: { id, ownerId },
    include: includeDatos,
  });
  if (!contrata) throw new HttpError(404, "Contrata no encontrada");
  return contrata;
}

/** Beneficiario elegido al crear la contrata (ver resolverBeneficiario). */
type BeneficiarioInput = {
  beneficiarioId?: string | null;
  beneficiarioNuevo?: { id: string; nombre: string } | null;
};

type CrearInput = BeneficiarioInput & {
  clienteId?: string;
  clienteNombre?: string;
  clienteNuevoId?: string;
  tipo: TipoContrata;
  monto: number;
  abono: number;
  fechaInicio: string;
  numCuotas: number;
  notas?: string | null;
  id?: string;
  fechaCaptura?: string;
};

/**
 * El "hoy" de una operación capturada en modo local. Solo se acepta si cae
 * en los últimos 7 días (y nunca en el futuro); fuera de eso se usa la hora
 * del servidor para no dejar que un reloj mal puesto liquide de más o de
 * menos.
 */
export function hoyDeCaptura(fechaCaptura?: string): Date {
  const ahora = new Date();
  if (!fechaCaptura) return ahora;
  const f = new Date(fechaCaptura);
  if (isNaN(f.getTime())) return ahora;
  const semana = 7 * 24 * 60 * 60 * 1000;
  if (f.getTime() > ahora.getTime() || ahora.getTime() - f.getTime() > semana) return ahora;
  return f;
}

/**
 * Alta hecha en modo local que YA llegó al servidor (reintento cuya
 * respuesta se perdió y cuyo registro de idempotencia no se guardó): la
 * contrata con ese id existe, así que se trata como hecha en vez de
 * intentar crearla otra vez (P2002 → 500 → la cola se quedaba atorada).
 */
async function contrataYaCreada(ownerId: string, id?: string) {
  if (!id) return null;
  return prisma.contrata.findFirst({ where: { id, ownerId }, include: includeDatos });
}

/**
 * Beneficiario de una contrata nueva. Con `beneficiarioNuevo` se reutiliza
 * el que ya tenga ese nombre (normalizado) en el cliente —dos teléfonos sin
 * señal pueden crear "Alejandro" a la vez— o se crea con el id del teléfono.
 * Con `beneficiarioId` se valida que sea de ese cliente (si no, queda del
 * titular: nunca se rechaza una entrega por esto). Sin nada → null
 * (la contrata es del propio cliente, como siempre).
 */
export async function resolverBeneficiario(
  tx: Prisma.TransactionClient,
  ownerId: string,
  clienteId: string,
  input: BeneficiarioInput
): Promise<string | null> {
  if (input.beneficiarioNuevo) {
    const nombre = limpiarNombre(input.beneficiarioNuevo.nombre);
    const nombreNormalizado = normalizarNombre(nombre);
    if (!nombreNormalizado) return null;
    const existente = await tx.beneficiario.findFirst({
      where: { ownerId, clienteId, OR: [{ nombreNormalizado }, { id: input.beneficiarioNuevo.id }] },
      select: { id: true },
    });
    if (existente) return existente.id;
    const nuevo = await tx.beneficiario.create({
      data: { id: input.beneficiarioNuevo.id, ownerId, clienteId, nombre, nombreNormalizado },
      select: { id: true },
    });
    return nuevo.id;
  }
  if (input.beneficiarioId) {
    const b = await tx.beneficiario.findFirst({
      where: { id: input.beneficiarioId, ownerId, clienteId },
      select: { id: true },
    });
    // Ya no existe (se unió o se convirtió en cliente mientras el teléfono
    // estaba sin señal) o no es de este cliente: la contrata se guarda del
    // titular. Rechazarla haría perder una entrega que ya se hizo en la calle.
    return b?.id ?? null;
  }
  return null;
}

/** Resuelve el cliente destino garantizando que pertenece al usuario. */
async function resolverClienteId(
  ownerId: string,
  input: { clienteId?: string; clienteNombre?: string; clienteNuevoId?: string },
  tx: Prisma.TransactionClient
): Promise<string> {
  if (input.clienteId) {
    const cliente = await tx.cliente.findFirst({
      where: { id: input.clienteId, ownerId },
      select: { id: true },
    });
    if (!cliente) throw new HttpError(400, "Cliente inválido");
    return cliente.id;
  }
  if (input.clienteNombre) {
    if (input.clienteNuevoId) {
      // Reintento de un alta que ya creó al cliente: se reutiliza.
      const previo = await tx.cliente.findFirst({
        where: { id: input.clienteNuevoId, ownerId },
        select: { id: true },
      });
      if (previo) return previo.id;
    }
    const nuevo = await tx.cliente.create({
      data: {
        ...(input.clienteNuevoId ? { id: input.clienteNuevoId } : {}),
        ownerId,
        nombre: input.clienteNombre,
      },
      select: { id: true },
    });
    return nuevo.id;
  }
  throw new HttpError(400, "Debes indicar un cliente");
}

/**
 * Crea una contrata nueva. Si `incluirOtras` es true y el cliente ya existe
 * (`input.clienteId`), también cubre —dentro de la misma transacción— lo
 * vencido, vigente o próximo a vencer del resto de sus contratas activas,
 * igual que la opción homónima de renovar: el cliente puede llegar con
 * atrasos en otra contrata y liquidar eso en el mismo viaje en el que se le
 * entrega la nueva, en vez de que el cobrador tenga que hacer la resta a
 * mano o volver otro día. Un cliente nuevo (`clienteNombre`) nunca tiene
 * historial, así que `incluirOtras` no aplica y se ignora en silencio.
 */
export type ContrataCreadaConDatos = ContrataConDatos & {
  /** Cuota por cuota de lo cobrado en las "otras contratas" cuando
   *  `incluirOtras` era true — vacío en cualquier otro caso. Mismo
   *  propósito que `ResultadoRenovacion.otrasLiquidadas`: poder mandar un
   *  recibo de ESE cobro, separado del comprobante de la contrata nueva. */
  otrasLiquidadas: ContrataResumenCobro[];
};

export async function crearContrata(
  ownerId: string,
  input: CrearInput,
  incluirOtras: boolean = false
): Promise<ContrataCreadaConDatos> {
  const existente = await contrataYaCreada(ownerId, input.id);
  if (existente) return { ...existente, otrasLiquidadas: [] };
  const errMontos = errorDeMontos(input.monto, input.abono);
  if (errMontos) throw new HttpError(400, errMontos);
  const config = await getConfig(ownerId);
  const fechaInicio = new Date(input.fechaInicio);
  const fechas = calcularFechasPago(
    input.tipo,
    config.modoFechasQuincenal,
    fechaInicio,
    input.numCuotas,
    config.diaCobroSemanal
  );
  const mes = format(fechaInicio, "LLLL yyyy", { locale: es });

  // Se resuelve ANTES de la transacción, igual que en `renovarContrata`: es
  // solo lectura (contratasConVencido ya scopea por ownerId+clienteId, no
  // hay nada que filtrar de más) y así el monto se valida contra el saldo
  // real antes de tocar la base.
  const hoy = hoyDeCaptura(input.fechaCaptura);
  const otras =
    incluirOtras && input.clienteId
      ? await contratasConVencido(ownerId, input.clienteId, undefined, hoy)
      : [];
  const saldoOtras = round2(otras.reduce((s, c) => s + c.saldo, 0));
  if (saldoOtras > 0 && input.monto < saldoOtras) {
    throw new HttpError(
      400,
      `El monto debe cubrir el saldo pendiente de sus otras contratas (${saldoOtras})`
    );
  }

  const nueva = await prisma.$transaction(async (tx) => {
    const clienteId = await resolverClienteId(ownerId, input, tx);
    // Un cliente que se da de alta con esta contrata todavía no tiene beneficiarios.
    const beneficiarioId = input.clienteId ? await resolverBeneficiario(tx, ownerId, clienteId, input) : null;
    const creada = await tx.contrata.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        ownerId,
        clienteId,
        beneficiarioId,
        tipo: input.tipo,
        monto: input.monto,
        abono: input.abono,
        fechaInicio,
        numCuotas: input.numCuotas,
        mes,
        notas: input.notas ?? null,
        pagos: {
          create: fechas.map((fechaProgramada, i) => ({
            numeroCuota: i + 1,
            fechaProgramada,
          })),
        },
      },
      include: includeDatos,
    });
    for (const c of otras) {
      await liquidarVencidasTx(tx, c, hoy);
    }
    return creada;
  });

  await encolarRecibosDeEntrega(ownerId, nueva, { cobroOtras: saldoOtras }, otras, hoy);
  return { ...nueva, otrasLiquidadas: desgloseOtrasLiquidadas(otras, hoy) };
}

/**
 * Con WhatsApp automático: encola el comprobante de entrega de la contrata
 * nueva y, si se cobró algo de sus otras contratas, el recibo de ese cobro.
 * Son los mismos dos documentos que la pantalla ofrece mandar a mano. Va
 * DESPUÉS de guardar y nunca lanza: la entrega ya quedó hecha.
 */
async function encolarRecibosDeEntrega(
  ownerId: string,
  nueva: ContrataConDatos,
  descuentos: DescuentosEntrega,
  otras: Awaited<ReturnType<typeof contratasConVencido>>,
  hoy: Date
): Promise<void> {
  try {
    const cliente = { id: nueva.cliente.id, nombre: nueva.cliente.nombre, telefono: nueva.cliente.telefono };
    const desglose = desgloseOtrasLiquidadas(otras, hoy);
    const entrega = await prepararComprobanteEntrega({
      ownerId,
      cliente,
      contrataId: nueva.id,
      texto: (nombreApp) =>
        mensajeEntrega({
          nombreApp,
          clienteNombre: cliente.nombre,
          tipo: nueva.tipo,
          monto: nueva.monto,
          abono: nueva.abono,
          numCuotas: nueva.numCuotas,
          descuentos,
          beneficiario: nueva.beneficiario?.nombre ?? null,
          fecha: hoy,
          pagos: nueva.pagos.map((p) => ({ numeroCuota: p.numeroCuota, fecha: anclarFechaCliente(p.fechaProgramada) })),
        }),
    });
    const cobro =
      desglose.length > 0
        ? await prepararReciboCobro({
            ownerId,
            cliente,
            pagoIds: otras.flatMap((c) => cuotasVencidasOVigentes(c.pagos, hoy).map((p) => p.id)),
            armar: () => ({ total: round2(desglose.reduce((s, c) => s + c.subtotal, 0)), contratas: desglose }),
          })
        : null;
    await encolarRecibosAparte([entrega, cobro]);
  } catch {
    // El recibo nunca tumba la entrega: la pantalla ofrece mandarlo a mano.
  }
}

type ActualizarInput = Partial<CrearInput>;

export async function actualizarContrata(
  ownerId: string,
  id: string,
  input: ActualizarInput
): Promise<ContrataConDatos> {
  const actual = await getContrata(ownerId, id);
  const errMontos = errorDeMontos(input.monto ?? actual.monto, input.abono ?? actual.abono);
  if (errMontos) throw new HttpError(400, errMontos);
  const config = await getConfig(ownerId);

  const tipo = input.tipo ?? actual.tipo;
  const numCuotas = input.numCuotas ?? actual.numCuotas;
  const fechaInicio = input.fechaInicio
    ? new Date(input.fechaInicio)
    : actual.fechaInicio;

  // ¿Cambió algo que afecte el calendario de pagos?
  const recalcular =
    input.tipo !== undefined ||
    input.numCuotas !== undefined ||
    input.fechaInicio !== undefined;

  return prisma.$transaction(async (tx) => {
    if (recalcular) {
      const fechas = calcularFechasPago(
        tipo,
        config.modoFechasQuincenal,
        fechaInicio,
        numCuotas,
        config.diaCobroSemanal
      );
      // Preserva el estado pagado por número de cuota.
      const pagadoPrev = new Map(
        actual.pagos.map((p) => [p.numeroCuota, p])
      );
      // Las cuotas con dinero registrado no se pueden quedar fuera: al
      // recalendarizar se borran y se recrean, y lo abonado en ellas se
      // perdería del historial y de lo cobrado.
      const ultimaConDinero = actual.pagos
        .filter((p) => p.pagado || p.montoAbonado > 0)
        .reduce((m, p) => Math.max(m, p.numeroCuota), 0);
      if (numCuotas < ultimaConDinero) {
        throw new HttpError(
          400,
          `No puedes dejar ${numCuotas} cuotas: la cuota ${ultimaConDinero} ya tiene pagos registrados.`
        );
      }
      await tx.pago.deleteMany({ where: { contrataId: id } });
      await tx.pago.createMany({
        data: fechas.map((fechaProgramada, i) => {
          const prev = pagadoPrev.get(i + 1);
          return {
            contrataId: id,
            numeroCuota: i + 1,
            fechaProgramada,
            pagado: prev?.pagado ?? false,
            fechaPago: prev?.pagado ? prev.fechaPago : null,
            // Antes no se copiaba: las cuotas pagadas quedaban en $0 abonado
            // (no contaban en cobrado ni ganancia) y los abonos parciales de
            // las pendientes se perdían. Monitor → Calidad de datos.
            montoAbonado: prev?.montoAbonado ?? 0,
          };
        }),
      });
    }

    return tx.contrata.update({
      where: { id },
      data: {
        tipo,
        numCuotas,
        fechaInicio,
        mes: recalcular
          ? format(fechaInicio, "LLLL yyyy", { locale: es })
          : actual.mes,
        ...(input.monto !== undefined ? { monto: input.monto } : {}),
        ...(input.abono !== undefined ? { abono: input.abono } : {}),
        ...(input.notas !== undefined ? { notas: input.notas } : {}),
        ...(input.clienteId
          ? {
              clienteId: (
                await resolverClienteId(ownerId, { clienteId: input.clienteId }, tx)
              ),
            }
          : {}),
      },
      include: includeDatos,
    });
  });
}

export async function eliminarContrata(
  ownerId: string,
  id: string
): Promise<void> {
  await getContrata(ownerId, id); // valida propiedad
  await prisma.contrata.delete({ where: { id } });
}

/** Alterna el estado pagado de una cuota (pago completo de un toque). */
export async function togglePago(
  ownerId: string,
  contrataId: string,
  numeroCuota: number
): Promise<ContrataConDatos> {
  const contrata = await getContrata(ownerId, contrataId);
  if (contrata.convertidaADeuda) {
    throw new HttpError(409, "Esta contrata ya se pasó a Deudores: registra el abono en el deudor.");
  }
  const pago = contrata.pagos.find((p) => p.numeroCuota === numeroCuota);
  if (!pago) throw new HttpError(404, "Cuota no encontrada");

  const pagado = !pago.pagado;
  const escritura = () => [
    prisma.pago.update({
      // Solo si la cuota sigue como se leyó (dos toques al mismo tiempo no la alternan dos veces).
      where: { id: pago.id, pagado: pago.pagado, montoAbonado: pago.montoAbonado },
      data: {
        pagado,
        fechaPago: pagado ? new Date() : null,
        montoAbonado: pagado ? contrata.abono : 0,
      },
    }),
  ];
  if (!pagado) {
    await guardarCobro(escritura, null);
    await revertirRecibos(ownerId, [pago.id]);
    return getContrata(ownerId, contrataId);
  }
  const cobrado = Math.round((contrata.abono - pago.montoAbonado) * 100) / 100;
  const recibo =
    cobrado > 0
      ? await prepararReciboCobro({
          ownerId,
          cliente: contrata.cliente,
          pagoIds: [pago.id],
          armar: () => ({
            total: cobrado,
            contratas: [cobroDeContrata(contrata, [{ numeroCuota, monto: cobrado, quedaPagada: true }])],
          }),
        })
      : null;
  await guardarCobro(escritura, recibo);
  return getContrata(ownerId, contrataId);
}

/**
 * Registra un abono (parcial o total) sobre una cuota. Suma al monto ya
 * abonado; la cuota queda "pagado" cuando el acumulado alcanza el abono
 * esperado de la contrata.
 */
export async function abonarPago(
  ownerId: string,
  contrataId: string,
  numeroCuota: number,
  monto: number
): Promise<ContrataConDatos> {
  if (monto <= 0) throw new HttpError(400, "El abono debe ser mayor a 0");
  const contrata = await getContrata(ownerId, contrataId);
  // Pantalla desfasada: la contrata ya pasó a Deudores y su saldo vive en el
  // deudor; cobrar aquí lo contaría dos veces.
  if (contrata.convertidaADeuda) {
    throw new HttpError(409, "Esta contrata ya se pasó a Deudores: registra el abono en el deudor.");
  }
  // Ya pagada → se rechaza (segundo toque); sobrante → a las siguientes cuotas.
  const reparto = repartirAbonoCuota(contrata.pagos, contrata.abono, numeroCuota, monto);
  if (!reparto.ok) {
    throw new HttpError(reparto.motivo === "sin_cuota" ? 404 : 409, mensajeRechazoAbono(reparto, numeroCuota));
  }
  const { aplicaciones } = reparto;
  const ahora = new Date();

  const recibo = await prepararReciboCobro({
    ownerId,
    cliente: contrata.cliente,
    pagoIds: aplicaciones.map((a) => a.pagoId),
    armar: () => ({
      total: monto,
      contratas: [
        cobroDeContrata(
          contrata,
          aplicaciones.map((a) => ({ numeroCuota: a.numeroCuota, monto: a.montoAplicado, quedaPagada: a.quedaPagada }))
        ),
      ],
    }),
  });
  await guardarCobro(
    () =>
      aplicaciones.map((a) =>
        // Solo si la cuota sigue como se leyó: dos envíos al mismo tiempo no la cobran dos veces.
        prisma.pago.update({
          where: { id: a.pagoId, montoAbonado: a.previo.montoAbonado, pagado: a.previo.pagado },
          data: {
            montoAbonado: Math.round((a.previo.montoAbonado + a.montoAplicado) * 100) / 100,
            pagado: a.quedaPagada,
            ...(a.quedaPagada ? { fechaPago: ahora } : {}),
          },
        })
      ),
    recibo
  );
  return getContrata(ownerId, contrataId);
}

/** Revierte una cuota a pendiente sin abonos (corrige un error de captura). */
export async function limpiarPago(
  ownerId: string,
  contrataId: string,
  numeroCuota: number
): Promise<ContrataConDatos> {
  const contrata = await getContrata(ownerId, contrataId);
  // Su saldo ya se pasó a Deudores: reabrir una cuota lo contaría dos veces.
  if (contrata.convertidaADeuda) {
    throw new HttpError(409, "Esta contrata ya se pasó a Deudores; no se pueden revertir sus cuotas");
  }
  const pago = contrata.pagos.find((p) => p.numeroCuota === numeroCuota);
  if (!pago) throw new HttpError(404, "Cuota no encontrada");

  await prisma.pago.update({
    where: { id: pago.id },
    data: { montoAbonado: 0, pagado: false, fechaPago: null },
  });
  await revertirRecibos(ownerId, [pago.id]);
  return getContrata(ownerId, contrataId);
}

export type ConversionADeuda = {
  contrata: ContrataConDatos;
  deudorId: string;
  deudorNombre: string;
  montoTransferido: number;
  deudaAcumulada: number;
};

/**
 * Marca el saldo pendiente de una contrata como deuda: crea (o suma a) el
 * registro de Deudor con el mismo nombre que el cliente. Es un proceso
 * manual — no se dispara automáticamente al vencer el plazo.
 */
export async function convertirADeuda(
  ownerId: string,
  contrataId: string
): Promise<ConversionADeuda> {
  const contrata = await getContrata(ownerId, contrataId);
  if (contrata.convertidaADeuda) {
    throw new HttpError(400, "Esta contrata ya fue marcada como deuda");
  }
  const saldo = saldoPendiente(contrata.pagos, contrata.abono);
  if (saldo <= 0) {
    throw new HttpError(400, "Esta contrata no tiene saldo pendiente");
  }

  const nombre = contrata.cliente.nombre.trim().toUpperCase();

  const resultado = await prisma.$transaction(async (tx) => {
    // El teléfono del cliente pasa al deudor (si no tenía uno): es a quien
    // se le mandan los recordatorios de abono.
    const telefono = contrata.cliente.telefono?.trim() || null;
    let deudor = await tx.deudor.findFirst({ where: { ownerId, nombre } });
    if (deudor) {
      deudor = await tx.deudor.update({
        where: { id: deudor.id },
        data: {
          deudaInicial: { increment: saldo },
          ...(!deudor.telefono && telefono ? { telefono } : {}),
        },
      });
    } else {
      deudor = await tx.deudor.create({
        data: {
          ownerId,
          nombre,
          telefono,
          deudaInicial: saldo,
          notas: `Generada desde contrata ${contrata.tipo.toLowerCase()} de ${contrata.mes}`,
        },
      });
    }

    const contrataActualizada = await tx.contrata.update({
      where: { id: contrataId },
      data: { convertidaADeuda: true, deudorId: deudor.id },
      include: includeDatos,
    });

    return { deudor, contrataActualizada };
  });

  return {
    contrata: resultado.contrataActualizada,
    deudorId: resultado.deudor.id,
    deudorNombre: resultado.deudor.nombre,
    montoTransferido: saldo,
    deudaAcumulada: resultado.deudor.deudaInicial,
  };
}

// ---------------------------------------------------------------------------
// Renovación / unificación de contratas
// ---------------------------------------------------------------------------

type NuevaContrataInput = BeneficiarioInput & {
  tipo: TipoContrata;
  monto: number;
  abono: number;
  fechaInicio: string;
  numCuotas: number;
  notas?: string | null;
  id?: string;
  fechaCaptura?: string;
};

/** Todas las contratas del cliente con saldo pendiente > 0 y no liquidadas/convertidas. */
export async function contratasConSaldo(
  ownerId: string,
  clienteId: string,
  excluirId?: string
) {
  const contratas = await prisma.contrata.findMany({
    where: {
      ownerId,
      clienteId,
      convertidaADeuda: false,
      ...(excluirId ? { id: { not: excluirId } } : {}),
    },
    include: { pagos: true },
  });
  return contratas
    .map((c) => ({ ...c, saldo: saldoPendiente(c.pagos, c.abono) }))
    .filter((c) => c.saldo > 0);
}

/**
 * Contratas del cliente con cuotas vencidas, vigentes o próximas a vencer
 * (mismo `DIAS_ANTICIPACION_COBRO` que usa Ruta). A diferencia de
 * `contratasConSaldo`, `saldo` aquí solo cubre esas cuotas, no el total
 * restante de la contrata — se usa para la opción "incluir otras" al
 * renovar, que no debe liquidar contratas al corriente por adelantado.
 */
export async function contratasConVencido(
  ownerId: string,
  clienteId: string,
  excluirId?: string,
  hoy: Date = new Date()
) {
  const contratas = await prisma.contrata.findMany({
    where: {
      ownerId,
      clienteId,
      convertidaADeuda: false,
      ...(excluirId ? { id: { not: excluirId } } : {}),
    },
    include: { pagos: true, beneficiario: { select: { id: true, nombre: true } } },
  });
  return contratas
    .map((c) => ({ ...c, saldo: montoVencidoOVigente(c.pagos, c.abono, hoy) }))
    .filter((c) => c.saldo > 0);
}

/**
 * Traduce el resultado de `contratasConVencido` al mismo formato que arma
 * `mensajeCobro` (ver `services/cobros.ts`) — cuota por cuota, no solo el
 * total. Sin esto, lo que se cobra de las "otras contratas" al renovar o al
 * crear una contrata con `incluirOtras` no tenía ningún recibo: el cliente
 * se quedaba sin comprobante de que esas cuotas específicas quedaron
 * cubiertas, aunque el dinero sí se haya descontado.
 */
function desgloseOtrasLiquidadas(
  otras: Awaited<ReturnType<typeof contratasConVencido>>,
  hoy: Date
): ContrataResumenCobro[] {
  return otras.map((c) => ({
    contrataId: c.id,
    tipo: c.tipo,
    numCuotas: c.numCuotas,
    montoContrata: c.monto,
    ...(c.beneficiario ? { beneficiario: c.beneficiario.nombre, beneficiarioId: c.beneficiario.id } : {}),
    saldoTrasCobro: Math.max(0, round2(saldoPendiente(c.pagos, c.abono) - c.saldo)),
    cuotas: cuotasVencidasOVigentes(c.pagos, hoy).map((p) => ({
      numeroCuota: p.numeroCuota,
      monto: round2(c.abono - p.montoAbonado),
    })),
    subtotal: c.saldo,
  }));
}

/** Crea la contrata nueva (misma mecánica que crearContrata) dentro de una transacción. */
async function crearContrataTx(
  tx: Prisma.TransactionClient,
  ownerId: string,
  clienteId: string,
  input: NuevaContrataInput,
  config: Awaited<ReturnType<typeof getConfig>>
) {
  // Cubre renovar y unificar (ambas crean la contrata nueva por aquí).
  const errMontos = errorDeMontos(input.monto, input.abono);
  if (errMontos) throw new HttpError(400, errMontos);
  const fechaInicio = new Date(input.fechaInicio);
  const fechas = calcularFechasPago(
    input.tipo,
    config.modoFechasQuincenal,
    fechaInicio,
    input.numCuotas,
    config.diaCobroSemanal
  );
  const mes = format(fechaInicio, "LLLL yyyy", { locale: es });
  const beneficiarioId = await resolverBeneficiario(tx, ownerId, clienteId, input);
  return tx.contrata.create({
    data: {
      ...(input.id ? { id: input.id } : {}),
      ownerId,
      clienteId,
      tipo: input.tipo,
      monto: input.monto,
      abono: input.abono,
      fechaInicio,
      numCuotas: input.numCuotas,
      mes,
      beneficiarioId,
      notas: input.notas ?? null,
      pagos: {
        create: fechas.map((fechaProgramada, i) => ({
          numeroCuota: i + 1,
          fechaProgramada,
        })),
      },
    },
    include: includeDatos,
  });
}

/** Marca como pagadas (pago completo) todas las cuotas no pagadas de una contrata. */
async function liquidarContrataTx(
  tx: Prisma.TransactionClient,
  contrata: { id: string; abono: number; pagos: { id: string; pagado: boolean }[] }
) {
  const ahora = new Date();
  const pendientes = contrata.pagos.filter((p) => !p.pagado);
  for (const p of pendientes) {
    await tx.pago.update({
      where: { id: p.id },
      data: { pagado: true, montoAbonado: contrata.abono, fechaPago: ahora },
    });
  }
}

/**
 * Marca como pagadas únicamente las cuotas vencidas, vigentes o próximas a
 * vencer (mismo criterio que `contratasConVencido`, para liquidar
 * exactamente lo que el checkbox mostró) de una contrata; las cuotas más
 * allá de esa ventana quedan intactas y la contrata sigue activa.
 */
async function liquidarVencidasTx(
  tx: Prisma.TransactionClient,
  contrata: {
    id: string;
    abono: number;
    pagos: { id: string; pagado: boolean; fechaProgramada: Date }[];
  },
  hoy: Date = new Date()
) {
  const ahora = new Date();
  const vencidas = cuotasVencidasOVigentes(contrata.pagos, hoy);
  for (const p of vencidas) {
    await tx.pago.update({
      where: { id: p.id },
      data: { pagado: true, montoAbonado: contrata.abono, fechaPago: ahora },
    });
  }
}

export type ResultadoRenovacion = {
  nuevaContrata: ContrataConDatos;
  montoEntregado: number;
  saldoLiquidado: number;
  contratasLiquidadas: number;
  /** Cuota por cuota de lo cobrado en las "otras contratas" (vacío si
   *  `incluirOtras` era false o no había nada que cubrir) — para poder
   *  mandarle al cliente un recibo de ESE cobro, aparte del comprobante de
   *  la contrata nueva. */
  otrasLiquidadas: ContrataResumenCobro[];
};

/**
 * Renueva una contrata antes de tiempo: crea una contrata nueva y marca como
 * pagada (liquidada) la contrata original. Si `incluirOtras` es true, también
 * cubre las cuotas vencidas, vigentes o próximas a vencer del resto de las
 * contratas activas del mismo cliente — no su saldo completo, que sigue
 * corriendo con normalidad.
 */
export async function renovarContrata(
  ownerId: string,
  contrataId: string,
  input: NuevaContrataInput,
  incluirOtras: boolean
): Promise<ResultadoRenovacion> {
  const existente = await contrataYaCreada(ownerId, input.id);
  if (existente) {
    // Ya aplicada (ver contrataYaCreada): las liquidaciones fueron en la
    // misma transacción, no hay nada más que hacer.
    return {
      nuevaContrata: existente,
      montoEntregado: 0,
      saldoLiquidado: 0,
      contratasLiquidadas: 0,
      otrasLiquidadas: [],
    };
  }
  const original = await getContrata(ownerId, contrataId);
  if (original.convertidaADeuda) {
    throw new HttpError(400, "Esta contrata ya fue convertida a deuda");
  }
  const saldoOriginal = saldoPendiente(original.pagos, original.abono);
  if (saldoOriginal <= 0) {
    throw new HttpError(400, "Esta contrata no tiene saldo pendiente");
  }

  const hoy = hoyDeCaptura(input.fechaCaptura);
  const otras = incluirOtras
    ? await contratasConVencido(ownerId, original.clienteId, contrataId, hoy)
    : [];
  const saldoTotal =
    round2(saldoOriginal) + round2(otras.reduce((s, c) => s + c.saldo, 0));

  if (input.monto < saldoTotal) {
    throw new HttpError(
      400,
      `El monto debe cubrir el saldo pendiente (${saldoTotal})`
    );
  }

  const config = await getConfig(ownerId);

  const resultado = await prisma.$transaction(async (tx) => {
    const nueva = await crearContrataTx(
      tx,
      ownerId,
      original.clienteId,
      input,
      config
    );
    await liquidarContrataTx(tx, original);
    for (const c of otras) {
      await liquidarVencidasTx(tx, c, hoy);
    }
    return nueva;
  });

  await encolarRecibosDeEntrega(
    ownerId,
    resultado,
    { liquidacionAnterior: round2(saldoOriginal), cobroOtras: round2(otras.reduce((s, c) => s + c.saldo, 0)) },
    otras,
    hoy
  );

  return {
    nuevaContrata: resultado,
    montoEntregado: round2(input.monto - saldoTotal),
    saldoLiquidado: saldoTotal,
    contratasLiquidadas: 1 + otras.length,
    otrasLiquidadas: desgloseOtrasLiquidadas(otras, hoy),
  };
}

/**
 * Unifica dos o más contratas del mismo cliente en una nueva: crea la
 * contrata nueva y marca como pagadas todas las seleccionadas.
 */
export async function unificarContratas(
  ownerId: string,
  clienteId: string,
  contrataIds: string[],
  input: NuevaContrataInput
): Promise<ResultadoRenovacion> {
  const existente = await contrataYaCreada(ownerId, input.id);
  if (existente) {
    // Ya aplicada (ver contrataYaCreada): las liquidaciones fueron en la
    // misma transacción, no hay nada más que hacer.
    return {
      nuevaContrata: existente,
      montoEntregado: 0,
      saldoLiquidado: 0,
      contratasLiquidadas: 0,
      otrasLiquidadas: [],
    };
  }
  if (contrataIds.length < 2) {
    throw new HttpError(400, "Selecciona al menos dos contratas para unificar");
  }

  const contratas = await prisma.contrata.findMany({
    where: {
      id: { in: contrataIds },
      ownerId,
      clienteId,
      convertidaADeuda: false,
    },
    include: { pagos: true },
  });
  if (contratas.length !== contrataIds.length) {
    throw new HttpError(400, "Alguna contrata seleccionada no es válida");
  }

  const conSaldo = contratas.map((c) => ({
    ...c,
    saldo: saldoPendiente(c.pagos, c.abono),
  }));
  const saldoTotal = round2(conSaldo.reduce((s, c) => s + c.saldo, 0));
  if (saldoTotal <= 0) {
    throw new HttpError(400, "Las contratas seleccionadas no tienen saldo pendiente");
  }
  if (input.monto < saldoTotal) {
    throw new HttpError(
      400,
      `El monto debe cubrir el saldo pendiente (${saldoTotal})`
    );
  }

  const config = await getConfig(ownerId);

  const resultado = await prisma.$transaction(async (tx) => {
    const nueva = await crearContrataTx(tx, ownerId, clienteId, input, config);
    for (const c of conSaldo) {
      await liquidarContrataTx(tx, c);
    }
    return nueva;
  });

  await encolarRecibosDeEntrega(
    ownerId,
    resultado,
    { liquidacionAnterior: saldoTotal, contratasAnteriores: conSaldo.length },
    [],
    hoyDeCaptura(input.fechaCaptura)
  );

  return {
    nuevaContrata: resultado,
    montoEntregado: round2(input.monto - saldoTotal),
    saldoLiquidado: saldoTotal,
    contratasLiquidadas: conSaldo.length,
    // Unificar no tiene concepto de "otras contratas": las que se liquidan
    // aquí SON el propósito de la acción (ya representadas en
    // `nuevaContrata`), no un cobro colateral que necesite su propio recibo.
    otrasLiquidadas: [],
  };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
