/**
 * Nombre legible del botón de donde salió un movimiento (header X-Origen,
 * "pantalla:botón"). Sin dependencias del servidor: lo usan el monitor
 * (servidor) y el detalle de contrata (cliente).
 */
const PANTALLAS: Record<string, string> = {
  "contrata-detalle": "Detalle de contrata",
  ruta: "Ruta",
  cliente: "Perfil del cliente",
};
const BOTONES: Record<string, string> = {
  "pagar-completo": "Pagar completo",
  abonar: "Abonar",
  cobrado: "Cobrado",
  "cobrar-pendiente": "Cobrar pendiente",
};

/** "contrata-detalle:pagar-completo" → "Detalle de contrata › Pagar completo". Null = app anterior al rastreo. */
export function etiquetaOrigenCliente(origen: string | null | undefined): string | null {
  if (!origen) return null;
  const [pantalla = "", boton] = origen.split(":");
  return [PANTALLAS[pantalla] ?? pantalla, boton ? BOTONES[boton] ?? boton : null].filter(Boolean).join(" › ");
}
