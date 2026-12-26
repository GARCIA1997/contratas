export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/api";
import { listarNotificaciones } from "@/lib/services/notificaciones";

export async function GET() {
  try {
    const user = await requireUser();
    // `userId` viaja para que el teléfono guarde la bandeja a nombre de la persona.
    return NextResponse.json({ userId: user.id, notificaciones: await listarNotificaciones(user.id) });
  } catch (error) {
    return handleApiError(error);
  }
}
