"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CampanaFestivaPopup } from "@/components/campanas/campana-festiva-popup";
import { useCampanaFestiva } from "@/components/campanas/use-campana-festiva";
import { festividadVigente, type FestividadVigente } from "@/lib/felicitaciones";

/** Tarjeta de inicio para felicitar a los clientes. Fuera de fecha no existe. */
export function CampanaFestivaCard({ ownerId }: { ownerId: string }) {
  // En un efecto y no al renderizar: la fecha que cuenta es la del teléfono.
  const [festividad, setFestividad] = useState<FestividadVigente | null>(null);
  useEffect(() => setFestividad(festividadVigente()), []);
  if (!festividad) return null;
  return <TarjetaVigente ownerId={ownerId} festividad={festividad} />;
}

function TarjetaVigente({ ownerId, festividad }: { ownerId: string; festividad: FestividadVigente }) {
  const campana = useCampanaFestiva(ownerId, festividad);
  const [abierto, setAbierto] = useState(false);
  const total = campana.destinatarios.length;
  if (campana.cargando || total === 0) return null;

  const enviados = campana.destinatarios.filter((d) => d.estado === "enviado").length;
  const enCola = campana.destinatarios.filter((d) => d.estado === "en_cola").length;

  function abrir() {
    void campana.consultar();
    setAbierto(true);
  }

  return (
    <Card className="border border-primary/30">
      <CardContent className="flex items-center gap-3 p-4">
        <span aria-hidden className="text-3xl">
          {festividad.icono}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Felicita a tus clientes por {festividad.nombre}</p>
          <p className="text-xs text-muted-foreground">
            {enviados} de {total} felicitados{enCola > 0 && ` · ${enCola} en cola`}
          </p>
        </div>
        <Button size="sm" onClick={abrir}>
          <Send className="size-4" /> {enviados + enCola > 0 ? "Continuar" : "Preparar"}
        </Button>
      </CardContent>
      {abierto &&
        // Portal: la tarjeta usa backdrop-filter, que encierra a los hijos `fixed`.
        createPortal(
          <CampanaFestivaPopup festividad={festividad} campana={campana} onClose={() => setAbierto(false)} />,
          document.body
        )}
    </Card>
  );
}
