import { differenceInCalendarDays, startOfDay } from "date-fns";
import type { MensajeWhatsApp, TipoMensajeWhatsApp } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { anclarFechaCliente } from "@/lib/fechas";
import { mensajeRecordatorio, otrasCuotasAtrasadas, mensajeRecordatorioAbono, type ContrataDelAviso, type CuotaPendiente } from "@/lib/mensajes-whatsapp";
import { saldoActual } from "@/lib/services/deudores";
import { registrarBitacora, ultimaVinculacion } from "@/lib/whatsapp-auto/bitacora";
import {
  GASTA_CUPO,
  MOTIVO_PRIMER_RECIBO,
  RECIBO_VIGENCIA_MS,
  cupoPresentacion,
  recibosListosEn,
  enHorario,
  espaciadoFelicitacionMs,
  espaciadoMs,
  esTransaccional,
} from "@/lib/whatsapp-auto/reglas";
import { primerReciboAMano } from "@/lib/whatsapp-auto/primer-recibo";
import { ajustesDe } from "@/lib/whatsapp-auto/ajustes-envio";
import { SUFIJO_ENTREGA } from "@/lib/whatsapp-auto/recibos";
import { unirRecibos } from "@/lib/whatsapp-auto/unir-recibos";
import { unAvisoPorCuota } from "@/lib/whatsapp-auto/planificar";
import { textoCobranza } from "@/lib/whatsapp-auto/cobranza";
import { lineaPresentacion, textoPresentacion } from "@/lib/whatsapp-auto/textos";
import { normalizarTelefono } from "@/lib/whatsapp-auto/telefono";
import { diasConEnvioDeCampana, presentacionesHoy } from "./campana";
import { marcarEnvioRechazado, marcarRestringida, SinWhatsApp, type Sesion } from "./sesion";

/**
 * Despachador (P3). Por cada cuenta conectada y sin pausa, en cada vuelta
 * manda a lo más UN mensaje de WhatsApp (que puede juntar varios avisos del
 * mismo destinatario), respetando:
 *  - prioridad: recibos → recordatorios de cuota → deudores → presentación y felicitaciones;
 *  - cupo de 100 diarios (los recibos y confirmaciones nunca se bloquean; las
 *    felicitaciones van fuera del cupo, una cada 10 s, o cada 30 s en
 *    promedio los primeros días de un número);
 *  - horario 9–19 para todo menos recibos y confirmaciones;
 *  - espaciado aleatorio entre mensajes;
 *  - el primer recibo a alguien sin conversación previa se deja para mandarlo a mano;
 *  - "a lo más una vez": se marca ENVIANDO antes de mandar.
 * Lo que se arma al enviar se revalida contra la BD en ese momento (monto
 * vigente, cuota ya pagada, teléfono cambiado).
 */

type Cuenta = NonNullable<Awaited<ReturnType<typeof cargarCuenta>>>;

/**
 * Tiempos por número. Los recibos llevan su propio espaciado y NO esperan
 * detrás de un recordatorio (30 s–3 min): el cobrador está viendo en su
 * pantalla si el recibo salió. Entre dos mensajes cualesquiera siempre hay
 * al menos MIN_ENTRE_MENSAJES_MS.
 */
const proximoEnvio = new Map<string, number>();
const proximoRecibo = new Map<string, number>();
const proximaPresentacion = new Map<string, number>();
/** Ritmo propio: no espera la pausa de 30 s–3 min que deja un recordatorio. */
const proximaFelicitacion = new Map<string, number>();
const MIN_ENTRE_MENSAJES_MS = 10_000;

function cargarCuenta(cuentaId: string) {
  return prisma.cuentaWhatsApp.findUnique({
    where: { id: cuentaId },
    include: { owner: { select: { nombre: true, configuracion: { select: { nombreApp: true } } } } },
  });
}

export async function despacharCuenta(sesion: Sesion, paroGlobal: boolean): Promise<void> {
  if (paroGlobal || !sesion.conectada) return;
  const ahora = Date.now();
  const relojes = [proximoEnvio, proximoRecibo, proximaFelicitacion];
  if (relojes.every((r) => (r.get(sesion.cuentaId) ?? 0) > ahora)) return;
  const cuenta = await cargarCuenta(sesion.cuentaId);
  if (!cuenta || cuenta.estado !== "CONECTADO" || cuenta.pausadaPorAdmin || cuenta.pausadaPorUsuario) return;

  // Varias vueltas por si lo primero que se toma resulta cancelado al revalidar.
  for (let i = 0; i < 10; i++) {
    const r = await intentarUno(sesion, cuenta);
    if (r !== "nada_enviado_reintentar") return;
  }
}

