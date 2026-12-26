"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn, formatMoneda } from "@/lib/utils";

/**
 * Botón de guardar siempre a la vista en el teléfono: en los formularios
 * largos había que bajar hasta el final para encontrarlo.
 */
export function BarraGuardar({
  texto,
  guardando,
  textoGuardando = "Guardando…",
  disabled,
  error,
  resumen,
}: {
  texto: string;
  guardando: boolean;
  textoGuardando?: string;
  disabled?: boolean;
  /** Error que no es de un campo, p. ej. lo que respondió el servidor. */
  error?: string | null;
  resumen?: ReactNode;
}) {
  return (
    <div className="sticky bottom-0 z-20 -mx-4 space-y-2 bg-gradient-to-t from-background via-background/95 to-transparent px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-6 md:static md:mx-0 md:bg-none md:p-0">
      {error && (
        <p role="alert" className="rounded-2xl border border-destructive/30 bg-card px-4 py-2.5 text-sm text-destructive">
          {error}
        </p>
      )}
      {resumen}
      <Button type="submit" size="lg" className="w-full" disabled={guardando || disabled}>
        {guardando ? textoGuardando : texto}
      </Button>
    </div>
  );
}

/** Cuánto se le da al cliente después de descontar lo que debe. */
export function ResumenEntrega({ cubre, monto }: { cubre: boolean; monto: number }) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-baseline justify-between gap-3 rounded-2xl border bg-card px-4 py-2.5",
        cubre ? "border-pagado/30" : "border-vencido/30"
      )}
    >
      <span className="text-xs text-muted-foreground">{cubre ? "Se entregará al cliente" : "Falta cubrir"}</span>
      <span className={cn("text-lg font-bold tabular-nums", cubre ? "text-pagado" : "text-vencido")}>
        {formatMoneda(monto)}
      </span>
    </div>
  );
}
