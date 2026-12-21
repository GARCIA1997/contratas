import { describe, expect, it } from "vitest";
import {
  mensajeRecordatorioAbono,
  otrasCuotasAtrasadas,
  mensajeCobro,
  mensajeDetalleContrata,
  mensajeEntrega,
  mensajePresentacionCliente,
  mensajeEstadoCuenta,
  mensajeEstadoCuentaDeudor,
  mensajeRecordatorio,
} from "./mensajes-whatsapp";

const APP = "Kredired";
const FECHA = new Date(2026, 7, 24);

function pagos(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    numeroCuota: i + 1,
    fecha: new Date(2026, 8, 5 + i * 7),
  }));
}

/** Los seis mensajes, con datos mínimos — para las reglas que aplican a todos. */
const TODOS: [string, string][] = [
  [
    "cobro",
    mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      total: 1500,
      fecha: FECHA,
      contratas: [
        {
          tipo: "SEMANAL",
          numCuotas: 10,
          montoContrata: 5000,
          saldoTrasCobro: 1500,
          subtotal: 1500,
          cuotas: [{ numeroCuota: 7, monto: 1500 }],
        },
      ],
    }),
  ],
  [
    "entrega",
    mensajeEntrega({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      tipo: "SEMANAL",
      monto: 5000,
      abono: 650,
      numCuotas: 10,
      pagos: pagos(10),
      fecha: FECHA,
    }),
  ],
  [
    "recordatorio",
    mensajeRecordatorio({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      total: 1500,
      diasAtrasoMax: 3,
    }),
  ],
  [
    "estado de cuenta",
    mensajeEstadoCuenta({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      capitalPrestado: 5000,
      totalAbonado: 3000,
      saldoPendiente: 2000,
      fecha: FECHA,
      contratas: [
        {
          tipo: "SEMANAL",
          montoContrata: 5000,
          cuotasPagadas: 6,
          numCuotas: 10,
          saldo: 2000,
          atrasada: false,
        },
      ],
    }),
  ],
  [
    "estado de cuenta de deudor",
    mensajeEstadoCuentaDeudor({
      nombreApp: APP,
      nombre: "Kenia Mora",
      deudaInicial: 8000,
      saldoActual: 5000,
      fecha: FECHA,
      abonos: [{ fecha: FECHA, monto: 3000, restante: 5000 }],
    }),
  ],
  [
    "detalle de contrata",
    mensajeDetalleContrata({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      tipo: "SEMANAL",
      monto: 5000,
      abono: 650,
      cuotasPagadas: 6,
      numCuotas: 10,
      saldo: 2600,
      atrasadas: [],
      incompletas: [],
      fecha: FECHA,
    }),
  ],
];

describe("identidad de marca (aplica a TODOS los mensajes)", () => {
  it.each(TODOS)("%s abre con la marca en mayúsculas", (_, texto) => {
    expect(texto.startsWith("🧾 *KREDIRED*")).toBe(true);
  });

  it.each(TODOS)("%s cierra firmado con la marca", (_, texto) => {
    expect(texto.trimEnd().endsWith("*KREDIRED*")).toBe(true);
  });

  it.each(TODOS)("%s nombra al cliente", (_, texto) => {
    expect(texto).toContain("Kenia Mora");
  });

  it.each(TODOS)("%s no deja líneas en blanco de más", (_, texto) => {
    expect(texto).not.toMatch(/\n{3,}/);
  });

  it("respeta un nombre de negocio distinto al de por defecto", () => {
    const texto = mensajeRecordatorio({
      nombreApp: "Préstamos Sol",
      clienteNombre: "Ana",
      total: 100,
      diasAtrasoMax: 0,
    });
    expect(texto.startsWith("🧾 *PRÉSTAMOS SOL*")).toBe(true);
    expect(texto.trimEnd().endsWith("*PRÉSTAMOS SOL*")).toBe(true);
  });
});

