import { beforeEach, describe, expect, it, vi } from "vitest";

const { fake } = vi.hoisted(() => {
  const cuenta = {
    id: "c1",
    estado: "CONECTADO",
    cupoDiario: 200,
    ultimoError: null,
    ultimaConexion: null,
    owner: { id: "o1", nombre: "Dueño", email: "d@x.mx" },
  };
  const tabla = (extra: Record<string, unknown> = {}) => ({
    count: vi.fn(async () => 0),
    findMany: vi.fn(async () => []),
    findFirst: vi.fn(async () => null),
    findUnique: vi.fn(async () => null),
    groupBy: vi.fn(async () => []),
    ...extra,
  });
  const fake = {
    controlWhatsApp: tabla(),
    cuentaWhatsApp: tabla({ findMany: vi.fn(async () => [cuenta]), findUniqueOrThrow: vi.fn(async () => cuenta) }),
    user: tabla(),
    envioWhatsApp: tabla(),
    mensajeWhatsApp: tabla(),
    campanaWhatsApp: tabla(),
    bitacoraWhatsApp: tabla(),
    procesoWhatsApp: tabla(),
    $queryRaw: vi.fn(async () => []),
  };
  return { fake };
});

vi.mock("@/lib/prisma", () => ({ prisma: fake }));

import { panelWhatsApp } from "./admin";
import { MOTIVO_SIN_WHATSAPP, VISIBLE_EN_MONITOR } from "./reglas";

const llamadas = (fn: unknown) => (fn as { mock: { calls: [{ where: Record<string, unknown> }][] } }).mock.calls.map(([a]) => a.where);

beforeEach(() => vi.clearAllMocks());

describe("el monitor ignora los números sin WhatsApp", () => {
  it("no cuentan en los fallidos del día ni en los recibos fallidos", async () => {
    await panelWhatsApp();
    const fallidos = llamadas(fake.mensajeWhatsApp.count).filter((w) => w.estado === "FALLIDO");
    expect(fallidos).toHaveLength(2);
    for (const w of fallidos) expect(w).toMatchObject(VISIBLE_EN_MONITOR);
  });

  it("no salen en la cola ni en su conteo por estado", async () => {
    await panelWhatsApp("c1");
    expect(llamadas(fake.mensajeWhatsApp.findMany)).toContainEqual({ cuentaId: "c1", ...VISIBLE_EN_MONITOR });
    expect(fake.$queryRaw.mock.calls.flat()).toContain(`%${MOTIVO_SIN_WHATSAPP}`);
  });

  it("deja visibles las pruebas, los fallidos sin motivo y los demás estados", () => {
    expect(VISIBLE_EN_MONITOR.OR).toEqual([
      { estado: { not: "FALLIDO" } },
      { tipo: "PRUEBA" },
      { motivo: null },
      { motivo: { not: { endsWith: "no tiene WhatsApp" } } },
    ]);
  });
});
