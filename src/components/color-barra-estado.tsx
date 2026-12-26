"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { COLOR_BARRA_ESTADO, pintarBarraEstado } from "@/lib/theme";

/** Repinta la franja de la hora al pasar de la app al monitor y de regreso. */
export function ColorBarraEstado() {
  const pathname = usePathname();
  useEffect(() => pintarBarraEstado(COLOR_BARRA_ESTADO), [pathname]);
  return null;
}
