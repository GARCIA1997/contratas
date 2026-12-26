import { NAV_ITEMS } from "@/components/nav-items";
import { rutas } from "@/lib/rutas";

/**
 * Qué muestra la barra de navegación en cada pantalla y a dónde regresa.
 *
 * Regla única: en las pantallas raíz (las pestañas) hay tab bar y NO hay
 * botón de atrás; en el resto es al revés. Vive aquí y no en cada página
 * para que la barra salga también mientras la pantalla carga o si el
 * registro no existe: sin tab bar, el botón de atrás es la única salida.
 */
export type Pantalla = {
  titulo: string;
  esRaiz: boolean;
  /** Destino de "atrás" cuando no hay pantalla previa (se abrió el enlace directo). */
  padre: string;
};

/** Reglas de navegación de una zona: la app (NAV_APP) o el monitor (NAV_MONITOR). */
export type Navegador = {
  pantalla: (pathname: string, query: URLSearchParams) => Pantalla;
  /** Identidad de la pantalla en la pila de "atrás". */
  clave: (pathname: string, query: URLSearchParams) => string;
};

type Detalle = { titulo: string; padre: (q: URLSearchParams) => string };

const fijo = (ruta: string) => () => ruta;
const conId = (ruta: (id: string) => string, lista: string) => (q: URLSearchParams) => {
  const id = q.get("id");
  return id ? ruta(id) : lista;
};
const deCliente = (lista: string) => (q: URLSearchParams) => {
  const id = q.get("clienteId");
  return id ? rutas.cliente(id) : lista;
};

export const DETALLES: Record<string, Detalle> = {
  "/calculadora": { titulo: "Calculadora", padre: fijo("/contratas") },
  "/estado-resultados": { titulo: "Estado de resultados", padre: fijo("/") },

  "/notificaciones": { titulo: "Notificaciones", padre: fijo("/") },

  "/clientes/ver": { titulo: "Cliente", padre: fijo("/clientes") },
  "/clientes/nuevo": { titulo: "Nuevo cliente", padre: fijo("/clientes") },
  "/clientes/editar": { titulo: "Editar cliente", padre: conId(rutas.cliente, "/clientes") },
  "/clientes/historial": { titulo: "Historial", padre: conId(rutas.cliente, "/clientes") },
  "/clientes/estado-cuenta": { titulo: "Estado de cuenta", padre: conId(rutas.cliente, "/clientes") },
  "/clientes/unificar": { titulo: "Unificar contratas", padre: conId(rutas.cliente, "/clientes") },
  "/clientes/buscar-global": { titulo: "Otras carteras", padre: fijo("/clientes") },
  "/clientes/buscar-global/[id]": { titulo: "Cliente", padre: fijo("/clientes/buscar-global") },

  "/contratas/ver": { titulo: "Contrata", padre: fijo("/contratas") },
  "/contratas/nueva": { titulo: "Nueva contrata", padre: deCliente("/contratas") },
  "/contratas/editar": { titulo: "Editar contrata", padre: conId(rutas.contrata, "/contratas") },
  "/contratas/recibo": { titulo: "Recibo de pago", padre: conId(rutas.contrata, "/contratas") },
  "/contratas/renovar": { titulo: "Renovar contrata", padre: conId(rutas.contrata, "/contratas") },

  "/deudores/ver": { titulo: "Deudor", padre: fijo("/deudores") },
  "/deudores/nuevo": { titulo: "Nuevo deudor", padre: fijo("/deudores") },
  "/deudores/editar": { titulo: "Editar deudor", padre: conId(rutas.deudor, "/deudores") },
  "/deudores/estado-cuenta": { titulo: "Estado de cuenta", padre: conId(rutas.deudor, "/deudores") },

  "/citas/nueva": { titulo: "Agendar cita", padre: deCliente("/ruta") },
  "/citas/editar": { titulo: "Reagendar cita", padre: fijo("/ruta") },

  "/config/usuarios": { titulo: "Usuarios", padre: fijo("/config") },
  "/config/auditoria": { titulo: "Actividad", padre: fijo("/config") },
  "/config/corte-caja": { titulo: "Cortes de caja", padre: fijo("/config") },
};

/** La pestaña dice "Config" por espacio; como título va completo. */
const TITULO_RAIZ: Record<string, string> = { "/config": "Configuración" };

export function esPantallaRaiz(pathname: string): boolean {
  return NAV_ITEMS.some((i) => i.href === pathname);
}

export function pantallaDe(pathname: string, query: URLSearchParams): Pantalla {
  const raiz = NAV_ITEMS.find((i) => i.href === pathname);
  if (raiz) {
    return { titulo: TITULO_RAIZ[pathname] ?? raiz.label, esRaiz: true, padre: pathname };
  }
  const clave = pathname.startsWith("/clientes/buscar-global/")
    ? "/clientes/buscar-global/[id]"
    : pathname;
  const detalle = DETALLES[clave];
  // Una pantalla sin registrar conserva una salida en vez de quedar atrapada.
  if (!detalle) return { titulo: "Kredired", esRaiz: false, padre: "/" };
  return { titulo: detalle.titulo, esRaiz: false, padre: detalle.padre(query) };
}

export const NAV_APP: Navegador = {
  pantalla: pantallaDe,
  clave: (pathname, query) => {
    const q = query.toString();
    return q ? `${pathname}?${q}` : pathname;
  },
};

/**
 * Pila de pantallas visitadas desde la última raíz; la última es la actual.
 * `history.length` no sirve para esto: cuenta también el login y lo que
 * hubo antes de la app, y no distingue si "atrás" se queda adentro.
 */
export function actualizarPila(
  pila: string[],
  url: string,
  reemplaza = false,
  esRaiz = esPantallaRaiz(url.split("?")[0])
): string[] {
  if (esRaiz) return [url];
  if (pila[pila.length - 1] === url) return pila;
  if (reemplaza) return [...pila.slice(0, -1), url];
  if (pila[pila.length - 2] === url) return pila.slice(0, -1);
  return [...pila, url];
}
