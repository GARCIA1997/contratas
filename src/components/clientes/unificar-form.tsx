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
import type { ResultadoRenovacion } from "@/components/contratas/renovar-form";
import { useIdempotencia } from "@/lib/offline/use-idempotencia";
import {
  ReciboEntregaPanel,
  type ContrataEntregada,
} from "@/components/contratas/recibo-entrega";
import { usePrimerPago } from "@/lib/offline/use-primer-pago";
import { rutas } from "@/lib/rutas";
import { useErrores } from "@/lib/use-errores";
import { erroresPrestamo } from "@/lib/validar-captura";

type DatosUnificacion = {
  tipo: TipoContrata;
  monto: number;
  abono: number;
  fechaInicio: string;
  numCuotas: number;
  notas: string | null;
  beneficiarioId?: string;
  beneficiarioNuevo?: { id: string; nombre: string };
};

const TIPO_LABEL: Record<TipoContrata, string> = {
  SEMANAL: "Semanal",
  QUINCENAL: "Quincenal",
  MENSUAL: "Mensual",
};

type ContrataElegible = {
  id: string;
  tipo: TipoContrata;
  saldo: number;
  /** A nombre de quién está (beneficiario); null = del titular. */
  beneficiarioNombre?: string | null;
};

function siguienteMillar(n: number) {
  return Math.ceil(n / 1000) * 1000;
}

