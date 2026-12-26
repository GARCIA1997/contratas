import { beforeEach, describe, expect, it, vi } from "vitest";

const { fake } = vi.hoisted(() => ({
  fake: { contrata: { aggregate: vi.fn() }, pago: { aggregate: vi.fn() } },
}));
vi.mock("@/lib/prisma", () => ({ prisma: fake }));

import { compararMontos, lunesSemanaPasada, redactarResumen, resumenSemanal } from "./resumen-semanal";

const lunes = new Date(2026, 11, 14);
const CERO = { entregado: 0, cobrado: 0 };

describe("compararMontos", () => {
  it("dice cuánto más, menos o igual", () => {
    expect(compararMontos(1200, 1000)).toBe("$200.00 más (20%) que la anterior");
    expect(compararMontos(750, 1000)).toBe("$250.00 menos (25%) que la anterior");
    expect(compararMontos(1000, 1000)).toBe("igual que la anterior");
  });

  it("sin semana anterior no inventa un porcentaje", () => {
    expect(compararMontos(500, 0)).toBe("la anterior fue de $0.00");
  });

  it("ignora la basura de punto flotante", () => {
    expect(compararMontos(0.1 + 0.2, 0.3)).toBe("igual que la anterior");
  });
});

describe("redactarResumen", () => {
  it("resume entregado y cobrado con el rango de la semana", () => {
    const r = redactarResumen(lunes, { entregado: 1200, cobrado: 500 }, { entregado: 1000, cobrado: 1000 });
    expect(r?.title).toBe("Tu semana (14 dic – 20 dic)");
    expect(r?.body).toContain("Entregaste $1,200.00: $200.00 más (20%)");
    expect(r?.body).toContain("Cobraste $500.00: $500.00 menos (50%)");
  });

  it("no avisa si no hubo movimiento en ninguna semana", () => {
    expect(redactarResumen(lunes, CERO, CERO)).toBeNull();
  });

  it("sí avisa si esta semana cayó a cero", () => {
    expect(redactarResumen(lunes, CERO, { entregado: 100, cobrado: 0 })?.body).toContain("$100.00 menos (100%)");
  });
});

describe("resumenSemanal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("usa la última semana cerrada, también en domingo", () => {
    expect(lunesSemanaPasada(new Date(2026, 11, 21, 8))).toEqual(lunes);
    expect(lunesSemanaPasada(new Date(2026, 11, 27, 8))).toEqual(lunes);
  });

  it("consulta solo el espacio pedido, en semanas contiguas que no se enciman", async () => {
    fake.contrata.aggregate.mockResolvedValue({ _sum: { monto: 100 } });
    fake.pago.aggregate.mockResolvedValue({ _sum: { montoAbonado: null } });
    await resumenSemanal("esp-1", new Date(2026, 11, 21, 8));
    const wheres = fake.contrata.aggregate.mock.calls.map((c) => c[0].where);
    expect(wheres).toEqual([
      { ownerId: "esp-1", creadoEn: { gte: lunes, lt: new Date(2026, 11, 21) } },
      { ownerId: "esp-1", creadoEn: { gte: new Date(2026, 11, 7), lt: lunes } },
    ]);
    for (const [a] of fake.pago.aggregate.mock.calls) expect(a.where.contrata).toEqual({ ownerId: "esp-1" });
  });
});
