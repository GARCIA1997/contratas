"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { Search, UserPlus } from "lucide-react";
import type { TipoContrata } from "@prisma/client";
import { BarraGuardar, ResumenEntrega } from "@/components/formularios/barra-guardar";
import { Campo } from "@/components/formularios/campo";
import { CamposPrestamo } from "@/components/formularios/campos-prestamo";
import { Formulario, Seccion } from "@/components/formularios/formulario";
import { ClienteFijo, SelectorCliente, type ClienteOpcion } from "@/components/formularios/selector-cliente";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { formatMoneda } from "@/lib/utils";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { syncAll } from "@/lib/offline/sync";
import { verificarClienteNuevo, type Verificacion } from "@/lib/offline/verificar-cliente";
import { AvisoClienteExistente } from "@/components/clientes/aviso-cliente-existente";
import { guardarOperacion } from "@/lib/offline/guardar";
import {
  SelectorBeneficiario,
  camposBeneficiario,
  type EleccionBeneficiario,
} from "@/components/beneficiarios/selector-beneficiario";
import { obtenerPreview, prepararEntregaLocal } from "@/lib/offline/entrega-local";
import { getContratasConVencido } from "@/lib/offline/repo";
import { mensajeDeError } from "@/lib/offline/conexion";
import { useIdempotencia } from "@/lib/offline/use-idempotencia";
import {
  ContrataCreadaPanel,
  type ContrataCreada,
} from "@/components/contratas/contrata-creada";
import { usePrimerPago } from "@/lib/offline/use-primer-pago";
import { rutas } from "@/lib/rutas";
import { useErrores } from "@/lib/use-errores";
import { erroresPrestamo, soloErrores } from "@/lib/validar-captura";
import { useCerrarHacia } from "@/lib/use-navegacion";

type DatosContrata = {
  tipo: TipoContrata;
  monto: number;
  abono: number;
  fechaInicio: string;
  numCuotas: number;
  notas: string | null;
};

const TIPO_LABEL: Record<TipoContrata, string> = {
  SEMANAL: "Semanal",
  QUINCENAL: "Quincenal",
  MENSUAL: "Mensual",
};

export type ContrataInicial = {
  id: string;
  clienteId: string;
  tipo: TipoContrata;
  monto: number;
  abono: number;
  numCuotas: number;
  fechaInicio: string; // yyyy-MM-dd
  notas: string | null;
};

