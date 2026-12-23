"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { destinatariosFelicitacion, type FestividadVigente } from "@/lib/felicitaciones";
import { getClientesParaFelicitar, getConfiguracion } from "@/lib/offline/repo";
import type { EstadoFelicitacion } from "@/lib/whatsapp-auto/felicitacion";

/** Avance guardado en el teléfono: funciona sin señal y no necesita tabla. */
type Avance = { enviados: string[]; plantilla: string | null };

const SIN_AVANCE: Avance = { enviados: [], plantilla: null };
const claveLocal = (ownerId: string, campana: string) => `kredired:campana:${campana}:${ownerId}`;

function leerAvance(clave: string): Avance {
  try {
    return { ...SIN_AVANCE, ...JSON.parse(localStorage.getItem(clave) ?? "{}") };
  } catch {
    return SIN_AVANCE;
  }
}

function useAvance(clave: string) {
  const [avance, setAvance] = useState<Avance>(() => leerAvance(clave));
  const actualizar = useCallback(
    (cambio: (previo: Avance) => Avance) => {
      setAvance((previo) => {
        const nuevo = cambio(previo);
        try {
          localStorage.setItem(clave, JSON.stringify(nuevo));
        } catch {
          // Sin almacenamiento: el avance dura mientras la pantalla siga abierta.
        }
        return nuevo;
      });
    },
    [clave]
  );
  return { avance, actualizar };
}

const url = (campana: string) => `/api/campanas/felicitacion?campana=${campana}`;

/** Estado del envío automático. Sin señal queda como "no disponible" y se envía a mano. */
function useAutomatico(campana: string) {
  const [estado, setEstado] = useState<EstadoFelicitacion>({ automatico: false, mensajes: [] });
  const consultar = useCallback(async () => {
    try {
      const res = await fetch(url(campana), { cache: "no-store" });
      if (res.ok) setEstado(await res.json());
    } catch {
      // Sin red: se conserva lo último que se supo.
    }
  }, [campana]);
  useEffect(() => void consultar(), [consultar]);
  return { estado, consultar };
}

async function pedir(ruta: string, init: RequestInit) {
  const res = await fetch(ruta, init);
  if (res.ok) return;
  const data = await res.json().catch(() => ({}));
  throw new Error(data.error ?? "No se pudo completar la acción");
}

export type EstadoEnvio = "pendiente" | "en_cola" | "enviado" | "fallo";

const ESTADO_AUTOMATICO: Record<string, EstadoEnvio> = {
  PENDIENTE: "en_cola",
  ENVIANDO: "en_cola",
  ENVIADO: "enviado",
};

export function useCampanaFestiva(ownerId: string, festividad: FestividadVigente) {
  const { avance, actualizar } = useAvance(claveLocal(ownerId, festividad.id));
  const { estado, consultar } = useAutomatico(festividad.id);
  const clientes = useLiveQuery(() => getClientesParaFelicitar(ownerId), [ownerId]);
  const config = useLiveQuery(() => getConfiguracion(ownerId), [ownerId]);
  const lista = useMemo(() => (clientes ? destinatariosFelicitacion(clientes) : null), [clientes]);

  const estados = useMemo(() => {
    const m = new Map<string, EstadoEnvio>();
    for (const x of estado.mensajes) if (x.clienteId) m.set(x.clienteId, ESTADO_AUTOMATICO[x.estado] ?? "fallo");
    for (const id of avance.enviados) m.set(id, "enviado");
    return m;
  }, [estado.mensajes, avance.enviados]);

  const destinatarios = (lista?.destinatarios ?? []).map((d) => ({
    ...d,
    estado: estados.get(d.clienteId) ?? ("pendiente" as const),
  }));
  const plantilla = avance.plantilla ?? festividad.plantilla;

  return {
    cargando: lista === null,
    destinatarios,
    sinTelefono: lista?.sinTelefono ?? 0,
    automatico: estado.automatico,
    nombreApp: config?.nombreApp ?? "Kredired",
    plantilla,
    setPlantilla: (texto: string | null) => actualizar((a) => ({ ...a, plantilla: texto })),
    marcarEnviado: (clienteId: string) =>
      actualizar((a) => ({ ...a, enviados: Array.from(new Set([...a.enviados, clienteId])) })),
    consultar,
    async enviarAutomatico(clienteIds: string[]) {
      await pedir("/api/campanas/felicitacion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campana: festividad.id, plantilla, clienteIds }),
      });
      await consultar();
    },
    async detener() {
      await pedir(url(festividad.id), { method: "DELETE" });
      await consultar();
    },
  };
}

export type CampanaFestiva = ReturnType<typeof useCampanaFestiva>;
