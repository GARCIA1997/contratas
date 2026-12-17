export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { requireAdmin } from "@/lib/session";
import { esquemaCobranza } from "@/lib/whatsapp-auto/cobranza";
import { accionCobranza, estadoCobranza, guardarCobranza } from "@/lib/whatsapp-auto/cobranza-servidor";

type Ctx = { params: { id: string } };

/** Cobranza insistente del deudor: configuración, estado y respuestas. Solo administradores. */
export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAdmin();
    return NextResponse.json(await estadoCobranza(user.ownerId, params.id));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAdmin();
    await guardarCobranza(user.ownerId, params.id, esquemaCobranza.parse(await req.json()), user.email);
    return NextResponse.json(await estadoCobranza(user.ownerId, params.id));
  } catch (error) {
    return handleApiError(error);
  }
}

const esquemaAccion = z.object({ accion: z.enum(["pausar", "reanudar", "detener", "leidas"]) });

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireAdmin();
    const { accion } = esquemaAccion.parse(await req.json());
    await accionCobranza(user.ownerId, params.id, accion, user.email);
    return NextResponse.json(await estadoCobranza(user.ownerId, params.id));
  } catch (error) {
    return handleApiError(error);
  }
}
