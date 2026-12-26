import type { ChangeEvent } from "react";
import { limpiarMonto, mostrarMonto, posicionCursor } from "@/lib/monto";

/** Algunos teclados en español escriben "," como punto decimal. */
function textoEscrito(e: ChangeEvent<HTMLInputElement>, cursor: number): string {
  const { value } = e.target;
  const { data } = e.nativeEvent as InputEvent;
  if (data !== ",") return value;
  return value.slice(0, cursor - 1) + "." + value.slice(cursor);
}

/**
 * Propiedades de un `<input>` de dinero con separador de miles.
 *
 * Es de texto y no `type="number"` a propósito: el numérico no admite comas y
 * en computadora la rueda del mouse le cambiaba el monto (5000 a 4999.99).
 */
export function useCampoMonto(valor: string, onCambio: (valor: string) => void) {
  return {
    type: "text",
    inputMode: "decimal",
    autoComplete: "off",
    value: mostrarMonto(valor),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const campo = e.target;
      const cursor = campo.selectionStart ?? campo.value.length;
      const texto = textoEscrito(e, cursor);
      const monto = limpiarMonto(texto);
      const mostrado = mostrarMonto(monto);
      const digitosAntes = limpiarMonto(texto.slice(0, cursor)).length;
      // Se escribe antes de que React repinte: así no mueve el cursor.
      campo.value = mostrado;
      const posicion = posicionCursor(mostrado, digitosAntes);
      campo.setSelectionRange(posicion, posicion);
      onCambio(monto);
    },
  } as const;
}
