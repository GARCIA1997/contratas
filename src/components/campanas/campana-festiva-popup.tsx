"use client";

import { useState } from "react";
import { MessageCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popup } from "@/components/ui/popup";
import type { CampanaFestiva } from "@/components/campanas/use-campana-festiva";
import { confirmar } from "@/lib/dialogo";
import { MAX_CUOTAS_ATRASADAS, type FestividadVigente } from "@/lib/felicitaciones";
import { mensajeFelicitacion } from "@/lib/mensajes-whatsapp";
import { linkWhatsApp } from "@/lib/whatsapp";

type Destinatario = CampanaFestiva["destinatarios"][number];

const LARGO_MINIMO = 10;
const LARGO_MAXIMO = 1000;

export function CampanaFestivaPopup({
  festividad,
  campana,
  onClose,
}: {
  festividad: FestividadVigente;
  campana: CampanaFestiva;
  onClose: () => void;
}) {
  const plantillaValida = campana.plantilla.trim().length >= LARGO_MINIMO;
  const mensajeDe = (nombre: string) =>
    mensajeFelicitacion({
      nombreApp: campana.nombreApp,
      clienteNombre: nombre,
      titulo: festividad.titulo,
      icono: festividad.icono,
      plantilla: campana.plantilla,
    });

  return (
    <Popup open onClose={onClose} className="max-w-md space-y-4 text-left">
      <div>
        <p className="text-base font-semibold">
          {festividad.icono} Felicitaciones de {festividad.nombre}
        </p>
        <p className="text-xs text-muted-foreground">
          Clientes con contratas activas y máximo {MAX_CUOTAS_ATRASADAS} cuotas atrasadas.
          {campana.sinTelefono > 0 && ` Sin teléfono válido: ${campana.sinTelefono}.`}
        </p>
      </div>
      <EditorPlantilla campana={campana} original={festividad.plantilla} />
      <details className="text-xs">
        <summary className="cursor-pointer font-medium text-primary">Ver cómo llega</summary>
        <p className="mt-2 whitespace-pre-line rounded-2xl bg-secondary/50 p-3">
          {mensajeDe(campana.destinatarios[0]?.nombre ?? "")}
        </p>
      </details>
      <EnvioAutomatico campana={campana} habilitado={plantillaValida} />
      <ul className="max-h-64 space-y-1.5 overflow-y-auto">
        {campana.destinatarios.map((d) => (
          <FilaDestinatario
            key={d.clienteId}
            destinatario={d}
            enlace={plantillaValida ? linkWhatsApp(d.telefono, mensajeDe(d.nombre)) : null}
            onEnviado={() => campana.marcarEnviado(d.clienteId)}
          />
        ))}
      </ul>
      <Button variant="ghost" className="w-full" onClick={onClose}>
        Cerrar
      </Button>
    </Popup>
  );
}

function EditorPlantilla({ campana, original }: { campana: CampanaFestiva; original: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Label htmlFor="plantilla-felicitacion">Mensaje</Label>
        {campana.plantilla !== original && (
          <button type="button" className="text-xs text-primary" onClick={() => campana.setPlantilla(null)}>
            Restaurar original
          </button>
        )}
      </div>
      <textarea
        id="plantilla-felicitacion"
        rows={6}
        maxLength={LARGO_MAXIMO}
        value={campana.plantilla}
        onChange={(e) => campana.setPlantilla(e.target.value)}
        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
      />
      <p className="text-xs text-muted-foreground">
        {"{nombre}"} y {"{negocio}"} se llenan solos con cada cliente.
      </p>
    </div>
  );
}

/** Solo aparece si el espacio tiene WhatsApp automático funcionando, o algo en cola que detener. */
function EnvioAutomatico({ campana, habilitado }: { campana: CampanaFestiva; habilitado: boolean }) {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendientes = campana.destinatarios.filter((d) => d.estado === "pendiente");
  const enCola = campana.destinatarios.filter((d) => d.estado === "en_cola").length;

  async function ejecutar(pregunta: string, aceptar: string, accion: () => Promise<void>) {
    if (!(await confirmar(pregunta, { aceptar }))) return;
    setOcupado(true);
    setError(null);
    try {
      await accion();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar la acción");
    } finally {
      setOcupado(false);
    }
  }

  const enviar = () =>
    ejecutar(
      `Se enviarán ${pendientes.length} felicitaciones desde tu WhatsApp automático.\n\nSalen una por una, con pausas de hasta 3 minutos, dentro de tu horario y cupo diario. Los recibos y recordatorios van primero.`,
      `Enviar ${pendientes.length}`,
      () => campana.enviarAutomatico(pendientes.map((d) => d.clienteId))
    );
  const detener = () =>
    ejecutar(`¿Detener el envío? Se cancelan ${enCola} que aún no salen.`, "Detener", campana.detener);

  return (
    <div className="space-y-2">
      {campana.automatico && pendientes.length > 0 && (
        <Button className="w-full" disabled={ocupado || !habilitado} onClick={enviar}>
          <Send className="size-4" /> Enviar a {pendientes.length} automáticamente
        </Button>
      )}
      {enCola > 0 && (
        <Button variant="outline" className="w-full" disabled={ocupado} onClick={detener}>
          Detener envío ({enCola} en cola)
        </Button>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

const ETIQUETA: Record<Destinatario["estado"], string | null> = {
  pendiente: null,
  en_cola: "En cola",
  enviado: "Enviado",
  fallo: "No salió: envíalo a mano",
};

function FilaDestinatario({
  destinatario: d,
  enlace,
  onEnviado,
}: {
  destinatario: Destinatario;
  enlace: string | null;
  onEnviado: () => void;
}) {
  const detalle = [
    ETIQUETA[d.estado],
    d.atrasadas > 0 ? `${d.atrasadas} atrasada${d.atrasadas === 1 ? "" : "s"}` : "Al corriente",
  ].filter(Boolean);
  return (
    <li className="flex items-center justify-between gap-2 rounded-2xl border border-border/60 bg-secondary/30 px-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{d.nombre}</p>
        <p className={d.estado === "enviado" ? "text-xs text-pagado" : "text-xs text-muted-foreground"}>
          {detalle.join(" · ")}
        </p>
      </div>
      {enlace && d.estado !== "en_cola" && (
        <Button size="sm" variant={d.estado === "enviado" ? "ghost" : "outline"} asChild>
          <a href={enlace} target="_blank" rel="noopener noreferrer" onClick={onEnviado}>
            <MessageCircle className="size-4" /> {d.estado === "enviado" ? "Reenviar" : "Enviar"}
          </a>
        </Button>
      )}
    </li>
  );
}