async function intentarUno(
  sesion: Sesion,
  cuenta: Cuenta
): Promise<"enviado" | "sin_candidatos" | "nada_enviado_reintentar" | "esperando_conexion" | "error"> {
  const ahora = new Date();
  const hoy = startOfDay(ahora);
  const enviadosHoy = await prisma.envioWhatsApp.count({ where: { cuentaId: cuenta.id, enviadoEn: { gte: hoy }, ...GASTA_CUPO } });
  // Ajustes de envío de la cuenta (monitor); por defecto, los de siempre.
  const ajustes = ajustesDe(cuenta);
  const hayCupo = enviadosHoy < ajustes.cupoDiario;
  const horario = enHorario(ahora, ajustes.horaInicio, ajustes.horaFin);

  const campana = await prisma.campanaWhatsApp.findFirst({ where: { cuentaId: cuenta.id, estado: "ACTIVA" } });
  let presentacionPermitida = false;
  if (campana && hayCupo && horario && (proximaPresentacion.get(cuenta.id) ?? 0) <= Date.now()) {
    const tope = cupoPresentacion(await diasConEnvioDeCampana(campana.id));
    presentacionPermitida = (await presentacionesHoy(campana.id, hoy)) < tope;
  }

  const candidatos = await prisma.mensajeWhatsApp.findMany({
    where: { cuentaId: cuenta.id, estado: "PENDIENTE", programadoPara: { lte: ahora } },
    orderBy: [{ prioridad: "asc" }, { orden: "asc" }, { creadoEn: "asc" }],
    take: 200,
  });

  const ahoraMs = Date.now();
  const reciboLibre = (proximoRecibo.get(cuenta.id) ?? 0) <= ahoraMs;
  const generalLibre = (proximoEnvio.get(cuenta.id) ?? 0) <= ahoraMs;
  // Ventana deslizante: el último recibo PENDIENTE de cada teléfono decide
  // cuándo salen todos — incluidos los que llegaron de la cola offline y aún
  // esperan su `programadoPara`, que no están entre los candidatos.
  const recibosListos = recibosListosEn(
    await prisma.mensajeWhatsApp.findMany({
      where: { cuentaId: cuenta.id, estado: "PENDIENTE", tipo: "RECIBO" },
      select: { telefono: true, creadoEn: true, programadoPara: true },
    })
  );
  const felicitacionLibre = (proximaFelicitacion.get(cuenta.id) ?? 0) <= ahoraMs;
  const elegible = (m: MensajeWhatsApp) => {
    // Fuera del cupo, pero nunca fuera del horario.
    if (m.tipo === "FELICITACION") return cuenta.activo && horario && felicitacionLibre;
    if (esTransaccional(m.tipo) && !reciboLibre) return false;
    if (!esTransaccional(m.tipo) && !generalLibre) return false;
    if (m.tipo === "RECIBO")
      return cuenta.activo && (recibosListos.get(m.telefono) ?? 0) <= ahora.getTime();
    if (esTransaccional(m.tipo)) return true;
    if (!hayCupo || !horario) return false;
    if (m.tipo === "POR_VENCER") return cuenta.activo && cuenta.porVencer;
    if (m.tipo === "VENCIDA") return cuenta.activo && cuenta.vencidas;
    if (m.tipo === "DEUDOR") return cuenta.activo && cuenta.deudores;
    if (m.tipo === "COBRANZA") return cuenta.activo;
    if (m.tipo === "PRESENTACION") return presentacionPermitida && m.campanaId === campana?.id;
    return false;
  };

  const primero = candidatos.find(elegible);
  if (!primero) {
    if (campana && !candidatos.some((m) => m.campanaId === campana.id)) {
      const restantes = await prisma.mensajeWhatsApp.count({ where: { campanaId: campana.id, estado: "PENDIENTE" } });
      if (restantes === 0) {
        await prisma.campanaWhatsApp.update({
          where: { id: campana.id },
          data: { estado: "TERMINADA", terminadaEn: new Date() },
        });
        await registrarBitacora({ cuentaId: cuenta.id, tipo: "campana_terminada", detalle: { campanaId: campana.id } });
      }
    }
    return "sin_candidatos";
  }

  // Hay algo que mandar: la conexión debe estar asentada y "caliente" (tras
  // mucho sin uso se reconecta primero). Nada cambia de estado: el mensaje
  // sigue PENDIENTE y sale en una vuelta siguiente.
  if (!sesion.listaParaEnviar()) return "esperando_conexion";

  // Se juntan los avisos del mismo destinatario que pueden ir en un mensaje.
  const familia = familiaDe(primero);
  const grupo = candidatos.filter(
    (m) => m.telefono === primero.telefono && familiaDe(m) === familia && elegible(m) && (familia !== "unico" || m.id === primero.id)
  );
  const ids = grupo.map((m) => m.id);
  const tomados = await prisma.mensajeWhatsApp.updateMany({
    where: { id: { in: ids }, estado: "PENDIENTE" },
    data: { estado: "ENVIANDO" },
  });
  if (tomados.count === 0) return "nada_enviado_reintentar";
  const enviando = await prisma.mensajeWhatsApp.findMany({
    where: { id: { in: ids }, estado: "ENVIANDO" },
    orderBy: { creadoEn: "asc" },
  });

  const nombreApp = cuenta.owner.configuracion?.nombreApp ?? "Kredired";
  const armado = await armarTexto(cuenta, enviando, nombreApp, ahora);
  if (armado.cancelados.length > 0) {
    await prisma.$transaction(
      armado.cancelados.map((c) =>
        prisma.mensajeWhatsApp.update({ where: { id: c.id }, data: { estado: "CANCELADO", motivo: c.motivo } })
      )
    );
  }
  if (!armado.texto || armado.validos.length === 0) {
    // Nada que mandar: lo tomado no puede quedarse en ENVIANDO.
    if (armado.validos.length > 0) {
      await prisma.mensajeWhatsApp.updateMany({
        where: { id: { in: armado.validos.map((m) => m.id) } },
        data: { estado: "CANCELADO", motivo: "Sin texto para enviar: mandarlo a mano" },
      });
    }
    return "nada_enviado_reintentar";
  }

  // Primer mensaje a alguien que aún no conoce el número: lleva la presentación.
  const telefono = primero.telefono;
  const yaPresentado = await prisma.presentacionWhatsApp.findUnique({
    where: { cuentaId_telefono: { cuentaId: cuenta.id, telefono } },
  });
  const esPresentacion = primero.tipo === "PRESENTACION";
  // La confirmación de baja y la prueba del monitor no llevan la presentación.
  const conPresentacion =
    !yaPresentado && !esPresentacion && primero.tipo !== "CONFIRMACION_BAJA" && primero.tipo !== "PRUEBA";
  const validosIds = armado.validos.map((m) => m.id);
  if (conPresentacion && primero.tipo === "RECIBO") {
    const r = await apartarPrimerRecibo(sesion, telefono, validosIds, ahora);
    if (r !== "enviar") return r;
  }
  const texto = conPresentacion
    ? `${lineaPresentacion(nombreApp, cuenta.owner.nombre)}\n\n${armado.texto}`
    : armado.texto;

  let waMensajeId: string | null;
  try {
    waMensajeId = await sesion.enviar(telefono, texto);
  } catch (e) {
    await alFallar(cuenta.id, validosIds, e);
    return "error";
  }

  await prisma.$transaction(async (tx) => {
    const envio = await tx.envioWhatsApp.create({
      data: {
        cuentaId: cuenta.id,
        numeroOrigen: cuenta.numero,
        telefono,
        tipo: primero.tipo,
        texto,
        conPresentacion,
        waMensajeId,
      },
    });
    await tx.mensajeWhatsApp.updateMany({
      where: { id: { in: validosIds } },
      data: { estado: "ENVIADO", envioId: envio.id, texto: armado.validos.length === 1 ? texto : undefined },
    });
    if (primero.tipo === "COBRANZA") {
      const cobranzaId = (primero.datos as { cobranzaId?: string } | null)?.cobranzaId;
      if (cobranzaId) {
        await tx.cobranzaDeudor.updateMany({
          where: { id: cobranzaId },
          data: { enviados: { increment: 1 }, ultimoEnvio: new Date() },
        });
      }
    }
    if (esPresentacion || conPresentacion) {
      await tx.presentacionWhatsApp.upsert({
        where: { cuentaId_telefono: { cuentaId: cuenta.id, telefono } },
        create: { cuentaId: cuenta.id, telefono, via: esPresentacion ? "campana" : "primer_mensaje" },
        update: {},
      });
      // Ya se presentó en este mensaje: su turno en la campaña sobra.
      await tx.mensajeWhatsApp.updateMany({
        where: { cuentaId: cuenta.id, telefono, tipo: "PRESENTACION", estado: "PENDIENTE" },
        data: { estado: "CANCELADO", motivo: "Ya se presentó en otro mensaje" },
      });
    }
  });

  // El rechazo de WhatsApp pudo llegar antes de que el envío quedara guardado.
  const rechazo = sesion.rechazoDe(waMensajeId);
  if (rechazo && waMensajeId) await marcarEnvioRechazado(cuenta.id, waMensajeId, rechazo);

  const t = Date.now();
  const masTarde = (m: Map<string, number>, hasta: number) => m.set(cuenta.id, Math.max(m.get(cuenta.id) ?? 0, hasta));
  masTarde(proximaFelicitacion, t + espaciadoMs("FELICITACION"));
  if (primero.tipo === "FELICITACION") {
    masTarde(proximoRecibo, t + MIN_ENTRE_MENSAJES_MS);
    masTarde(proximoEnvio, t + MIN_ENTRE_MENSAJES_MS);
    // Al final: si la consulta falla, las pausas de arriba ya quedaron puestas.
    masTarde(proximaFelicitacion, t + espaciadoFelicitacionMs(await ultimaVinculacion(cuenta.id), ahora));
  } else if (esTransaccional(primero.tipo)) {
    proximoRecibo.set(cuenta.id, t + espaciadoMs("RECIBO"));
    masTarde(proximoEnvio, t + MIN_ENTRE_MENSAJES_MS);
  } else {
    proximoEnvio.set(cuenta.id, t + espaciadoMs("POR_VENCER"));
    masTarde(proximoRecibo, t + MIN_ENTRE_MENSAJES_MS);
  }
  if (esPresentacion) proximaPresentacion.set(cuenta.id, Date.now() + espaciadoMs("PRESENTACION"));
  return "enviado";
}

