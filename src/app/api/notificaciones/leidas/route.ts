import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/api";
import { marcarLeidas } from "@/lib/services/notificaciones";

const schema = z.object({ ids: z.array(z.string().min(1)).min(1).max(200) });

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser();
    const { ids } = schema.parse(await req.json());
    return NextResponse.json({ marcadas: await marcarLeidas(user.id, ids) });
  } catch (error) {
    return handleApiError(error);
  }
}
