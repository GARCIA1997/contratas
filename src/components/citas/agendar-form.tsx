"use client";

import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { TipoCitaContrata } from "@/lib/citas";
import { BarraGuardar } from "@/components/formularios/barra-guardar";
import { Campo } from "@/components/formularios/campo";
import { CampoMonto } from "@/components/formularios/campo-monto";
import { Formulario, Seccion } from "@/components/formularios/formulario";
import { ClienteFijo, SelectorCliente, type ClienteOpcion } from "@/components/formularios/selector-cliente";
import { Opciones, OPCIONES_PERIODO } from "@/components/formularios/opciones";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FechaInput } from "@/components/ui/fecha-input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { formatMoneda } from "@/lib/utils";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { getContratasConSaldo } from "@/lib/offline/repo";
import { syncCitas } from "@/lib/offline/sync";
import { guardarOperacion } from "@/lib/offline/guardar";
import { mensajeDeError } from "@/lib/offline/conexion";
import { useIdempotencia } from "@/lib/offline/use-idempotencia";
import { hoyISO } from "@/lib/fechas";
import { rutas } from "@/lib/rutas";
import { useErrores } from "@/lib/use-errores";
import { errorMonto, soloErrores } from "@/lib/validar-captura";
import { useCerrarHacia, useVolver } from "@/lib/use-navegacion";

export type CitaInicial = {
  id: string;
  clienteId: string;
  contrataOrigenId: string | null;
  contratasUnificarIds?: string[];
  tipo: TipoCitaContrata;
  periodicidad?: "SEMANAL" | "QUINCENAL" | "MENSUAL" | null;
  montoEstimado: number;
  fechaEntrega: string; // yyyy-MM-dd
  notas: string | null;
};

const SIN_DEFINIR = { value: "SIN_DEFINIR", label: "Sin definir" } as const;

const OPCIONES_TIPO = [
  { value: "NUEVA", label: "Nueva" },
  { value: "RENOVACION", label: "Renovación" },
  { value: "UNIFICACION", label: "Unificación" },
  SIN_DEFINIR,
] as const;

const OPCIONES_PERIODICIDAD = [...OPCIONES_PERIODO, SIN_DEFINIR] as const;

