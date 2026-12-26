import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/api";
import { enviarAOwner, recordatorioCobrosHoy, pushEnabled } from "@/lib/push";
import { esCronAutorizado } from "@/lib/cron";
import { enviarAvisosDiarios } from "@/lib/services/notificaciones";

/**
 * Avisos de la mañana (cobros de hoy y, los lunes, resumen semanal) para
 * todos los espacios. Corre aunque no haya push configurado: los avisos
 * también se leen en la pantalla Notificaciones.
 */
async function enviarATodos() {
  return NextResponse.json({ ok: true, ...(await enviarAvisosDiarios()) });
}

/** GET: usado por el crontab del VPS (Authorization: Bearer CRON_SECRET). */
export async function GET(req: NextRequest) {
  try {
    if (!esCronAutorizado(req)) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    return await enviarATodos();
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST: dos modos.
 * - Con cron secret válido: lo envía a TODOS los usuarios.
 * - Autenticado como usuario: lo envía solo a ese usuario (botón «Probar»).
 */
export async function POST(req: NextRequest) {
  try {
    if (esCronAutorizado(req)) {
      return await enviarATodos();
    }

    if (!pushEnabled) {
      return NextResponse.json(
        { error: "Push no configurado (faltan claves VAPID)" },
        { status: 503 }
      );
    }

    const user = await requireUser();
    const payload =
      (await recordatorioCobrosHoy(user.ownerId)) ?? {
        title: "Sin cobros hoy",
        body: "No tienes cuotas que venzan hoy.",
        url: "/ruta",
      };
    const r = await enviarAOwner(user.ownerId, payload);
    return NextResponse.json({ ok: true, enviadas: r.enviadas });
  } catch (error) {
    return handleApiError(error);
  }
}
