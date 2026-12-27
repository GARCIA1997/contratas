import { describe, expect, it } from "vitest";
import { anclarFechaCliente } from "./fechas";
import { aMediodiaUTC, hoyISO } from "./hoy";
import { abonoSchema } from "./validaciones";

describe("hoyISO", () => {
  it("usa el día del teléfono también en la noche, cuando en UTC ya es mañana", () => {
    expect(hoyISO(new Date(2026, 11, 26, 23, 30))).toBe("2026-12-26");
  });
});

describe("aMediodiaUTC", () => {
  const enMexico = (iso: string) =>
    new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });

  it("en hora de México conserva el día elegido; a medianoche UTC se perdía uno", () => {
    expect(enMexico("2026-12-27")).toBe("2026-12-26");
    expect(enMexico(aMediodiaUTC("2026-12-27"))).toBe("2026-12-27");
  });

  it("no toca una fecha que ya trae hora", () => {
    expect(aMediodiaUTC("2026-12-27T20:00:00.000Z")).toBe("2026-12-27T20:00:00.000Z");
  });

  it("el abono a deudor se guarda y se muestra en el día capturado", () => {
    const { fecha } = abonoSchema.parse({ fecha: "2026-12-27", monto: 100 });
    expect(fecha).toBe("2026-12-27T12:00:00.000Z");
    expect(hoyISO(anclarFechaCliente(fecha))).toBe("2026-12-27");
  });

  it("un abono sin fecha se sigue rechazando", () => {
    expect(abonoSchema.safeParse({ fecha: "", monto: 100 }).success).toBe(false);
  });
});
