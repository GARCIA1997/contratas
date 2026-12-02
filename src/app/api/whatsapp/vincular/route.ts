export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireAdmin } from "@/lib/session";
import { cuentaDelUsuario, vincularDesdeApp } from "@/lib/whatsapp-auto/usuario";

/** El dueño del espacio pide un código para (re)vincular su número de WhatsApp. */
export async function POST() {
  try {
    const user = await requireAdmin();
    await vincularDesdeApp(user.ownerId, user.email);
    return NextResponse.json(await cuentaDelUsuario(user.ownerId));
  } catch (error) {
    return handleApiError(error);
  }
}
