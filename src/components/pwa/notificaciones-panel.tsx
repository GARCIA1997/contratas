"use client";

import { modoLocalActivo } from "@/lib/offline/modo-local";
import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { activarAvisos, desactivarAvisos, estadoAvisos, type EstadoAvisos } from "@/lib/pwa/avisos";

export function NotificacionesPanel() {
  const [estado, setEstado] = useState<EstadoAvisos | "cargando">("cargando");
  const [msg, setMsg] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    estadoAvisos().then(setEstado, () => setEstado("no-soportado"));
  }, []);

  async function activar() {
    setOcupado(true);
    setMsg(null);
    try {
      const nuevo = await activarAvisos();
      setEstado(nuevo);
      if (nuevo === "activa") setMsg("Notificaciones activadas.");
    } catch {
      setMsg("No se pudo activar.");
    } finally {
      setOcupado(false);
    }
  }

  async function desactivar() {
    setOcupado(true);
    setMsg(null);
    try {
      await desactivarAvisos();
      setEstado("inactiva");
      setMsg("Notificaciones desactivadas en este teléfono.");
    } catch {
      setMsg("No se pudo desactivar.");
    } finally {
      setOcupado(false);
    }
  }

  async function probar() {
    if (modoLocalActivo()) return setMsg("Enciende la sincronización para hacer este cambio.");
    setOcupado(true);
    setMsg(null);
    const res = await fetch("/api/push/recordatorio", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setMsg(res.ok ? `Enviadas: ${data.enviadas}` : data.error ?? "Error");
    setOcupado(false);
  }

  if (estado === "cargando") return null;

  if (estado === "no-soportado") {
    return (
      <p className="text-center text-xs text-muted-foreground">
        Este dispositivo no soporta notificaciones push.
      </p>
    );
  }

  if (estado === "deshabilitado") {
    return (
      <p className="text-center text-xs text-muted-foreground">
        Notificaciones no configuradas en el servidor (faltan claves VAPID).
      </p>
    );
  }

  if (estado === "bloqueado") {
    return (
      <p className="text-center text-xs text-muted-foreground">
        Las notificaciones están bloqueadas. Permítelas para Kredired en los ajustes del teléfono.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {estado === "inactiva" ? (
        <Button
          variant="outline"
          className="w-full"
          onClick={activar}
          disabled={ocupado}
        >
          <Bell className="size-4" /> Activar en este teléfono
        </Button>
      ) : (
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="flex-1"
            onClick={probar}
            disabled={ocupado}
          >
            <Bell className="size-4" /> Probar
          </Button>
          <Button
            variant="ghost"
            className="flex-1"
            onClick={desactivar}
            disabled={ocupado}
          >
            <BellOff className="size-4" /> Desactivar
          </Button>
        </div>
      )}
      {msg && (
        <p className="text-center text-xs text-muted-foreground">{msg}</p>
      )}
    </div>
  );
}
