"use client";

import { useEffect, useState } from "react";
import { ChevronRight, MonitorCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OfflineAwareLink } from "@/components/offline/offline-aware-link";

/**
 * Entrada al monitor, solo para quien tiene acceso. Lo decide el servidor
 * (responde 404 a los demás): quien no lo tiene no debe saber que existe.
 */
export function AccesoMonitor() {
  const [acceso, setAcceso] = useState(false);

  useEffect(() => {
    // Sin señal se queda oculto: el monitor tampoco abre sin red.
    fetch("/api/monitor/acceso", { cache: "no-store" }).then(
      (r) => setAcceso(r.ok),
      () => setAcceso(false)
    );
  }, []);

  if (!acceso) return null;

  return (
    <Button variant="outline" className="w-full justify-between" asChild>
      <OfflineAwareLink href="/monitor" prefetch={false}>
        <span className="flex items-center gap-2">
          <MonitorCog className="size-4" /> Monitor de operaciones
        </span>
        <ChevronRight className="size-4 text-muted-foreground" />
      </OfflineAwareLink>
    </Button>
  );
}
