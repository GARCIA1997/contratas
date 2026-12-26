"use client";

import { useEffect, useState } from "react";
import type { TipoNotificacion } from "@prisma/client";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

type Opcion = { tipo: TipoNotificacion; nombre: string; detalle: string; soloAdmin?: boolean };

const OPCIONES: Opcion[] = [
  { tipo: "COBROS_HOY", nombre: "Cobros de hoy", detalle: "Cada mañana, a quién le toca pagar." },
  {
    tipo: "RESUMEN_SEMANAL",
    nombre: "Resumen semanal",
    detalle: "Los lunes, lo que entregaste y cobraste contra la semana anterior.",
    soloAdmin: true,
  },
  {
    tipo: "RESPUESTA_DEUDOR",
    nombre: "Respuestas de deudores",
    detalle: "Cuando un deudor en cobranza contesta por WhatsApp.",
    soloAdmin: true,
  },
];

/** Qué avisos recibe esta persona, en la bandeja y por push. Es de cada quien, no del espacio. */
export function PreferenciasNotificaciones({ esAdmin }: { esAdmin: boolean }) {
  const [apagadas, setApagadas] = useState<TipoNotificacion[] | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/notificaciones/preferencias")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        setApagadas((await r.json()).apagadas);
      })
      .catch(() => setError("Conéctate para elegir qué avisos recibes."));
  }, []);

  async function cambiar(tipo: TipoNotificacion, encendido: boolean) {
    if (!apagadas) return;
    const nuevas = encendido ? apagadas.filter((t) => t !== tipo) : [...apagadas, tipo];
    setApagadas(nuevas);
    setGuardando(true);
    setError(null);
    try {
      const res = await fetch("/api/notificaciones/preferencias", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apagadas: nuevas }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setApagadas(apagadas);
      setError("No se pudo guardar. Revisa tu conexión.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        {OPCIONES.filter((o) => esAdmin || !o.soloAdmin).map((o) => (
          <div key={o.tipo} className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">{o.nombre}</p>
              <p className="text-xs text-muted-foreground">{o.detalle}</p>
            </div>
            <Switch
              etiqueta={o.nombre}
              checked={apagadas !== null && !apagadas.includes(o.tipo)}
              disabled={apagadas === null || guardando}
              onChange={(v) => void cambiar(o.tipo, v)}
            />
          </div>
        ))}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
