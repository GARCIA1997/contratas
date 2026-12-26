export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireMonitor } from "@/lib/monitor/datos";

/** 200 si la persona puede entrar al monitor; 404 si no (ver requireMonitor). */
export async function GET() {
  try {
    await requireMonitor();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