describe("mensajeCobro", () => {
  it("indica el saldo que queda tras el cobro", () => {
    const texto = mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      total: 1500,
      contratas: [
        {
          tipo: "SEMANAL",
          numCuotas: 10,
          montoContrata: 5000,
          saldoTrasCobro: 1500,
          subtotal: 1500,
          cuotas: [{ numeroCuota: 7, monto: 1500 }],
        },
      ],
    });
    expect(texto).toContain("Cuota 7 de 10");
    expect(texto).toContain("Te resta por pagar");
  });

  it("no marca como pagada una cuota que solo recibió un abono parcial", () => {
    // El bug que arregla: un abono de $500 sobre una cuota de $1,500 salía
    // con el mismo ✅ que un pago completo, y el cliente entendía que su
    // cuota ya estaba cubierta.
    const texto = mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      total: 500,
      contratas: [
        {
          tipo: "SEMANAL",
          numCuotas: 10,
          montoContrata: 5000,
          saldoTrasCobro: 4500,
          subtotal: 500,
          cuotas: [
            { numeroCuota: 7, monto: 500, parcial: true, faltante: 1000 },
          ],
        },
      ],
    });
    expect(texto).toContain("🟡 Cuota 7 de 10");
    expect(texto).toContain("abono de $500.00");
    expect(texto).toContain("le falta *$1,000.00*");
    // Lo esencial: esa cuota NO puede llevar la palomita de "pagada".
    expect(texto).not.toContain("✅ Cuota 7");
  });

  it("cambia el encabezado a «recibo de abono» cuando algo quedó incompleto", () => {
    const texto = mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      total: 500,
      contratas: [
        {
          tipo: "SEMANAL",
          numCuotas: 10,
          subtotal: 500,
          cuotas: [{ numeroCuota: 7, monto: 500, parcial: true, faltante: 1000 }],
        },
      ],
    });
    expect(texto).toContain("RECIBO DE ABONO");
    expect(texto).toContain("TOTAL RECIBIDO");
    expect(texto).toContain("abono parcial");
    expect(texto).not.toContain("TOTAL COBRADO");
  });

  it("distingue cuota por cuota cuando en el mismo cobro hay completas y parciales", () => {
    const texto = mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      total: 2000,
      contratas: [
        {
          tipo: "SEMANAL",
          numCuotas: 10,
          subtotal: 2000,
          cuotas: [
            { numeroCuota: 5, monto: 1500 },
            { numeroCuota: 6, monto: 500, parcial: true, faltante: 1000 },
          ],
        },
      ],
    });
    expect(texto).toContain("✅ Cuota 5 de 10");
    expect(texto).toContain("🟡 Cuota 6 de 10");
    expect(texto).not.toContain("✅ Cuota 6");
  });

  it("no mete la nota de abono parcial en un cobro completo", () => {
    const texto = mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      total: 1500,
      contratas: [
        {
          tipo: "SEMANAL",
          numCuotas: 10,
          subtotal: 1500,
          cuotas: [{ numeroCuota: 7, monto: 1500 }],
        },
      ],
    });
    expect(texto).toContain("RECIBO DE PAGO");
    expect(texto).toContain("TOTAL COBRADO");
    expect(texto).not.toContain("abono parcial");
    expect(texto).not.toContain("🟡");
  });

  it("marca la cuota como incompleta aunque no se sepa cuánto falta", () => {
    const texto = mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      total: 500,
      contratas: [
        {
          numCuotas: 10,
          subtotal: 500,
          cuotas: [{ numeroCuota: 7, monto: 500, parcial: true }],
        },
      ],
    });
    expect(texto).toContain("🟡 Cuota 7 de 10");
    expect(texto).toContain("(cuota incompleta)");
    expect(texto).not.toContain("le falta");
  });

  it("celebra la contrata liquidada en vez de mostrar un saldo en cero", () => {
    const texto = mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      total: 600,
      contratas: [
        {
          tipo: "QUINCENAL",
          numCuotas: 5,
          montoContrata: 2000,
          saldoTrasCobro: 0,
          subtotal: 600,
          cuotas: [{ numeroCuota: 5, monto: 600 }],
        },
      ],
    });
    expect(texto).toContain("¡Contrata liquidada!");
    expect(texto).not.toContain("Te resta por pagar");
  });

  // El recibo confirma, no regaña: si el cliente acaba de pagar, recordarle
  // que iba tarde convierte una buena noticia en un reclamo.
  it("nunca menciona atrasos", () => {
    const [, texto] = TODOS[0];
    expect(texto.toLowerCase()).not.toContain("atras");
    expect(texto.toLowerCase()).not.toContain("vencid");
  });
});

