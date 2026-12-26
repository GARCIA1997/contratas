"use client";

import { Minus, Plus, type LucideIcon } from "lucide-react";
import { useAriaCampo } from "@/components/formularios/campo";
import { useCampoEntero } from "@/lib/use-campo-entero";

/** Número entero con botones de menos y más; también se puede escribir. */
export function CampoCantidad({
  id,
  value,
  onChange,
  min,
  max,
  disabled,
}: {
  id: string;
  value: number;
  onChange: (valor: number) => void;
  min: number;
  max: number;
  disabled?: boolean;
}) {
  const campo = useCampoEntero(value, onChange);
  const aria = useAriaCampo();
  const mover = (paso: number) => onChange(Math.min(max, Math.max(min, value + paso)));

  return (
    <div className="flex h-11 items-center rounded-2xl border border-input/70 bg-secondary/50 transition-colors focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-ring has-[[aria-invalid=true]]:border-destructive has-[[aria-invalid=true]]:bg-destructive/5">
      <Paso icono={Minus} texto="Quitar uno" onClick={() => mover(-1)} disabled={disabled || value <= min} />
      <input
        id={id}
        {...campo}
        {...aria}
        disabled={disabled}
        className="h-full w-full min-w-0 bg-transparent text-center text-base font-medium tabular-nums outline-none disabled:opacity-50 md:text-sm"
      />
      <Paso icono={Plus} texto="Agregar uno" onClick={() => mover(1)} disabled={disabled || value >= max} />
    </div>
  );
}

function Paso({
  icono: Icono,
  texto,
  onClick,
  disabled,
}: {
  icono: LucideIcon;
  texto: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={texto}
      className="grid h-full w-11 shrink-0 place-items-center rounded-2xl text-primary transition-colors active:bg-primary/10 disabled:text-muted-foreground/40"
    >
      <Icono className="size-4" />
    </button>
  );
}
