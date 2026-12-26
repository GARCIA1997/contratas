"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { HandCoins, MessageCircle } from "lucide-react";
import { Campo } from "@/components/formularios/campo";
import { CampoMonto } from "@/components/formularios/campo-monto";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popup } from "@/components/ui/popup";
import { confirmar as preguntar } from "@/lib/dialogo";
import { cn, formatMoneda } from "@/lib/utils";
import { distribuirAbono, type ResultadoAbono } from "@/lib/services/abono";
import { getContratasParaAbono } from "@/lib/offline/repo";
import { guardarOperacion } from "@/lib/offline/guardar";
import { syncContratas } from "@/lib/offline/sync";
import { linkWhatsApp } from "@/lib/whatsapp";
import { useReciboAutomatico } from "@/lib/whatsapp-auto/use-recibo-automatico";
import { SeguimientoRecibo } from "@/components/whatsapp/seguimiento-recibo";
import { Select } from "@/components/ui/select";
import { agruparPorPersona, esDePersonas, hayBeneficiarios } from "@/lib/cobro-por-persona";
import { useFuncion } from "@/lib/offline/use-funcion";
import { mensajeCobro } from "@/lib/mensajes-whatsapp";
import { mensajeDeError } from "@/lib/offline/conexion";

const TIPO_LABEL: Record<string, string> = {
  SEMANAL: "Semanal",
  QUINCENAL: "Quincenal",
  MENSUAL: "Mensual",
};

/**
 * Botón "Abonar" + modal de reparto automático. Reusable desde el perfil
 * del cliente y desde Ruta: no depende de qué pantalla lo abrió, carga su
 * propio estado de contratas vía `getContratasParaAbono` (funciona con o
 * sin señal, siempre desde Dexie).
 *
 * El reparto (`distribuirAbono`) se calcula EN EL NAVEGADOR en cada tecla
 * del monto, antes de confirmar nada — así el cobrador ve exactamente a
 * dónde va su dinero antes de aplicarlo, y ese mismo cálculo se reusa como
 * recibo tanto si hay señal como si no.
 *
 * `size` y `className` existen para que el disparador se acomode a la fila
 * donde vive (en Ruta comparte renglón con "Cobrado", que es `sm`).
 */
