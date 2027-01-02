import { beforeEach, describe, expect, it, vi } from "vitest";

const { fake } = vi.hoisted(() => ({ fake: { mensajeWhatsApp: { findFirst: vi.fn() } } }));
vi.mock("@/lib/prisma", () => ({ prisma: fake }));

import { primerReciboAMano } from "./primer-recibo";
import { MOTIVO_PRIMER_RECIBO } from "./reglas";

const ahora = new Date(2027, 0, 2, 16, 9);
const decidir = (conversacion: () => Promise<boolean>) =>
  primerReciboAMano({ cuentaId: "w1", telefono: "523121234567", tieneConversacion: conversacion, ahora });

describe("primer recibo a un cliente", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fake.mensajeWhatsApp.findFirst.mockResolvedValue(null);
  });

  it("sin conversación previa se deja a mano", async () => {
    expect(await decidir(async () => false)).toBe(true);
  });

  it("si el cliente ya le ha escrito al número, sale solo", async () => {
    expect(await decidir(async () => true)).toBe(false);
  });

  it("si ya se apartó uno un día anterior, sale solo sin volver a consultar WhatsApp", async () => {
    fake.mensajeWhatsApp.findFirst.mockResolvedValue({ id: "m1" });
    const conversacion = vi.fn(async () => false);
    expect(await decidir(conversacion)).toBe(false);
    expect(conversacion).not.toHaveBeenCalled();
  });

  it("los apartados hoy no cuentan: el resto del día sigue a mano", async () => {
    await decidir(async () => false);
    expect(fake.mensajeWhatsApp.findFirst.mock.calls[0][0].where).toMatchObject({
      cuentaId: "w1",
      telefono: "523121234567",
      motivo: MOTIVO_PRIMER_RECIBO,
      actualizadoEn: { lt: new Date(2027, 0, 2) },
    });
  });

  it("si no se pudo consultar WhatsApp, el error sube: no se decide a ciegas", async () => {
    await expect(decidir(() => Promise.reject(new Error("Connection Closed")))).rejects.toThrow("Connection Closed");
  });
});
