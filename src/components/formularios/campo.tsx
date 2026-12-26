"use client";

import { createContext, useContext, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

const DescripcionCampo = createContext<{ error: boolean; descripcion?: string } | null>(null);

/** Atributos que ligan el control con el error o la ayuda de su `Campo`. */
export function useAriaCampo() {
  const campo = useContext(DescripcionCampo);
  if (!campo) return {};
  return { "aria-invalid": campo.error || undefined, "aria-describedby": campo.descripcion };
}

/** Etiqueta, control y, debajo, su error (o la ayuda si no hay error). */
export function Campo({
  id,
  label,
  error,
  ayuda,
  className,
  children,
}: {
  /** El mismo `id` del control de adentro. */
  id: string;
  label: string;
  error?: string;
  ayuda?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const nota = `${id}-nota`;
  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      <DescripcionCampo.Provider
        value={{ error: Boolean(error), descripcion: error || ayuda ? nota : undefined }}
      >
        {children}
      </DescripcionCampo.Provider>
      {error ? (
        <p id={nota} role="alert" className="flex items-start gap-1 text-xs text-destructive">
          <CircleAlert className="mt-px size-3.5 shrink-0" />
          {error}
        </p>
      ) : (
        ayuda && (
          <p id={nota} className="text-xs text-muted-foreground">
            {ayuda}
          </p>
        )
      )}
    </div>
  );
}
