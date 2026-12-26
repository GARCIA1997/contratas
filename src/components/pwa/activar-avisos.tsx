"use client";

import { useEffect, useState } from "react";
import { Bell, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { activarAvisos, activarPorDefecto, posponerAvisos } from "@/lib/pwa/avisos";

/**
 * Los avisos vienen activos de fábrica, pero el navegador exige que la
 * persona dé el permiso con un toque: esta tarjeta lo pide en Inicio.
 */
export function ActivarAvisos() {
  const [visible, setVisible] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    // Sin señal no se puede suscribir: se reintenta la próxima vez que abra.
    activarPorDefecto().then(setVisible, () => setVisible(false));
  }, []);

  if (!visible) return null;

  async function activar() {
    setOcupado(true);
    setError(false);
    try {
      await activarAvisos();
      setVisible(false);
    } catch {
      setError(true);
    } finally {
      setOcupado(false);
    }
  }

  function cerrar() {
    posponerAvisos();
    setVisible(false);
  }

  return (
    <div className="glass-card flex items-center gap-3 rounded-2xl p-3.5">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
        <Bell className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-tight">Recibe tus avisos</p>
        <p className="mt-0.5 text-xs leading-tight text-muted-foreground">
          {error ? "No se pudo activar. Revisa tu conexión." : "Cobros del día y tu resumen semanal, en este teléfono."}
        </p>
      </div>
      <Button size="sm" disabled={ocupado} onClick={activar}>
        {ocupado ? "…" : "Activar"}
      </Button>
      <button
        type="button"
        onClick={cerrar}
        aria-label="Ahora no"
        className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