describe("mensajeEntrega — resumen del calendario", () => {
  it("con 10 pagos lista los 3 primeros, el hueco y el último", () => {
    const texto = mensajeEntrega({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      tipo: "SEMANAL",
      monto: 5000,
      abono: 650,
      numCuotas: 10,
      pagos: pagos(10),
      fecha: FECHA,
    });
    expect(texto).toContain("Pago 1 de 10");
    expect(texto).toContain("Pago 2 de 10");
    expect(texto).toContain("Pago 3 de 10");
    expect(texto).toContain("Pago 10 de 10");
    // Los 6 de en medio no se listan, pero se dice cuántos son.
    expect(texto).not.toContain("Pago 5 de 10");
    expect(texto).toContain("*6 pagos más*");
    expect(texto).toContain("tu primer pago");
    expect(texto).toContain("aquí queda liquidada");
  });

  it("con 4 pagos los lista todos, sin resumir", () => {
    const texto = mensajeEntrega({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      tipo: "SEMANAL",
      monto: 2000,
      abono: 550,
      numCuotas: 4,
      pagos: pagos(4),
      fecha: FECHA,
    });
    for (const n of [1, 2, 3, 4]) expect(texto).toContain(`Pago ${n} de 4`);
    expect(texto).not.toContain("pagos más");
  });

  it("con 5 pagos resume el único de en medio en singular", () => {
    const texto = mensajeEntrega({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      tipo: "SEMANAL",
      monto: 2000,
      abono: 550,
      numCuotas: 5,
      pagos: pagos(5),
      fecha: FECHA,
    });
    expect(texto).toContain("*1 pago más*");
    expect(texto).not.toContain("pagos más");
  });

  it("calcula el total a pagar como abono × número de pagos", () => {
    const texto = mensajeEntrega({
      nombreApp: APP,
      clienteNombre: "Kenia Mora",
      tipo: "SEMANAL",
      monto: 5000,
      abono: 650,
      numCuotas: 10,
      pagos: pagos(10),
      fecha: FECHA,
    });
    expect(texto).toContain("$6,500.00");
  });
});

describe("mensajeRecordatorio", () => {
  it("distingue vencido, hoy y por vencer", () => {
    const base = { nombreApp: APP, clienteNombre: "Ana", total: 500 };
    expect(mensajeRecordatorio({ ...base, diasAtrasoMax: 3 })).toContain(
      "vencido hace *3 días*"
    );
    expect(mensajeRecordatorio({ ...base, diasAtrasoMax: 0 })).toContain("Hoy vence tu pago");
    expect(mensajeRecordatorio({ ...base, diasAtrasoMax: -2 })).toContain(
      "vence en *2 días*"
    );
  });

  it("usa singular con un solo día", () => {
    const texto = mensajeRecordatorio({
      nombreApp: APP,
      clienteNombre: "Ana",
      total: 500,
      diasAtrasoMax: 1,
    });
    expect(texto).toContain("*1 día*");
    expect(texto).not.toContain("1 días");
  });

  it("deja salida al cliente que ya pagó", () => {
    const texto = mensajeRecordatorio({
      nombreApp: APP,
      clienteNombre: "Ana",
      total: 500,
      diasAtrasoMax: 5,
    });
    expect(texto).toContain("Si ya realizaste este pago, ignora este mensaje");
  });

  it("desglosa las cuotas pendientes cuando se le pasan", () => {
    const texto = mensajeRecordatorio({
      nombreApp: APP,
      clienteNombre: "Ana",
      total: 1500,
      diasAtrasoMax: 3,
      cuotas: [{ numeroCuota: 7, numCuotas: 10, pendiente: 1500, diasAtraso: 3 }],
    });
    expect(texto).toContain("Cuota 7 de 10");
    expect(texto).toContain("3 días de atraso");
  });
});

