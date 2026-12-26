"use client";

import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { Bell } from "lucide-react";
import { CLASE_BOTON_BARRA } from "@/components/nav-bar";
import { contarSinLeer } from "@/lib/offline/notificaciones";
import { cn } from "@/lib/utils";

/** Acceso a la bandeja desde la barra de Inicio, con cuántos avisos faltan de leer. */
export function CampanaNotificaciones({ userId }: { userId: string }) {
  const sinLeer = useLiveQuery(() => contarSinLeer(userId), [userId]) ?? 0;

  return (
    <Link href="/notificaciones" title="Notificaciones" className={cn(CLASE_BOTON_BARRA, "relative")}>
      <Bell />
      {sinLeer > 0 && (
        <span
          aria-hidden
          className="absolute right-0 top-1 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-semibold leading-4 text-destructive-foreground"
        >
          {sinLeer > 9 ? "9+" : sinLeer}
        </span>
      )}
      <span className="sr-only">
        Notificaciones{sinLeer > 0 ? `, ${sinLeer} sin leer` : ""}
      </span>
    </Link>
  );
}
