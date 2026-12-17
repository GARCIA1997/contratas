import { prisma } from "@/lib/prisma";
import { HttpError, type SessionUser } from "@/lib/session";
import { etiquetaOperacion } from "@/lib/monitor/datos";

/**
 * Detalle de una contrata para el monitor (Calidad → "Detalle"): sus cuotas,
 * cada movimiento que la tocó (con pantalla/botón y monto, ver `origen`) y
 * las correcciones hechas desde aquí. Acepta el id de la contrata o el de
 * una de sus cuotas, porque las revisiones de Calidad usan uno u otro.
 */
export async function getDetalleContrataMonitor(id: string) {
  const pago = await prisma.pago.findUnique({ where: { id }, select: { contrataId: true } });
  const contrataId = pago?.contrataId ?? id;
  const contrata = await prisma.contrata.findUnique({
    where: { id: contrataId },
    include: {
      cliente: { select: { id: true, nombre: true, telefono: true } },
      owner: { select: { nombre: true } },
      beneficiario: { select: { nombre: true } },
      pagos: { orderBy: { numeroCuota: "asc" } },
    },
  });
  if (!contrata) return null;

  const [operaciones, correcciones] = await Promise.all([
    prisma.processedOperation.findMany({
      where: {
        ownerId: contrata.ownerId,
        OR: [
          { endpoint: { startsWith: `contratas/${contrata.id}/` } },
          // Cobros hechos desde el cliente (cobrar pendiente, abono repartido).
          { endpoint: { startsWith: `clientes/${contrata.clienteId}/` } },
        ],
        creadoEn: { gte: contrata.creadoEn },
      },
      orderBy: { creadoEn: "asc" },
      select: { id: true, endpoint: true, origen: true, solicitud: true, completada: true, creadoEn: true, resultado: true },
    }),
    prisma.auditLog.findMany({
      where: { entidad: "Contrata", entidadId: contrata.id, accion: "monitor.corregir_cuota" },
      orderBy: { creadoEn: "asc" },
    }),
  ]);

  return {
    contrata: {
      id: contrata.id,
      espacio: contrata.owner.nombre,
      cliente: contrata.cliente,
      beneficiario: contrata.beneficiario?.nombre ?? null,
      tipo: contrata.tipo,
      monto: contrata.monto,
      abono: contrata.abono,
      numCuotas: contrata.pagos.length,
      convertidaADeuda: contrata.convertidaADeuda,
      creadoEn: contrata.creadoEn.toISOString(),
    },
    pagos: contrata.pagos.map((p) => ({
      id: p.id,
      numeroCuota: p.numeroCuota,
      fechaProgramada: p.fechaProgramada.toISOString(),
      fechaPago: p.fechaPago?.toISOString() ?? null,
      pagado: p.pagado,
      montoAbonado: p.montoAbonado,
      destacada: p.id === id,
    })),
    operaciones: operaciones.map((o) => ({
      id: o.id,
      creadoEn: o.creadoEn.toISOString(),
      titulo: etiquetaOperacion(o.endpoint),
      cuota: Number(o.endpoint.match(/\/pagos\/(\d+)\//)?.[1]) || null,
      origen: o.origen,
      monto: typeof (o.solicitud as { monto?: unknown } | null)?.monto === "number" ? (o.solicitud as { monto: number }).monto : null,
      completada: o.completada,
      // Cómo quedó cada cuota de ESTA contrata justo después (solo los movimientos de la contrata guardan la contrata entera).
      despues: cuotasDespues(o.resultado, contrata.id),
    })),
    correcciones: correcciones.map((c) => ({
      id: c.id,
      creadoEn: c.creadoEn.toISOString(),
      actor: c.actorNombre,
      detalle: c.detalle as { cuota: number; antes: number; despues: number; motivo: string | null } | null,
    })),
  };
}

function cuotasDespues(resultado: unknown, contrataId: string): Record<number, number> | null {
  const r = resultado as { id?: string; pagos?: { numeroCuota: number; montoAbonado: number }[] } | null;
  if (!r || r.id !== contrataId || !Array.isArray(r.pagos)) return null;
  return Object.fromEntries(r.pagos.map((p) => [p.numeroCuota, p.montoAbonado]));
}

export type DetalleContrataMonitor = NonNullable<Awaited<ReturnType<typeof getDetalleContrataMonitor>>>;

/**
 * Corrige lo abonado a una cuota desde el monitor (p. ej. un cobro aplicado
 * dos veces). Queda en la bitácora de auditoría del espacio con el antes, el
 * después, quién y por qué. La cuota queda pagada si el monto llega al abono.
 */
export async function corregirCuotaMonitor(
  actor: SessionUser,
  pagoId: string,
  montoAbonado: number,
  motivo: string | null
) {
  const pago = await prisma.pago.findUnique({
    where: { id: pagoId },
    include: { contrata: { select: { id: true, ownerId: true, abono: true, convertidaADeuda: true } } },
  });
  if (!pago) throw new HttpError(404, "Cuota no encontrada");
  const { contrata } = pago;
  if (contrata.convertidaADeuda) throw new HttpError(400, "La contrata ya pasó a deuda: corrígela desde Deudores");
  const monto = Math.round(montoAbonado * 100) / 100;
  if (!Number.isFinite(monto) || monto < 0 || monto > contrata.abono + 0.01) {
    throw new HttpError(400, `El monto debe estar entre $0 y el abono de la cuota ($${contrata.abono})`);
  }
  const pagado = monto >= contrata.abono - 0.01;
  await prisma.$transaction([
    prisma.pago.update({
      // Si alguien cobró la cuota mientras se corregía, no se pisa (P2025 → 409 abajo).
      where: { id: pago.id, montoAbonado: pago.montoAbonado, pagado: pago.pagado },
      data: {
        montoAbonado: monto,
        pagado,
        fechaPago: pagado ? pago.fechaPago ?? new Date() : monto > 0 ? pago.fechaPago : null,
      },
    }),
    prisma.auditLog.create({
      data: {
        // En la bitácora del espacio de la contrata, no en la del monitor.
        ownerId: contrata.ownerId,
        actorId: actor.id,
        actorNombre: actor.nombre ? `${actor.nombre} (monitor)` : "Monitor",
        accion: "monitor.corregir_cuota",
        entidad: "Contrata",
        entidadId: contrata.id,
        detalle: { cuota: pago.numeroCuota, antes: pago.montoAbonado, despues: monto, motivo },
      },
    }),
  ]).catch((e) => {
    if ((e as { code?: string })?.code === "P2025") {
      throw new HttpError(409, "La cuota cambió mientras la corregías. Recarga y vuelve a intentarlo.");
    }
    throw e;
  });
}
