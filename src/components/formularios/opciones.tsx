"use client";

import { cn } from "@/lib/utils";

/** Elegir una opción entre pocas, con alto suficiente para el dedo. */
export function Opciones<T extends string>({
  etiqueta,
  value,
  onChange,
  opciones,
  className,
}: {
  /** Nombre del grupo para el lector de pantalla. */
  etiqueta: string;
  value: T;
  onChange: (valor: T) => void;
  opciones: readonly { value: T; label: string }[];
  /** Columnas, p. ej. `grid-cols-3`. */
  className: string;
}) {
  return (
    <div role="radiogroup" aria-label={etiqueta} className={cn("grid gap-1 rounded-2xl bg-muted p-1", className)}>
      {opciones.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-10 min-w-0 truncate rounded-xl px-1 text-sm font-medium transition-colors",
            value === o.value ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const OPCIONES_PERIODO = [
  { value: "SEMANAL", label: "Semanal" },
  { value: "QUINCENAL", label: "Quincenal" },
  { value: "MENSUAL", label: "Mensual" },
] as const;
