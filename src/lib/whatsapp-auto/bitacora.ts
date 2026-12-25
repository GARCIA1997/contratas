import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Todo lo que pasa con WhatsApp queda aquí (sección Bitácora del monitor). */
export async function registrarBitacora(evento: {
  cuentaId?: string | null;
  tipo: string;
  detalle?: Prisma.InputJsonValue;
  actor?: string | null;
}) {
  await prisma.bitacoraWhatsApp
    .create({
      data: {
        cuentaId: evento.cuentaId ?? null,
        tipo: evento.tipo,
        detalle: evento.detalle ?? undefined,
        actor: evento.actor ?? null,
      },
    })
    .catch(() => undefined);
}

/** Última vez que se vinculó el número. `null` = hace más de lo que guarda la bitácora (90 días). */
export async function ultimaVinculacion(cuentaId: string): Promise<Date | null> {
  const fila = await prisma.bitacoraWhatsApp.findFirst({
    where: { cuentaId, tipo: "vinculacion_iniciada" },
    orderBy: { creadoEn: "desc" },
    select: { creadoEn: true },
  });
  return fila?.creadoEn ?? null;
}
