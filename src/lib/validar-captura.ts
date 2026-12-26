import { errorDeMontos } from "@/lib/contrata";

/** Error de cada campo, por el `id` del campo. Sin errores, objeto vacío. */
export type Errores = Record<string, string>;

export function errorMonto(texto: string, nombre = "el monto"): string | null {
  if (!texto.trim()) return `Escribe ${nombre}`;
  return Number(texto) > 0 ? null : "Debe ser mayor a $0";
}

export function errorEntero(n: number, min: number, max: number): string | null {
  if (!n) return "Escribe un número";
  return Number.isInteger(n) && n >= min && n <= max ? null : `Debe ser de ${min} a ${max}`;
}

/** Quita los campos sin error, para que `Object.keys` sea la lista de fallas. */
export function soloErrores(campos: Record<string, string | null | undefined | false>): Errores {
  const errores: Errores = {};
  for (const [campo, error] of Object.entries(campos)) if (error) errores[campo] = error;
  return errores;
}

export type CapturaPrestamo = {
  monto: string;
  abono: string;
  numCuotas: number;
  maxCuotas: number;
  fechaInicio: string;
};

/** Campos que comparten contrata nueva, editar, renovar y unificar. */
export function erroresPrestamo(c: CapturaPrestamo): Errores {
  return soloErrores({
    monto: errorMonto(c.monto),
    cuotas: errorEntero(c.numCuotas, 1, c.maxCuotas),
    fecha: !c.fechaInicio && "Elige la fecha",
    abono: errorMonto(c.abono, "el abono") ?? errorDeMontos(Number(c.monto), Number(c.abono)),
  });
}
