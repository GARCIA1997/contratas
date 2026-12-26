"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { hayCambios, olvidarGuardia, puedeSalir, reponerCentinela, soltarGuardia } from "@/lib/guardia-salida";
import { useVolver } from "@/lib/use-navegacion";

/** Enlace interno que sacaría de la pantalla; null si abre aparte o no es enlace. */
function enlaceDeSalida(e: MouseEvent): string | null {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || !(e.target instanceof Element)) return null;
  const enlace = e.target.closest<HTMLAnchorElement>("a[href]");
  if (!enlace || enlace.target === "_blank" || enlace.origin !== window.location.origin) return null;
  return enlace.pathname + enlace.search;
}

/** Vigila las salidas de la pantalla mientras hay un formulario montado. */
export function useGuardiaSalida() {
  const router = useRouter();
  const volver = useVolver();
  const navegar = useRef({ router, volver });
  useEffect(() => {
    navegar.current = { router, volver };
  });

  useEffect(() => {
    const url = window.location.href;
    let preguntando = false;
    async function preguntar(salir: () => void) {
      if (preguntando) return;
      preguntando = true;
      const ok = await puedeSalir();
      preguntando = false;
      if (ok) salir();
    }
    function alRetroceder() {
      if (!hayCambios()) return;
      reponerCentinela();
      void preguntar(() => navegar.current.volver());
    }
    function alTocarEnlace(e: MouseEvent) {
      const destino = hayCambios() ? enlaceDeSalida(e) : null;
      if (!destino) return;
      e.preventDefault();
      e.stopPropagation();
      void preguntar(() => navegar.current.router.push(destino));
    }
    function alCerrar(e: BeforeUnloadEvent) {
      if (hayCambios()) e.preventDefault();
    }
    window.addEventListener("popstate", alRetroceder);
    window.addEventListener("beforeunload", alCerrar);
    document.addEventListener("click", alTocarEnlace, true);
    return () => {
      window.removeEventListener("popstate", alRetroceder);
      window.removeEventListener("beforeunload", alCerrar);
      document.removeEventListener("click", alTocarEnlace, true);
      if (window.location.href === url) void soltarGuardia();
      else olvidarGuardia();
    };
  }, []);
}
