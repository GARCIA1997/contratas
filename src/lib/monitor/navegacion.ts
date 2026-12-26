import type { Navegador } from "@/lib/navegacion";

/**
 * Navegación del monitor en celular, con la misma regla que la app: las
 * pestañas llevan tab bar y no llevan "atrás"; el resto, al revés.
 *
 * Son 9 secciones y en un tab bar caben 5: las de consulta diaria son
 * pestaña y las demás viven en "Más". En escritorio están todas en la barra
 * lateral.
 */
export type SeccionMonitor = {
  href: string;
  texto: string;
  /** Nombre del ícono en Material Symbols (barra lateral). */
  icono: string;
  esPestana?: boolean;
  /** La pantalla usa el periodo (?rango=) o la búsqueda (?q=) de la barra. */
  conRango?: boolean;
  conBusqueda?: boolean;
};

export const SECCIONES: SeccionMonitor[] = [
  { href: "/monitor", icono: "dashboard", texto: "Resumen", esPestana: true, conRango: true },
  { href: "/monitor/errores", icono: "error_outline", texto: "Errores", esPestana: true, conRango: true, conBusqueda: true },
  { href: "/monitor/actividad", icono: "pulse_alert", texto: "Actividad", conRango: true, conBusqueda: true },
  { href: "/monitor/usuarios", icono: "group", texto: "Usuarios", conRango: true },
  { href: "/monitor/negocio", icono: "payments", texto: "Negocio", esPestana: true, conRango: true },
  { href: "/monitor/calidad", icono: "fact_check", texto: "Calidad" },
  { href: "/monitor/whatsapp", icono: "chat", texto: "WhatsApp", esPestana: true },
  { href: "/monitor/beneficiarios", icono: "group_add", texto: "Beneficiarios" },
  { href: "/monitor/funciones", icono: "toggle_on", texto: "Funciones" },
];

export const MAS = "/monitor/mas";

/** Pantallas que son un registro abierto por parámetro dentro de su lista. */
const REGISTRO: Record<string, { param: string; titulo: string }> = {
  "/monitor/errores": { param: "id", titulo: "Error" },
  "/monitor/whatsapp": { param: "cuenta", titulo: "Número" },
};

function registroAbierto(pathname: string, q: URLSearchParams) {
  const r = REGISTRO[pathname];
  const id = r ? q.get(r.param) : null;
  return r && id ? { ...r, id } : null;
}

export const NAV_MONITOR: Navegador = {
  pantalla(pathname, q) {
    const rango = q.get("rango");
    const con = (ruta: string) => (rango ? `${ruta}?rango=${rango}` : ruta);
    const registro = registroAbierto(pathname, q);
    if (registro) return { titulo: registro.titulo, esRaiz: false, padre: con(pathname) };
    if (pathname === MAS) return { titulo: "Más", esRaiz: true, padre: MAS };
    const seccion = SECCIONES.find((s) => s.href === pathname);
    if (!seccion) return { titulo: "Monitor", esRaiz: false, padre: "/monitor" };
    return { titulo: seccion.texto, esRaiz: seccion.esPestana === true, padre: con(MAS) };
  },
  // Los filtros no cuentan como otra pantalla: "atrás" sale de la sección en
  // vez de deshacer filtro por filtro.
  clave(pathname, q) {
    const registro = registroAbierto(pathname, q);
    return registro ? `${pathname}?${registro.param}=${registro.id}` : pathname;
  },
};
