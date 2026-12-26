import { describe, expect, it } from "vitest";
import { limpiarMonto, mostrarMonto, posicionCursor } from "./monto";

describe("montos", () => {
  it.each([
    ["", ""],
    ["10,000", "10000"],
    ["$ 1,250.50", "1250.50"],
    ["005", "5"],
    ["0", "0"],
    [".5", "0.5"],
    ["12.", "12."],
    ["1.2.3", "1.23"],
    ["9.999", "9.99"],
    ["-50abc", "50"],
  ])("limpia %j como %j", (texto, esperado) => expect(limpiarMonto(texto)).toBe(esperado));

  it.each([
    ["", ""],
    ["999", "999"],
    ["1000", "1,000"],
    ["1234567.5", "1,234,567.5"],
    ["12.", "12."],
  ])("muestra %j como %j", (monto, esperado) => expect(mostrarMonto(monto)).toBe(esperado));

  it("conserva el cursor al agregar una coma", () => {
    // "1000|" pasa a "1,000|"; "12|000" pasa a "12|,000".
    expect(posicionCursor("1,000", 4)).toBe(5);
    expect(posicionCursor("12,000", 2)).toBe(2);
    expect(posicionCursor("", 0)).toBe(0);
  });
});
