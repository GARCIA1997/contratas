export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/api";
import { guardarApagadas, obtenerApagadas } from "@/lib/services/notificaciones";

// Los incidentes de WhatsApp no se apagan aquí: son fallas graves y solo
// llegan a quien tiene acceso al monitor.
const schema = z.object({
  apagadas: z.array(z.enum(["COBROS_HOY", "RESPUESTA_DEUDOR", "RESUMEN_SEMANAL"])).max(3),
});

/** Preferencias propias de cada persona: por eso basta con tener sesión, sin ser ADMIN. */
export async function GET() {
  try {
    const user = await requireUser();
    return NextResponse.json({ apagadas: await obtenerApagadas(user.id) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requireUser();
    const { apagadas } = schema.parse(await req.json());
    await guardarApagadas(user.id, Array.from(new Set(apagadas)));
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
