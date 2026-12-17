import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Simulacro de la tabla Cliente con la carrera real del 30-nov: dos envíos
 * del mismo alta llegan juntos, los dos buscan (no hay nada) y los dos
 * intentan crear; el segundo choca con la llave primaria (P2002).
 */
type Fila = { id: string; ownerId: string; nombre: string };
const tabla = new Map<string, Fila>();
let buscarAntesDeCrear: (() => Promise<void>) | null = null;

vi.mock("@/lib/prisma", () => ({
  prisma: {
    cliente: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string } }) => {
        const f = tabla.get(where.id);
        return f && f.ownerId === where.ownerId ? f : null;
      },
      create: async ({ data }: { data: Fila }) => {
        if (buscarAntesDeCrear) {
          const esperar = buscarAntesDeCrear;
          buscarAntesDeCrear = null;
          await esperar();
        }
        if (tabla.has(data.id)) throw Object.assign(new Error("Unique constraint failed on the fields: (`id`)"), { code: "P2002" });
        const fila = { id: data.id, ownerId: data.ownerId, nombre: data.nombre };
        tabla.set(data.id, fila);
        return fila;
      },
    },
  },
}));

const { crearCliente } = await import("./clientes");

beforeEach(() => {
  tabla.clear();
  buscarAntesDeCrear = null;
});

describe("alta de cliente enviada dos veces a la vez", () => {
  it("el segundo envío regresa el cliente que creó el primero en vez de fallar", async () => {
    // El primer create espera a que el segundo envío también cree: los dos pasaron la búsqueda.
    let segundo: Promise<unknown> | null = null;
    buscarAntesDeCrear = async () => {
      segundo = crearCliente("o1", { id: "c1", nombre: "Fátima" });
      await segundo;
    };
    const primero = await crearCliente("o1", { id: "c1", nombre: "Fátima" });
    expect(primero).toEqual({ id: "c1", ownerId: "o1", nombre: "Fátima" });
    // El segundo (que ganó la carrera) también terminó bien y hay un solo cliente.
    await expect(segundo).resolves.toEqual({ id: "c1", ownerId: "o1", nombre: "Fátima" });
    expect(tabla.size).toBe(1);
  });

  it("el mismo id en otro espacio de trabajo sigue siendo un error", async () => {
    tabla.set("c1", { id: "c1", ownerId: "otro", nombre: "X" });
    await expect(crearCliente("o1", { id: "c1", nombre: "Fátima" })).rejects.toMatchObject({ code: "P2002" });
  });
});
