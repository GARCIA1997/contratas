export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { requireMonitor } from "@/lib/monitor/datos";
import { corregirCuotaMonitor, getDetalleContrataMonitor } from "@/lib/monitor/contrata-detalle";

/** Detalle de una contrata (por id de contrata o de cuota) para el monitor. */
export async function GET(req: NextRequest) {
  try {
    await requireMonitor();
    const id = z.string().min(1).max(60).parse(req.nextUrl.searchParams.get("id"));
    const detalle = await getDetalleContrataMonitor(id);
    if (!detalle) return NextResponse.json({ error: "La contrata ya no existe" }, { status: 404 });
    return NextResponse.json(detalle);
  } catch (error) {
    return handleApiError(error);
  }
}

const schema = z.object({
  accion: z.literal("corregir_cuota"),
  pagoId: z.string().min(1).max(60),
  montoAbonado: z.number().min(0),
  motivo: z.string().trim().max(300).optional().nullable(),
});

/** Corrige lo abonado a una cuota (queda en la auditoría del espacio). */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireMonitor();
    const a = schema.parse(await req.json());
    await corregirCuotaMonitor(actor, a.pagoId, a.montoAbonado, a.motivo || null);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
