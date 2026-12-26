import { describe, expect, it } from "vitest";
import { errorEntero, errorMonto, erroresPrestamo, soloErrores } from "./validar-captura";

const VALIDO = { monto: "5000", abono: "625", numCuotas: 10, maxCuotas: 30, fechaInicio: "2027-01-04" };

describe("validar captura", () => {
  it("acepta un préstamo completo", () => expect(erroresPrestamo(VALIDO)).toEqual({}));

  it("señala cada campo con su propio motivo", () => {
    expect(erroresPrestamo({ monto: "", abono: "0", numCuotas: 0, maxCuotas: 30, fechaInicio: "" })).toEqual({
      monto: "Escribe el monto",
      cuotas: "Escribe un número",
      fecha: "Elige la fecha",
      abono: "Debe ser mayor a $0",
    });
  });

  it("rechaza las cuotas fuera del límite y el abono mayor al monto", () => {
    const e = erroresPrestamo({ ...VALIDO, numCuotas: 31, abono: "6000" });
    expect(e.cuotas).toBe("Debe ser de 1 a 30");
    expect(e.abono).toMatch(/no puede ser mayor/);
  });

  it("no acepta un punto suelto como monto", () => expect(errorMonto("0.")).toBe("Debe ser mayor a $0"));
  it("respeta el mínimo", () => expect(errorEntero(19, 20, 300)).toBe("Debe ser de 20 a 300"));
  it("omite los campos sin error", () => expect(soloErrores({ a: null, b: false, c: "x" })).toEqual({ c: "x" }));
});
