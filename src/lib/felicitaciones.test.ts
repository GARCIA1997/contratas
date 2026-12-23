import { describe, expect, it } from "vitest";
import { FESTIVIDADES, destinatariosFelicitacion, festividadVigente, type ClienteParaFelicitar } from "./felicitaciones";
import { mensajeFelicitacion } from "./mensajes-whatsapp";

describe("festividadVigente", () => {
  it.each([
    [new Date(2026, 11, 22, 23, 59), null],
    [new Date(2026, 11, 23, 0, 0), "navidad-2026"],
    [new Date(2026, 11, 25, 23, 59), "navidad-2026"],
    [new Date(2026, 11, 26, 0, 0), null],
    [new Date(2026, 11, 29, 23, 59), null],
    // En diciembre ya es la campaña del año que entra.
    [new Date(2026, 11, 30, 0, 0), "anio-nuevo-2027"],
    [new Date(2027, 0, 1, 23, 59), "anio-nuevo-2027"],
    [new Date(2027, 0, 2, 0, 0), null],
  ])("%s → %s", (hoy, id) => {
    expect(festividadVigente(hoy)?.id ?? null).toBe(id);
  });
});

const hoy = new Date(2026, 11, 23, 12);
const cuota = (dia: string, pagado = false) => ({ pagado, fechaProgramada: `${dia}T00:00:00.000Z` });
const vencidas = (n: number) => Array.from({ length: n }, (_, i) => cuota(`2026-12-${String(i + 1).padStart(2, "0")}`));
const cliente = (id: string, extra: Partial<ClienteParaFelicitar> = {}): ClienteParaFelicitar => ({
  id,
  nombre: `Cliente ${id}`,
  telefono: `31200000${id.padStart(2, "0")}`,
  contratas: [{ convertidaADeuda: false, pagos: [cuota("2026-12-30")] }],
  ...extra,
});
const ids = (cs: ClienteParaFelicitar[]) => destinatariosFelicitacion(cs, hoy).destinatarios.map((d) => d.clienteId);

describe("destinatariosFelicitacion", () => {
  it("incluye al corriente y hasta 3 atrasadas; con 4 ya no", () => {
    const con = (id: string, n: number) =>
      cliente(id, { contratas: [{ convertidaADeuda: false, pagos: [...vencidas(n), cuota("2026-12-30")] }] });
    expect(ids([con("1", 0), con("2", 3), con("3", 4)])).toEqual(["1", "2"]);
  });

  it("suma las atrasadas de todas sus contratas activas", () => {
    const contrata = { convertidaADeuda: false, pagos: vencidas(2) };
    expect(ids([cliente("1", { contratas: [contrata, contrata] })])).toEqual([]);
  });

  it("la cuota que vence hoy no está atrasada", () => {
    const pagos = [...vencidas(3), cuota("2026-12-23")];
    expect(ids([cliente("1", { contratas: [{ convertidaADeuda: false, pagos }] })])).toEqual(["1"]);
  });

  it("excluye sin contratas, liquidados y los que ya pasaron a deuda", () => {
    expect(
      ids([
        cliente("1", { contratas: [] }),
        cliente("2", { contratas: [{ convertidaADeuda: false, pagos: [cuota("2026-12-01", true)] }] }),
        cliente("3", { contratas: [{ convertidaADeuda: true, pagos: [cuota("2026-12-30")] }] }),
      ])
    ).toEqual([]);
  });

  it("un mensaje por teléfono y cuenta a los que no tienen", () => {
    const r = destinatariosFelicitacion(
      [
        cliente("1", { telefono: "312 111 2233" }),
        cliente("2", { telefono: "+52 1 312 111 2233" }),
        cliente("3", { telefono: null }),
      ],
      hoy
    );
    expect(r.destinatarios.map((d) => d.telefono)).toEqual(["523121112233"]);
    expect(r.sinTelefono).toBe(1);
  });
});

describe("mensajeFelicitacion", () => {
  it("personaliza las plantillas y no deja variables sin llenar", () => {
    for (const f of FESTIVIDADES) {
      const texto = mensajeFelicitacion({ ...f, nombreApp: "Kredired", clienteNombre: "MARÍA LÓPEZ" });
      expect(texto).toContain("Hola *María*");
      expect(texto).toContain(f.titulo.toUpperCase());
      expect(texto).not.toMatch(/[{}]/);
    }
  });

  it("no interpreta patrones de reemplazo en el nombre del negocio", () => {
    const texto = mensajeFelicitacion({
      nombreApp: "Cash $& Go",
      clienteNombre: "Ana",
      titulo: "x",
      icono: "x",
      plantilla: "De {negocio} para {NOMBRE}",
    });
    expect(texto).toContain("De Cash $& Go para Ana");
  });
});
