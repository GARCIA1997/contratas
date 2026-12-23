export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/session";
import { handleApiError } from "@/lib/api";
import { registrarAuditoria, ipDeRequest } from "@/lib/audit";
import {
  detenerFelicitaciones,
  encolarFelicitaciones,
  estadoFelicitacion,
} from "@/lib/whatsapp-auto/felicitacion";

const campanaSchema = z.string().regex(/^[a-z-]+-\d{4}$/);

const envioSchema = z.object({
  campana: campanaSchema,
  plantilla: z.string().trim().min(10).max(1000),
  clienteIds: z.array(z.string().min(1).max(60)).min(1).max(5000),
});

/** ¿Hay envío automático y cómo va la campaña? */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAdmin();
    const campana = campanaSchema.parse(req.nextUrl.searchParams.get("campana"));
    return NextResponse.json(await estadoFelicitacion(user.ownerId, campana));
  } catch (error) {
    return handleApiError(error);
  }
}

/** Pone en la cola del WhatsApp automático las felicitaciones. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAdmin();
    const input = envioSchema.parse(await req.json());
    const resultado = await encolarFelicitaciones(user.ownerId, input, user.email);
    await registrarAuditoria({
      actor: user,
      accion: "campana.felicitacion",
      detalle: { campana: input.campana, ...resultado },
      ip: ipDeRequest(req),
    });
    return NextResponse.json(resultado);
  } catch (error) {
    return handleApiError(error);
  }
}

/** Detiene la campaña: lo que ya salió no se puede retirar. */
export async function DELETE(req: NextRequest) {
  try {
    const user = await requireAdmin();
    const campana = campanaSchema.parse(req.nextUrl.searchParams.get("campana"));
    const resultado = await detenerFelicitaciones(user.ownerId, campana, user.email);
    await registrarAuditoria({
      actor: user,
      accion: "campana.detener",
      detalle: { campana, ...resultado },
      ip: ipDeRequest(req),
    });
    return NextResponse.json(resultado);
  } catch (error) {
    return handleApiError(error);
  }
}
