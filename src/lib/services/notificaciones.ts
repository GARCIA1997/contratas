import { format, subDays } from "date-fns";
import type { TipoNotificacion } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { enviarASinPersona, enviarAUsuarios, recordatorioCobrosHoy, type Payload } from "@/lib/push";
import { lunesSemanaPasada, resumenSemanal } from "@/lib/services/resumen-semanal";

/** Lo que vive un aviso en la bandeja: suficiente para revisarlo, sin cargar el VPS. */
const DIAS_EN_BANDEJA = 30;
const MAX_EN_BANDEJA = 100;

export type Aviso = Payload & { tipo: TipoNotificacion; clave: string };

/**
 * Guarda el aviso en la bandeja de cada persona y manda el push solo a quien
 * no lo tenía. Respeta lo que cada quien apagó en Configuración.
 */
export async function notificar(userIds: string[], aviso: Aviso) {
  if (userIds.length === 0) return { enviadas: 0, nuevas: 0 };
  const destinatarios = await prisma.user.findMany({
    where: { id: { in: userIds }, NOT: { notificacionesApagadas: { has: aviso.tipo } } },
    select: { id: true },
  });
  const { tipo, clave, title, body, url = "/" } = aviso;
  const nuevas = await prisma.notificacion.createManyAndReturn({
    data: destinatarios.map((u) => ({ userId: u.id, tipo, clave, titulo: title, cuerpo: body, url })),
    skipDuplicates: true,
    select: { userId: true },
  });
  const { enviadas } = await enviarAUsuarios(
    nuevas.map((n) => n.userId),
    { title, body, url }
  );
  return { enviadas, nuevas: nuevas.length };
}

export async function listarNotificaciones(userId: string) {
  const filas = await prisma.notificacion.findMany({
    where: { userId, creadaEn: { gte: subDays(new Date(), DIAS_EN_BANDEJA) } },
    orderBy: { creadaEn: "desc" },
    take: MAX_EN_BANDEJA,
    select: { id: true, tipo: true, titulo: true, cuerpo: true, url: true, leidaEn: true, creadaEn: true },
  });
  return filas.map(({ leidaEn, ...n }) => ({ ...n, leida: leidaEn !== null }));
}

/** Scopeado a la persona: un id ajeno simplemente no coincide. */
export async function marcarLeidas(userId: string, ids: string[]) {
  const r = await prisma.notificacion.updateMany({
    where: { userId, id: { in: ids }, leidaEn: null },
    data: { leidaEn: new Date() },
  });
  return r.count;
}

export async function obtenerApagadas(userId: string): Promise<TipoNotificacion[]> {
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { notificacionesApagadas: true },
  });
  return u.notificacionesApagadas;
}

export async function guardarApagadas(userId: string, apagadas: TipoNotificacion[]) {
  await prisma.user.update({ where: { id: userId }, data: { notificacionesApagadas: apagadas } });
}

type Persona = { id: string; esAdmin: boolean };

/** Personas de cada espacio, en una sola consulta. */
async function personasPorEspacio(): Promise<Map<string, Persona[]>> {
  const usuarios = await prisma.user.findMany({ select: { id: true, rol: true, workspaceOwnerId: true } });
  const espacios = new Map<string, Persona[]>();
  for (const u of usuarios) {
    const ownerId = u.workspaceOwnerId ?? u.id;
    espacios.set(ownerId, [...(espacios.get(ownerId) ?? []), { id: u.id, esAdmin: u.rol === "ADMIN" }]);
  }
  return espacios;
}

async function avisarCobrosHoy(ownerId: string, personas: Persona[], hoy: Date): Promise<number> {
  const payload = await recordatorioCobrosHoy(ownerId, hoy);
  if (!payload) return 0;
  const r = await notificar(
    personas.map((p) => p.id),
    { ...payload, tipo: "COBROS_HOY", clave: `cobros:${format(hoy, "yyyy-MM-dd")}` }
  );
  if (r.nuevas === 0) return 0;
  const sinPersona = await enviarASinPersona(ownerId, payload);
  return r.enviadas + sinPersona.enviadas;
}

/** Solo administradores: son los montos del negocio. */
async function avisarResumenSemanal(ownerId: string, personas: Persona[], hoy: Date): Promise<number> {
  const admins = personas.filter((p) => p.esAdmin).map((p) => p.id);
  const payload = admins.length > 0 ? await resumenSemanal(ownerId, hoy) : null;
  if (!payload) return 0;
  const clave = `resumen:${format(lunesSemanaPasada(hoy), "yyyy-MM-dd")}`;
  return (await notificar(admins, { ...payload, tipo: "RESUMEN_SEMANAL", clave })).enviadas;
}

/** Lunes; martes de respaldo por si el lunes no corrió el cron (la clave evita repetirlo). */
const DIAS_DE_RESUMEN = [1, 2];

/** Avisos de la mañana para todos los espacios. Lo dispara el cron diario. */
export async function enviarAvisosDiarios(hoy: Date = new Date()) {
  const espacios = await personasPorEspacio();
  const tocaResumen = DIAS_DE_RESUMEN.includes(hoy.getDay());
  let enviadas = 0;
  // En serie a propósito: el VPS es de 1 vCPU y nadie espera esta respuesta.
  for (const [ownerId, personas] of Array.from(espacios.entries())) {
    enviadas += await avisarCobrosHoy(ownerId, personas, hoy);
    if (tocaResumen) enviadas += await avisarResumenSemanal(ownerId, personas, hoy);
  }
  await prisma.notificacion.deleteMany({ where: { creadaEn: { lt: subDays(hoy, DIAS_EN_BANDEJA) } } });
  return { usuarios: espacios.size, enviadas };
}
