"use client";

import { useCallback, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { soltarGuardia } from "@/lib/guardia-salida";
import { NAV_APP, actualizarPila, type Navegador } from "@/lib/navegacion";

/**
 * Pila en sessionStorage: al recargar, el navegador conserva su historial y
 * la pila tiene que coincidir con él. Si no hay storage (modo privado
 * estricto) vive en memoria, y "atrás" usa la pantalla padre tras recargar.
 */
const CLAVE = "kredired:pila-navegacion";
let pila: string[] | null = null;
let siguienteReemplaza = false;

function leerPila(): string[] {
  if (pila) return pila;
  try {
    const guardada: unknown = JSON.parse(sessionStorage.getItem(CLAVE) ?? "[]");
    pila = Array.isArray(guardada) ? guardada.filter((u): u is string => typeof u === "string") : [];
  } catch {
    pila = [];
  }
  return pila;
}

function guardarPila(nueva: string[]) {
  pila = nueva;
  try {
    sessionStorage.setItem(CLAVE, JSON.stringify(nueva));
  } catch {
    // Sin storage basta la copia en memoria (ver arriba).
  }
}

/** Mantiene la pila al día. Se monta una sola vez, en la barra de navegación. */
export function useRegistrarNavegacion(nav: Navegador = NAV_APP) {
  const pathname = usePathname();
  const query = useSearchParams().toString();

  useEffect(() => {
    const q = new URLSearchParams(query);
    const { esRaiz } = nav.pantalla(pathname, q);
    guardarPila(actualizarPila(leerPila(), nav.clave(pathname, q), siguienteReemplaza, esRaiz));
    siguienteReemplaza = false;
  }, [nav, pathname, query]);
}

/** "Atrás": a la pantalla de origen, o a la pantalla padre si no hay. */
export function useVolver(nav: Navegador = NAV_APP) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  return useCallback(async () => {
    await soltarGuardia();
    if (leerPila().length > 1) {
      router.back();
      return;
    }
    siguienteReemplaza = true;
    router.replace(nav.pantalla(pathname, new URLSearchParams(searchParams.toString())).padre);
  }, [nav, router, pathname, searchParams]);
}

/**
 * Salir de un formulario ya guardado (o de un registro borrado) hacia `url`
 * sin dejarlo en el historial: con un push normal, "atrás" regresaba al
 * formulario recién enviado.
 */
export function useCerrarHacia() {
  const router = useRouter();

  return useCallback(
    async (url: string) => {
      await soltarGuardia();
      const actual = leerPila();
      if (actual[actual.length - 2] === url) {
        router.back();
        return;
      }
      siguienteReemplaza = true;
      router.replace(url);
    },
    [router]
  );
}
