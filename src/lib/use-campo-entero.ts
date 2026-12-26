import { useState, type ChangeEvent } from "react";

/** Lo que se guarda mientras el campo está vacío; la validación lo rechaza. */
const VACIO = 0;
const DIGITOS_MAXIMOS = 4;

/**
 * Propiedades de un `<input>` para un número entero que se puede borrar.
 *
 * Atar el campo directo al número lo rellenaba solo al vaciarlo (con 0 o con
 * el mínimo) y no dejaba escribir otra cifra. Aquí el campo muestra lo que la
 * persona escribió, y los límites se revisan al guardar, no en cada tecla.
 * Es de texto por la misma razón que `useCampoMonto`: la rueda del mouse.
 */
export function useCampoEntero(valor: number, onCambio: (valor: number) => void) {
  const [texto, setTexto] = useState(String(valor));
  // Si el valor cambió por fuera (p. ej. "Valores por defecto"), manda ese.
  const vigente = Number(texto) === valor ? texto : String(valor);

  return {
    type: "text",
    inputMode: "numeric",
    autoComplete: "off",
    value: vigente,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const digitos = e.target.value.replace(/\D/g, "").slice(0, DIGITOS_MAXIMOS);
      setTexto(digitos);
      onCambio(digitos === "" ? VACIO : Number(digitos));
    },
  } as const;
}
