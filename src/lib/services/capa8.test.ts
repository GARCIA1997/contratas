import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Errores de "capa 8": dobles toques, el mismo cobro enviado varias veces a
 * la vez (mala señal, reintentos), pantallas desfasadas que mandan cobrar
 * cuotas ya pagadas y montos de más. Cada caso viene de algo que pasó en
 * producción (ver los nombres de las pruebas).
 *
 * Se corre contra una BD falsa en memoria que se comporta como Prisma en lo
 * que importa aquí: `update` con `where` extendido falla con P2025 si la fila
 * ya cambió, `$transaction` es todo o nada, y las lecturas ceden el turno
 * (así dos peticiones "simultáneas" leen antes de que cualquiera escriba,
 * como en el servidor real).
 */

type Pago = {
  id: string;
  contrataId: string;
  numeroCuota: number;
  montoAbonado: number;
  pagado: boolean;
  fechaPago: Date | null;
  fechaProgramada: Date;
};
type Contrata = {
  id: string;
  ownerId: string;
  clienteId: string;
  tipo: "SEMANAL";
  monto: number;
  abono: number;
  numCuotas: number;
  convertidaADeuda: boolean;
  beneficiarioId: string | null;
  creadoEn: Date;
};
type AbonoDeudor = { id: string; deudorId: string; fecha: Date; monto: number; restante: number; notas: string | null };

const { fake, mem } = vi.hoisted(() => {
  const mem = {
    contratas: new Map<string, Contrata>(),
    pagos: new Map<string, Pago>(),
    clientes: new Map<string, { id: string; ownerId: string; nombre: string; telefono: string | null }>(),
    deudores: new Map<string, { id: string; ownerId: string; nombre: string; deudaInicial: number }>(),
    abonosDeudor: [] as AbonoDeudor[],
    auditoria: [] as unknown[],
  };
  const ceder = () => new Promise((r) => setTimeout(r, 0));
  const copia = <T,>(x: T): T => structuredClone(x);
  const noEncontrado = () => Object.assign(new Error("No record was found for an update."), { code: "P2025" });

  /** Operación diferida, como una PrismaPromise: se aplica al esperarla o dentro de $transaction. */
  function op(aplicar: () => unknown) {
    return {
      __op: aplicar,
      then(ok: (v: unknown) => unknown, mal: (e: unknown) => unknown) {
        return ceder()
          .then(() => conRespaldo(() => aplicar()))
          .then(ok, mal);
      },
    };
  }
  function conRespaldo<T>(fn: () => T): T {
    const pagos = copia(Array.from(mem.pagos.entries()));
    const abonos = copia(mem.abonosDeudor);
    const audit = mem.auditoria.length;
    try {
      return fn();
    } catch (e) {
      mem.pagos = new Map(pagos);
      mem.abonosDeudor = abonos;
      mem.auditoria.length = audit;
      throw e;
    }
  }
  const pagosDe = (contrataId: string) =>
    Array.from(mem.pagos.values()).filter((p) => p.contrataId === contrataId).sort((a, b) => a.numeroCuota - b.numeroCuota);
  const conDatos = (c: Contrata) => ({ ...copia(c), cliente: copia(mem.clientes.get(c.clienteId)), beneficiario: null, pagos: copia(pagosDe(c.id)) });

  const fake = {
    contrata: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; ownerId: string } }) => {
        await ceder();
        const c = mem.contratas.get(where.id);
        return c && c.ownerId === where.ownerId ? conDatos(c) : null;
      }),
      findMany: vi.fn(async ({ where }: { where: { ownerId: string; clienteId: string; convertidaADeuda?: boolean } }) => {
        await ceder();
        return Array.from(mem.contratas.values())
          .filter((c) => c.ownerId === where.ownerId && c.clienteId === where.clienteId && (where.convertidaADeuda === undefined || c.convertidaADeuda === where.convertidaADeuda))
          .map(conDatos);
      }),
    },
    cliente: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; ownerId: string } }) => {
        await ceder();
        const c = mem.clientes.get(where.id);
        return c && c.ownerId === where.ownerId ? copia(c) : null;
      }),
    },
    pago: {
      findUnique: vi.fn(async ({ where, include }: { where: { id: string }; include?: unknown }) => {
        await ceder();
        const p = mem.pagos.get(where.id);
        if (!p) return null;
        return include ? { ...copia(p), contrata: copia(mem.contratas.get(p.contrataId)) } : copia(p);
      }),
      update: vi.fn(({ where, data }: { where: Partial<Pago> & { id: string }; data: Record<string, unknown> }) =>
        op(() => {
          const p = mem.pagos.get(where.id);
          if (!p) throw noEncontrado();
          // El `where` extendido: si la cuota ya no está como se leyó, no se toca.
          for (const [k, v] of Object.entries(where)) {
            if ((p as Record<string, unknown>)[k] !== v) throw noEncontrado();
          }
          for (const [k, v] of Object.entries(data)) {
            const inc = (v as { increment?: number } | null)?.increment;
            (p as Record<string, unknown>)[k] = typeof inc === "number" ? Math.round(((p as unknown as Record<string, number>)[k] + inc) * 100) / 100 : v;
          }
          return copia(p);
        })
      ),
    },
    deudor: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; ownerId: string } }) => {
        await ceder();
        const d = mem.deudores.get(where.id);
        if (!d || d.ownerId !== where.ownerId) return null;
        return { ...copia(d), abonos: copia(mem.abonosDeudor.filter((a) => a.deudorId === d.id)) };
      }),
    },
    abonoDeudor: {
      create: vi.fn(({ data }: { data: Omit<AbonoDeudor, "id"> & { id?: string } }) =>
        op(() => {
          const a = { ...data, id: data.id ?? `a${mem.abonosDeudor.length + 1}`, notas: data.notas ?? null };
          mem.abonosDeudor.push(a);
          return a;
        })
      ),
    },
    auditLog: {
      create: vi.fn(({ data }: { data: unknown }) => op(() => mem.auditoria.push(data))),
    },
    $transaction: vi.fn(async (ops: { __op: () => unknown }[]) => {
      await ceder();
      // Todo o nada: si una escritura falla, se deshacen las anteriores.
      return conRespaldo(() => ops.map((o) => o.__op()));
    }),
    $executeRaw: vi.fn(async () => 0),
  };
  return { fake, mem };
});