/** Deja a mano el primer recibo a alguien sin conversación previa; si no aplica, se envía. */
async function apartarPrimerRecibo(
  sesion: Sesion,
  telefono: string,
  ids: string[],
  ahora: Date
): Promise<"enviar" | "nada_enviado_reintentar" | "error"> {
  try {
    const aMano = await primerReciboAMano({
      cuentaId: sesion.cuentaId,
      telefono,
      tieneConversacion: () => sesion.tieneConversacion(telefono),
      ahora,
    });
    if (!aMano) return "enviar";
  } catch (e) {
    await alFallar(sesion.cuentaId, ids, e);
    return "error";
  }
  await prisma.mensajeWhatsApp.updateMany({
    where: { id: { in: ids } },
    data: { estado: "CANCELADO", motivo: MOTIVO_PRIMER_RECIBO },
  });
  return "nada_enviado_reintentar";
}

function familiaDe(m: { tipo: TipoMensajeWhatsApp; claveDedupe: string }): "recibo" | "cuota" | "unico" {
  // El comprobante de entrega es un documento aparte: va solo, no pegado a un recibo de cobro.
  if (m.tipo === "RECIBO") return m.claveDedupe.endsWith(SUFIJO_ENTREGA) ? "unico" : "recibo";
  if (m.tipo === "POR_VENCER" || m.tipo === "VENCIDA") return "cuota";
  return "unico";
}

