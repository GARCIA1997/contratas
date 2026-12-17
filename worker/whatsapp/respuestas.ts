import { prisma } from "@/lib/prisma";
import { registrarBitacora } from "@/lib/whatsapp-auto/bitacora";
import { telefonoRemitente, textoEntrante } from "@/lib/whatsapp-auto/cobranza";
import { normalizarTelefono, telefonoDeJid } from "@/lib/whatsapp-auto/telefono";

/**
 * Mensajes entrantes: el worker solo se fija en los de deudores con cobranza
 * insistente (activa o en pausa). Los guarda, pausa la cobranza si así se
 * configuró, y la app manda la notificación push (cron de alertas). Todo lo
 * demás que llega se ignora, como siempre: lo atiende el dueño en su teléfono.
 */

type Entrante = {
  key: { remoteJid?: string | null; remoteJidAlt?: string | null; fromMe?: boolean | null; id?: string | null };
  message?: object | null;
  messageTimestamp?: number | { toNumber(): number } | null;
};

export async function procesarEntrantes(
  cuentaId: string,
  mensajes: Entrante[],
  /** Número real de un remitente que solo llegó con LID (mapa de Baileys). */
  numeroDeLid?: (lid: string) => Promise<string | null>
): Promise<number> {
  const candidatos: { m: Entrante; telefono: string; texto: string }[] = [];
  for (const m of mensajes) {
    if (m.key.fromMe || !m.key.id) continue;
    const texto = textoEntrante(m.message as Record<string, unknown> | null | undefined);
    if (!texto) continue;
    let telefono = telefonoRemitente(m.key);
    const jid = m.key.remoteJid ?? "";
    if (!telefono && jid.endsWith("@lid") && numeroDeLid) {
      telefono = telefonoDeJid(await numeroDeLid(jid).catch(() => null));
    }
    if (telefono) candidatos.push({ m, telefono, texto });
  }
  if (candidatos.length === 0) return 0;

  const cuenta = await prisma.cuentaWhatsApp.findUnique({ where: { id: cuentaId }, select: { ownerId: true } });
  if (!cuenta) return 0;
  const cobranzas = await prisma.cobranzaDeudor.findMany({
    where: { ownerId: cuenta.ownerId, estado: { in: ["ACTIVA", "PAUSADA"] } },
    include: { deudor: { select: { id: true, nombre: true, telefono: true } } },
  });
  if (cobranzas.length === 0) return 0;

  let guardadas = 0;
  for (const { m, telefono, texto } of candidatos) {
    const c = cobranzas.find((x) => normalizarTelefono(x.deudor.telefono) === telefono);
    if (!c) continue;
    const ts = m.messageTimestamp;
    const segundos = typeof ts === "number" ? ts : ts ? ts.toNumber() : 0;
    const recibidaEn = segundos ? new Date(segundos * 1000) : new Date();
    // Lo que llegó antes de encender la cobranza (historial al reconectar) no cuenta.
    if (recibidaEn < c.creadoEn) continue;
    const nueva = await prisma.respuestaDeudor.createMany({
      data: [{ ownerId: c.ownerId, deudorId: c.deudorId, texto: texto.slice(0, 2000), waMensajeId: m.key.id!, recibidaEn }],
      skipDuplicates: true,
    });
    if (nueva.count === 0) continue;
    guardadas++;
    if (c.estado === "ACTIVA" && c.pausarAlResponder) {
      await prisma.cobranzaDeudor.update({
        where: { id: c.id },
        data: { estado: "PAUSADA", motivo: "El deudor respondió" },
      });
      c.estado = "PAUSADA";
      // Lo que ya estaba en cola para él no sale.
      await prisma.mensajeWhatsApp.updateMany({
        where: { deudorId: c.deudorId, tipo: "COBRANZA", estado: "PENDIENTE" },
        data: { estado: "CANCELADO", motivo: "El deudor respondió: cobranza en pausa" },
      });
    }
    await registrarBitacora({ cuentaId, tipo: "respuesta_deudor", detalle: { deudorId: c.deudorId, pausada: c.estado === "PAUSADA" } });
  }
  return guardadas;
}
