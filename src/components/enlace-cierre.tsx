"use client";

import { forwardRef, type ComponentProps } from "react";
import Link from "next/link";
import { useCerrarHacia } from "@/lib/use-navegacion";

/** Enlace de las pantallas de confirmación: ver `useCerrarHacia`. */
export const EnlaceCierre = forwardRef<
  HTMLAnchorElement,
  Omit<ComponentProps<typeof Link>, "href" | "replace"> & { href: string }
>(function EnlaceCierre({ href, onClick, ...props }, ref) {
  const cerrarHacia = useCerrarHacia();
  return (
    <Link
      {...props}
      ref={ref}
      href={href}
      onClick={(e) => {
        onClick?.(e);
        // Abrir en otra pestaña se queda con el comportamiento del navegador.
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        cerrarHacia(href);
      }}
    />
  );
});
