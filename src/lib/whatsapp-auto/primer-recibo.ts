import { startOfDay } from "date-fns";
import { prisma } from "@/lib/prisma";
import { MOTIVO_PRIMER_RECIBO } from "./reglas";

/**
 * ¿Este recibo debe mandarse a mano por ser el primero a alguien sin
 * conversación previa? WhatsApp castiga los mensajes automáticos a contactos
 * nuevos: las dos caídas de un número (21 y 31-dic-2026) fueron justo al
 * mandar un primer recibo.
 *
 * Solo se aparta una vez: desde el día siguiente los recibos salen solos. El
 * mismo día siguen a mano, porque quizá el primero todavía no se manda.
 *
 * Se llama solo si el número nunca le ha escrito a ese teléfono.
 */
export async function primerReciboAMano(opts: {
  cuentaId: string;
  telefono: string;
  tieneConversacion: () => Promise<boolean>;
  ahora: Date;
}): Promise<boolean> {
  const apartadoAntes = await prisma.mensajeWhatsApp.findFirst({
    where: {
      cuentaId: opts.cuentaId,
      telefono: opts.telefono,
      tipo: "RECIBO",
      estado: "CANCELADO",
      motivo: MOTIVO_PRIMER_RECIBO,
      actualizadoEn: { lt: startOfDay(opts.ahora) },
    },
    select: { id: true },
  });
  if (apartadoAntes) return false;
  return !(await opts.tieneConversacion());
}