describe("mensajeEstadoCuenta", () => {
  it("marca las contratas atrasadas", () => {
    const texto = mensajeEstadoCuenta({
      nombreApp: APP,
      clienteNombre: "Ana",
      capitalPrestado: 5000,
      totalAbonado: 1000,
      saldoPendiente: 4000,
      contratas: [
        {
          tipo: "SEMANAL",
          montoContrata: 5000,
          cuotasPagadas: 2,
          numCuotas: 10,
          saldo: 4000,
          atrasada: true,
        },
      ],
    });
    expect(texto).toContain("atrasada");
    expect(texto).toContain("2 de 10 cuotas pagadas");
  });

  it("lista los números exactos de cuota atrasada, no solo que 'está atrasada'", () => {
    const texto = mensajeEstadoCuenta({
      nombreApp: APP,
      clienteNombre: "Ana",
      capitalPrestado: 5000,
      totalAbonado: 1000,
      saldoPendiente: 4000,
      contratas: [
        {
          tipo: "SEMANAL",
          montoContrata: 5000,
          cuotasPagadas: 2,
          numCuotas: 10,
          saldo: 4000,
          atrasada: true,
          atrasadas: [{ numeroCuota: 3 }, { numeroCuota: 4 }],
        },
      ],
    });
    expect(texto).toContain("Cuotas atrasadas: 3, 4");
  });

  it("lista las cuotas con abono incompleto y cuánto falta", () => {
    const texto = mensajeEstadoCuenta({
      nombreApp: APP,
      clienteNombre: "Ana",
      capitalPrestado: 5000,
      totalAbonado: 1000,
      saldoPendiente: 4000,
      contratas: [
        {
          tipo: "SEMANAL",
          montoContrata: 5000,
          cuotasPagadas: 2,
          numCuotas: 10,
          saldo: 4000,
          atrasada: false,
          incompletas: [{ numeroCuota: 3, montoAbonado: 200, faltante: 450 }],
        },
      ],
    });
    expect(texto).toContain("Cuota 3 incompleta — abonado $200.00, falta $450.00");
  });

  it("no menciona atrasadas/incompletas cuando no vienen", () => {
    const [, texto] = TODOS[3];
    expect(texto).not.toContain("Cuotas atrasadas");
    expect(texto).not.toContain("incompleta");
  });

  it("dice algo sensato cuando no hay contratas activas", () => {
    const texto = mensajeEstadoCuenta({
      nombreApp: APP,
      clienteNombre: "Ana",
      capitalPrestado: 0,
      totalAbonado: 0,
      saldoPendiente: 0,
      contratas: [],
    });
    expect(texto).toContain("No tienes contratas activas");
  });
});

describe("mensajeEstadoCuentaDeudor", () => {
  it("resume el historial largo dejando los 8 más recientes", () => {
    const abonos = Array.from({ length: 12 }, (_, i) => ({
      fecha: new Date(2026, 0, i + 1),
      monto: 100,
      restante: 1200 - (i + 1) * 100,
    }));
    const texto = mensajeEstadoCuentaDeudor({
      nombreApp: APP,
      nombre: "Ana",
      deudaInicial: 1200,
      saldoActual: 0,
      abonos,
    });
    expect(texto).toContain("y 4 abonos más");
  });

  it("celebra la deuda liquidada", () => {
    const texto = mensajeEstadoCuentaDeudor({
      nombreApp: APP,
      nombre: "Ana",
      deudaInicial: 1000,
      saldoActual: 0,
      abonos: [{ fecha: FECHA, monto: 1000, restante: 0 }],
    });
    expect(texto).toContain("¡DEUDA LIQUIDADA!");
  });

  it("calcula el abonado como deuda inicial menos saldo", () => {
    const texto = mensajeEstadoCuentaDeudor({
      nombreApp: APP,
      nombre: "Ana",
      deudaInicial: 8000,
      saldoActual: 5000,
      abonos: [],
    });
    expect(texto).toContain("Total abonado: $3,000.00");
  });
});