type Armado = {
  texto: string | null;
  validos: MensajeWhatsApp[];
  cancelados: { id: string; motivo: string }[];
};

const RECORDATORIO_VIGENCIA_MS = 48 * 60 * 60 * 1000;

async function armarTexto(cuenta: Cuenta, mensajes: MensajeWhatsApp[], nombreApp: string, ahora: Date): Promise<Armado> {
  const cancelados: Armado["cancelados"] = [];
  const validos: MensajeWhatsApp[] = [];
  const telefono = mensajes[0].telefono;

  const tipo0 = mensajes[0].tipo;

  if (tipo0 === "CONFIRMACION_BAJA" || tipo0 === "PRUEBA") {
    return { texto: mensajes[0].texto, validos: [mensajes[0]], cancelados };
  }

  if (tipo0 === "RECIBO") {
    for (const m of mensajes) {
      const motivo = await motivoCancelarRecibo(cuenta.ownerId, m, ahora);
      if (motivo) cancelados.push({ id: m.id, motivo });
      else validos.push(m);
    }
    // Un cobro de varias contratas llega como varios recibos: un solo comprobante.
    const unido =
      validos.length > 1
        ? unirRecibos({
            nombreApp,
            clienteNombre: validos[0].destinatarioNombre,
            datos: validos.map((m) => m.datos),
          })
        : null;
    return {
      texto: unido ?? (validos.map((m) => m.texto).filter(Boolean).join("\n\n") || null),
      validos,
      cancelados,
    };
  }

  // Un recordatorio que esperó días (número desconectado o pausado) ya no
  // sirve: se descarta en vez de mandar avisos atrasados en ráfaga.
  if (["POR_VENCER", "VENCIDA", "DEUDOR", "COBRANZA"].includes(tipo0)) {
    const viejos = mensajes.filter((m) => ahora.getTime() - m.creadoEn.getTime() > RECORDATORIO_VIGENCIA_MS);
    if (viejos.length > 0) {
      cancelados.push(...viejos.map((m) => ({ id: m.id, motivo: "Recordatorio con más de 48 h sin enviarse" })));
      mensajes = mensajes.filter((m) => !viejos.includes(m));
      if (mensajes.length === 0) return { texto: null, validos, cancelados };
    }
  }

  if (tipo0 === "POR_VENCER" || tipo0 === "VENCIDA") {
    // Un aviso por cuota: el atrasado de ayer se reemplaza por el de hoy.
    const { quedan, reemplazados } = unAvisoPorCuota(mensajes);
    cancelados.push(...reemplazados.map((m) => ({ id: m.id, motivo: "Reemplazado por un aviso más reciente de la misma cuota" })));
    mensajes = quedan;
    const cuotas: CuotaPendiente[] = [];
    // Contratas del aviso, para sumar después sus OTRAS cuotas atrasadas.
    const contratasDelAviso = new Map<string, ContrataDelAviso>();
    let nombre = mensajes[0].destinatarioNombre;
    for (const m of mensajes) {
      const pago = await prisma.pago.findFirst({
        where: { contrataId: m.contrataId ?? "", numeroCuota: m.numeroCuota ?? -1, contrata: { ownerId: cuenta.ownerId } },
        include: {
          contrata: {
            include: {
              cliente: true,
              pagos: { select: { id: true, numeroCuota: true, montoAbonado: true, pagado: true, fechaProgramada: true } },
              beneficiario: { select: { nombre: true } },
            },
          },
        },
      });
      const pendiente = pago ? Math.round((pago.contrata.abono - pago.montoAbonado) * 100) / 100 : 0;
      const motivo = !pago
        ? "La contrata ya no existe"
        : pago.pagado || pendiente <= 0
          ? "La cuota ya está pagada"
          : pago.contrata.convertidaADeuda
            ? "La contrata pasó a deuda"
            : normalizarTelefono(pago.contrata.cliente.telefono) !== telefono
              ? "El cliente cambió de teléfono"
              : null;
      if (motivo || !pago) {
        cancelados.push({ id: m.id, motivo: motivo ?? "No encontrada" });
        continue;
      }
      nombre = pago.contrata.cliente.nombre;
      validos.push(m);
      cuotas.push({
        numeroCuota: pago.numeroCuota,
        numCuotas: pago.contrata.pagos.length,
        pendiente,
        diasAtraso: differenceInCalendarDays(startOfDay(ahora), anclarFechaCliente(pago.fechaProgramada)),
        beneficiario: pago.contrata.beneficiario?.nombre ?? null,
        contrataId: pago.contrataId,
      });
      contratasDelAviso.set(pago.contrataId, {
        abono: pago.contrata.abono,
        numCuotas: pago.contrata.pagos.length,
        beneficiario: pago.contrata.beneficiario?.nombre ?? null,
        pagos: pago.contrata.pagos,
      });
    }
    if (cuotas.length === 0) return { texto: null, validos, cancelados };
    // El aviso es de UNA cuota (la que acaba de vencer o está por vencer),
    // pero el cliente puede deber otras anteriores de la misma contrata: se
    // incluyen en el detalle y en el total, o el mensaje decía "$351" a quien
    // debía 8 cuotas (pasó en dic-2026).
    cuotas.push(...otrasCuotasAtrasadas(cuotas, contratasDelAviso, ahora));
    cuotas.sort((a, b) => b.diasAtraso - a.diasAtraso);
    const texto = mensajeRecordatorio({
      nombreApp,
      clienteNombre: nombre,
      total: Math.round(cuotas.reduce((s, c) => s + c.pendiente, 0) * 100) / 100,
      diasAtrasoMax: cuotas[0].diasAtraso,
      cuotas,
    });
    return { texto, validos, cancelados };
  }

  const m = mensajes[0];
  if (tipo0 === "DEUDOR") {
    const deudor = await prisma.deudor.findFirst({
      where: { id: m.deudorId ?? "", ownerId: cuenta.ownerId },
      include: { abonos: { orderBy: { fecha: "asc" } } },
    });
    const saldo = deudor ? saldoActual(deudor) : 0;
    const motivo = !deudor
      ? "El deudor ya no existe"
      : saldo <= 0
        ? "La deuda ya está liquidada"
        : normalizarTelefono(deudor.telefono) !== telefono
          ? "El deudor cambió de teléfono"
          : null;
    if (motivo || !deudor) return { texto: null, validos, cancelados: [{ id: m.id, motivo: motivo ?? "No encontrado" }] };
    const ultimo = deudor.abonos[deudor.abonos.length - 1];
    const texto = mensajeRecordatorioAbono({
      nombreApp,
      nombre: deudor.nombre,
      deudaInicial: deudor.deudaInicial,
      saldoActual: saldo,
      ultimoAbono: ultimo ? { fecha: ultimo.fecha, monto: ultimo.monto } : null,
      hoy: ahora,
    });
    return { texto, validos: [m], cancelados };
  }

  if (tipo0 === "COBRANZA") {
    const datos = (m.datos ?? {}) as { cobranzaId?: string; nivel?: number };
    const cobranza = await prisma.cobranzaDeudor.findFirst({
      where: { id: datos.cobranzaId ?? "", ownerId: cuenta.ownerId },
      include: { deudor: { include: { abonos: { orderBy: { fecha: "asc" } } } } },
    });
    const saldo = cobranza ? saldoActual(cobranza.deudor) : 0;
    const motivo = !cobranza
      ? "La cobranza ya no existe"
      : cobranza.estado !== "ACTIVA"
        ? cobranza.estado === "PAUSADA"
          ? "La cobranza está en pausa"
          : "La cobranza terminó"
        : saldo <= 0.009
          ? "La deuda ya está liquidada"
          : normalizarTelefono(cobranza.deudor.telefono) !== telefono
            ? "El deudor cambió de teléfono"
            : null;
    if (motivo || !cobranza) return { texto: null, validos, cancelados: [{ id: m.id, motivo: motivo ?? "No encontrada" }] };
    const ultimo = cobranza.deudor.abonos.at(-1);
    const texto = textoCobranza({
      nivel: datos.nivel ?? 1,
      nombre: cobranza.deudor.nombre,
      saldo,
      ultimoAbono: ultimo?.fecha ?? null,
      deudaDesde: cobranza.deudor.creadoEn,
      hoy: ahora,
    });
    return { texto, validos: [m], cancelados };
  }

  if (tipo0 === "FELICITACION") {
    const motivo = await motivoCancelarFelicitacion(cuenta.ownerId, m, ahora);
    if (motivo) return { texto: null, validos, cancelados: [{ id: m.id, motivo }] };
    return { texto: m.texto, validos: [m], cancelados };
  }

  if (tipo0 === "PRESENTACION") {
    const ya = await prisma.presentacionWhatsApp.findUnique({
      where: { cuentaId_telefono: { cuentaId: cuenta.id, telefono } },
    });
    if (ya) return { texto: null, validos, cancelados: [{ id: m.id, motivo: "Ya se presentó" }] };
    return {
      texto: textoPresentacion(m.destinatarioNombre, nombreApp, m.orden ?? 0, cuenta.owner.nombre),
      validos: [m],
      cancelados,
    };
  }

  return { texto: null, validos, cancelados: [{ id: m.id, motivo: `Tipo desconocido ${tipo0}` }] };
}

