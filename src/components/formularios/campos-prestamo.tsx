"use client";

import { format } from "date-fns";
import { es } from "date-fns/locale";
import type { TipoContrata } from "@prisma/client";
import { Campo } from "@/components/formularios/campo";
import { CampoCantidad } from "@/components/formularios/campo-cantidad";
import { CampoMonto } from "@/components/formularios/campo-monto";
import { Seccion } from "@/components/formularios/formulario";
import { Opciones, OPCIONES_PERIODO } from "@/components/formularios/opciones";
import { FechaInput } from "@/components/ui/fecha-input";
import { anclarFechaCliente } from "@/lib/fechas";
import { formatMoneda } from "@/lib/utils";
import type { CapturaPrestamo, Errores } from "@/lib/validar-captura";

type Props = {
  titulo: string;
  captura: CapturaPrestamo & { tipo: TipoContrata };
  /** Fechas calculadas para la captura actual; vacío si aún falta algo. */
  fechas: string[];
  errores: Errores;
  onTipo: (tipo: TipoContrata) => void;
  onMonto: (monto: string) => void;
  onCuotas: (cuotas: number) => void;
  onFecha: (fecha: string) => void;
  onAbono: (abono: string) => void;
};

/** Lo que se pacta en una contrata: igual al crear, editar, renovar o unificar. */
export function CamposPrestamo({ titulo, captura: c, fechas, errores, ...on }: Props) {
  return (
    <Seccion titulo={titulo}>
      <Campo id="monto" label="Monto" error={errores.monto}>
        <CampoMonto id="monto" grande placeholder="0" value={c.monto} onChange={on.onMonto} />
      </Campo>
      <Opciones
        etiqueta="Cada cuánto paga"
        value={c.tipo}
        onChange={on.onTipo}
        opciones={OPCIONES_PERIODO}
        className="grid-cols-3"
      />
      <div className="grid grid-cols-2 gap-3">
        <Campo id="cuotas" label="Cuotas" error={errores.cuotas}>
          <CampoCantidad id="cuotas" min={1} max={c.maxCuotas} value={c.numCuotas} onChange={on.onCuotas} />
        </Campo>
        <Campo id="fecha" label="Primer pago" error={errores.fecha}>
          <FechaInput id="fecha" value={c.fechaInicio} onChange={on.onFecha} />
        </Campo>
      </div>
      <Campo id="abono" label="Abono por cuota" error={errores.abono} ayuda="Sugerido con tu tasa. Lo puedes cambiar.">
        <CampoMonto id="abono" value={c.abono} onChange={on.onAbono} />
      </Campo>
      {fechas.length > 0 && <VistaPrevia fechas={fechas} abono={Number(c.abono) || 0} />}
    </Seccion>
  );
}

function VistaPrevia({ fechas, abono }: { fechas: string[]; abono: number }) {
  return (
    <div className="space-y-3 border-t border-border/60 pt-4">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted-foreground">
          {fechas.length} pagos de {formatMoneda(abono)}
        </span>
        <span className="font-semibold tabular-nums">{formatMoneda(abono * fechas.length)}</span>
      </div>
      <ol className="grid grid-cols-4 gap-1.5">
        {fechas.map((f, i) => (
          <li key={f} className="rounded-lg bg-muted px-1.5 py-1 text-center text-[11px]">
            <span className="text-muted-foreground">{i + 1}.</span>{" "}
            {format(anclarFechaCliente(f), "d MMM", { locale: es })}
          </li>
        ))}
      </ol>
    </div>
  );
}
