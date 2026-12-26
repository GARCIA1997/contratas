"use client";

import type { FormEvent, ReactNode } from "react";
import { marcarCambios } from "@/lib/guardia-salida";
import { useGuardiaSalida } from "@/lib/use-guardia-salida";
import { cn } from "@/lib/utils";

/**
 * `<form>` de la app: avisa antes de perder lo capturado y deja la validación
 * a los errores por campo (`Campo`), sin los globos del navegador.
 */
export function Formulario({
  onSubmit,
  onCampo,
  className,
  children,
}: {
  onSubmit: (e: FormEvent) => void;
  /** Se escribió en el campo con ese `id`: su error ya no aplica. */
  onCampo?: (id: string) => void;
  className?: string;
  children: ReactNode;
}) {
  useGuardiaSalida();
  return (
    <form
      noValidate
      onSubmit={onSubmit}
      onChange={(e) => {
        marcarCambios();
        if (e.target instanceof HTMLElement) onCampo?.(e.target.id);
      }}
      className={cn("space-y-5", className)}
    >
      {children}
    </form>
  );
}

/** Grupo de campos con su título, como las listas agrupadas de iOS. */
export function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="px-4 text-[13px] font-medium text-muted-foreground">{titulo}</h2>
      {/* Sin desenfoque: son varias por pantalla y en teléfonos modestos pesa. */}
      <div className="space-y-4 rounded-3xl border border-border/50 bg-card/80 p-4 shadow-[0_8px_24px_-16px_rgba(0,0,0,0.18)]">
        {children}
      </div>
    </section>
  );
}
