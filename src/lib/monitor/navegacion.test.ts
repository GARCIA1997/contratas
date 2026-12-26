import { existsSync, readdirSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { MAS, NAV_MONITOR, SECCIONES } from "@/lib/monitor/navegacion";
import { actualizarPila } from "@/lib/navegacion";

const q = (s = "") => new URLSearchParams(s);

describe("navegación del monitor en celular", () => {
  it("toda pantalla del panel está en el tab bar o en Más", () => {
    const panel = path.resolve(__dirname, "../../app/monitor/(panel)");
    const enDisco = readdirSync(panel, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(path.join(panel, d.name, "page.tsx")))
      .map((d) => `/monitor/${d.name}`);
    expect([...enDisco, "/monitor"].sort()).toEqual([...SECCIONES.map((s) => s.href), MAS].sort());
  });

  it("las pestañas son raíz; las demás regresan a Más con su periodo", () => {
    expect(NAV_MONITOR.pantalla("/monitor/negocio", q()).esRaiz).toBe(true);
    expect(NAV_MONITOR.pantalla(MAS, q()).esRaiz).toBe(true);
    expect(NAV_MONITOR.pantalla("/monitor/usuarios", q("rango=7d"))).toEqual({
      titulo: "Usuarios",
      esRaiz: false,
      padre: "/monitor/mas?rango=7d",
    });
  });

  it("un registro abierto es detalle de su lista", () => {
    expect(NAV_MONITOR.pantalla("/monitor/errores", q("rango=7d&id=e1"))).toEqual({
      titulo: "Error",
      esRaiz: false,
      padre: "/monitor/errores?rango=7d",
    });
    expect(NAV_MONITOR.pantalla("/monitor/whatsapp", q("cuenta=c1")).esRaiz).toBe(false);
  });

  it("filtrar no apila otra pantalla, abrir un registro sí", () => {
    const ver = (pila: string[], ruta: string, query = "") =>
      actualizarPila(pila, NAV_MONITOR.clave(ruta, q(query)), false, NAV_MONITOR.pantalla(ruta, q(query)).esRaiz);
    let pila = ver([], MAS);
    pila = ver(pila, "/monitor/actividad", "tipo=login");
    pila = ver(pila, "/monitor/actividad", "tipo=error&rango=7d");
    expect(pila).toEqual([MAS, "/monitor/actividad"]);

    pila = ver(ver([], "/monitor/whatsapp"), "/monitor/whatsapp", "cuenta=c1&seccion=cola");
    expect(ver(pila, "/monitor/whatsapp", "cuenta=c1&seccion=bitacora")).toEqual([
      "/monitor/whatsapp",
      "/monitor/whatsapp?cuenta=c1",
    ]);
  });
});