describe("mensajeDetalleContrata", () => {
  it("lista atrasadas e incompletas por separado", () => {
    const texto = mensajeDetalleContrata({
      nombreApp: APP,
      clienteNombre: "Ana",
      tipo: "SEMANAL",
      monto: 5000,
      abono: 650,
      cuotasPagadas: 4,
      numCuotas: 10,
      saldo: 3900,
      atrasadas: [{ numeroCuota: 5, fecha: FECHA }],
      incompletas: [{ numeroCuota: 6, montoAbonado: 200, faltante: 450 }],
      fecha: FECHA,
    });
    expect(texto).toContain("CUOTAS ATRASADAS");
    expect(texto).toContain("Cuota 5 de 10");
    expect(texto).toContain("CUOTAS INCOMPLETAS");
    expect(texto).toContain("falta *$450.00*");
  });

  it("omite las secciones vacías", () => {
    const [, texto] = TODOS[5];
    expect(texto).not.toContain("CUOTAS ATRASADAS");
    expect(texto).not.toContain("CUOTAS INCOMPLETAS");
  });
});

describe("las cifras del estado de cuenta cuadran a la vista", () => {
  // El cliente saca la calculadora justo aquí: si "total a pagar" menos
  // "abonado" no da el saldo, todo el documento pierde credibilidad.
  it("total a pagar − abonado = saldo pendiente", () => {
    const texto = mensajeEstadoCuenta({
      nombreApp: APP,
      clienteNombre: "Ana",
      capitalPrestado: 7000,
      totalAbonado: 3400,
      saldoPendiente: 4200,
      contratas: [],
    });
    expect(texto).toContain("Total a pagar: $7,600.00");
    expect(texto).toContain("Total abonado: $3,400.00");
    expect(texto).toContain("SALDO PENDIENTE: $4,200.00");
    // El capital sigue visible, pero como referencia aparte.
    expect(texto).toContain("de $7,000.00 que se te entregaron");
  });
});

describe("mensajeCobro sin datos de contrata (caso Ruta)", () => {
  it("no indenta las cuotas cuando no hay encabezado de grupo del que colgar", () => {
    const texto = mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Don Chuy",
      total: 800,
      contratas: [{ numCuotas: 12, subtotal: 800, cuotas: [{ numeroCuota: 4, monto: 800 }] }],
    });
    expect(texto).toContain("\n✅ Cuota 4 de 12 — $800.00");
    expect(texto).not.toContain("     ✅ Cuota 4");
  });

  it("sí indenta cuando el grupo tiene encabezado", () => {
    const texto = mensajeCobro({
      nombreApp: APP,
      clienteNombre: "Ana",
      total: 800,
      contratas: [
        { tipo: "SEMANAL", numCuotas: 12, subtotal: 800, cuotas: [{ numeroCuota: 4, monto: 800 }] },
      ],
    });
    expect(texto).toContain("     ✅ Cuota 4 de 12");
  });
});

describe("mensajeRecordatorioAbono", () => {
  const hoy = new Date(2026, 8, 28, 12);

  it("recuerda el saldo, lo abonado y cuándo fue el último abono", () => {
    const m = mensajeRecordatorioAbono({
      nombreApp: "Kredired",
      nombre: "JUAN PÉREZ",
      deudaInicial: 5000,
      saldoActual: 3500,
      ultimoAbono: { fecha: new Date(2026, 8, 18), monto: 500 },
      hoy,
    });
    expect(m).toContain("*KREDIRED*");
    expect(m).toContain("RECORDATORIO DE ABONO");
    expect(m).toContain("Hola *JUAN PÉREZ*");
    expect(m).toContain("SALDO PENDIENTE: $3,500.00");
    expect(m).toContain("Llevas abonado: $1,500.00 de $5,000.00");
    expect(m).toContain("*$500.00* el 18 sep 2026 _(hace 10 días)_");
    expect(m).toContain("Si ya realizaste un abono, ignora este mensaje.");
  });

  it("sin abonos: no inventa un último abono ni un total abonado", () => {
    const m = mensajeRecordatorioAbono({
      nombreApp: "Kredired",
      nombre: "Ana",
      deudaInicial: 2000,
      saldoActual: 2000,
      ultimoAbono: null,
      hoy,
    });
    expect(m).toContain("Aún no tenemos abonos registrados.");
    expect(m).not.toContain("Llevas abonado");
  });

  it("no usa lenguaje intimidatorio", () => {
    const m = mensajeRecordatorioAbono({
      nombreApp: "Kredired",
      nombre: "Ana",
      deudaInicial: 2000,
      saldoActual: 2000,
      hoy,
    }).toLowerCase();
    for (const palabra of ["atraso", "vencid", "embargo", "demanda", "legal", "urgente"]) {
      expect(m).not.toContain(palabra);
    }
  });
});

