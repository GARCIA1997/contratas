import { addDays, endOfDay, startOfDay } from "date-fns";
import { anclarFechaCliente } from "@/lib/fechas";
import { normalizarTelefono } from "@/lib/whatsapp-auto/telefono";

/**
 * Campaña de felicitaciones: qué fecha festiva toca hoy y a quién se le
 * manda. Funciones puras y sin dependencias de servidor: las usan la tarjeta
 * de inicio (con los datos del teléfono) y la API (con los de la base), para
 * que ambas calculen exactamente la misma lista.
 */

export type Festividad = {
  clave: string;
  nombre: string;
  titulo: string;
  icono: string;
  /** Mes 1–12. */
  mes: number;
  dia: number;
  /** La tarjeta aparece desde estos días antes y hasta el propio día. */
  diasAntes: number;
  plantilla: string;
};

/** Para agregar otra fecha basta un renglón aquí. */
export const FESTIVIDADES: Festividad[] = [
  {
    clave: "navidad",
    nombre: "Navidad",
    titulo: "Feliz Navidad",
    icono: "🎄",
    mes: 12,
    dia: 25,
    diasAntes: 2,
    plantilla:
      "Hola *{nombre}* 👋\n\nDe parte de todo el equipo de *{negocio}* le deseamos una muy feliz Navidad a usted y a su familia. Que estas fechas estén llenas de paz, salud y alegría.\n\n🙏 ¡Gracias por su confianza!",
  },
  {
    clave: "anio-nuevo",
    nombre: "Año Nuevo",
    titulo: "Feliz Año Nuevo",
    icono: "🎆",
    mes: 1,
    dia: 1,
    diasAntes: 2,
    plantilla:
      "Hola *{nombre}* 👋\n\nEn *{negocio}* le agradecemos habernos acompañado este año. Le deseamos a usted y a su familia un próspero Año Nuevo, con salud, trabajo y muchas metas cumplidas.\n\n🙏 ¡Gracias por su confianza!",
  },
];

export type FestividadVigente = Festividad & {
  /** Identifica la campaña de ESTE año ("navidad-2026"). */
  id: string;
  /** Último instante en que todavía tiene sentido felicitar. */
  hasta: Date;
};

export function festividadVigente(hoy: Date = new Date()): FestividadVigente | null {
  for (const f of FESTIVIDADES) {
    // También el año siguiente: Año Nuevo empieza a mostrarse en diciembre.
    for (const anio of [hoy.getFullYear(), hoy.getFullYear() + 1]) {
      const fecha = new Date(anio, f.mes - 1, f.dia);
      const hasta = endOfDay(fecha);
      if (hoy >= addDays(fecha, -f.diasAntes) && hoy <= hasta) return { ...f, id: `${f.clave}-${anio}`, hasta };
    }
  }
  return null;
}

/* ── Destinatarios ───────────────────────────────────────────────────── */

/** Con más cuotas vencidas que estas (sumando todas sus contratas) no se felicita. */
export const MAX_CUOTAS_ATRASADAS = 3;

export type ClienteParaFelicitar = {
  id: string;
  nombre: string;
  telefono: string | null;
  contratas: {
    convertidaADeuda: boolean;
    pagos: { pagado: boolean; fechaProgramada: Date | string }[];
  }[];
};

export type DestinatarioFelicitacion = {
  clienteId: string;
  nombre: string;
  /** Solo dígitos con lada (ver normalizarTelefono). */
  telefono: string;
  atrasadas: number;
};

/** Cuotas vencidas del cliente en sus contratas activas; null si no tiene ninguna activa. */
function cuotasAtrasadas(cliente: ClienteParaFelicitar, base: Date): number | null {
  const pendientes = cliente.contratas
    .filter((c) => !c.convertidaADeuda)
    .flatMap((c) => c.pagos.filter((p) => !p.pagado));
  if (pendientes.length === 0) return null;
  return pendientes.filter((p) => anclarFechaCliente(p.fechaProgramada) < base).length;
}

/**
 * Clientes con al menos una contrata activa y a lo más MAX_CUOTAS_ATRASADAS
 * vencidas. Un mensaje por teléfono: dos clientes que comparten número no
 * reciben la felicitación dos veces.
 */
export function destinatariosFelicitacion(
  clientes: ClienteParaFelicitar[],
  hoy: Date = new Date()
): { destinatarios: DestinatarioFelicitacion[]; sinTelefono: number } {
  const base = startOfDay(hoy);
  const porTelefono = new Map<string, DestinatarioFelicitacion>();
  let sinTelefono = 0;
  for (const c of [...clientes].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))) {
    const atrasadas = cuotasAtrasadas(c, base);
    if (atrasadas === null || atrasadas > MAX_CUOTAS_ATRASADAS) continue;
    const telefono = normalizarTelefono(c.telefono);
    if (!telefono) sinTelefono++;
    else if (!porTelefono.has(telefono)) {
      porTelefono.set(telefono, { clienteId: c.id, nombre: c.nombre, telefono, atrasadas });
    }
  }
  return { destinatarios: Array.from(porTelefono.values()), sinTelefono };
}