vi.mock("@/lib/prisma", () => ({ prisma: fake }));
vi.mock("@/lib/whatsapp-auto/recibos", async (original) => ({
  ...(await original<typeof import("@/lib/whatsapp-auto/recibos")>()),
  // Sin WhatsApp automático: aquí solo importa el dinero.
  prepararReciboCobro: vi.fn(async () => null),
  prepararReciboAbonoDeudor: vi.fn(async () => null),
  revertirRecibos: vi.fn(async () => undefined),
}));

import { abonarPago, togglePago } from "./contratas";
import { ejecutarCobroVencidas } from "./cobros";
import { ejecutarAbonoParcial } from "./abono";
import { agregarAbono } from "./deudores";
import { corregirCuotaMonitor } from "@/lib/monitor/contrata-detalle";

const OWNER = "milton";
const HOY = new Date(2026, 10, 30, 12);

/** Contrata semanal con cuotas que vencen cada 7 días desde hace `semanas`. */
function sembrar(opts: { id?: string; clienteId?: string; abono: number; cuotas: number; abonados?: number[]; semanasAtras?: number }) {
  const id = opts.id ?? "k1";
  const clienteId = opts.clienteId ?? "cli1";
  mem.clientes.set(clienteId, { id: clienteId, ownerId: OWNER, nombre: "Merari Vela", telefono: null });
  mem.contratas.set(id, {
    id,
    ownerId: OWNER,
    clienteId,
    tipo: "SEMANAL",
    monto: opts.abono * opts.cuotas,
    abono: opts.abono,
    numCuotas: opts.cuotas,
    convertidaADeuda: false,
    beneficiarioId: null,
    creadoEn: new Date(2026, 8, 1),
  });
  const inicio = new Date(HOY.getTime() - (opts.semanasAtras ?? 2) * 7 * 864e5);
  for (let n = 1; n <= opts.cuotas; n++) {
    const abonado = opts.abonados?.[n - 1] ?? 0;
    mem.pagos.set(`${id}-p${n}`, {
      id: `${id}-p${n}`,
      contrataId: id,
      numeroCuota: n,
      montoAbonado: abonado,
      pagado: abonado >= opts.abono,
      fechaPago: abonado > 0 ? new Date(2026, 9, 1) : null,
      fechaProgramada: new Date(Date.UTC(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + (n - 1) * 7)),
    });
  }
}

