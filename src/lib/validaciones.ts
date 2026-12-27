import { z } from "zod";
import { aMediodiaUTC } from "@/lib/hoy";

/**
 * `id` opcional generado por el cliente: lo manda la cola offline al crear
 * sin señal, para que el registro nazca con su id definitivo. Sin esto,
 * una contrata creada offline para un cliente también creado offline
 * apuntaría a un id temporal que el servidor no conoce. Es seguro: crear
 * con un id que ya existe viola la llave primaria y falla, nunca pisa un
 * registro ajeno.
 */
const idGeneradoEnCliente = z.string().trim().min(1).max(64).optional();

export const clienteSchema = z.object({
  id: idGeneradoEnCliente,
  nombre: z.string().trim().min(1, "El nombre es obligatorio").max(120),
  telefono: z.string().trim().max(30).optional().nullable(),
  direccion: z.string().trim().max(200).optional().nullable(),
  referencia: z.string().trim().max(200).optional().nullable(),
  notas: z.string().trim().max(500).optional().nullable(),
});

export const contrataSchema = z.object({
  clienteId: z.string().min(1).optional(),
  // Alternativa: crear cliente nuevo inline
  clienteNombre: z.string().trim().min(1).max(120).optional(),
  /** Id del cliente nuevo generado en el teléfono: nace con él, igual que
   *  la contrata, para que un reintento lo reconozca en vez de duplicarlo. */
  clienteNuevoId: z.string().uuid().optional(),
  tipo: z.enum(["SEMANAL", "QUINCENAL", "MENSUAL"]),
  monto: z.number().positive("El monto debe ser mayor a 0"),
  abono: z.number().positive("El abono debe ser mayor a 0"),
  fechaInicio: z.string().datetime().or(z.string().min(1)),
  numCuotas: z.number().int().min(1).max(52),
  notas: z.string().trim().max(500).optional().nullable(),
  /** Solo al crear, con un cliente existente: además de esta contrata,
   *  liquida lo vencido/vigente/próximo del resto de sus contratas
   *  activas. Se ignora al editar. */
  incluirOtras: z.boolean().optional(),
  /** Beneficiario existente del cliente (función "beneficiarios"). */
  beneficiarioId: z.string().min(1).max(40).optional().nullable(),
  /** Beneficiario nuevo, con id generado en el teléfono (sirve sin señal). Si
   *  ya existe uno con el mismo nombre normalizado, se usa ese. */
  beneficiarioNuevo: z
    .object({ id: z.string().uuid(), nombre: z.string().trim().min(1).max(80) })
    .optional()
    .nullable(),
  /** Id generado en el teléfono al entregar en modo local/sin señal: la
   *  contrata nace con su id definitivo y se puede ver, cobrar y mandar
   *  por WhatsApp antes de sincronizar. */
  id: z.string().uuid().optional(),
  /** Cuándo se capturó (modo local). El "hoy" para calcular qué cuotas de
   *  las otras contratas se cubren — así se liquida exactamente lo que se
   *  le mostró al cliente, no lo que venza para cuando se sincronice. */
  fechaCaptura: z.string().datetime().optional(),
});

// El beneficiario no se cambia después de crear la contrata.
export const contrataUpdateSchema = contrataSchema
  .omit({ id: true, fechaCaptura: true, clienteNuevoId: true, beneficiarioId: true, beneficiarioNuevo: true })
  .partial();

const nuevaContrataBaseSchema = z.object({
  /** Beneficiario existente del cliente (función "beneficiarios"). */
  beneficiarioId: z.string().min(1).max(40).optional().nullable(),
  /** Beneficiario nuevo, con id generado en el teléfono (sirve sin señal). Si
   *  ya existe uno con el mismo nombre normalizado, se usa ese. */
  beneficiarioNuevo: z
    .object({ id: z.string().uuid(), nombre: z.string().trim().min(1).max(80) })
    .optional()
    .nullable(),
  tipo: z.enum(["SEMANAL", "QUINCENAL", "MENSUAL"]),
  monto: z.number().positive("El monto debe ser mayor a 0"),
  abono: z.number().positive("El abono debe ser mayor a 0"),
  fechaInicio: z.string().datetime().or(z.string().min(1)),
  numCuotas: z.number().int().min(1).max(52),
  notas: z.string().trim().max(500).optional().nullable(),
  /** Id generado en el teléfono al entregar en modo local/sin señal: la
   *  contrata nace con su id definitivo y se puede ver, cobrar y mandar
   *  por WhatsApp antes de sincronizar. */
  id: z.string().uuid().optional(),
  /** Cuándo se capturó (modo local). El "hoy" para calcular qué cuotas de
   *  las otras contratas se cubren — así se liquida exactamente lo que se
   *  le mostró al cliente, no lo que venza para cuando se sincronice. */
  fechaCaptura: z.string().datetime().optional(),
});