/** Una felicitación solo sirve en su fecha y a quien sigue siendo cliente activo. */
async function motivoCancelarFelicitacion(ownerId: string, m: MensajeWhatsApp, ahora: Date): Promise<string | null> {
  const { hasta } = (m.datos ?? {}) as { hasta?: string };
  if (!hasta || ahora > new Date(hasta)) return "La fecha festiva ya pasó";
  const cliente = await prisma.cliente.findFirst({
    where: {
      id: m.clienteId ?? "",
      ownerId,
      contratas: { some: { convertidaADeuda: false, pagos: { some: { pagado: false } } } },
    },
    select: { telefono: true },
  });
  if (!cliente) return "El cliente ya no tiene contratas activas";
  return normalizarTelefono(cliente.telefono) === m.telefono ? null : "El cliente cambió de teléfono";
}

/** El recibo ya no corresponde: el cobro se revirtió, cambió el teléfono o esperó demasiado. */
async function motivoCancelarRecibo(ownerId: string, m: MensajeWhatsApp, ahora: Date): Promise<string | null> {
  if (!m.texto) return "El recibo no se pudo preparar: mandarlo a mano";
  if (ahora.getTime() - m.creadoEn.getTime() > RECIBO_VIGENCIA_MS) {
    return "Recibo con más de 7 días sin enviarse: mandarlo a mano";
  }
  if (m.pagoIds.length > 0) {
    const pagos = await prisma.pago.findMany({
      where: { id: { in: m.pagoIds }, contrata: { ownerId } },
      select: { pagado: true, montoAbonado: true },
    });
    if (pagos.length !== m.pagoIds.length || pagos.some((p) => !p.pagado && p.montoAbonado <= 0)) {
      return "El cobro se revirtió antes de enviarse";
    }
  }
  if (m.contrataId && m.claveDedupe.endsWith(SUFIJO_ENTREGA)) {
    const contrata = await prisma.contrata.findFirst({ where: { id: m.contrataId, ownerId }, select: { id: true } });
    if (!contrata) return "La contrata se borró antes de enviar el comprobante";
  }
  if (m.abonoDeudorId) {
    const abono = await prisma.abonoDeudor.findFirst({ where: { id: m.abonoDeudorId, deudor: { ownerId } } });
    if (!abono) return "El abono ya no existe";
  }
  const actual = m.clienteId
    ? (await prisma.cliente.findFirst({ where: { id: m.clienteId, ownerId }, select: { telefono: true } }))?.telefono
    : m.deudorId
      ? (await prisma.deudor.findFirst({ where: { id: m.deudorId, ownerId }, select: { telefono: true } }))?.telefono
      : null;
  if (normalizarTelefono(actual) !== m.telefono) return "El destinatario cambió de teléfono o ya no existe";
  return null;
}

