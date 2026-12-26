"use client";

import { useEffect, useRef, useState } from "react";
import type { TipoContrata } from "@prisma/client";
import { EnlaceCierre } from "@/components/enlace-cierre";
import { BarraGuardar, ResumenEntrega } from "@/components/formularios/barra-guardar";
import { Campo } from "@/components/formularios/campo";
import { CamposPrestamo } from "@/components/formularios/campos-prestamo";
import { Formulario, Seccion } from "@/components/formularios/formulario";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { formatMoneda } from "@/lib/utils";
import { syncAll } from "@/lib/offline/sync";
import { obtenerPreview, prepararEntregaLocal } from "@/lib/offline/entrega-local";
import {
  SelectorBeneficiario,
  camposBeneficiario,
  type EleccionBeneficiario,
} from "@/components/beneficiarios/selector-beneficiario";
import { guardarOperacion } from "@/lib/offline/guardar";
import { mensajeDeError } from "@/lib/offline/conexion";
import { useIdempotencia } from "@/lib/offline/use-idempotencia";
import {
  ReciboEntregaPanel,
  type ContrataEntregada,
} from "@/components/contratas/recibo-entrega";
import { ReciboOtrasLiquidadasPanel } from "@/components/contratas/recibo-otras-liquidadas";
import type { ContrataResumenCobro } from "@/lib/services/cobros";
import { usePrimerPago } from "@/lib/offline/use-primer-pago";
import { rutas } from "@/lib/rutas";
import { useErrores } from "@/lib/use-errores";
import { erroresPrestamo } from "@/lib/validar-captura";

type DatosRenovacion = {
  tipo: TipoContrata;
  monto: number;
  abono: number;
  fechaInicio: string;
  numCuotas: number;
  notas: string | null;
  incluirOtras: boolean;
  beneficiarioId?: string;
  beneficiarioNuevo?: { id: string; nombre: string };
};

/** Lo que responde /api/contratas/[id]/renovar (y unificar). */
export type ResultadoRenovacion = {
  nuevaContrata: ContrataEntregada & { id: string };
  otrasLiquidadas?: ContrataResumenCobro[];
};

const TIPO_LABEL: Record<TipoContrata, string> = {
  SEMANAL: "Semanal",
  QUINCENAL: "Quincenal",
  MENSUAL: "Mensual",
};

type OtraContrata = {
  id: string;
  tipo: TipoContrata;
  saldo: number;
  /** A nombre de quién está (beneficiario); null = del titular. */
  beneficiarioNombre?: string | null;
};