const cuotas = (contrataId = "k1") =>
  Array.from(mem.pagos.values())
    .filter((p) => p.contrataId === contrataId)
    .sort((a, b) => a.numeroCuota - b.numeroCuota)
    .map((p) => p.montoAbonado);
const totalCobrado = () => Array.from(mem.pagos.values()).reduce((s, p) => s + p.montoAbonado, 0);
/** Ninguna cuota puede quedar con más que su abono. */
function sinCuotasInfladas() {
  for (const p of Array.from(mem.pagos.values())) {
    const c = mem.contratas.get(p.contrataId)!;
    expect(p.montoAbonado, `cuota ${p.numeroCuota} de ${c.id}`).toBeLessThanOrEqual(c.abono + 0.001);
  }
}
const estados = (rs: PromiseSettledResult<unknown>[]) =>
  rs.map((r) => (r.status === "fulfilled" ? "ok" : (r.reason as { status?: number }).status ?? "error"));

beforeEach(() => {
  mem.contratas.clear();
  mem.pagos.clear();
  mem.clientes.clear();
  mem.deudores.clear();
  mem.abonosDeudor = [];
  mem.auditoria.length = 0;
  vi.clearAllMocks();
});

describe("capa 8 · abono a una cuota (detalle de contrata)", () => {
  it("doble toque en «Pagar completo»: se cobra una vez y el segundo se rechaza", async () => {
    sembrar({ abono: 1300, cuotas: 4 });
    const r = await Promise.allSettled([abonarPago(OWNER, "k1", 1, 1300), abonarPago(OWNER, "k1", 1, 1300)]);
    expect(estados(r).sort()).toEqual([409, "ok"]);
    expect(cuotas()).toEqual([1300, 0, 0, 0]);
  });

  it("triple toque simultáneo: solo uno entra", async () => {
    sembrar({ abono: 1300, cuotas: 4 });
    const r = await Promise.allSettled([1, 2, 3].map(() => abonarPago(OWNER, "k1", 2, 1300)));
    expect(estados(r).filter((s) => s === "ok")).toHaveLength(1);
    expect(cuotas()).toEqual([0, 1300, 0, 0]);
  });

  it("volver a pagar una cuota ya pagada un minuto después (Norma, Juan, Irma) se rechaza", async () => {
    sembrar({ abono: 500, cuotas: 8 });
    for (const n of [4, 5, 6, 7, 8]) await abonarPago(OWNER, "k1", n, 500);
    for (const n of [4, 5, 6, 7, 8]) {
      await expect(abonarPago(OWNER, "k1", n, 500)).rejects.toMatchObject({ status: 409 });
    }
    expect(cuotas()).toEqual([0, 0, 0, 500, 500, 500, 500, 500]);
  });

  it("pantalla desfasada manda lo que faltaba ANTES (Amalia): no se suma a la cuota ya pagada", async () => {
    // La cuota 2 tenía $2,000 de $4,250; otro cobro ya la completó.
    sembrar({ abono: 4250, cuotas: 5, abonados: [4250, 4250, 0, 0, 0] });
    // El teléfono, con datos viejos, manda los $2,250 que veía pendientes en la cuota 2.
    await expect(abonarPago(OWNER, "k1", 2, 2250)).rejects.toMatchObject({ status: 409 });
    expect(cuotas()).toEqual([4250, 4250, 0, 0, 0]);
  });

  it("$400 en cuotas de $390 (Luis Angel): el sobrante pasa a la siguiente cuota", async () => {
    sembrar({ abono: 390, cuotas: 6, abonados: [390] });
    for (const n of [2, 3, 4, 5]) await abonarPago(OWNER, "k1", n, 400);
    sinCuotasInfladas();
    // Cuatro abonos de $400 = $1,600: cuotas 2-5 se llenan con lo que se fue pasando y la 6 recibe el resto.
    expect(cuotas()).toEqual([390, 390, 390, 390, 390, 40]);
    expect(totalCobrado()).toBe(390 + 1600);
  });

  it("abono mayor a toda la contrata: no se registra nada", async () => {
    sembrar({ abono: 100, cuotas: 3 });
    await expect(abonarPago(OWNER, "k1", 1, 350)).rejects.toMatchObject({ status: 409 });
    expect(cuotas()).toEqual([0, 0, 0]);
  });

  it("teléfono desfasado abona a una contrata ya pasada a Deudores: se rechaza (se contaría dos veces)", async () => {
    sembrar({ abono: 500, cuotas: 3 });
    mem.contratas.get("k1")!.convertidaADeuda = true;
    await expect(abonarPago(OWNER, "k1", 1, 500)).rejects.toMatchObject({ status: 409 });
    expect(cuotas()).toEqual([0, 0, 0]);
  });

  it("monto en cero o negativo (dedo de más en el teclado) se rechaza", async () => {
    sembrar({ abono: 100, cuotas: 3 });
    await expect(abonarPago(OWNER, "k1", 1, 0)).rejects.toMatchObject({ status: 400 });
    await expect(abonarPago(OWNER, "k1", 1, -100)).rejects.toMatchObject({ status: 400 });
    expect(cuotas()).toEqual([0, 0, 0]);
  });

  it("dos abonos parciales distintos al mismo tiempo: entra uno, el otro se reintenta sobre datos frescos", async () => {
    sembrar({ abono: 1000, cuotas: 2 });
    const r = await Promise.allSettled([abonarPago(OWNER, "k1", 1, 300), abonarPago(OWNER, "k1", 1, 500)]);
    expect(estados(r).sort()).toEqual([409, "ok"]);
    // El rechazado se puede volver a mandar y ahora sí suma sobre lo que ya hay.
    const quedo = cuotas()[0];
    await abonarPago(OWNER, "k1", 1, quedo === 300 ? 500 : 300);
    expect(cuotas()).toEqual([800, 0]);
  });

  it("cobro que abarca varias cuotas es todo o nada: si una cambió, no se aplica ninguna", async () => {
    sembrar({ abono: 100, cuotas: 3 });
    // $250 en la cuota 1 → 1, 2 y 50 a la 3. Mientras tanto alguien cobra la 2.
    const r = await Promise.allSettled([abonarPago(OWNER, "k1", 1, 250), abonarPago(OWNER, "k1", 2, 100)]);
    sinCuotasInfladas();
    const ok = estados(r);
    if (ok[0] === "ok") expect(cuotas()).toEqual([100, 100, 50]);
    else expect(cuotas()).toEqual([0, 100, 0]);
  });
});