async function alFallar(cuentaId: string, ids: string[], e: unknown) {
  const mensaje = e instanceof Error ? e.message : String(e);
  if (e instanceof SinWhatsApp) {
    await prisma.mensajeWhatsApp.updateMany({ where: { id: { in: ids } }, data: { estado: "FALLIDO", motivo: mensaje } });
    return;
  }
  const codigo = (e as { output?: { statusCode?: number } })?.output?.statusCode;
  if (codigo === 403 || codigo === 401) {
    await prisma.mensajeWhatsApp.updateMany({ where: { id: { in: ids } }, data: { estado: "FALLIDO", motivo: mensaje } });
    await marcarRestringida(cuentaId, `Error ${codigo} al enviar: ${mensaje}`);
    return;
  }
  // El socket estaba cerrado: no salió nada, se puede volver a intentar.
  if (/connection closed|not connected/i.test(mensaje)) {
    await prisma.mensajeWhatsApp.updateMany({ where: { id: { in: ids } }, data: { estado: "PENDIENTE" } });
    return;
  }
  await prisma.mensajeWhatsApp.updateMany({ where: { id: { in: ids } }, data: { estado: "FALLIDO", motivo: mensaje } });
  await registrarBitacora({ cuentaId, tipo: "error_envio", detalle: { mensaje, ids } });
}
