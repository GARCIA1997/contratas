import { describe, expect, it } from "vitest";
import { decidirCobranza, esquemaCobranza, etiquetaIntervalo, nivelSiguiente, proximoEnvio, telefonoRemitente, textoCobranza, textoEntrante } from "./cobranza";

const local = (ymd: string, h = 12) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d, h);
};
const dia = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

const base = {
  estado: "ACTIVA" as const,
  cadaDias: 3,
  nivelInicial: 1,
  escalarCada: null as number | null,
  terminaEn: null as Date | null,
  maxMensajes: null as number | null,
  enviados: 0,
  ultimoEnvio: null as Date | null,
};

describe("decidirCobranza", () => {
  it("el primer mensaje sale el mismo día y luego cada N días", () => {
    expect(decidirCobranza(base, 1000, local("2026-12-10"))).toEqual({ accion: "enviar", nivel: 1 });
    const c = { ...base, enviados: 1, ultimoEnvio: local("2026-12-10", 10) };
    expect(decidirCobranza(c, 1000, local("2026-12-12"))).toEqual({ accion: "esperar" });
    expect(decidirCobranza(c, 1000, local("2026-12-13"))).toEqual({ accion: "enviar", nivel: 1 });
  });
  it("por minutos: espera exactamente el intervalo, aunque sea el mismo día", () => {
    const c = { ...base, cadaMinutos: 30, enviados: 1, ultimoEnvio: local("2026-12-10", 10) };
    const a = (h: number, m: number) => new Date(2026, 11, 10, h, m);
    expect(decidirCobranza(c, 1000, a(10, 29))).toEqual({ accion: "esperar" });
    expect(decidirCobranza(c, 1000, a(10, 30))).toEqual({ accion: "enviar", nivel: 1 });
    expect(proximoEnvio(c, a(10, 5))).toEqual(a(10, 30));
    // Si ya pasó la hora (fuera de horario, worker apagado), el siguiente es "ahora", no en el pasado.
    expect(proximoEnvio(c, a(15, 0))).toEqual(a(15, 0));
  });
  it("por minutos: el tope de mensajes y la liquidación lo detienen igual", () => {
    const c = { ...base, cadaMinutos: 15, maxMensajes: 4, enviados: 4, ultimoEnvio: local("2026-12-10", 10) };
    expect(decidirCobranza(c, 1000, local("2026-12-10", 11)).accion).toBe("terminar");
    expect(decidirCobranza({ ...c, maxMensajes: null }, 0, local("2026-12-10", 11)).accion).toBe("terminar");
  });
  it("esquema: acepta solo los intervalos en minutos ofrecidos", () => {
    const ok = { cadaDias: 1, nivelInicial: 1, escalarCada: null, fin: "manual", pausarAlResponder: true };
    expect(esquemaCobranza.parse({ ...ok, cadaMinutos: 30 }).cadaMinutos).toBe(30);
    expect(esquemaCobranza.parse(ok).cadaMinutos).toBeNull();
    expect(() => esquemaCobranza.parse({ ...ok, cadaMinutos: 1 })).toThrow();
    expect(() => esquemaCobranza.parse({ ...ok, cadaMinutos: 7 })).toThrow();
  });
  it("etiqueta del intervalo", () => {
    expect(etiquetaIntervalo({ cadaDias: 3, cadaMinutos: 15 })).toBe("cada 15 minutos");
    expect(etiquetaIntervalo({ cadaDias: 3, cadaMinutos: 60 })).toBe("cada hora");
    expect(etiquetaIntervalo({ cadaDias: 3, cadaMinutos: 120 })).toBe("cada 2 horas");
    expect(etiquetaIntervalo({ cadaDias: 1, cadaMinutos: null })).toBe("diario");
    expect(etiquetaIntervalo({ cadaDias: 5 })).toBe("cada 5 días");
  });
  it("sube de nivel cada N mensajes, con tope en 3", () => {
    expect(nivelSiguiente({ nivelInicial: 1, escalarCada: 2, enviados: 0 })).toBe(1);
    expect(nivelSiguiente({ nivelInicial: 1, escalarCada: 2, enviados: 2 })).toBe(2);
    expect(nivelSiguiente({ nivelInicial: 1, escalarCada: 2, enviados: 4 })).toBe(3);
    expect(nivelSiguiente({ nivelInicial: 2, escalarCada: 1, enviados: 9 })).toBe(3);
    expect(nivelSiguiente({ nivelInicial: 2, escalarCada: null, enviados: 9 })).toBe(2);
  });
  it("termina al liquidar, al llegar al tope de mensajes o pasada la fecha de fin", () => {
    expect(decidirCobranza(base, 0, local("2026-12-10")).accion).toBe("terminar");
    expect(decidirCobranza({ ...base, maxMensajes: 3, enviados: 3 }, 500, local("2026-12-10")).accion).toBe("terminar");
    const conFecha = { ...base, terminaEn: dia("2026-12-15") };
    expect(decidirCobranza(conFecha, 500, local("2026-12-15")).accion).toBe("enviar"); // el último día todavía sale
    expect(decidirCobranza(conFecha, 500, local("2026-12-16")).accion).toBe("terminar");
  });
  it("pausada no envía, pero sí se termina si ya liquidó", () => {
    const p = { ...base, estado: "PAUSADA" as const };
    expect(decidirCobranza(p, 500, local("2026-12-10"))).toEqual({ accion: "esperar" });
    expect(decidirCobranza(p, 0, local("2026-12-10")).accion).toBe("terminar");
    expect(proximoEnvio(p, local("2026-12-10"))).toBeNull();
  });
});

