export type Theme = "light" | "dark";

const KEY = "kredired-theme";

/**
 * Color de la franja del sistema donde va la hora. Es el mismo del fondo
 * (`--background` en globals.css y `#monitor` en monitor.css): si cambia uno
 * hay que cambiar el otro, y theme.test.ts lo comprueba.
 */
export const COLOR_BARRA_ESTADO = {
  light: "#f3f7fb",
  dark: "#021a4b",
  monitor: "#0c1321",
} as const;

/**
 * Pinta la franja de la hora según la pantalla y el tema. No usa nada de
 * fuera más que sus parámetros porque también se inserta como texto en el
 * script del <head>, antes de que cargue el bundle.
 */
export function pintarBarraEstado(colores: Record<Theme | "monitor", string>) {
  const enMonitor = /^\/monitor(\/|$)/.test(window.location.pathname);
  const oscuro = document.documentElement.getAttribute("data-theme") === "dark";
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", enMonitor ? colores.monitor : oscuro ? colores.dark : colores.light);
}

export function getTheme(): Theme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
}

export function setTheme(theme: Theme) {
  document.documentElement.setAttribute("data-theme", theme);
  window.localStorage.setItem(KEY, theme);
  pintarBarraEstado(COLOR_BARRA_ESTADO);
}

/** Script inline para el <head>: aplica el tema ANTES del primer paint (sin esto, se ve un flash del tema equivocado). */
export const THEME_INIT_SCRIPT = `
(function () {
  try {
    var t = localStorage.getItem("${KEY}");
    if (t !== "light" && t !== "dark") {
      t = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    document.documentElement.setAttribute("data-theme", t);
    (${pintarBarraEstado.toString()})(${JSON.stringify(COLOR_BARRA_ESTADO)});
  } catch (e) {}
})();
`;