export function AbonarModal({
  clienteId,
  ownerId,
  nombreApp,
  clienteNombre,
  telefono,
  size = "default",
  className,
  origen = "cliente",
}: {
  /** Pantalla desde la que se abre ("ruta", "cliente"): se guarda con el movimiento. */
  origen?: string;
  clienteId: string;
  ownerId: string;
  nombreApp: string;
  clienteNombre: string;
  telefono: string | null;
  size?: "sm" | "default";
  className?: string;
}) {
  const router = useRouter();
  const reciboAutomatico = useReciboAutomatico(ownerId);
  const [montado, setMontado] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [monto, setMonto] = useState("");
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoAbono | null>(null);
  const [offlinePendiente, setOfflinePendiente] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  // Candado y clave síncronos: dos toques rápidos a "Confirmar" no registran dos abonos.
  const enCurso = useRef(false);
  const claveRef = useRef<string | null>(null);
  // Función "beneficiarios": de quién es el abono ("" = todas sus contratas, como siempre).
  const conBeneficiarios = useFuncion("beneficiarios");
  const [persona, setPersona] = useState("");

  useEffect(() => setMontado(true), []);

  const contratas = useLiveQuery(
    () => (abierto ? getContratasParaAbono(ownerId, clienteId) : undefined),
    [abierto, ownerId, clienteId]
  );

  const personas = useMemo(
    () =>
      conBeneficiarios && contratas && hayBeneficiarios(contratas)
        ? agruparPorPersona(contratas, clienteNombre, (c) =>
            c.pagos.reduce((s, p) => s + (p.pagado ? 0 : Math.max(c.abono - p.montoAbonado, 0)), 0)
          )
        : null,
    [conBeneficiarios, contratas, clienteNombre]
  );
  const delAbono = useMemo(
    () => (contratas && personas && persona ? contratas.filter((c) => esDePersonas(c.beneficiarioId, [persona])) : contratas),
    [contratas, personas, persona]
  );
  const montoNum = Number(monto) || 0;
  const preview = useMemo(
    () => (delAbono && montoNum > 0 ? distribuirAbono(delAbono, montoNum) : null),
    [delAbono, montoNum]
  );

  function cerrar() {
    setAbierto(false);
    setMonto("");
    setError(null);
    setResultado(null);
    setOfflinePendiente(false);
    setIdempotencyKey(null);
    claveRef.current = null;
    setPersona("");
  }

  const errorDeMas =
    preview && preview.sobranteNoAplicado > 0
      ? `Es más de lo que debe: sobran ${formatMoneda(preview.sobranteNoAplicado)}`
      : undefined;

  /** Un toque fuera (o Escape) no debe borrar un monto ya escrito. */
  async function tocarFuera() {
    if (cargando) return;
    const sinGuardar = monto !== "" && !resultado;
    if (sinGuardar && !(await preguntar("¿Descartar este abono? Aún no se registra.", { aceptar: "Descartar", peligro: true }))) return;
    cerrar();
  }

  async function confirmar() {
    if (!preview || preview.aplicaciones.length === 0) return;
    if (enCurso.current) return;
    enCurso.current = true;
    setCargando(true);
    setError(null);
    try {
      // Misma clave mientras este intento siga fallando: un reintento tras
      // perder la respuesta no abona dos veces (ver guardar.ts).
      const clave = (claveRef.current ??= idempotencyKey ?? crypto.randomUUID());
      setIdempotencyKey(clave);
      const r = await guardarOperacion<ResultadoAbono>({
        ownerId,
        clave,
        lote: [
          {
            type: "cliente.abonarParcial",
            payload: {
              clienteId,
              monto: montoNum,
              ...(personas && persona ? { personas: [persona] } : {}),
              origen: `${origen}:abonar`,
            },
          },
        ],
      });
      if (r.enServidor) {
        setResultado(r.datos);
        await syncContratas(ownerId);
        router.refresh();
      } else {
        // El reparto ya se calculó arriba (preview) contra los mismos datos
        // que aplicó el efecto optimista: se usa tal cual como recibo.
        setOfflinePendiente(true);
        setResultado(preview);
      }
    } catch (e) {
      setError(mensajeDeError(e, "No se pudo registrar el abono"));
    } finally {
      enCurso.current = false;
      setCargando(false);
    }
  }

  const mensaje = resultado
    ? mensajeCobro({
        nombreApp,
        clienteNombre,
        total: resultado.totalAplicado,
        contratas: resultado.contratas,
      })
    : null;

  return (
    <>
      <Button
        variant="outline"
        size={size}
        className={cn("w-full", className)}
        onClick={() => setAbierto(true)}
      >
        <HandCoins className="size-4" /> Abonar
      </Button>

      {/* Portal a document.body: este botón vive dentro de una Card, que
          usa `.glass-card` (`backdrop-filter`) — eso crea un containing
          block nuevo para hijos `position: fixed` y el Popup quedaba
          atrapado dentro de la tarjeta en vez de cubrir la pantalla (mismo
          bug ya documentado para el modal de confirmar cobro en Ruta). */}
      {montado &&
        createPortal(
          <Popup open={abierto} onClose={tocarFuera} className="max-w-sm text-left">
            {resultado ? (
              <div className="space-y-3">
                <div className="text-center">
                  <p className="text-xs text-muted-foreground">
                    {offlinePendiente ? "Abono guardado en el teléfono" : "Abono registrado"}
                  </p>
                  <p className="text-2xl font-bold text-pagado">
                    {formatMoneda(resultado.totalAplicado)}
                  </p>
                  {offlinePendiente && (
                    <p className="text-xs text-muted-foreground">
                      Se sube al servidor al sincronizar.
                      {!reciboAutomatico && " El recibo ya se puede enviar."}
                    </p>
                  )}
                </div>
                <ul className="space-y-1.5">
                  {resultado.contratas.map((c) => (
                    <li
                      key={c.contrataId}
                      className="rounded-2xl border border-border/60 bg-secondary/30 px-3 py-2 text-sm"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium">
                          {TIPO_LABEL[c.tipo]}
                          {c.montoContrata !== undefined && (
                            <span className="font-normal text-muted-foreground">
                              {" "}
                              · {formatMoneda(c.montoContrata)}
                            </span>
                          )}
                          {c.beneficiario && <span className="font-normal text-primary"> · {c.beneficiario}</span>}
                        </span>
                        <span className="font-semibold">{formatMoneda(c.subtotal)}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {c.cuotas
                          .map((q) => `Cuota ${q.numeroCuota}/${c.numCuotas}`)
                          .join(", ")}
                      </p>
                    </li>
                  ))}
                </ul>
                <SeguimientoRecibo
                  ownerId={ownerId}
                  telefono={telefono}
                  claves={idempotencyKey ? [idempotencyKey] : []}
                  botonManual={
                    <Button className="w-full" asChild>
                      <a
                        href={linkWhatsApp(telefono, mensaje ?? "")}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <MessageCircle className="size-4" /> Enviar recibo por WhatsApp
                      </a>
                    </Button>
                  }
                />
                <Button variant="ghost" className="w-full" onClick={cerrar}>
                  Cerrar
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm font-semibold">Registrar abono — {clienteNombre}</p>
                {personas && (
                  <div className="space-y-2 text-left">
                    <Label htmlFor="abono-persona">¿De quién es el abono?</Label>
                    <Select id="abono-persona" value={persona} onChange={(e) => setPersona(e.target.value)}>
                      <option value="">Todos</option>
                      {personas.map((p) => (
                        <option key={p.clave} value={p.clave}>
                          {p.nombre}
                          {p.esTitular ? " (titular)" : ""} · debe {formatMoneda(p.total)}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
                <Campo id="monto-abono" label="¿Cuánto te dio?" error={errorDeMas} className="text-left">
                  <CampoMonto id="monto-abono" grande placeholder="0" autoFocus value={monto} onChange={setMonto} />
                </Campo>

                {contratas === undefined && (
                  <p className="text-center text-xs text-muted-foreground">Cargando…</p>
                )}

                {preview && (
                  <div className="space-y-2">
                    {preview.contratas.length > 0 ? (
                      <ul className="space-y-1.5">
                        {preview.contratas.map((c) => (
                          <li
                            key={c.contrataId}
                            className="rounded-2xl border border-border/60 bg-secondary/30 px-3 py-2 text-sm"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-medium">
                                {TIPO_LABEL[c.tipo]}
                                {c.montoContrata !== undefined && (
                                  <span className="font-normal text-muted-foreground">
                                    {" "}
                                    · {formatMoneda(c.montoContrata)}
                                  </span>
                                )}
                                {c.beneficiario && (
                                  <span className="font-normal text-primary"> · {c.beneficiario}</span>
                                )}
                              </span>
                              <span className="font-semibold">{formatMoneda(c.subtotal)}</span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {c.cuotas
                                .map((q) => `Cuota ${q.numeroCuota}/${c.numCuotas}`)
                                .join(", ")}
                            </p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-center text-xs text-muted-foreground">
                        Este cliente no tiene cuotas pendientes.
                      </p>
                    )}
                  </div>
                )}

                {error && (
                  <p className="text-center text-xs text-destructive">{error}</p>
                )}

                <Button
                  className="w-full"
                  disabled={
                    cargando ||
                    !preview ||
                    preview.aplicaciones.length === 0 ||
                    preview.sobranteNoAplicado > 0
                  }
                  onClick={confirmar}
                >
                  {cargando ? "Registrando…" : "Confirmar abono"}
                </Button>
                <Button variant="ghost" className="w-full" onClick={cerrar}>
                  Cancelar
                </Button>
              </div>
            )}
          </Popup>,
          document.body
        )}
    </>
  );
}
