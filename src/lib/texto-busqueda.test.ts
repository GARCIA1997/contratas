import { describe, expect, it } from "vitest";
import { coincideBusqueda } from "./texto";

describe("coincideBusqueda (buscadores de clientes, contratas, deudores, ruta)", () => {
  it("ignora acentos en lo que se escribe y en el nombre guardado", () => {
    expect(coincideBusqueda("José Pérez", "jose perez")).toBe(true);
    expect(coincideBusqueda("Jose Perez", "José Pérez")).toBe(true);
    expect(coincideBusqueda("María Ángeles Núñez", "nunez")).toBe(true);
    expect(coincideBusqueda("Begoña", "begona")).toBe(true);
  });
  it("ignora mayúsculas y espacios de más", () => {
    expect(coincideBusqueda("Rogelio Saucedo Lara", "  ROGELIO   saucedo ")).toBe(true);
  });
  it("las palabras pueden ir en cualquier orden y ser parciales", () => {
    expect(coincideBusqueda("Merari Vela Hernández", "vela merari")).toBe(true);
    expect(coincideBusqueda("Merari Vela Hernández", "mer hern")).toBe(true);
  });
  it("todas las palabras deben aparecer", () => {
    expect(coincideBusqueda("Merari Vela", "merari lopez")).toBe(false);
  });
  it("búsqueda vacía muestra todo", () => {
    expect(coincideBusqueda("Cualquiera", "   ")).toBe(true);
  });
  it("con 3+ dígitos busca también en el teléfono, sin importar guiones o espacios", () => {
    expect(coincideBusqueda("Juan", "312 345", ["3123456789"])).toBe(true);
    expect(coincideBusqueda("Juan", "6789", ["312-345-6789"])).toBe(true);
    expect(coincideBusqueda("Juan", "99", ["3123456789"])).toBe(false);
    expect(coincideBusqueda("Juan", "555", [null])).toBe(false);
  });
  it("busca en varios campos a la vez (monitor)", () => {
    expect(coincideBusqueda(["Abono a cuota", "Milton García", null], "garcia abono")).toBe(true);
  });
});
