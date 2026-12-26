import { useState, type ChangeEvent } from "react";

/** Lo que se guarda mientras el campo está vacío; la validación lo rechaza. */
const VACIO = 0;

/**
 * Propiedades de un `<input>` para un número entero que se puede borrar.
 *
 * Atar el campo directo al número lo rellenaba solo al vaciarlo (con 0 o con
 * el mínimo) y no dejaba escribir otra cifra. Aquí el campo muestra lo que la
 * persona escribió, y los límites se revisan al guardar, no en cada tecla.
 */
export function useCampoEntero(valor: number, onCambio: (valor: number) => void) {
  const [texto, setTexto] = useState(String(valor));
  // Si el valor cambió por fuera (p. ej. "Valores por defecto"), manda ese.
  const vigente = Number(texto) === valor ? texto : String(valor);

  return {
    type: "number",
    inputMode: "numeric",
    value: vigente,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      setTexto(e.target.value);
      onCambio(e.target.value === "" ? VACIO : Number(e.target.value));
    },
  } as const;
}