describe("capa 8 · «Cobrar pendiente» del cliente", () => {
  it("el mismo cobro enviado 3 veces en el mismo segundo (Merari Vela) se aplica una vez", async () => {
    sembrar({ abono: 1350, cuotas: 6, abonados: [1350, 1350], semanasAtras: 3 });
    const r = await Promise.allSettled([1, 2, 3].map(() => ejecutarCobroVencidas(OWNER, "cli1", HOY)));
    expect(estados(r).filter((s) => s === "ok")).toHaveLength(1);
    sinCuotasInfladas();
    expect(cuotas().slice(0, 4)).toEqual([1350, 1350, 1350, 1350]);
  });

  it("tocarlo otra vez cuando ya no hay nada pendiente: «no hay cuotas pendientes», sin cobrar", async () => {
    sembrar({ abono: 500, cuotas: 4, semanasAtras: 1 });
    await ejecutarCobroVencidas(OWNER, "cli1", HOY);
    const antes = totalCobrado();
    await expect(ejecutarCobroVencidas(OWNER, "cli1", HOY)).rejects.toMatchObject({ status: 400 });
    expect(totalCobrado()).toBe(antes);
  });

  it("cobrar pendiente y un abono por cuota al mismo tiempo no inflan la cuota", async () => {
    sembrar({ abono: 700, cuotas: 4, semanasAtras: 1 });
    await Promise.allSettled([ejecutarCobroVencidas(OWNER, "cli1", HOY), abonarPago(OWNER, "k1", 1, 700)]);
    sinCuotasInfladas();
  });
});

describe("capa 8 · «Abonar» del cliente (reparto entre contratas)", () => {
  it("doble envío del mismo abono: se reparte una sola vez", async () => {
    sembrar({ abono: 500, cuotas: 4, semanasAtras: 1 });
    const r = await Promise.allSettled([ejecutarAbonoParcial(OWNER, "cli1", 700, HOY), ejecutarAbonoParcial(OWNER, "cli1", 700, HOY)]);
    expect(estados(r).filter((s) => s === "ok")).toHaveLength(1);
    sinCuotasInfladas();
    expect(totalCobrado()).toBe(700);
  });

  it("abono mayor a todo lo que debe el cliente no se registra", async () => {
    sembrar({ abono: 100, cuotas: 2 });
    await expect(ejecutarAbonoParcial(OWNER, "cli1", 500, HOY)).rejects.toMatchObject({ status: expect.any(Number) });
    expect(totalCobrado()).toBe(0);
  });
});

