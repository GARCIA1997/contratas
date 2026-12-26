"use client";

import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { Input } from "@/components/ui/input";
import { coincideBusqueda } from "@/lib/texto";
import { cn } from "@/lib/utils";

export type ClienteOpcion = { id: string; nombre: string };

const MAXIMO = 6;

/** Cliente ya decidido (se entró desde su perfil): solo se muestra. */
export function ClienteFijo({ nombre }: { nombre: string }) {
  return (
    <div className="flex h-11 items-center gap-2 rounded-2xl bg-primary/10 px-4">
      <Check className="size-4 shrink-0 text-primary" />
      <span className="truncate text-sm font-medium">{nombre}</span>
    </div>
  );
}

/** Buscar y elegir un cliente existente. */
export function SelectorCliente({
  id,
  clientes,
  clienteId,
  query,
  onQuery,
  onElegir,
}: {
  id: string;
  clientes: ClienteOpcion[];
  clienteId: string;
  query: string;
  /** Al escribir, la elección anterior deja de valer. */
  onQuery: (texto: string) => void;
  onElegir: (cliente: ClienteOpcion) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const sugerencias = useMemo(
    () => (query.trim() ? clientes.filter((c) => coincideBusqueda(c.nombre, query)) : clientes).slice(0, MAXIMO),
    [clientes, query]
  );

  return (
    <div className="relative">
      <Input
        id={id}
        value={query}
        onChange={(e) => {
          onQuery(e.target.value);
          setAbierto(true);
        }}
        onFocus={() => setAbierto(true)}
        onBlur={() => setTimeout(() => setAbierto(false), 120)}
        placeholder="Escribe para buscar…"
        autoComplete="off"
        className="pr-10"
      />
      {clienteId && (
        <Check aria-hidden className="pointer-events-none absolute right-3.5 top-3.5 size-4 text-primary" />
      )}
      {abierto && sugerencias.length > 0 && (
        <ul className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-2xl border border-border/60 bg-popover p-1 shadow-xl">
          {sugerencias.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onElegir(c);
                  setAbierto(false);
                }}
                className={cn(
                  "flex min-h-11 w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition-colors hover:bg-accent",
                  clienteId === c.id && "bg-accent"
                )}
              >
                {c.nombre}
                {clienteId === c.id && <Check className="size-4 text-primary" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {abierto && query.trim() && sugerencias.length === 0 && (
        <p className="absolute z-30 mt-1 w-full rounded-2xl border border-border/60 bg-popover p-3 text-sm text-muted-foreground shadow-xl">
          Sin coincidencias.
        </p>
      )}
    </div>
  );
}
