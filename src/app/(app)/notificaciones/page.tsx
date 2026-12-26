"use client";

import { useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { BellOff, CheckCheck } from "lucide-react";
import { CLASE_BOTON_BARRA, NavAcciones } from "@/components/nav-bar";
import { AvisoItem } from "@/components/notificaciones/aviso-item";
import { agruparPorDia } from "@/lib/notificaciones";
import { getNotificaciones, marcarLeidasLocal, syncNotificaciones } from "@/lib/offline/notificaciones";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";

export default function NotificacionesPage() {
  const claims = useAuthClaims();
  const userId = claims.ready ? claims.userId : null;
  const avisos = useLiveQuery(() => (userId ? getNotificaciones(userId) : undefined), [userId]);

  useEffect(() => {
    // Sin señal se queda lo último descargado, que es lo que ya se ve.
    void syncNotificaciones().catch(() => false);
  }, []);

  if (!avisos) {
    return <p className="py-10 text-center text-sm text-muted-foreground">Cargando…</p>;
  }

  if (avisos.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground">
        <BellOff className="size-8" />
        <p className="text-sm font-medium text-foreground">Sin notificaciones</p>
        <p className="max-w-xs text-sm">Aquí verás tus cobros del día y tu resumen de cada semana.</p>
      </div>
    );
  }

  const sinLeer = avisos.filter((a) => !a.leida).map((a) => a.id);

  return (
    <div className="space-y-5 md:max-w-xl">
      {sinLeer.length > 0 && (
        <NavAcciones>
          <button
            type="button"
            onClick={() => void marcarLeidasLocal(sinLeer)}
            title="Marcar todas como leídas"
            className={CLASE_BOTON_BARRA}
          >
            <CheckCheck />
            <span className="sr-only">Marcar todas como leídas</span>
          </button>
        </NavAcciones>
      )}
      {agruparPorDia(avisos).map((grupo) => (
        <section key={grupo.titulo} className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">{grupo.titulo}</h2>
          {grupo.avisos.map((a) => (
            <AvisoItem
              key={a.id}
              aviso={a}
              onClick={() => {
                if (!a.leida) void marcarLeidasLocal([a.id]);
              }}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