describe("capa 8 · operación vieja «marcar cobrada» (toggle)", () => {
  it("dos toques simultáneos no la marcan y desmarcan: queda pagada una vez", async () => {
    sembrar({ abono: 300, cuotas: 2 });
    const r = await Promise.allSettled([togglePago(OWNER, "k1", 1), togglePago(OWNER, "k1", 1)]);
    expect(estados(r).sort()).toEqual([409, "ok"]);
    expect(cuotas()).toEqual([300, 0]);
  });
});

describe("capa 8 · deudores", () => {
  beforeEach(() => {
    mem.deudores.set("d1", { id: "d1", ownerId: OWNER, nombre: "Maribel", deudaInicial: 1000 });
  });

  it("abono mayor al saldo se rechaza y el saldo no queda negativo", async () => {
    await expect(agregarAbono(OWNER, "d1", { fecha: HOY.toISOString(), monto: 1500 })).rejects.toMatchObject({ status: 409 });
    expect(mem.abonosDeudor).toHaveLength(0);
  });

  it("liquidar dos veces seguidas: la segunda se rechaza", async () => {
    await agregarAbono(OWNER, "d1", { fecha: HOY.toISOString(), monto: 1000 });
    await expect(agregarAbono(OWNER, "d1", { fecha: HOY.toISOString(), monto: 1000 })).rejects.toMatchObject({ status: 409 });
    expect(mem.abonosDeudor.map((a) => a.monto)).toEqual([1000]);
  });

  it("un abono exacto al saldo sí se acepta (no se pasa de estricto)", async () => {
    await agregarAbono(OWNER, "d1", { fecha: HOY.toISOString(), monto: 400 });
    await agregarAbono(OWNER, "d1", { fecha: HOY.toISOString(), monto: 600 });
    expect(mem.abonosDeudor.at(-1)?.restante).toBe(0);
  });
});

describe("capa 8 · corrección desde el monitor", () => {
  const actor = { id: "mon", ownerId: "mon", nombre: "Alejandro", email: "x", rol: "ADMIN" } as never;

  it("deja la cuota inflada en el abono exacto y lo deja auditado", async () => {
    sembrar({ abono: 1350, cuotas: 3, abonados: [1350, 1350, 4050] });
    await corregirCuotaMonitor(actor, "k1-p3", 1350, "Cobro aplicado tres veces");
    expect(cuotas()).toEqual([1350, 1350, 1350]);
    expect(mem.auditoria).toHaveLength(1);
    expect(mem.auditoria[0]).toMatchObject({ ownerId: OWNER, detalle: { cuota: 3, antes: 4050, despues: 1350 } });
  });

  it("no acepta un monto mayor al abono ni negativo (se volvería a inflar)", async () => {
    sembrar({ abono: 1350, cuotas: 1, abonados: [2700] });
    await expect(corregirCuotaMonitor(actor, "k1-p1", 2000, null)).rejects.toMatchObject({ status: 400 });
    await expect(corregirCuotaMonitor(actor, "k1-p1", -5, null)).rejects.toMatchObject({ status: 400 });
    expect(cuotas()).toEqual([2700]);
    expect(mem.auditoria).toHaveLength(0);
  });

  it("si cobran la cuota mientras se corrige, la corrección no la pisa", async () => {
    sembrar({ abono: 500, cuotas: 2, abonados: [200] });
    const r = await Promise.allSettled([abonarPago(OWNER, "k1", 1, 300), corregirCuotaMonitor(actor, "k1-p1", 0, "Era de otra contrata")]);
    // Uno de los dos gana; el otro se rechaza en vez de mezclar los montos.
    expect(estados(r)).toContain(409);
    expect([0, 500]).toContain(cuotas()[0]);
  });

  it("dos clics en «Guardar» con el mismo monto: el segundo se rechaza y queda una sola auditoría", async () => {
    sembrar({ abono: 500, cuotas: 1, abonados: [1000] });
    const r = await Promise.allSettled([corregirCuotaMonitor(actor, "k1-p1", 500, null), corregirCuotaMonitor(actor, "k1-p1", 500, null)]);
    expect(estados(r).sort()).toEqual([409, "ok"]);
    expect(mem.auditoria).toHaveLength(1);
  });
});