export function ContrataForm({
  clientes,
  cuotasPorDefecto,
  maxCuotas,
  tipoInicial,
  nombreApp,
  inicial,
  clientePreseleccionado,
  montoInicial,
  fechaInicioInicial,
  citaId,
}: {
  clientes: ClienteOpcion[];
  cuotasPorDefecto: number;
  maxCuotas: number;
  tipoInicial: TipoContrata;
  /** Para el mensaje de WhatsApp que se ofrece al terminar de registrarla. */
  nombreApp: string;
  inicial?: ContrataInicial;
  /** Si se crea desde el perfil de un cliente: se omite el selector. */
  clientePreseleccionado?: ClienteOpcion;
  /** Solo al crear (no en edición): monto/fecha de referencia con los que
   * arranca el formulario, editables — usado al convertir una cita
   * agendada en contrata real. Ignorado si se pasa `inicial`. */
  montoInicial?: number;
  /** Día de ENTREGA (yyyy-MM-dd) — p. ej. el de la cita agendada. El
   * primer pago se sugiere un periodo después (ver `usePrimerPago`). Sin
   * él, se asume que se entrega hoy. */
  fechaInicioInicial?: string;
  /** Se invoca justo antes de mostrar la confirmación/pantalla de
   * "pendiente", tanto online como offline — usado por la misma feature de
   * citas para cerrar el círculo (marcar la cita como entregada) sin que
   * este componente sepa nada de citas. */
  /** Cita que se está entregando: su enlace con la contrata nueva va en la
   *  misma operación de guardado (ver guardar.ts), nunca por separado. */
  citaId?: string | null;
}) {
  const router = useRouter();
  const cerrarHacia = useCerrarHacia();
  const claims = useAuthClaims();
  const idem = useIdempotencia();
  const editando = !!inicial;
  const clienteFijo = !editando && !!clientePreseleccionado;

  const [clienteMode, setClienteMode] = useState<"existente" | "nuevo">(
    clientes.length > 0 ? "existente" : "nuevo"
  );
  const [clienteId, setClienteId] = useState(
    inicial?.clienteId ?? clientePreseleccionado?.id ?? ""
  );
  const [clienteQuery, setClienteQuery] = useState(
    clientePreseleccionado?.nombre ??
      (editando
        ? clientes.find((c) => c.id === inicial?.clienteId)?.nombre ?? ""
        : "")
  );
  const [clienteNombre, setClienteNombre] = useState("");
  // A nombre de quién va (función "beneficiarios"); null = del propio cliente.
  const [beneficiario, setBeneficiario] = useState<EleccionBeneficiario>(null);
  const [tipo, setTipo] = useState<TipoContrata>(inicial?.tipo ?? tipoInicial);
  const [monto, setMonto] = useState(
    inicial ? String(inicial.monto) : montoInicial ? String(montoInicial) : ""
  );
  const [numCuotas, setNumCuotas] = useState(
    inicial?.numCuotas ?? cuotasPorDefecto
  );
  // Al crear se sugiere un periodo después de la entrega (hoy, o el día de
  // la cita agendada que se está convirtiendo); al editar se respeta la
  // fecha que ya tiene la contrata.
  const [fechaInicio, setFechaInicio] = usePrimerPago(
    tipo,
    fechaInicioInicial,
    inicial?.fechaInicio
  );
  const [abono, setAbono] = useState(inicial ? String(inicial.abono) : "");
  const [notas, setNotas] = useState(inicial?.notas ?? "");

  const abonoTocado = useRef(editando);
  const [fechas, setFechas] = useState<string[]>([]);
  const [incluirOtras, setIncluirOtras] = useState(false);
  const { errores, mostrar, limpiar } = useErrores();
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [avisoCliente, setAvisoCliente] = useState<Exclude<Verificacion, { tipo: "nuevo" }> | null>(null);
  /** El usuario ya confirmó que el cliente nuevo es otra persona. */
  const clienteNuevoConfirmado = useRef(false);
  // Candado síncrono contra el doble toque en "Crear contrata" (en producción
  // hubo contratas duplicadas creadas con 2 segundos de diferencia).
  const enCurso = useRef(false);
  /** Contrata recién creada: cambia el formulario por el panel de entrega. */
  const [creada, setCreada] = useState<ContrataCreada | null>(null);
  const [claveRecibo, setClaveRecibo] = useState<string | null>(null);
  const [conClienteNuevo, setConClienteNuevo] = useState(false);

  const ownerId = claims.ready ? claims.ownerId : null;

  // Solo aplica al crear con un cliente existente: un cliente nuevo no
  // tiene historial, y al editar no se está "entregando" nada de nuevo.
  const otras = useLiveQuery(
    () =>
      !editando && ownerId && clienteMode === "existente" && clienteId
        ? getContratasConVencido(ownerId, clienteId)
        : Promise.resolve([]),
    [editando, ownerId, clienteMode, clienteId]
  );
  const saldoOtras = Math.round(
    (otras ?? []).reduce((s, c) => s + c.saldo, 0) * 100
  ) / 100;

  // Si el cliente elegido cambia, la selección de "incluir otras" del
  // cliente anterior ya no aplica.
  useEffect(() => {
    setIncluirOtras(false);
  }, [clienteId]);

  // Preview de abono sugerido + fechas cuando cambian los parámetros.
  useEffect(() => {
    const montoNum = parseFloat(monto);
    if (!montoNum || montoNum <= 0 || !fechaInicio || numCuotas < 1) {
      setFechas([]);
      return;
    }
    let cancelado = false;
    // Debounce: evita que cada tecla dispare un fetch (y el re-render que
    // viene con él) a mitad de la escritura.
    const timer = setTimeout(() => {
      (async () => {
        try {
          const data = await obtenerPreview(ownerId, {
            tipo,
            monto: montoNum,
            fechaInicio,
            numCuotas,
          });
          if (!data || cancelado) return;
          setFechas(data.fechas);
          if (!abonoTocado.current) setAbono(String(data.abonoSugerido));
        } catch {
          // Solo es la vista previa: sin red se deja el abono que ya haya
          // escrito el usuario en vez de romper el formulario.
        }
      })();
    }, 400);
    return () => {
      cancelado = true;
      clearTimeout(timer);
    };
  }, [tipo, monto, fechaInicio, numCuotas, ownerId]);

  function elegirCliente(c: ClienteOpcion) {
    setClienteId(c.id);
    setClienteQuery(c.nombre);
    limpiar("cliente");
  }

  function errorCliente(): string | null {
    if (clienteMode === "nuevo") return clienteNombre.trim() ? null : "Escribe el nombre del cliente";
    return clienteFijo || clienteId ? null : "Elige un cliente de la lista";
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const montoNum = Number(monto);
    const abonoNum = Number(abono);
    const prestamo = erroresPrestamo({ monto, abono, numCuotas, maxCuotas, fechaInicio });
    const hayErrores = mostrar({
      ...soloErrores({ cliente: errorCliente() }),
      ...prestamo,
      ...(!prestamo.monto && incluirOtras && montoNum < saldoOtras
        ? { monto: `Debe cubrir lo pendiente de sus otras contratas (${formatMoneda(saldoOtras)})` }
        : {}),
    });
    if (hayErrores) return;

    const input = {
      tipo,
      monto: montoNum,
      abono: abonoNum,
      fechaInicio,
      numCuotas,
      notas: notas.trim() || null,
    };
    const ownerId = claims.ready ? claims.ownerId : null;
    if (enCurso.current) return;
    enCurso.current = true;
    setGuardando(true);
    try {
      // Cliente nuevo escrito a mano: si ya tienes uno con ese nombre (en el
      // teléfono, en cola o en el servidor), se ofrece usar ese en vez de
      // crear un duplicado.
      if (!editando && clienteMode === "nuevo" && ownerId && !clienteNuevoConfirmado.current) {
        const v = await verificarClienteNuevo(ownerId, { nombre: clienteNombre.trim() });
        if (v.tipo !== "nuevo") {
          setAvisoCliente(v);
          return;
        }
      }
      if (editando) await guardarEdicion(ownerId, input);
      else await guardarEntrega(ownerId, input);
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setGuardando(false);
      enCurso.current = false;
    }
  }

  async function guardarEdicion(ownerId: string | null, input: DatosContrata) {
    const contrataId = inicial!.id;
    const r = await guardarOperacion<{ id: string }>({
      ownerId,
      clave: idem.clave(),
      lote: [
        {
          type: "contrata.editar",
          payload: {
            contrataId,
            input: {
              ...input,
              ...(clienteMode === "existente"
                ? { clienteId }
                : { clienteNombre: clienteNombre.trim() }),
            },
          },
        },
      ],
    });
    idem.confirmado();
    if (r.enServidor && ownerId) await syncAll(ownerId, { forzar: true });
    await cerrarHacia(rutas.contrata(contrataId));
    router.refresh();
  }

  /**
   * Alta de la contrata. La operación se arma completa aquí —ids generados
   * en el teléfono y las filas del efecto local— para que sea idéntica si
   * se manda directo o si termina en la cola (ver guardar.ts).
   */
  async function guardarEntrega(ownerId: string | null, input: DatosContrata) {
    const id = crypto.randomUUID();
    const hoy = new Date();
    const clienteNuevo =
      clienteMode === "nuevo" ? { id: crypto.randomUUID(), nombre: clienteNombre.trim() } : null;
    const liquidaOtras = clienteMode === "existente" && incluirOtras;
    setConClienteNuevo(Boolean(clienteNuevo));

    const entrega = ownerId
      ? await prepararEntregaLocal(ownerId, {
          id,
          clienteId: clienteNuevo ? undefined : clienteId,
          clienteNuevo: clienteNuevo ?? undefined,
          input,
          hoy,
          cubrirVencidasDe: liquidaOtras ? (otras ?? []).map((o) => o.id) : [],
          beneficiario: clienteNuevo ? null : beneficiario,
        })
      : null;

    const claveOp = idem.clave();
    setClaveRecibo(claveOp);
    const r = await guardarOperacion<ContrataCreada>({
      ownerId,
      clave: claveOp,
      lote: [
        {
          type: "contrata.crear",
          payload: {
            ...input,
            ...(clienteNuevo
              ? { clienteNombre: clienteNuevo.nombre, clienteNuevoId: clienteNuevo.id }
              : { clienteId, incluirOtras: liquidaOtras, ...camposBeneficiario(beneficiario) }),
            id,
            fechaCaptura: hoy.toISOString(),
            ...(entrega ? { _local: entrega.filas } : {}),
          },
        },
        ...(citaId
          ? [{ type: "cita.entregar" as const, payload: { citaId, contrataCreadaId: id } }]
          : []),
      ],
    });
    idem.confirmado();
    if (r.enServidor) {
      // La UI lee de IndexedDB: sin este sync la contrata no aparece en
      // listas hasta la próxima recarga.
      if (ownerId) await syncAll(ownerId, { forzar: true });
      setCreada(r.datos);
    } else {
      setCreada(entrega!.recibo);
    }
  }

  const montoNumPreview = parseFloat(monto) || 0;
  const entregar = incluirOtras
    ? Math.round((montoNumPreview - saldoOtras) * 100) / 100
    : montoNumPreview;
  const cubreOtras = !incluirOtras || montoNumPreview >= saldoOtras;

  if (creada) {
    return <ContrataCreadaPanel nombreApp={nombreApp} contrata={creada} auto={{ ownerId, clave: claveRecibo }} clienteNuevo={conClienteNuevo} />;
  }

  return (
    <div className="space-y-4 md:max-w-xl">
      <Formulario onSubmit={onSubmit} onCampo={(id) => limpiar(id, ...(id === "monto" ? ["abono"] : []))}>
        <Seccion titulo="Cliente">
          {clienteFijo ? (
            <ClienteFijo nombre={clientePreseleccionado!.nombre} />
          ) : (
            <>
              <Campo
                id="cliente"
                label={clienteMode === "existente" ? "¿A quién le entregas?" : "Nombre del cliente nuevo"}
                error={errores.cliente}
              >
                {clienteMode === "existente" ? (
                  <SelectorCliente
                    id="cliente"
                    clientes={clientes}
                    clienteId={clienteId}
                    query={clienteQuery}
                    onQuery={(texto) => {
                      setClienteQuery(texto);
                      setClienteId("");
                    }}
                    onElegir={elegirCliente}
                  />
                ) : (
                  <Input
                    id="cliente"
                    value={clienteNombre}
                    onChange={(e) => setClienteNombre(e.target.value)}
                    placeholder="Nombre y apellido"
                  />
                )}
              </Campo>
              <button
                type="button"
                className="flex min-h-8 items-center gap-1.5 text-sm font-medium text-primary"
                onClick={() => {
                  limpiar("cliente");
                  setClienteMode((m) => (m === "existente" ? "nuevo" : "existente"));
                }}
              >
                {clienteMode === "existente" ? (
                  <>
                    <UserPlus className="size-4" /> Es un cliente nuevo
                  </>
                ) : (
                  <>
                    <Search className="size-4" /> Elegir uno existente
                  </>
                )}
              </button>
            </>
          )}
          {!editando && clienteMode === "existente" && clienteId && (
            <SelectorBeneficiario
              ownerId={ownerId}
              clienteId={clienteId}
              clienteNombre={clientes.find((c) => c.id === clienteId)?.nombre ?? clientePreseleccionado?.nombre ?? "el cliente"}
              value={beneficiario}
              onChange={setBeneficiario}
            />
          )}
        </Seccion>

        {/* Igual que el checkbox de renovar: el cliente puede llegar con
            atrasos en OTRA contrata y liquidarlos en el mismo viaje en el
            que se le entrega esta, sin que el cobrador tenga que hacer la
            resta a mano. Solo aplica al crear con un cliente existente. */}
        {!editando && clienteMode === "existente" && otras && otras.length > 0 && (
          <Card>
            <CardContent className="space-y-2 p-4">
              <label className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-border p-3">
                <span className="text-sm">
                  Incluir también lo vencido, vigente o próximo a vencer de
                  {" "}
                  {otras.length === 1
                    ? "su otra contrata activa"
                    : `sus otras ${otras.length} contratas activas`}{" "}
                  ({formatMoneda(saldoOtras)}) — solo se cubren esas cuotas,
                  el resto sigue activo
                </span>
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-primary"
                  checked={incluirOtras}
                  onChange={(e) => setIncluirOtras(e.target.checked)}
                />
              </label>
              {incluirOtras && (
                <ul className="space-y-1 pl-1 text-xs text-muted-foreground">
                  {otras.map((c) => (
                    <li key={c.id} className="flex justify-between">
                      <span>
                        {TIPO_LABEL[c.tipo]}
                        {c.beneficiarioNombre && ` · ${c.beneficiarioNombre}`}
                      </span>
                      <span>{formatMoneda(c.saldo)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}

        <CamposPrestamo
          titulo="Préstamo"
          captura={{ tipo, monto, abono, numCuotas, maxCuotas, fechaInicio }}
          fechas={fechas}
          errores={errores}
          onTipo={setTipo}
          onMonto={setMonto}
          onCuotas={(n) => {
            limpiar("cuotas");
            setNumCuotas(n);
          }}
          onFecha={(f) => {
            limpiar("fecha");
            setFechaInicio(f);
          }}
          onAbono={(a) => {
            abonoTocado.current = true;
            setAbono(a);
          }}
        />

        <Seccion titulo="Extra">
          <Campo id="notas" label="Notas">
            <Input id="notas" value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Opcional" />
          </Campo>
        </Seccion>

        {avisoCliente && claims.ready && claims.ownerId && (
          <AvisoClienteExistente
            ownerId={claims.ownerId}
            verificacion={avisoCliente}
            onUsarExistente={(c) => {
              setClienteMode("existente");
              setClienteId(c.id);
              setClienteQuery(c.nombre);
              setAvisoCliente(null);
            }}
            onRegistrarDeTodos={() => {
              clienteNuevoConfirmado.current = true;
              setAvisoCliente(null);
            }}
            onCancelar={() => setAvisoCliente(null)}
          />
        )}
        <BarraGuardar
          texto={editando ? "Guardar cambios" : "Crear contrata"}
          guardando={guardando}
          disabled={!!avisoCliente}
          error={error}
          resumen={
            // Sin otras contratas que descontar, el monto ya es lo que se entrega.
            incluirOtras && (
              <ResumenEntrega cubre={cubreOtras} monto={cubreOtras ? entregar : saldoOtras - montoNumPreview} />
            )
          }
        />
      </Formulario>
    </div>
  );
}
