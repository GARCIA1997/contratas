import type { ReactNode } from "react";
import { CAPSULA } from "@/components/nav-bar";

/**
 * Datos de un registro (teléfono, fechas, notas) con editar y borrar a la
 * derecha, pegados a la primera tarjeta. No van en la barra: borrar queda
 * lejos de "atrás" y de los controles que se tocan a cada rato.
 */
export function FilaRegistro({ children, acciones }: { children: ReactNode; acciones?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0 self-start break-words">{children}</div>
      {acciones && <div className={`${CAPSULA} shrink-0`}>{acciones}</div>}
    </div>
  );
}