describe("mensajeEntrega — lo que el cliente recibe en mano", () => {
  const base = {
    nombreApp: "Kredired",
    clienteNombre: "Leticia",
    tipo: "SEMANAL" as const,
    monto: 1500,
    abono: 190,
    numCuotas: 10,
    pagos: [{ numeroCuota: 1, fecha: new Date(2026, 9, 20) }],
  };
  it("entrega simple (cliente sin otras contratas): monto entregado completo", () => {
    const t = mensajeEntrega(base);
    expect(t).toContain("MONTO ENTREGADO: $1,500.00");
    expect(t).not.toContain("RECIBES EN MANO");
    expect(mensajeEntrega({ ...base, descuentos: { cobroOtras: 0 } })).toContain("MONTO ENTREGADO: $1,500.00");
  });
  it("renovación de su única contrata: descuenta la anterior", () => {
    const t = mensajeEntrega({ ...base, descuentos: { liquidacionAnterior: 190, cobroOtras: 0 } });
    expect(t).toContain("MONTO DE LA CONTRATA: $1,500.00");
    expect(t).toContain("Liquidación de tu contrata anterior: $190.00");
    expect(t).not.toContain("otras contratas");
    expect(t).toContain("RECIBES EN MANO: $1,310.00");
    expect(t).not.toContain("MONTO ENTREGADO");
  });
  it("renovación cobrando además sus otras contratas", () => {
    const t = mensajeEntrega({ ...base, descuentos: { liquidacionAnterior: 190, cobroOtras: 820 } });
    expect(t).toContain("Cobro de tus otras contratas: $820.00");
    expect(t).toContain("RECIBES EN MANO: $490.00");
  });
  it("contrata nueva cobrando sus otras contratas, y unificación", () => {
    expect(mensajeEntrega({ ...base, descuentos: { cobroOtras: 820 } })).toContain("RECIBES EN MANO: $680.00");
    const u = mensajeEntrega({ ...base, descuentos: { liquidacionAnterior: 1000, contratasAnteriores: 2 } });
    expect(u).toContain("Liquidación de tus 2 contratas anteriores: $1,000.00");
  });
});

describe("mensajePresentacionCliente", () => {
  it("se presenta con el nombre de quien registra y el del negocio", () => {
    const t = mensajePresentacionCliente({ nombreApp: "Kredired", clienteNombre: "leticia álvarez", remitente: "Alejandro" });
    expect(t).toContain("Hola Leticia 👋");
    expect(t).toContain("Le escribe *Alejandro* de *Kredired*");
    expect(t).toContain("guardar este número");
  });
  it("sin nombre de quien registra habla en nombre del negocio", () => {
    expect(mensajePresentacionCliente({ nombreApp: "Kredired", clienteNombre: "Ana" })).toContain("Le escribimos de *Kredired*");
  });
});