export function AgendarForm({
  clientes,
  clientePreseleccionado,
  inicial,
}: {
  clientes: ClienteOpcion[];
  /** Si se agenda desde el perfil de un cliente: se omite el selector. */
  clientePreseleccionado?: ClienteOpcion;
  inicial?: CitaInicial;
}) {
  const cerrarHacia = useCerrarHacia();
  const volver = useVolver();
  const idem = useIdempotencia();
  const claims = useAuthClaims();
  const ownerId = claims.ready ? claims.ownerId : null;
  const reagendando = !!inicial;
  const clienteFijo = !reagendando && !!clientePreseleccionado;

  const [clienteId, setClienteId] = useState(
    inicial?.clienteId ?? clientePreseleccionado?.id ?? ""
  );
  const [clienteQuery, setClienteQuery] = useState(
    clientePreseleccionado?.nombre ??
      (reagendando
        ? clientes.find((c) => c.id === inicial?.clienteId)?.nombre ?? ""
        : "")
  );
  const [tipo, setTipo] = useState<TipoCitaContrata>(
    inicial?.tipo ?? "SIN_DEFINIR"
  );
  const [contrataOrigenId, setContrataOrigenId] = useState<string | null>(
    inicial?.contrataOrigenId ?? null
  );
  const [contratasUnificarIds, setContratasUnificarIds] = useState<Set<string>>(
    () => new Set(inicial?.contratasUnificarIds ?? [])
  );
  const [periodicidad, setPeriodicidad] = useState<
    "SEMANAL" | "QUINCENAL" | "MENSUAL" | null
  >(inicial?.periodicidad ?? null);
  const [montoEstimado, setMontoEstimado] = useState(
    inicial ? String(inicial.montoEstimado) : ""
  );
  const [fechaEntrega, setFechaEntrega] = useState(
    inicial?.fechaEntrega ?? hoyISO()
  );
  const [notas, setNotas] = useState(inicial?.notas ?? "");
  const { errores, mostrar, limpiar } = useErrores();
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [guardada, setGuardada] = useState(false);

  const contratasActivas = useLiveQuery(
    () =>
      ownerId && clienteId
        ? getContratasConSaldo(ownerId, clienteId)
        : Promise.resolve([]),
    [ownerId, clienteId]
  );

  // Al cambiar de cliente, la contrata origen elegida (si venía de otro
  // cliente) deja de ser válida — igual para la selección de unificar.
  useEffect(() => {
    const mismoCliente = inicial?.clienteId === clienteId;
    setContrataOrigenId(mismoCliente ? inicial?.contrataOrigenId ?? null : null);
    setContratasUnificarIds(
      new Set(mismoCliente ? inicial?.contratasUnificarIds ?? [] : [])
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clienteId]);

  // "Contrata origen" solo aplica a Renovación (y a "Sin definir", que
  // puede llevar un candidato tentativo); "Unificación" usa su propia
  // selección de varias contratas, y "Nueva" no lleva ninguna de las dos.
  useEffect(() => {
    if (tipo !== "RENOVACION" && tipo !== "SIN_DEFINIR" && contrataOrigenId) {
      setContrataOrigenId(null);
    }
    if (tipo !== "UNIFICACION" && contratasUnificarIds.size > 0) {
      setContratasUnificarIds(new Set());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipo]);

  // Si solo hay una contrata activa elegible, se asume esa sin pedirle al
  // usuario que elija entre una sola opción (no aplica a Unificación: ahí
  // hacen falta 2+, así que no hay "una sola opción" que asumir).
  useEffect(() => {
    if (
      (tipo === "RENOVACION" || tipo === "SIN_DEFINIR") &&
      contratasActivas?.length === 1 &&
      !contrataOrigenId
    ) {
      setContrataOrigenId(contratasActivas[0].id);
    }
  }, [tipo, contratasActivas, contrataOrigenId]);

  function toggleUnificar(id: string) {
    setContratasUnificarIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function elegirCliente(c: ClienteOpcion) {
    setClienteId(c.id);
    setClienteQuery(c.nombre);
    limpiar("cliente");
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const hayErrores = mostrar(
      soloErrores({
        cliente: !clienteId && "Elige un cliente de la lista",
        monto: errorMonto(montoEstimado),
        fecha: !fechaEntrega && "Elige la fecha",
      })
    );
    if (hayErrores) return;

    const input = {
      clienteId,
      contrataOrigenId,
      contratasUnificarIds:
        tipo === "UNIFICACION" ? Array.from(contratasUnificarIds) : [],
      tipo,
      periodicidad,
      montoEstimado: Number(montoEstimado),
      fechaEntrega,
      notas: notas.trim() || null,
    };

    setGuardando(true);
    try {
      const r = await guardarOperacion({
        ownerId,
        clave: idem.clave(),
        lote: [
          reagendando
            ? { type: "cita.editar", payload: { citaId: inicial!.id, input } }
            : // Id generado aquí: sin señal la cita aparece de inmediato en
              // Ruta y en el perfil, y el servidor la crea con este mismo id.
              { type: "cita.crear", payload: { ...input, id: crypto.randomUUID(), ownerId } },
        ],
      });
      idem.confirmado();
      if (r.enServidor && ownerId) await syncCitas(ownerId);
      // Sin señal el efecto local ya la dejó visible: igual que con señal.
      if (reagendando || !r.enServidor) cerrarHacia(rutas.cliente(clienteId));
      else setGuardada(true);
    } catch (e) {
      setError(mensajeDeError(e, reagendando ? "No se pudo guardar" : "No se pudo agendar"));
    } finally {
      setGuardando(false);
    }
  }

  if (guardada) {
    return (
      <div className="space-y-4 md:max-w-xl">
        <h2 className="text-2xl font-bold tracking-tight">Cita agendada</h2>
        <Card className="border-pagado/30">
          <CardContent className="space-y-2 p-4 text-sm">
            <p>
              Queda como recordatorio en Ruta — no afecta saldo ni cartera
              hasta que la conviertas en contrata real.
            </p>
          </CardContent>
        </Card>
        <Button className="w-full" onClick={volver}>
          Volver
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 md:max-w-xl">
      <Formulario onSubmit={onSubmit} onCampo={limpiar}>
        <Seccion titulo="Cliente">
          {clienteFijo ? (
            <ClienteFijo nombre={clientePreseleccionado!.nombre} />
          ) : (
            <Campo id="cliente" label="¿Con quién es la cita?" error={errores.cliente}>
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
            </Campo>
          )}
        </Seccion>

        <Seccion titulo="Entrega">
          <Campo id="monto" label="Monto estimado" error={errores.monto}>
            <CampoMonto id="monto" grande placeholder="0" value={montoEstimado} onChange={setMontoEstimado} />
          </Campo>
          <Campo id="fecha" label="Fecha de entrega" error={errores.fecha}>
            <FechaInput
              id="fecha"
              value={fechaEntrega}
              onChange={(f) => {
                limpiar("fecha");
                setFechaEntrega(f);
              }}
            />
          </Campo>
        </Seccion>

        <Seccion titulo="Qué se va a entregar">
        <div className="space-y-2">
          <Label>Tipo</Label>
          <Opciones etiqueta="Tipo de entrega" value={tipo} onChange={setTipo} opciones={OPCIONES_TIPO} className="grid-cols-2" />
        </div>

        <div className="space-y-2">
          <Label>¿Cada cuánto pagará?</Label>
          {/* Opcional a propósito: al agendar muchas veces todavía no se
              sabe, y la periodicidad real se fija al crear la contrata.
              Sirve para agrupar la lista de "por entregar" en Ruta. */}
          <Opciones
            etiqueta="Cada cuánto pagará"
            value={periodicidad ?? "SIN_DEFINIR"}
            onChange={(v) => setPeriodicidad(v === "SIN_DEFINIR" ? null : v)}
            opciones={OPCIONES_PERIODICIDAD}
            className="grid-cols-2"
          />
        </div>

        {(tipo === "RENOVACION" || tipo === "SIN_DEFINIR") &&
          clienteId &&
          contratasActivas &&
          contratasActivas.length >= 2 && (
            <div className="space-y-2">
              <Label>¿Cuál contrata se renueva?</Label>
              <ul className="space-y-1.5">
                {contratasActivas.map((c) => (
                  <li key={c.id}>
                    <label className="flex items-center justify-between gap-3 rounded-2xl border border-border/60 bg-secondary/30 px-3 py-2.5">
                      <span className="text-sm">
                        {c.tipo === "SEMANAL"
                          ? "Semanal"
                          : c.tipo === "QUINCENAL"
                            ? "Quincenal"
                            : "Mensual"}{" "}
                        · cuota {c.cuotaPagadaMax}/{c.numCuotas} · saldo{" "}
                        {formatMoneda(c.saldo)}
                        {c.beneficiarioNombre && (
                          <span className="block text-xs text-muted-foreground">
                            A nombre de {c.beneficiarioNombre}
                          </span>
                        )}
                      </span>
                      <input
                        type="radio"
                        name="contrataOrigen"
                        className="size-5 shrink-0 accent-primary"
                        checked={contrataOrigenId === c.id}
                        onChange={() => setContrataOrigenId(c.id)}
                      />
                    </label>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                Si todavía no se sabe, se puede dejar sin elegir y decidirse
                después.
              </p>
            </div>
          )}

        {/* Mismo checklist que "Unificar" en el perfil del cliente, pero
            aquí solo se guarda la intención (qué contratas se piensa
            juntar) — la unificación real, con su validación de saldo
            en vivo, pasa hasta que se convierta la cita. */}
        {tipo === "UNIFICACION" &&
          clienteId &&
          contratasActivas &&
          contratasActivas.length >= 2 && (
            <div className="space-y-2">
              <Label>¿Cuáles contratas se unifican?</Label>
              <ul className="space-y-1.5">
                {contratasActivas.map((c) => (
                  <li key={c.id}>
                    <label className="flex items-center justify-between gap-3 rounded-2xl border border-border/60 bg-secondary/30 px-3 py-2.5">
                      <span className="text-sm">
                        {c.tipo === "SEMANAL"
                          ? "Semanal"
                          : c.tipo === "QUINCENAL"
                            ? "Quincenal"
                            : "Mensual"}{" "}
                        · cuota {c.cuotaPagadaMax}/{c.numCuotas} · saldo{" "}
                        {formatMoneda(c.saldo)}
                        {c.beneficiarioNombre && (
                          <span className="block text-xs text-muted-foreground">
                            A nombre de {c.beneficiarioNombre}
                          </span>
                        )}
                      </span>
                      <input
                        type="checkbox"
                        className="size-5 shrink-0 accent-primary"
                        checked={contratasUnificarIds.has(c.id)}
                        onChange={() => toggleUnificar(c.id)}
                      />
                    </label>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                {contratasUnificarIds.size === 1
                  ? "Falta elegir al menos una más — se pueden marcar después, al convertir la cita."
                  : "Si todavía no se sabe cuáles, se puede dejar sin marcar y decidirse después."}
              </p>
            </div>
          )}

        {tipo === "UNIFICACION" &&
          clienteId &&
          contratasActivas &&
          contratasActivas.length < 2 && (
            <p className="text-xs text-muted-foreground">
              Este cliente no tiene 2 o más contratas activas para unificar
              todavía.
            </p>
          )}

        </Seccion>

        <Seccion titulo="Extra">
          <Campo id="notas" label="Notas">
            <Input id="notas" value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Opcional" />
          </Campo>
        </Seccion>

        <BarraGuardar
          texto={reagendando ? "Guardar cambios" : "Agendar cita"}
          guardando={guardando}
          error={error}
        />
      </Formulario>
    </div>
  );
}