export function RenovarForm({
  contrataId,
  ownerId,
  clienteId,
  beneficiarioInicial,
  clienteNombre,
  tipoOriginal,
  saldoOriginal,
  otras,
  cuotasPorDefecto,
  maxCuotas,
  nombreApp,
  onRenovada,
  citaId,
}: {
  contrataId: string;
  /** Presente cuando la página vive en la capa offline (ver repo/useLiveQuery). */
  ownerId?: string | null;
  /** Para el selector de beneficiario (función "beneficiarios"). */
  clienteId?: string | null;
  /** Beneficiario de la contrata que se renueva: la nueva va a su nombre por defecto. */
  beneficiarioInicial?: { id: string; nombre: string } | null;
  clienteNombre: string;
  tipoOriginal: TipoContrata;
  saldoOriginal: number;
  otras: OtraContrata[];
  cuotasPorDefecto: number;
  maxCuotas: number;
  nombreApp: string;
  /** La página la usa para no redirigir de vuelta apenas la original quede
   * liquidada — ver comentario en el page.tsx. Recibe el id de la contrata
   * nueva (null si se guardó offline, sin id todavía) y si fue offline —
   * usado por la página de "convertir cita en contrata" para cerrar el
   * círculo marcando la cita como entregada; el resto de los llamadores
   * ignora el argumento. */
  /** Cita que se está entregando: su enlace con la contrata nueva va en la
   *  misma operación de guardado (ver guardar.ts), nunca por separado. */
  citaId?: string | null;
  /** Se llama antes de guardar: la página no debe redirigir al ver la original liquidada. */
  onRenovada?: () => void;
}) {
  const idem = useIdempotencia();
  const [beneficiario, setBeneficiario] = useState<EleccionBeneficiario>(
    beneficiarioInicial ? { ...beneficiarioInicial, nuevo: false } : null
  );
  const [incluirOtras, setIncluirOtras] = useState(false);
  const [renovada, setRenovada] = useState<ContrataEntregada & { id: string } | null>(
    null
  );
  const [otrasLiquidadas, setOtrasLiquidadas] = useState<ContrataResumenCobro[]>(
    []
  );
  // Se congela al guardar: tras renovar, `saldoOriginal` ya llega en 0.
  const [claveRecibo, setClaveRecibo] = useState<string | null>(null);
  const [liquidado, setLiquidado] = useState(0);
  const [tipo, setTipo] = useState<TipoContrata>(tipoOriginal);
  const [monto, setMonto] = useState("");
  const [numCuotas, setNumCuotas] = useState(cuotasPorDefecto);
  const [fechaInicio, setFechaInicio] = usePrimerPago(tipo);
  const [abono, setAbono] = useState("");
  const [notas, setNotas] = useState("");
  const abonoTocado = useRef(false);
  const [fechas, setFechas] = useState<string[]>([]);
  const { errores, mostrar, limpiar } = useErrores();
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const saldoOtras = otras.reduce((s, c) => s + c.saldo, 0);
  const saldoTotal =
    Math.round((saldoOriginal + (incluirOtras ? saldoOtras : 0)) * 100) / 100;
  const montoNum = parseFloat(monto) || 0;
  const entregar = Math.round((montoNum - saldoTotal) * 100) / 100;
  const cubreDeuda = montoNum >= saldoTotal && montoNum > 0;

  useEffect(() => {
    if (!montoNum || montoNum <= 0 || !fechaInicio || numCuotas < 1) {
      setFechas([]);
      return;
    }
    let cancelado = false;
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
  }, [tipo, montoNum, fechaInicio, numCuotas, ownerId]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const prestamo = erroresPrestamo({ monto, abono, numCuotas, maxCuotas, fechaInicio });
    const hayErrores = mostrar({
      ...prestamo,
      ...(!prestamo.monto && !cubreDeuda
        ? { monto: `Debe cubrir el saldo pendiente (${formatMoneda(saldoTotal)})` }
        : {}),
    });
    if (hayErrores) return;

    const input: DatosRenovacion = {
      tipo,
      monto: montoNum,
      abono: Number(abono),
      fechaInicio,
      numCuotas,
      notas: notas.trim() || null,
      incluirOtras,
      ...camposBeneficiario(beneficiario),
    };

    setGuardando(true);
    try {
      await guardarRenovacion(input);
    } catch (e) {
      setError(mensajeDeError(e, "No se pudo renovar"));
    } finally {
      setGuardando(false);
    }
  }

  /**
   * La contrata nueva nace con su id definitivo y la operación se arma
   * completa aquí, idéntica si se manda directo o si termina en la cola
   * (ver guardar.ts). Sin señal, la original (y lo vencido de las otras, si
   * se marcó) queda liquidada en el teléfono y se muestra el mismo recibo
   * con WhatsApp que con señal.
   */
  async function guardarRenovacion(input: DatosRenovacion) {
    const id = crypto.randomUUID();
    const hoy = new Date();
    const otrasIds = input.incluirOtras ? otras.map((o) => o.id) : [];
    const entrega = ownerId
      ? await prepararEntregaLocal(ownerId, {
          id,
          input,
          hoy,
          liquidarCompletas: [contrataId],
          cubrirVencidasDe: otrasIds,
          beneficiario,
        })
      : null;

    setLiquidado(Math.round(saldoOriginal * 100) / 100);
    // Antes de guardar: la página redirige en cuanto ve la original
    // liquidada (por el efecto local o por el sync) si no sabe que esto fue
    // una renovación.
    onRenovada?.();

    const claveOp = idem.clave();
    setClaveRecibo(claveOp);
    const r = await guardarOperacion<ResultadoRenovacion>({
      ownerId,
      clave: claveOp,
      lote: [
        {
          type: "contrata.renovar",
          payload: {
            contrataId,
            otrasIds,
            input: { ...input, id, fechaCaptura: hoy.toISOString() },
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
      if (ownerId) await syncAll(ownerId, { forzar: true });
      setOtrasLiquidadas(r.datos.otrasLiquidadas ?? []);
      setRenovada(r.datos.nuevaContrata);
    } else {
      setOtrasLiquidadas(entrega!.recibo.otrasLiquidadas ?? []);
      setRenovada(entrega!.recibo);
    }
  }

  if (renovada) {
    return (
      <div className="space-y-4 md:max-w-xl">
        <ReciboEntregaPanel
          nombreApp={nombreApp}
          contrata={renovada}
          tituloPanel="Contrata renovada"
          tituloMensaje="Detalles de tu renovación"
          auto={{ ownerId, clave: claveRecibo }}
          descuentos={{
            liquidacionAnterior: liquidado,
            cobroOtras: Math.round(otrasLiquidadas.reduce((s, c) => s + c.subtotal, 0) * 100) / 100,
          }}
        />
        <ReciboOtrasLiquidadasPanel
          nombreApp={nombreApp}
          clienteNombre={renovada.cliente.nombre}
          clienteTelefono={renovada.cliente.telefono}
          otrasLiquidadas={otrasLiquidadas}
          auto={{ ownerId, clave: claveRecibo }}
        />
        <Button variant="outline" className="w-full" asChild>
          <EnlaceCierre href={rutas.contrata(renovada.id)}>Ver la contrata nueva</EnlaceCierre>
        </Button>
        <Button variant="ghost" className="w-full" asChild>
          <EnlaceCierre href={rutas.contrata(contrataId)}>Volver a la contrata original</EnlaceCierre>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 md:max-w-xl">
      <p className="text-sm text-muted-foreground">{clienteNombre}</p>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">
              Saldo de esta contrata ({TIPO_LABEL[tipoOriginal]})
            </span>
            <span className="font-semibold">{formatMoneda(saldoOriginal)}</span>
          </div>

          {otras.length > 0 && (
            <>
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
            </>
          )}

          <div className="flex items-center justify-between border-t pt-3 text-sm">
            <span className="font-medium">Total a cubrir</span>
            <span className="font-bold text-primary">
              {formatMoneda(saldoTotal)}
            </span>
          </div>
        </CardContent>
      </Card>

      <Formulario onSubmit={onSubmit} onCampo={(id) => limpiar(id, ...(id === "monto" ? ["abono"] : []))}>
        <CamposPrestamo
          titulo="Contrata nueva"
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
          <SelectorBeneficiario
            ownerId={ownerId}
            clienteId={clienteId}
            clienteNombre={clienteNombre}
            value={beneficiario}
            onChange={setBeneficiario}
          />
          <Campo id="notas" label="Notas">
            <Input id="notas" value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Opcional" />
          </Campo>
        </Seccion>

        <BarraGuardar
          texto="Renovar contrata"
          guardando={guardando}
          textoGuardando="Renovando…"
          error={error}
          resumen={<ResumenEntrega cubre={cubreDeuda} monto={cubreDeuda ? entregar : saldoTotal - montoNum} />}
        />
      </Formulario>
    </div>
  );
}
