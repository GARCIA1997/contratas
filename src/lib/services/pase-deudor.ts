import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/session";
import { saldoPendiente } from "@/lib/contrata";

export type ResultadoPaseADeudor = {
  deudorId: string;
  deudorNombre: string;
  montoTransferido: number;
  deudaAcumulada: number;
  contratas: number;
};

const TOLERANCIA = 0.01;

/**
 * Deudor que ya corresponde a este cliente: el ligado a sus contratas en
 * deuda o, si no hay, uno con su mismo nombre. Se descarta el que tenga
 * contratas de OTRO cliente: es un homónimo y se le cargaría deuda ajena.
 */
async function buscarDeudorDelCliente(
  tx: Prisma.TransactionClient,
  ownerId: string,
  cliente: { id: string; nombre: string }
) {
  const ligado = await tx.deudor.findFirst({
    where: { ownerId, contratas: { some: { clienteId: cliente.id } } },
    orderBy: { creadoEn: "desc" },
  });
  if (ligado) return ligado;
  return tx.deudor.findFirst({
    where: { ownerId, nombre: cliente.nombre, contratas: { none: { clienteId: { not: cliente.id } } } },
  });
}

async function sumarDeuda(
  tx: Prisma.TransactionClient,
  ownerId: string,
  cliente: { id: string; nombre: string; telefono: string | null },
  monto: number,
  numContratas: number
) {
  const nombre = cliente.nombre.trim().toUpperCase();
  const telefono = cliente.telefono?.trim() || null;
  const existente = await buscarDeudorDelCliente(tx, ownerId, { id: cliente.id, nombre });
  if (existente) {
    return tx.deudor.update({
      where: { id: existente.id },
      data: {
        deudaInicial: { increment: monto },
        ...(!existente.telefono && telefono ? { telefono } : {}),
      },
    });
  }
  return tx.deudor.create({
    data: {
      ownerId,
      nombre,
      telefono,
      deudaInicial: monto,
      notas: `Generada desde el perfil del cliente (${numContratas} contrata${numContratas === 1 ? "" : "s"})`,
    },
  });
}

/**
 * Pasa al cliente a Deudores con la suma de todas sus contratas activas,
 * estén vencidas o no. Todo o nada: si el saldo o las contratas ya no son
 * los que el usuario confirmó (otro teléfono cobró mientras tanto), no se
 * mueve nada y se le pide revisar de nuevo.
 */
export async function pasarClienteADeudor(
  ownerId: string,
  clienteId: string,
  confirmado: { contrataIds: string[]; total: number }
): Promise<ResultadoPaseADeudor> {
  return prisma.$transaction(async (tx) => {
    const cliente = await tx.cliente.findFirst({
      where: { id: clienteId, ownerId },
      include: { contratas: { where: { convertidaADeuda: false }, include: { pagos: true } } },
    });
    if (!cliente) throw new HttpError(404, "Cliente no encontrado");

    const conSaldo = cliente.contratas
      .map((c) => ({ id: c.id, saldo: saldoPendiente(c.pagos, c.abono) }))
      .filter((c) => c.saldo > 0);
    if (conSaldo.length === 0) throw new HttpError(400, "El cliente no tiene contratas activas con saldo");

    const total = Math.round(conSaldo.reduce((s, c) => s + c.saldo, 0) * 100) / 100;
    const vistas = new Set(confirmado.contrataIds);
    const cambio =
      vistas.size !== conSaldo.length ||
      conSaldo.some((c) => !vistas.has(c.id)) ||
      Math.abs(total - confirmado.total) > TOLERANCIA;
    if (cambio) throw new HttpError(409, "El saldo del cliente cambió. Revisa el resumen y vuelve a confirmar.");

    const deudor = await sumarDeuda(tx, ownerId, cliente, total, conSaldo.length);
    const { count } = await tx.contrata.updateMany({
      where: { id: { in: conSaldo.map((c) => c.id) }, ownerId, convertidaADeuda: false },
      data: { convertidaADeuda: true, deudorId: deudor.id },
    });
    // Otra petición las convirtió entre la lectura y aquí: se deshace todo,
    // o la deuda quedaría sumada dos veces.
    if (count !== conSaldo.length) throw new HttpError(409, "El cliente ya se está pasando a Deudores.");

    return {
      deudorId: deudor.id,
      deudorNombre: deudor.nombre,
      montoTransferido: total,
      deudaAcumulada: deudor.deudaInicial,
      contratas: count,
    };
  });
}
