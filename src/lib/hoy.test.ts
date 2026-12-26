import { describe, expect, it } from "vitest";
import { hoyISO } from "./hoy";

describe("hoyISO", () => {
  it("usa el día del teléfono también en la noche, cuando en UTC ya es mañana", () => {
    expect(hoyISO(new Date(2026, 11, 26, 23, 30))).toBe("2026-12-26");
  });
});
