import { confirmar } from "@/lib/dialogo";

/**
 * Aviso antes de perder lo capturado en un formulario.
 *
 * El gesto de "atrás" del teléfono no se puede cancelar: cuando la página se
 * entera, ya retrocedió. Por eso al primer cambio se agrega al historial un
 * "centinela", una entrada extra de la misma pantalla. "Atrás" solo quita esa
 * entrada, y da tiempo de preguntar antes de salir de verdad.
 */
let conCambios = false;
let centinela = false;

function ponerCentinela() {
  // Mismo estado: el router de Next lo reconoce como la misma pantalla.
  window.history.pushState(window.history.state, "", window.location.href);
  centinela = true;
}

export function hayCambios(): boolean {
  return conCambios;
}

export function marcarCambios() {
  if (conCambios) return;
  conCambios = true;
  if (!centinela) ponerCentinela();
}

/** "Atrás" quitó el centinela: se repone para seguir en la pantalla. */
export function reponerCentinela() {
  ponerCentinela();
}

/** Lo capturado ya se guardó o se descartó: salir vuelve a ser normal. */
export function soltarGuardia(): Promise<void> {
  conCambios = false;
  if (!centinela) return Promise.resolve();
  centinela = false;
  return new Promise((listo) => {
    window.addEventListener("popstate", () => listo(), { once: true });
    window.history.back();
  });
}

/** La pantalla ya cambió: el centinela quedó atrás y no hay nada que quitar. */
export function olvidarGuardia() {
  conCambios = false;
  centinela = false;
}

/** `true` si se puede salir; pregunta solo cuando hay cambios sin guardar. */
export async function puedeSalir(): Promise<boolean> {
  if (!conCambios) return true;
  const salir = await confirmar("¿Salir sin guardar? Se pierde lo que capturaste.", {
    aceptar: "Salir sin guardar",
    peligro: true,
  });
  if (salir) await soltarGuardia();
  return salir;
}
