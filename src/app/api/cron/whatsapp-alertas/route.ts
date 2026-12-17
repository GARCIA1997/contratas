export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { esCronAutorizado } from "@/lib/cron";
import { avisarIncidentes } from "@/lib/whatsapp-auto/alertas-push";
import { avisarRespuestasDeudores } from "@/lib/whatsapp-auto/cobranza-servidor";

/**
 * Crontab del VPS cada 5 min (ver deploy/crontab.example): avisa por push
 * incidentes graves de WhatsApp y respuestas de deudores con cobranza.
 */
export async function GET(req: NextRequest) {
  try {
    if (!esCronAutorizado(req)) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    const incidentes = await avisarIncidentes();
    const respuestas = await avisarRespuestasDeudores();
    return NextResponse.json({ ok: true, ...incidentes, ...respuestas });
  } catch (error) {
    return handleApiError(error);
  }
}