export const renovarContrataSchema = nuevaContrataBaseSchema.extend({
  incluirOtras: z.boolean().default(false),
});

/** Lo que el usuario vio y confirmó: si el saldo real ya es otro, se rechaza. */
export const pasarADeudorSchema = z.object({
  contrataIds: z.array(z.string().min(1)).min(1).max(200),
  total: z.number().positive(),
});

export const unificarContratasSchema = nuevaContrataBaseSchema.extend({
  contrataIds: z.array(z.string().min(1)).min(2, "Selecciona al menos dos contratas"),
});

export const citaSchema = z.object({
  clienteId: z.string().min(1, "Elige un cliente"),
  contrataOrigenId: z.string().min(1).optional().nullable(),
  tipo: z
    .enum(["NUEVA", "RENOVACION", "UNIFICACION", "SIN_DEFINIR"])
    .default("SIN_DEFINIR"),
  /** Solo con tipo UNIFICACION: qué contratas se planea juntar. Igual que
   *  `contrataOrigenId`, opcional — se puede agendar sin haber decidido
   *  todavía cuáles, y se revalida en vivo al convertir la cita. */
  contratasUnificarIds: z.array(z.string().min(1)).optional(),
  /** Cada cuánto pagará la contrata que salga de la cita. Nullable: puede
   *  no saberse al agendar y se decide al entregar. */
  periodicidad: z.enum(["SEMANAL", "QUINCENAL", "MENSUAL"]).optional().nullable(),
  montoEstimado: z.number().positive("El monto debe ser mayor a 0"),
  fechaEntrega: z.string().datetime().or(z.string().min(1)),
  notas: z.string().trim().max(500).optional().nullable(),
  /** Solo en el camino offline: id generado en el cliente para que el
   *  efecto optimista y el registro real del servidor compartan PK. */
  id: z.string().min(1).optional(),
});

export const citaUpdateSchema = citaSchema.omit({ id: true }).partial();

export const deudorSchema = z.object({
  id: idGeneradoEnCliente,
  nombre: z.string().trim().min(1, "El nombre es obligatorio").max(120),
  telefono: z.string().trim().max(30).optional().nullable(),
  deudaInicial: z.number().min(0, "La deuda no puede ser negativa"),
  notas: z.string().trim().max(500).optional().nullable(),
});

export const abonoSchema = z.object({
  fecha: z.string().min(1).transform(aMediodiaUTC),
  monto: z.number().positive("El abono debe ser mayor a 0"),
  notas: z.string().trim().max(500).optional().nullable(),
});

export const configSchema = z.object({
  nombreApp: z.string().trim().min(1).max(60),
  tasaSemanal: z.number().min(0),
  tasaQuincenal: z.number().min(0),
  tasaMensual: z.number().min(0),
  cuotasPorDefecto: z.number().int().min(1).max(52),
  maxCuotas: z.number().int().min(1).max(52),
  modoFechasQuincenal: z.enum(["QUINCE_DIAS", "DIAS_15_Y_ULTIMO", "DIAS_1_Y_15"]),
  diaCobroSemanal: z.number().int().min(0).max(6),
  colorPrimario: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color hex inválido (#rrggbb)"),
  logoUrl: z.string().trim().max(500).optional().nullable().or(z.literal("")),
});

export const registroSchema = z.object({
  nombre: z.string().trim().min(1, "El nombre es obligatorio").max(120),
  email: z
    .string()
    .trim()
    .min(4, "Mínimo 4 caracteres")
    .max(160),
  password: z.string().min(6, "Mínimo 6 caracteres").max(100),
});

export const usuarioSchema = z.object({
  nombre: z.string().trim().max(120).optional().nullable(),
  email: z.string().trim().email().max(160),
  password: z.string().min(6, "Mínimo 6 caracteres").max(100),
  rol: z.enum(["ADMIN", "VIEWER"]),
});

export const usuarioUpdateSchema = z.object({
  nombre: z.string().trim().max(120).optional().nullable(),
  rol: z.enum(["ADMIN", "VIEWER"]).optional(),
  password: z.string().min(6).max(100).optional(),
});

export type ClienteInput = z.infer<typeof clienteSchema>;
export type ContrataInput = z.infer<typeof contrataSchema>;
export type DeudorInput = z.infer<typeof deudorSchema>;
export type AbonoInput = z.infer<typeof abonoSchema>;
export type ConfigInput = z.infer<typeof configSchema>;
export type UsuarioInput = z.infer<typeof usuarioSchema>;
export type RegistroInput = z.infer<typeof registroSchema>;
export type RenovarContrataInput = z.infer<typeof renovarContrataSchema>;
export type UnificarContratasInput = z.infer<typeof unificarContratasSchema>;
export type CitaInput = z.infer<typeof citaSchema>;
export type CitaUpdateInput = z.infer<typeof citaUpdateSchema>;
