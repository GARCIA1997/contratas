import { beforeEach, describe, expect, it, vi } from "vitest";

const { fake, push, resumen } = vi.hoisted(() => ({
  fake: {
    user: { findMany: vi.fn() },
    notificacion: { createManyAndReturn: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  },
  push: { enviarAUsuarios: vi.fn(), enviarASinPersona: vi.fn(), recordatorioCobrosHoy: vi.fn() },
  resumen: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: fake }));
vi.mock("@/lib/push", () => push);
vi.mock("@/lib/services/resumen-semanal", async (original) => ({
  ...(await original<typeof import("./resumen-semanal")>()),
  resumenSemanal: resumen,
}));

import { enviarAvisosDiarios, marcarLeidas, notificar, type Aviso } from "./notificaciones";

const aviso: Aviso = { tipo: "COBROS_HOY", clave: "cobros:2026-12-26", title: "T", body: "B", url: "/ruta" };
const LUNES = new Date(2026, 11, 21, 8);
const JUEVES = new Date(2026, 11, 24, 8);

beforeEach(() => {
  vi.clearAllMocks();
  push.enviarAUsuarios.mockImplementation(async (ids: string[]) => ({ enviadas: ids.length }));
  push.enviarASinPersona.mockResolvedValue({ enviadas: 0 });
  fake.notificacion.createManyAndReturn.mockImplementation(async ({ data }) => data);
});

describe("notificar", () => {
  it("no guarda ni manda a quien apagó ese tipo", async () => {
    fake.user.findMany.mockResolvedValue([{ id: "a" }]);
    await notificar(["a", "b"], aviso);
    expect(fake.user.findMany.mock.calls[0][0].where).toEqual({
      id: { in: ["a", "b"] },
      NOT: { notificacionesApagadas: { has: "COBROS_HOY" } },
    });
    expect(push.enviarAUsuarios).toHaveBeenCalledWith(["a"], { title: "T", body: "B", url: "/ruta" });
  });

  it("si el aviso ya existía no repite el push", async () => {
    fake.user.findMany.mockResolvedValue([{ id: "a" }]);
    fake.notificacion.createManyAndReturn.mockResolvedValue([]);
    const r = await notificar(["a"], aviso);
    expect(push.enviarAUsuarios).toHaveBeenCalledWith([], expect.anything());
    expect(r.nuevas).toBe(0);
  });
});

describe("marcarLeidas", () => {
  it("solo toca avisos de la propia persona", async () => {
    fake.notificacion.updateMany.mockResolvedValue({ count: 1 });
    await marcarLeidas("a", ["n1"]);
    expect(fake.notificacion.updateMany.mock.calls[0][0].where).toMatchObject({ userId: "a", id: { in: ["n1"] } });
  });
});

describe("enviarAvisosDiarios", () => {
  beforeEach(() => {
    fake.user.findMany.mockImplementation(async ({ where }) =>
      where
        ? where.id.in.map((id: string) => ({ id }))
        : [
            { id: "dueno", rol: "ADMIN", workspaceOwnerId: null },
            { id: "cobrador", rol: "VIEWER", workspaceOwnerId: "dueno" },
          ]
    );
    push.recordatorioCobrosHoy.mockResolvedValue({ title: "C", body: "c", url: "/ruta" });
    resumen.mockResolvedValue({ title: "R", body: "r", url: "/estado-resultados" });
  });

  const guardados = () =>
    fake.notificacion.createManyAndReturn.mock.calls.flatMap(([a]) =>
      a.data.map((d: { userId: string; clave: string }) => `${d.userId} ${d.clave}`)
    );

  it("los lunes manda el resumen solo a administradores", async () => {
    await enviarAvisosDiarios(LUNES);
    expect(guardados()).toEqual([
      "dueno cobros:2026-12-21",
      "cobrador cobros:2026-12-21",
      "dueno resumen:2026-12-14",
    ]);
  });

  it("entre semana no calcula el resumen", async () => {
    await enviarAvisosDiarios(JUEVES);
    expect(resumen).not.toHaveBeenCalled();
  });

  it("sin cobros hoy no guarda aviso, pero sí limpia los de más de 30 días", async () => {
    push.recordatorioCobrosHoy.mockResolvedValue(null);
    await enviarAvisosDiarios(JUEVES);
    expect(guardados()).toEqual([]);
    expect(fake.notificacion.deleteMany).toHaveBeenCalledWith({
      where: { creadaEn: { lt: new Date(2026, 10, 24, 8) } },
    });
  });
});
