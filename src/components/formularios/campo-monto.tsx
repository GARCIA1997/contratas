"use client";

import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { useCampoMonto } from "@/lib/use-campo-monto";
import { cn } from "@/lib/utils";

/** Campo de dinero: signo de pesos y separador de miles al escribir. */
export function CampoMonto({
  value,
  onChange,
  grande = false,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type"> & {
  /** Texto simple, sin comas: "10000.5". */
  value: string;
  onChange: (valor: string) => void;
  /** Para el monto principal del formulario. */
  grande?: boolean;
}) {
  const campo = useCampoMonto(value, onChange);
  return (
    <div className="relative">
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-muted-foreground",
          grande ? "text-2xl font-semibold" : "text-base md:text-sm"
        )}
      >
        $
      </span>
      <Input
        {...props}
        {...campo}
        className={cn(
          "pl-7 tabular-nums",
          grande && "h-14 pl-9 text-2xl font-semibold tracking-tight md:text-2xl",
          className
        )}
      />
    </div>
  );
}
