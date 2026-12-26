import type { TipoNotificacion } from "@prisma/client";
import { db, type NotificacionLocal } from "@/lib/offline/db";
import { fetchConTimeout } from "@/lib/offline/conexion";

type RespuestaApi = {
  userId: string;
  notificaciones: {
    id: string;
    tipo: TipoNotificacion;
    titulo: string;
    cuerpo: string;
    url: string;
    leida: boolean;
    creadaEn: string;
  }[];
};

/** Sube lo leído sin señal. Marcar dos veces no cambia nada, así que no usa la cola de escrituras. */
async function subirLeidas(): Promise<boolean> {
  if (!db) return false;
  const ids = await db.notificaciones.filter((n) => n._porSubir === true).primaryKeys();
  if (ids.length === 0) return true;
  const res = await fetchConTimeout("/api/notificaciones/leidas", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (!res.ok) return false;
  await db.notificaciones.where("id").anyOf(ids).modify({ _porSubir: false });
  return true;
}

/** Sube lo leído y baja la bandeja completa (son 30 días, máximo 100 avisos). */
export async function syncNotificaciones(): Promise<boolean> {
  const database = db;
  if (!database) return false;
  if (!(await subirLeidas())) return false;
  const res = await fetchConTimeout("/api/notificaciones", { cache: "no-store" });
  if (!res.ok) return false;
  const { userId, notificaciones }: RespuestaApi = await res.json();

  await database.transaction("rw", [database.notificaciones], async () => {
    // Lo que se leyó mientras llegaba la respuesta no debe volver a "sin leer".
    const recienLeidas = new Set(
      await database.notificaciones.filter((n) => n._porSubir === true).primaryKeys()
    );
    await database.notificaciones.clear();
    await database.notificaciones.bulkPut(
      notificaciones.map((n): NotificacionLocal => {
        const pendiente = recienLeidas.has(n.id);
        return { ...n, userId, leida: n.leida || pendiente, _porSubir: pendiente };
      })
    );
  });
  return true;
}

export async function getNotificaciones(userId: string): Promise<NotificacionLocal[]> {
  if (!db) return [];
  const filas = await db.notificaciones.where("userId").equals(userId).toArray();
  return filas.sort((a, b) => b.creadaEn.localeCompare(a.creadaEn));
}

export async function contarSinLeer(userId: string): Promise<number> {
  if (!db) return 0;
  return db.notificaciones
    .where("userId")
    .equals(userId)
    .filter((n) => !n.leida)
    .count();
}

/** Se refleja al instante en el teléfono; al servidor llega ahora o en el siguiente sync. */
export async function marcarLeidasLocal(ids: string[]): Promise<void> {
  if (!db || ids.length === 0) return;
  await db.notificaciones.where("id").anyOf(ids).modify({ leida: true, _porSubir: true });
  // Sin señal o en modo local falla y queda marcado: lo sube el siguiente sync.
  await subirLeidas().catch(() => false);
}