describe("recordatorio automático con cuotas atrasadas anteriores", () => {
  const HOY = new Date(2026, 11, 20, 10);
  const semana = (n: number) => new Date(Date.UTC(2026, 9, 25 + 7 * (n - 1))); // cuota 1: 25-oct
  const contrata = (pagadas: number[], abonadoParcial: Record<number, number> = {}) => ({
    abono: 351,
    numCuotas: 10,
    beneficiario: null,
    pagos: Array.from({ length: 10 }, (_, i) => {
      const n = i + 1;
      const montoAbonado = pagadas.includes(n) ? 351 : abonadoParcial[n] ?? 0;
      return { numeroCuota: n, montoAbonado, pagado: montoAbonado >= 351, fechaProgramada: semana(n) };
    }),
  });
  // La cuota 8 venció ayer (19-dic) y es la del aviso.
  const aviso = [{ numeroCuota: 8, numCuotas: 10, pendiente: 351, diasAtraso: 1, contrataId: "k1" }];

  it("agrega las otras cuotas vencidas de la contrata, con lo que les falta", () => {
    const extra = otrasCuotasAtrasadas(aviso, new Map([["k1", contrata([1, 2, 3, 4], { 5: 100 })]]), HOY);
    expect(extra.map((q) => [q.numeroCuota, q.pendiente])).toEqual([
      [5, 251],
      [6, 351],
      [7, 351],
    ]);
    expect(extra.every((q) => q.diasAtraso > 1)).toBe(true);
  });

  it("no repite la cuota del aviso ni agrega las pagadas o las que no han vencido", () => {
    const extra = otrasCuotasAtrasadas(aviso, new Map([["k1", contrata([1, 2, 3, 4, 5, 6, 7])]]), HOY);
    expect(extra).toEqual([]);
  });

  it("el mensaje dice cuántos pagos vencidos hay y el total los incluye todos", () => {
    const extra = otrasCuotasAtrasadas(aviso, new Map([["k1", contrata([1, 2, 3, 4, 5])]]), HOY);
    const cuotas = [...aviso, ...extra].sort((a, b) => b.diasAtraso - a.diasAtraso);
    const texto = mensajeRecordatorio({
      nombreApp: "KREDIRED",
      clienteNombre: "Cliente",
      total: cuotas.reduce((s, q) => s + q.pendiente, 0),
      diasAtrasoMax: cuotas[0].diasAtraso,
      cuotas,
    });
    expect(texto).toContain("*3 pagos vencidos*");
    expect(texto).toContain("$1,053.00");
    expect(texto).toMatch(/Cuota 6 de 10[\s\S]*Cuota 7 de 10[\s\S]*Cuota 8 de 10/);
  });

  it("con muchas cuotas resume el detalle pero el total las cuenta todas", () => {
    const cuotas = Array.from({ length: 12 }, (_, i) => ({ numeroCuota: i + 1, numCuotas: 20, pendiente: 100, diasAtraso: 90 - i * 7 }));
    const texto = mensajeRecordatorio({ nombreApp: "K", clienteNombre: "C", total: 1200, diasAtrasoMax: 90, cuotas });
    expect(texto).toContain("… y 4 cuotas más (incluidas en el total)");
    expect(texto).toContain("$1,200.00");
    expect(texto).not.toContain("Cuota 9 de 20");
  });

  it("con un solo pago vencido el encabezado no cambia", () => {
    const texto = mensajeRecordatorio({ nombreApp: "K", clienteNombre: "C", total: 351, diasAtrasoMax: 1, cuotas: aviso });
    expect(texto).toContain("Tienes un pago vencido hace *1 día*");
  });
});

