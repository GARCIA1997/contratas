"use client";

import Link from "next/link";
import { ChartNoAxesCombined } from "lucide-react";
import { CLASE_BOTON_BARRA } from "@/components/nav-bar";

/**
 * Acceso al estado de resultados desde Inicio: un ícono en la
 * barra de navegación.
 *
 * Deliberadamente discreto — Inicio ya tiene su propia jerarquía (saludo,
 * filtros y tarjetas de KPIs) y un botón de ancho completo competía con
 * ella.
 *
 * Usa `next/link` normal y no `OfflineAwareLink`: la pantalla de destino es
 * un Client Component que lee de IndexedDB, así que abre bien sin señal —
 * bloquearla offline sería quitarle al usuario algo que sí funciona. (La
 * descarga del PDF, que sí necesita servidor, vive dentro de esa pantalla.)
 *
 * `title` + `sr-only` porque es solo un ícono: sin texto accesible, un
 * lector de pantalla anunciaría nada más "enlace".
 */
export function AccesoEstadoResultadosIcono() {
  return (
    <Link
      href="/estado-resultados"
      title="Ver estado de resultados"
      className={CLASE_BOTON_BARRA}
    >
      <ChartNoAxesCombined />
      <span className="sr-only">Ver estado de resultados</span>
    </Link>
  );
}
