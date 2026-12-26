import { existsSync, readdirSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { DETALLES, actualizarPila, esPantallaRaiz, pantallaDe } from "@/lib/navegacion";

const RAICES = ["/", "/ruta", "/contratas", "/clientes", "/deudores", "/config"];
/** Solo redirigen a /contratas con un filtro: nunca se dibujan. */
const REDIRECCIONES = ["/semanales", "/quincenales"];

function pantallasEnDisco(dir: string, ruta = ""): string[] {
  const propias = existsSync(path.join(dir, "page.tsx")) ? [ruta || "/"] : [];
  const hijas = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => pantallasEnDisco(path.join(dir, d.name), `${ruta}/${d.name}`));
  return [...propias, ...hijas];
}

const q = (s = "") => new URLSearchParams(s);

describe("pantallaDe", () => {
  it("toda pantalla de la app es raíz o está registrada como detalle", () => {
    const enDisco = pantallasEnDisco(path.resolve(__dirname, "../app/(app)"));
    const registradas = [...RAICES, ...REDIRECCIONES, ...Object.keys(DETALLES)];
    expect(enDisco.sort()).toEqual(registradas.sort());
  });

  it("solo las pestañas son raíz", () => {
    for (const r of RAICES) expect(esPantallaRaiz(r)).toBe(true);
    for (const d of Object.keys(DETALLES)) expect(esPantallaRaiz(d)).toBe(false);
  });

  it("regresa al registro padre cuando la URL trae su id, y a la lista si no", () => {
    expect(pantallaDe("/clientes/editar", q("id=k1")).padre).toBe("/clientes/ver?id=k1");
    expect(pantallaDe("/clientes/editar", q()).padre).toBe("/clientes");
    expect(pantallaDe("/contratas/nueva", q("clienteId=k1")).padre).toBe("/clientes/ver?id=k1");
    expect(pantallaDe("/contratas/nueva", q("tipo=SEMANAL")).padre).toBe("/contratas");
  });

  it("reconoce el detalle dinámico de otras carteras", () => {
    expect(pantallaDe("/clientes/buscar-global/abc", q())).toEqual({
      titulo: "Cliente",
      esRaiz: false,
      padre: "/clientes/buscar-global",
    });
  });

  it("una ruta desconocida conserva salida a Inicio", () => {
    expect(pantallaDe("/no-existe", q())).toMatchObject({ esRaiz: false, padre: "/" });
  });
});

describe("actualizarPila", () => {
  const cliente = "/clientes/ver?id=k1";
  const editar = "/clientes/editar?id=k1";

  it("apila al entrar y desapila al regresar", () => {
    const dentro = actualizarPila(["/ruta"], cliente);
    expect(dentro).toEqual(["/ruta", cliente]);
    expect(actualizarPila([...dentro, editar], cliente)).toEqual(dentro);
  });

  it("llegar a una raíz reinicia la pila, también con filtros", () => {
    expect(actualizarPila(["/ruta", cliente], "/contratas?periodo=SEMANAL")).toEqual([
      "/contratas?periodo=SEMANAL",
    ]);
  });

  it("no duplica la pantalla actual", () => {
    expect(actualizarPila([cliente], cliente)).toEqual([cliente]);
  });

  it("reemplazar no deja el formulario atrás, ni siquiera abierto directo", () => {
    expect(actualizarPila(["/clientes", "/clientes/nuevo"], cliente, true)).toEqual(["/clientes", cliente]);
    expect(actualizarPila(["/clientes/nuevo"], cliente, true)).toEqual([cliente]);
  });

  it("abrir un enlace directo deja una sola entrada", () => {
    expect(actualizarPila([], cliente)).toEqual([cliente]);
  });
});