describe("recordatorio con contratas a nombre de otra persona (beneficiarios)", () => {
  const HOY = new Date(2026, 11, 20, 10);
  const fecha = (n: number) => new Date(Date.UTC(2026, 10, 1 + 7 * (n - 1))); // cuota 1: 1-nov
  const contrata = (abono: number, beneficiario: string | null, pagadas: number) => ({
    abono,
    numCuotas: 10,
    beneficiario,
    pagos: Array.from({ length: 10 }, (_, i) => ({
      numeroCuota: i + 1,
      montoAbonado: i < pagadas ? abono : 0,
      pagado: i < pagadas,
      fechaProgramada: fecha(i + 1),
    })),
  });
  // Cuota 7 vence el 13-dic; la 8 el 20-dic (hoy). La 1–6 ya vencieron.
  const titular = contrata(500, null, 6); // al corriente hasta la 6
  const hijo = contrata(300, "Kevin", 4); // debe la 5 y la 6
  const mama = contrata(200, "Rosa", 2); // debe de la 3 a la 6

  function armar(aviso: { contrataId: string; numeroCuota: number; diasAtraso: number }[], mapa: Map<string, ReturnType<typeof contrata>>) {
    const cuotas = aviso.map((a) => {
      const c = mapa.get(a.contrataId)!;
      return { ...a, numCuotas: 10, pendiente: c.abono, beneficiario: c.beneficiario };
    });
    const todas = [...cuotas, ...otrasCuotasAtrasadas(cuotas, mapa, HOY)].sort((a, b) => b.diasAtraso - a.diasAtraso);
    return {
      todas,
      texto: mensajeRecordatorio({
        nombreApp: "K",
        clienteNombre: "Cliente",
        total: todas.reduce((s, q) => s + q.pendiente, 0),
        diasAtrasoMax: todas[0].diasAtraso,
        cuotas: todas,
      }),
    };
  }

  it("cada cuota atrasada queda con el nombre de su beneficiario, sin mezclar contratas", () => {
    const mapa = new Map([["t", titular], ["k", hijo], ["r", mama]]);
    const { todas, texto } = armar(
      [
        { contrataId: "t", numeroCuota: 7, diasAtraso: 7 },
        { contrataId: "k", numeroCuota: 7, diasAtraso: 7 },
        { contrataId: "r", numeroCuota: 7, diasAtraso: 7 },
      ],
      mapa
    );
    const de = (b: string | null) => todas.filter((q) => (q.beneficiario ?? null) === b).map((q) => q.numeroCuota).sort((a, b) => a - b);
    expect(de(null)).toEqual([7]); // el titular solo debe la 7
    expect(de("Kevin")).toEqual([5, 6, 7]);
    expect(de("Rosa")).toEqual([3, 4, 5, 6, 7]);
    // Mismo número de cuota en contratas distintas: la 7 aparece tres veces, una por persona.
    expect(todas.filter((q) => q.numeroCuota === 7)).toHaveLength(3);
    expect(texto).toContain("Cuota 5 de 10 (Kevin) — $300.00");
    expect(texto).toContain("Cuota 3 de 10 (Rosa) — $200.00");
    expect(texto).toMatch(/Cuota 7 de 10 — \$500\.00/); // la del titular, sin nombre
    // 500 + 300×3 + 200×5
    expect(texto).toContain("$2,400.00");
    expect(texto).toContain("*9 pagos vencidos*");
  });

  it("si el aviso es solo de la contrata del beneficiario, no arrastra las del titular", () => {
    const titularAtrasado = contrata(500, null, 3);
    const mapa = new Map([["k", hijo]]); // el worker solo carga las contratas del aviso
    const { todas } = armar([{ contrataId: "k", numeroCuota: 7, diasAtraso: 7 }], mapa);
    expect(todas.every((q) => q.beneficiario === "Kevin")).toBe(true);
    expect(todas.map((q) => q.numeroCuota).sort()).toEqual([5, 6, 7]);
    expect(titularAtrasado.pagos.filter((p) => !p.pagado).length).toBeGreaterThan(0); // (tenía atrasos y no se incluyeron)
  });

  it("dos beneficiarios con la misma cuota del aviso no se excluyen entre sí", () => {
    const otro = contrata(300, "Brenda", 4);
    const mapa = new Map([["k", hijo], ["b", otro]]);
    const { todas } = armar(
      [
        { contrataId: "k", numeroCuota: 7, diasAtraso: 7 },
        { contrataId: "b", numeroCuota: 7, diasAtraso: 7 },
      ],
      mapa
    );
    expect(todas.filter((q) => q.beneficiario === "Kevin").map((q) => q.numeroCuota).sort()).toEqual([5, 6, 7]);
    expect(todas.filter((q) => q.beneficiario === "Brenda").map((q) => q.numeroCuota).sort()).toEqual([5, 6, 7]);
  });
});
