import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/offline/db";
import {
  contarSinLeer,
  getNotificaciones,
  marcarLeidasLocal,
  syncNotificaciones,
} from "@/lib/offline/notificaciones";
import { agruparPorDia } from "@/lib/notificaciones";

const fila = (id: string, creadaEn: string, leida = false) => ({
  id, tipo: "COBROS_HOY" as const, titulo: id, cuerpo: "", url: "/ruta", leida, creadaEn,
});
const bandeja = (...notificaciones: ReturnType<typeof fila>[]) =>
  new Response(JSON.stringify({ userId: "a", notificaciones }), { status: 200 });

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await db!.notificaciones.clear();
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => vi.unstubAllGlobals());

describe("bandeja en el teléfono", () => {
  it("baja los avisos y los separa por persona", async () => {
    await db!.notificaciones.put({ ...fila("ajeno", "2026-12-26T10:00:00Z"), userId: "b" });
    fetchSpy.mockResolvedValue(bandeja(fila("n1", "2026-12-25T10:00:00Z"), fila("n2", "2026-12-26T10:00:00Z")));
    expect(await syncNotificaciones()).toBe(true);
    expect((await getNotificaciones("a")).map((n) => n.id)).toEqual(["n2", "n1"]);
    expect(await getNotificaciones("b")).toEqual([]);
  });

  it("lo leído sin señal se conserva y se sube en el siguiente sync", async () => {
    await db!.notificaciones.put({ ...fila("n1", "2026-12-26T10:00:00Z"), userId: "a" });
    fetchSpy.mockRejectedValueOnce(new TypeError("sin red"));
    await marcarLeidasLocal(["n1"]);
    expect(await contarSinLeer("a")).toBe(0);

    fetchSpy
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(bandeja(fila("n1", "2026-12-26T10:00:00Z", true)));
    await syncNotificaciones();
    expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({ ids: ["n1"] });
    expect((await getNotificaciones("a"))[0]).toMatchObject({ leida: true, _porSubir: false });
  });

  it("si no se pudo subir lo leído, no baja la bandeja encima", async () => {
    await db!.notificaciones.put({ ...fila("n1", "2026-12-26T10:00:00Z", true), userId: "a", _porSubir: true });
    fetchSpy.mockResolvedValue(new Response(null, { status: 500 }));
    expect(await syncNotificaciones()).toBe(false);
    expect((await getNotificaciones("a"))[0].leida).toBe(true);
  });
});

describe("agruparPorDia", () => {
  it("separa hoy, ayer y días anteriores", () => {
    const en = (d: number) => ({ creadaEn: new Date(2026, 11, d, 9).toISOString() });
    const grupos = agruparPorDia([en(26), en(26), en(25), en(21)], new Date(2026, 11, 26, 12));
    expect(grupos.map((g) => [g.titulo, g.avisos.length])).toEqual([
      ["Hoy", 2],
      ["Ayer", 1],
      ["Lunes 21 de diciembre", 1],
    ]);
  });
});
