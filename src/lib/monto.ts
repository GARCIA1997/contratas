/**
 * Captura de montos: el formulario guarda el número en texto simple
 * ("10000.5") y el campo lo muestra con separador de miles ("10,000.5").
 */
const DECIMALES = 2;

/** De lo que haya en el campo al texto simple: dígitos y un solo punto. */
export function limpiarMonto(texto: string): string {
  const [entero, ...resto] = texto.replace(/[^\d.]/g, "").split(".");
  const sinCeros = entero.replace(/^0+(?=\d)/, "");
  if (resto.length === 0) return sinCeros;
  return `${sinCeros || "0"}.${resto.join("").slice(0, DECIMALES)}`;
}

export function mostrarMonto(monto: string): string {
  const [entero, decimales] = monto.split(".");
  const conComas = entero.replace(/\B(?=(\d{3})+$)/g, ",");
  return decimales === undefined ? conComas : `${conComas}.${decimales}`;
}

/**
 * Dónde dejar el cursor al volver a poner las comas: después de los mismos
 * dígitos que tenía a la izquierda. Sin esto saltaba al final al corregir
 * una cifra de en medio.
 */
export function posicionCursor(mostrado: string, digitosAntes: number): number {
  let vistos = 0;
  for (let i = 0; i < mostrado.length; i++) {
    if (vistos === digitosAntes) return i;
    if (mostrado[i] !== ",") vistos++;
  }
  return mostrado.length;
}
