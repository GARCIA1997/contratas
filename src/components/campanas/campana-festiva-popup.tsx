"use client";

import { useState } from "react";
import { MessageCircle, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popup } from "@/components/ui/popup";
import type { CampanaFestiva } from "@/components/campanas/use-campana-festiva";
import { confirmar } from "@/lib/dialogo";
import { MAX_CUOTAS_ATRASADAS, type FestividadVigente } from "@/lib/felicitaciones";
import { mensajeFelicitacion } from "@/lib/mensajes-whatsapp";
import { linkWhatsApp } from "@/lib/whatsapp";
import { DIAS_NUMERO_NUEVO, FELICITACION_CADA_MS, FELICITACION_NUMERO_NUEVO_CADA_MS } from "@/lib/whatsapp-auto/reglas";

type Destinatario = CampanaFestiva["destinatarios"][number];

export function CampanaFestivaPopup({
  festividad,
  campana,
  onClose,
}: {
  festividad: FestividadVigente;
  campana: CampanaFestiva;
  onClose: () => void;
}) {
  const mensajeDe = (nombre: string) =>
    mensajeFelicitacion({
      nombreApp: campana.nombreApp,
      clienteNombre: nombre,
      titulo: festividad.titulo,
      icono: festividad.icono,
      plantilla: festividad.plantilla,
    });

  return (
    <Popup open onClose={onClose} className="max-w-md space-y-4 text-left">
      {/* Fija al deslizar: la lista puede ser larga y el otro botón queda hasta abajo. */}
      <div className="sticky -top-5 z-10 -mx-5 -mt-5 flex items-center justify-between gap-2 bg-card px-5 pb-1 pt-4">
        <p className="text-base font-semibold">
          {festividad.icono} Felicitaciones de {festividad.nombre}
        </p>
        <Button variant="ghost" size="icon" className="-mr-2 shrink-0" aria-label="Cerrar ventana" onClick={onClose}>
          <X className="size-5" />
        </Button>
      </div>
      <p className="!mt-1 text-xs text-muted-foreground">
        Clientes con contratas activas y máximo {MAX_CUOTAS_ATRASADAS} cuotas atrasadas.
        {campana.sinTelefono > 0 && ` Sin teléfono válido: ${campana.sinTelefono}.`}
      </p>
      <details className="text-xs">
        <summary className="cursor-pointer font-medium text-primary">Ver cómo llega</summary>
        <p className="mt-2 whitespace-pre-line rounded-2xl bg-secondary/50 p-3">
          {mensajeDe(campana.destinatarios[0]?.nombre ?? "")}
        </p>
      </details>
      <EnvioAutomatico campana={campana} />
      <ul className="max-h-64 space-y-1.5 overflow-y-auto">
        {campana.destinatarios.map((d) => (
          <FilaDestinatario
            key={d.clienteId}
            destinatario={d}
            enlace={linkWhatsApp(d.telefono, mensajeDe(d.nombre))}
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

/** Qué tan rápido salen, para que nadie espere que terminen antes de lo real. */
function textoRitmo(cuantas: number, numeroNuevo: boolean): string {
  const cadaMs = numeroNuevo ? FELICITACION_NUMERO_NUEVO_CADA_MS : FELICITACION_CADA_MS;
  const minutos = Math.max(1, Math.ceil((cuantas * cadaMs) / 60_000));
  const motivo = numeroNuevo ? `Tu número se vinculó hace menos de ${DIAS_NUMERO_NUEVO} días, así que van más despacio. ` : "";
  return `${motivo}Sale una cada ${cadaMs / 1000} segundos (cerca de ${minutos} min en total) y no cuenta para tu límite diario de mensajes.`;
}

/** Solo aparece si el espacio tiene WhatsApp automático funcionando, o algo en cola que detener. */
function EnvioAutomatico({ campana }: { campana: CampanaFestiva }) {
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
      `Se enviarán ${pendientes.length} felicitaciones desde tu WhatsApp automático.\n\n${textoRitmo(pendientes.length, campana.numeroNuevo)} Solo se envía dentro de tu horario; los recibos van primero.`,
      `Enviar ${pendientes.length}`,
      () => campana.enviarAutomatico(pendientes.map((d) => d.clienteId))
    );
  const detener = () =>
    ejecutar(`¿Detener el envío? Se cancelan ${enCola} que aún no salen.`, "Detener", campana.detener);

  return (
    <div className="space-y-2">
      {campana.automatico && pendientes.length > 0 && (
        <Button className="w-full" disabled={ocupado} onClick={enviar}>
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
  enlace: string;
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
      {d.estado !== "en_cola" && (
        <Button size="sm" variant={d.estado === "enviado" ? "ghost" : "outline"} asChild>
          <a href={enlace} target="_blank" rel="noopener noreferrer" onClick={onEnviado}>
            <MessageCircle className="size-4" /> {d.estado === "enviado" ? "Reenviar" : "Enviar"}
          </a>
        </Button>
      )}
    </li>
  );
}
