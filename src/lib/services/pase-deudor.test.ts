import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, fake } = vi.hoisted(() => {
  const tx = {
    cliente: { findFirst: vi.fn() },
    contrata: { updateMany: vi.fn() },
    deudor: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  };
  return { tx, fake: { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) } };
});
vi.mock("@/lib/prisma", () => ({ prisma: fake }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));

import { resumenPaseADeudor } from "@/lib/pase-deudor";
import { pasarClienteADeudor } from "./pase-deudor";

const futura = new Date("2099-01-01T00:00:00Z");
const pago = (montoAbonado = 0, pagado = false) => ({ pagado, montoAbonado, fechaProgramada: futura });
/** Dos activas sin vencer ($250 y $100 de saldo) y una liquidada. */
const CLIENTE = {
  id: "c1",
  nombre: " Ana Ruiz ",
  telefono: "3121112233",
  contratas: [
    { id: "k1", abono: 100, pagos: [pago(100, true), pago(50), pago(), pago()] },
    { id: "k2", abono: 100, pagos: [pago()] },
    { id: "k3", abono: 100, pagos: [pago(100, true)] },
  ],
};
const CONFIRMADO = { contrataIds: ["k1", "k2"], total: 350 };

beforeEach(() => {
  vi.clearAllMocks();
  tx.cliente.findFirst.mockResolvedValue(CLIENTE);
  tx.deudor.findFirst.mockReset().mockResolvedValue(null);
  tx.deudor.create.mockImplementation(async ({ data }) => ({ id: "d1", ...data }));
  tx.contrata.updateMany.mockResolvedValue({ count: 2 });
});

describe("pasarClienteADeudor", () => {
  it("suma todas las contratas activas aunque no estén vencidas y crea el deudor", async () => {
    const r = await pasarClienteADeudor("o1", "c1", CONFIRMADO);
    expect(r).toEqual({ deudorId: "d1", deudorNombre: "ANA RUIZ", montoTransferido: 350, deudaAcumulada: 350, contratas: 2 });
    expect(tx.cliente.findFirst.mock.calls[0][0].where).toEqual({ id: "c1", ownerId: "o1" });
    expect(tx.contrata.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["k1", "k2"] }, ownerId: "o1", convertidaADeuda: false },
      data: { convertidaADeuda: true, deudorId: "d1" },
    });
  });

  it("si ya era deudor, suma a su deuda en vez de crear otro", async () => {
    tx.deudor.findFirst.mockResolvedValueOnce({ id: "d9", telefono: null });
    tx.deudor.update.mockResolvedValue({ id: "d9", nombre: "ANA RUIZ", deudaInicial: 1350 });
    const r = await pasarClienteADeudor("o1", "c1", CONFIRMADO);
    expect(r).toMatchObject({ deudorId: "d9", deudaAcumulada: 1350 });
    expect(tx.deudor.update.mock.calls[0][0].data).toEqual({ deudaInicial: { increment: 350 }, telefono: "3121112233" });
    expect(tx.deudor.create).not.toHaveBeenCalled();
  });

  it("al buscar por nombre descarta al homónimo con contratas de otro cliente", async () => {
    await pasarClienteADeudor("o1", "c1", CONFIRMADO);
    expect(tx.deudor.findFirst.mock.calls[1][0].where).toEqual({
      ownerId: "o1",
      nombre: "ANA RUIZ",
      contratas: { none: { clienteId: { not: "c1" } } },
    });
  });

  it.each([
    ["cambió el total", { ...CONFIRMADO, total: 450 }],
    ["hay una contrata que no vio", { contrataIds: ["k1"], total: 350 }],
  ])("no mueve nada si %s", async (_, confirmado) => {
    await expect(pasarClienteADeudor("o1", "c1", confirmado)).rejects.toMatchObject({ status: 409 });
    expect(tx.deudor.create).not.toHaveBeenCalled();
    expect(tx.contrata.updateMany).not.toHaveBeenCalled();
  });

  it("falla (y deshace) si otra petición convirtió las contratas primero", async () => {
    tx.contrata.updateMany.mockResolvedValue({ count: 0 });
    await expect(pasarClienteADeudor("o1", "c1", CONFIRMADO)).rejects.toMatchObject({ status: 409 });
  });

  it("rechaza cliente de otro espacio y cliente sin saldo", async () => {
    tx.cliente.findFirst.mockResolvedValueOnce(null);
    await expect(pasarClienteADeudor("o2", "c1", CONFIRMADO)).rejects.toMatchObject({ status: 404 });
    tx.cliente.findFirst.mockResolvedValueOnce({ ...CLIENTE, contratas: [CLIENTE.contratas[2]] });
    await expect(pasarClienteADeudor("o1", "c1", CONFIRMADO)).rejects.toMatchObject({ status: 400 });
  });
});

it("resumenPaseADeudor ignora liquidadas y las que ya están en deuda", () => {
  const c = (id: string, estado: string, saldo: number) => ({ id, estado, saldo });
  const r = resumenPaseADeudor([c("1", "AL_CORRIENTE", 100.1), c("2", "VENCIDO", 200.2), c("3", "LIQUIDADA", 0), c("4", "EN_DEUDA", 0)]);
  expect(r.contratas.map((x) => x.id)).toEqual(["1", "2"]);
  expect(r.total).toBe(300.3);
});
