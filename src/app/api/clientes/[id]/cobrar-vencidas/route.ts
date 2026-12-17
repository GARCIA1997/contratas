export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireUser, requireAdmin } from "@/lib/session";
import { handleApiError } from "@/lib/api";
import { withIdempotency } from "@/lib/idempotency";
import {
  ejecutarCobroVencidas,
  previewCobroVencidas,
} from "@/lib/services/cobros";
import { leerPersonas } from "@/lib/cobro-por-persona";
import { hoyDelCobro } from "@/lib/whatsapp-auto/contexto-operacion";

type Params = { params: { id: string } };

/** Vista previa: total y cuotas vencidas de las contratas del cliente. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireUser();
    const preview = await previewCobroVencidas(user.ownerId, params.id);
    return NextResponse.json(preview);
  } catch (error) {
    return handleApiError(error);
  }
}

/** Marca como pagadas todas las cuotas vencidas del cliente (pago completo). */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAdmin();
    // Sin cuerpo (versiones anteriores de la app) = todas las personas.
    const body = await req.json().catch(() => ({}));
    const resultado = await withIdempotency(
      req,
      user.ownerId,
      `clientes/${params.id}/cobrar-vencidas`,
      // Las cuotas vencidas AL DÍA EN QUE SE CAPTURÓ (cola offline), no al de subida.
      () => ejecutarCobroVencidas(user.ownerId, params.id, hoyDelCobro(), leerPersonas(body?.personas)),
      body?.personas ? { personas: body.personas } : {}
    );
    return NextResponse.json(resultado);
  } catch (error) {
    return handleApiError(error);
  }
}
