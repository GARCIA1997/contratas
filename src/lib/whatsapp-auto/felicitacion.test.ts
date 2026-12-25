import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const { fake } = vi.hoisted(() => ({
  fake: {
    cuentaWhatsApp: { findUnique: vi.fn() },
    controlWhatsApp: { findUnique: vi.fn() },
    cliente: { findMany: vi.fn() },
    configuracion: { findUnique: vi.fn(async () => ({ nombreApp: "Kredired" })) },
    mensajeWhatsApp: { createMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
    bitacoraWhatsApp: { create: vi.fn(async () => ({})), findFirst: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: fake }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));

import { detenerFelicitaciones, encolarFelicitaciones, estadoFelicitacion } from "./felicitacion";

const CUENTA = { id: "w1", activo: true, estado: "CONECTADO", pausadaPorUsuario: false, pausadaPorAdmin: false };
const conAtrasos = (id: string, n: number) => ({
  id,
  nombre: `CLIENTE ${id}`,
  telefono: `312000000${id}`,
  contratas: [
    {
      convertidaADeuda: false,
      pagos: [
        ...Array.from({ length: n }, () => ({ pagado: false, fechaProgramada: new Date("2026-12-01T00:00:00Z") })),
        { pagado: false, fechaProgramada: new Date("2027-01-10T00:00:00Z") },
      ],
    },
  ],
});
const envio = { campana: "navidad-2026", clienteIds: ["1", "2"] };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 10) });
  vi.clearAllMocks();
  fake.cuentaWhatsApp.findUnique.mockResolvedValue(CUENTA);
  fake.controlWhatsApp.findUnique.mockResolvedValue({ paroGlobal: false, latidoEn: new Date(), latido: { huella: "h1" } });
  fake.cliente.findMany.mockResolvedValue([conAtrasos("1", 0), conAtrasos("2", 4)]);
  fake.mensajeWhatsApp.createMany.mockResolvedValue({ count: 1 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("encolarFelicitaciones", () => {
  it("vuelve a filtrar en el servidor, scopea por espacio y usa clave única por teléfono", async () => {
    await expect(encolarFelicitaciones("o1", envio, "yo")).resolves.toEqual({ encolados: 1 });
    expect(fake.cliente.findMany.mock.calls[0][0].where).toEqual({ ownerId: "o1", id: { in: ["1", "2"] } });
    const { data, skipDuplicates } = fake.mensajeWhatsApp.createMany.mock.calls[0][0];
    expect(skipDuplicates).toBe(true);
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      ownerId: "o1",
      clienteId: "1",
      tipo: "FELICITACION",
      claveDedupe: "felicitacion:w1:navidad-2026:523120000001",
    });
    expect(data[0].texto).toContain("FELIZ NAVIDAD");
    expect(new Date(data[0].datos.hasta).getDate()).toBe(25);
  });

  it.each([
    ["sin cuenta", null],
    ["apagado", { ...CUENTA, activo: false }],
    ["desconectado", { ...CUENTA, estado: "DESCONECTADO" }],
    ["en pausa", { ...CUENTA, pausadaPorUsuario: true }],
  ])("no encola con el automático %s", async (_, cuenta) => {
    fake.cuentaWhatsApp.findUnique.mockResolvedValue(cuenta);
    await expect(encolarFelicitaciones("o1", envio, "yo")).rejects.toMatchObject({ status: 409 });
    expect(fake.mensajeWhatsApp.createMany).not.toHaveBeenCalled();
  });

  it("no encola si el worker sigue con el código anterior o no responde", async () => {
    vi.stubEnv("WHATSAPP_HUELLA_APP", "h2");
    await expect(encolarFelicitaciones("o1", envio, "yo")).rejects.toMatchObject({ status: 409 });
    vi.stubEnv("WHATSAPP_HUELLA_APP", "h1");
    await expect(encolarFelicitaciones("o1", envio, "yo")).resolves.toEqual({ encolados: 1 });
    vi.advanceTimersByTime(5 * 60_000);
    await expect(encolarFelicitaciones("o1", envio, "yo")).rejects.toMatchObject({ status: 409 });
  });

  it("no encola una campaña que ya pasó", async () => {
    vi.setSystemTime(new Date(2026, 11, 26, 9));
    await expect(encolarFelicitaciones("o1", envio, "yo")).rejects.toMatchObject({ status: 409 });
  });
});

it("detener solo quita lo pendiente de esa campaña y ese espacio", async () => {
  fake.mensajeWhatsApp.deleteMany.mockResolvedValue({ count: 7 });
  await expect(detenerFelicitaciones("o1", "navidad-2026", "yo")).resolves.toEqual({ detenidos: 7 });
  expect(fake.mensajeWhatsApp.deleteMany.mock.calls[0][0].where).toMatchObject({
    ownerId: "o1",
    estado: "PENDIENTE",
    claveDedupe: { startsWith: "felicitacion:w1:navidad-2026:" },
  });
});

it.each([
  ["vinculado ayer", new Date(2026, 11, 23, 10), true],
  ["vinculado hace un mes", new Date(2026, 10, 24, 10), false],
])("estadoFelicitacion avisa si el número es nuevo: %s", async (_, creadoEn, numeroNuevo) => {
  fake.mensajeWhatsApp.findMany.mockResolvedValue([]);
  fake.bitacoraWhatsApp.findFirst.mockResolvedValue({ creadoEn });
  await expect(estadoFelicitacion("o1", "navidad-2026")).resolves.toEqual({ automatico: true, numeroNuevo, mensajes: [] });
  expect(fake.bitacoraWhatsApp.findFirst.mock.calls[0][0].where).toEqual({ cuentaId: "w1", tipo: "vinculacion_iniciada" });
});
