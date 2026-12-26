import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hayCambios, marcarCambios, puedeSalir, soltarGuardia } from "./guardia-salida";
import { confirmar } from "./dialogo";

vi.mock("./dialogo", () => ({ confirmar: vi.fn() }));

describe("guardia de salida", () => {
  let base: number;
  beforeEach(() => {
    window.history.pushState({ pantalla: "formulario" }, "", "/formulario");
    base = window.history.length;
  });
  afterEach(async () => {
    await soltarGuardia();
    vi.clearAllMocks();
  });

  it("sin cambios deja salir sin preguntar", async () => {
    expect(await puedeSalir()).toBe(true);
    expect(confirmar).not.toHaveBeenCalled();
  });

  it("agrega una sola entrada al historial aunque haya muchos cambios", () => {
    marcarCambios();
    marcarCambios();
    expect(window.history.length).toBe(base + 1);
    expect(window.history.state).toEqual({ pantalla: "formulario" });
  });

  it("si se cancela, conserva los cambios", async () => {
    marcarCambios();
    vi.mocked(confirmar).mockResolvedValue(false);
    expect(await puedeSalir()).toBe(false);
    expect(hayCambios()).toBe(true);
  });

  it("si se acepta, suelta la guardia", async () => {
    marcarCambios();
    vi.mocked(confirmar).mockResolvedValue(true);
    expect(await puedeSalir()).toBe(true);
    expect(hayCambios()).toBe(false);
  });
});