describe("textos", () => {
  const comun = { nombre: "Juan", saldo: 3500, deudaDesde: dia("2026-10-01"), hoy: local("2026-12-17") };
  it("firme menciona el último abono o desde cuándo no abona", () => {
    expect(textoCobranza({ ...comun, nivel: 1, ultimoAbono: dia("2026-11-12") })).toBe(
      "*Juan*, te recordamos tu adeudo de *$3,500.00*.\nTu último abono fue el *12 de noviembre*. Te pedimos ponerte al corriente esta semana."
    );
    expect(textoCobranza({ ...comun, nivel: 1, ultimoAbono: null })).toContain("No hemos recibido abonos desde el *1 de octubre*.");
  });
  it("urgente cuenta los días sin abonos", () => {
    expect(textoCobranza({ ...comun, nivel: 2, ultimoAbono: dia("2026-11-12") })).toContain("lleva *35 días* sin abonos");
  });
  it("requerimiento formal pide responder para acordar el pago", () => {
    expect(textoCobranza({ ...comun, nivel: 3, ultimoAbono: null })).toContain("responde para acordar cómo vas a pagar");
  });
});

describe("validación y mensajes entrantes", () => {
  it("normaliza la configuración según cómo termina", () => {
    const c = esquemaCobranza.parse({ cadaDias: 2, nivelInicial: 1, escalarCada: 3, fin: "mensajes", maxMensajes: 6, terminaEn: "2026-12-30", pausarAlResponder: true });
    expect(c).toMatchObject({ maxMensajes: 6, terminaEn: null, escalarCada: 3 });
    expect(() => esquemaCobranza.parse({ cadaDias: 4, nivelInicial: 1, escalarCada: null, fin: "manual", pausarAlResponder: true })).toThrow();
    expect(() => esquemaCobranza.parse({ cadaDias: 1, nivelInicial: 1, escalarCada: null, fin: "fecha", pausarAlResponder: true })).toThrow();
    expect(esquemaCobranza.parse({ cadaDias: 1, nivelInicial: 3, escalarCada: 2, fin: "manual", pausarAlResponder: false }).escalarCada).toBeNull();
  });
  it("lee el texto de los distintos tipos de mensaje", () => {
    expect(textoEntrante({ conversation: " el viernes te pago " })).toBe("el viernes te pago");
    expect(textoEntrante({ extendedTextMessage: { text: "ok" } })).toBe("ok");
    expect(textoEntrante({ ephemeralMessage: { message: { conversation: "hola" } } })).toBe("hola");
    expect(textoEntrante({ audioMessage: {} })).toBe("🎤 Nota de voz");
    expect(textoEntrante({ reactionMessage: {} })).toBeNull();
    expect(textoEntrante({ protocolMessage: {} })).toBeNull();
  });
  it("saca el número del remitente aunque venga con LID, e ignora grupos", () => {
    expect(telefonoRemitente({ remoteJid: "5213121128425@s.whatsapp.net" })).toBe(telefonoRemitente({ remoteJid: "123@lid", remoteJidAlt: "5213121128425@s.whatsapp.net" }));
    expect(telefonoRemitente({ remoteJid: "123@lid", remoteJidAlt: "5213121128425@s.whatsapp.net" })).not.toBeNull();
    expect(telefonoRemitente({ remoteJid: "123@lid" })).toBeNull();
    expect(telefonoRemitente({ remoteJid: "1203@g.us", remoteJidAlt: "5213121128425@s.whatsapp.net" })).toBeNull();
    expect(telefonoRemitente({ remoteJid: "status@broadcast" })).toBeNull();
  });
});