export function UnificarForm({
  clienteId,
  ownerId,
  clienteNombre,
  contratas,
  preseleccion,
  cuotasPorDefecto,
  maxCuotas,
  nombreApp,
  onUnificada,
  citaId,
}: {
  clienteId: string;
  /** Presente cuando la página vive en la capa offline (ver repo/useLiveQuery). */
  ownerId?: string | null;
  clienteNombre: string;
  contratas: ContrataElegible[];
  /** Ids marcadas al agendar una unificación futura (ver `CitaAgendada.
   *  contratasUnificarIds`). Se filtran contra `contratas` a propósito: una
   *  contrata elegida entonces pudo liquidarse mientras tanto y ya no
   *  aparece marcable. */
  preseleccion?: string[];
  cuotasPorDefecto: number;
  maxCuotas: number;
  nombreApp: string;
  /** La página la usa para no redirigir de vuelta apenas las contratas
   * seleccionadas dejen de ser "elegibles" — ver comentario en el page.tsx.
   * Trae `info` (mismo shape que `onRenovada` en renovar-form) para poder
   * cerrar el círculo con la cita agendada, si la hubo. */
  /** Cita que se está entregando: su enlace con la contrata nueva va en la
   *  misma operación de guardado (ver guardar.ts), nunca por separado. */
  citaId?: string | null;
  /** Se llama antes de guardar: la página no debe redirigir al ver las elegidas liquidadas. */
  onUnificada?: () => void;
}) {
  const idem = useIdempotencia();
  const [seleccionadas, setSeleccionadas] = useState<Set<string>>(
    () =>
      new Set(
        (preseleccion ?? []).filter((id) => contratas.some((c) => c.id === id))
      )
  );
  const [unificada, setUnificada] = useState<ContrataEntregada & { id: string } | null>(
    null
  );
  // Se congela al guardar: tras unificar, las contratas elegidas ya no tienen saldo.
  const [claveRecibo, setClaveRecibo] = useState<string | null>(null);
  const [liquidado, setLiquidado] = useState({ saldo: 0, contratas: 0 });
  const [tipo, setTipo] = useState<TipoContrata>(contratas[0]?.tipo ?? "SEMANAL");
  const [monto, setMonto] = useState("");
  const [montoTocado, setMontoTocado] = useState(false);
  const [numCuotas, setNumCuotas] = useState(cuotasPorDefecto);
  const [fechaInicio, setFechaInicio] = usePrimerPago(tipo);
  const [abono, setAbono] = useState("");
  const [notas, setNotas] = useState("");
  const [beneficiario, setBeneficiario] = useState<EleccionBeneficiario>(null);
  const abonoTocado = useRef(false);
  const [fechas, setFechas] = useState<string[]>([]);
  const { errores, mostrar, limpiar } = useErrores();
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const saldoSeleccionado = Math.round(
    contratas
      .filter((c) => seleccionadas.has(c.id))
      .reduce((s, c) => s + c.saldo, 0) * 100
  ) / 100;
  const sugerencia = siguienteMillar(saldoSeleccionado);
  const montoNum = parseFloat(monto) || 0;
  const entregar = Math.round((montoNum - saldoSeleccionado) * 100) / 100;
  const cubreDeuda = seleccionadas.size >= 2 && montoNum >= saldoSeleccionado;

  // Prellena la sugerencia mientras el usuario no haya editado el monto a mano.
  useEffect(() => {
    if (!montoTocado && saldoSeleccionado > 0) {
      setMonto(String(sugerencia));
    }
  }, [sugerencia, saldoSeleccionado, montoTocado]);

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

  function toggle(id: string) {
    setSeleccionadas((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (seleccionadas.size < 2) {
      return setError("Selecciona al menos dos contratas para unificar");
    }
    const prestamo = erroresPrestamo({ monto, abono, numCuotas, maxCuotas, fechaInicio });
    const hayErrores = mostrar({
      ...prestamo,
      ...(!prestamo.monto && !cubreDeuda
        ? { monto: `Debe cubrir el saldo elegido (${formatMoneda(saldoSeleccionado)})` }
        : {}),
    });
    if (hayErrores) return;

    const contrataIds = Array.from(seleccionadas);
    const input: DatosUnificacion = {
      tipo,
      monto: montoNum,
      abono: Number(abono),
      fechaInicio,
      numCuotas,
      notas: notas.trim() || null,
      ...camposBeneficiario(beneficiario),
    };

    setGuardando(true);
    try {
      await guardarUnificacion(contrataIds, input);
    } catch (e) {
      setError(mensajeDeError(e, "No se pudo unificar"));
    } finally {
      setGuardando(false);
    }
  }

  /** Igual que renovar (ver renovar-form.tsx): una sola operación, idéntica por ambos caminos. */
  async function guardarUnificacion(contrataIds: string[], input: DatosUnificacion) {
    const id = crypto.randomUUID();
    const hoy = new Date();
    const entrega = ownerId
      ? await prepararEntregaLocal(ownerId, {
          id,
          clienteId,
          input,
          hoy,
          liquidarCompletas: contrataIds,
          beneficiario,
        })
      : null;

    setLiquidado({ saldo: saldoSeleccionado, contratas: contrataIds.length });
    // Antes de guardar: la página redirige si deja de ver contratas
    // elegibles y no sabe que esto fue una unificación.
    onUnificada?.();

    const claveOp = idem.clave();
    setClaveRecibo(claveOp);
    const r = await guardarOperacion<ResultadoRenovacion>({
      ownerId,
      clave: claveOp,
      lote: [
        {
          type: "cliente.unificar",
          payload: {
            clienteId,
            contrataIds,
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
      setUnificada(r.datos.nuevaContrata);
    } else {
      setUnificada(entrega!.recibo);
    }
  }

  if (unificada) {
    return (
      <div className="space-y-4 md:max-w-xl">
        <ReciboEntregaPanel
          nombreApp={nombreApp}
          contrata={unificada}
          tituloPanel="Contratas unificadas"
          tituloMensaje="Detalles de tu reestructuración"
          auto={{ ownerId, clave: claveRecibo }}
          descuentos={{ liquidacionAnterior: liquidado.saldo, contratasAnteriores: liquidado.contratas }}
        />
        <Button variant="outline" className="w-full" asChild>
          <EnlaceCierre href={rutas.contrata(unificada.id)}>Ver la contrata nueva</EnlaceCierre>
        </Button>
        <Button variant="ghost" className="w-full" asChild>
          <EnlaceCierre href={rutas.cliente(clienteId)}>Volver al cliente</EnlaceCierre>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 md:max-w-xl">
      <p className="text-sm text-muted-foreground">{clienteNombre}</p>

      <Card>
        <CardContent className="space-y-2 p-4">
          <p className="text-xs font-medium text-muted-foreground">
            Elige las contratas a unificar (mínimo 2)
          </p>
          <ul className="space-y-1.5">
            {contratas.map((c) => (
              <li key={c.id}>
                <label className="flex items-center justify-between gap-3 rounded-2xl border border-border/60 bg-secondary/30 px-3 py-2.5">
                  <span className="text-sm">
                    {TIPO_LABEL[c.tipo]} · {formatMoneda(c.saldo)}
                    {c.beneficiarioNombre && (
                      <span className="block text-xs text-muted-foreground">
                        A nombre de {c.beneficiarioNombre}
                      </span>
                    )}
                  </span>
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-primary"
                    checked={seleccionadas.has(c.id)}
                    onChange={() => toggle(c.id)}
                  />
                </label>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between border-t pt-3 text-sm">
            <span className="font-medium">Saldo seleccionado</span>
            <span className="font-bold text-primary">
              {formatMoneda(saldoSeleccionado)}
            </span>
          </div>
          {saldoSeleccionado > 0 && (
            <p className="text-xs text-muted-foreground">
              Sugerencia: redondear a {formatMoneda(sugerencia)}
            </p>
          )}
        </CardContent>
      </Card>

      <Formulario onSubmit={onSubmit} onCampo={(id) => limpiar(id, ...(id === "monto" ? ["abono"] : []))}>
        <CamposPrestamo
          titulo="Contrata nueva"
          captura={{ tipo, monto, abono, numCuotas, maxCuotas, fechaInicio }}
          fechas={fechas}
          errores={errores}
          onTipo={setTipo}
          onMonto={(m) => {
            setMontoTocado(true);
            setMonto(m);
          }}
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
          texto="Unificar contratas"
          guardando={guardando}
          textoGuardando="Unificando…"
          error={error}
          resumen={
            seleccionadas.size >= 2 && (
              <ResumenEntrega cubre={cubreDeuda} monto={cubreDeuda ? entregar : saldoSeleccionado - montoNum} />
            )
          }
        />
      </Formulario>
    </div>
  );
}
