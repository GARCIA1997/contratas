export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { handleApiError } from "@/lib/api";
import { withIdempotency } from "@/lib/idempotency";
import { pasarADeudorSchema } from "@/lib/validaciones";
import { pasarClienteADeudor } from "@/lib/services/pase-deudor";
import { registrarAuditoria, ipDeRequest } from "@/lib/audit";

type Params = { params: { id: string } };

/** Pasa al cliente a Deudores con el saldo de todas sus contratas activas. */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAdmin();
    const confirmado = pasarADeudorSchema.parse(await req.json());
    const resultado = await withIdempotency(
      req,
      user.ownerId,
      `clientes/${params.id}/pasar-a-deudor`,
      () => pasarClienteADeudor(user.ownerId, params.id, confirmado),
      { total: confirmado.total }
    );
    await registrarAuditoria({
      actor: user,
      accion: "cliente.pasarADeudor",
      entidad: "Cliente",
      entidadId: params.id,
      detalle: { ...resultado, monto: resultado.montoTransferido, contrataIds: confirmado.contrataIds },
      ip: ipDeRequest(req),
    });
    return NextResponse.json(resultado);
  } catch (error) {
    return handleApiError(error);
  }
}
