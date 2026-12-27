"use client";

import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { MessageSquareWarning, MessageCircleReply, Pause, Play, Square } from "lucide-react";
import { Campo } from "@/components/formularios/campo";
import { CampoCantidad } from "@/components/formularios/campo-cantidad";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FechaInput } from "@/components/ui/fecha-input";
import { Label } from "@/components/ui/label";
import { useErrores } from "@/lib/use-errores";
import { anclarFechaCliente } from "@/lib/fechas";
import { cn } from "@/lib/utils";
import { errorEntero, soloErrores } from "@/lib/validar-captura";
import { confirmar } from "@/lib/dialogo";
import { DIAS_POSIBLES, MINUTOS_POSIBLES, NIVELES, etiquetaIntervalo, textoCobranza } from "@/lib/whatsapp-auto/cobranza";

type Estado = {
  impedimento: string | null;
  aviso: string | null;
  deudaDesde: string;
  cobranza: {
    estado: "ACTIVA" | "PAUSADA" | "TERMINADA";
    cadaDias: number;
    cadaMinutos: number | null;
    nivelInicial: number;
    escalarCada: number | null;
    terminaEn: string | null;
    maxMensajes: number | null;
    pausarAlResponder: boolean;
    enviados: number;
    ultimoEnvio: string | null;
    motivo: string | null;
    proximo: string | null;
  } | null;
  respuestas: { id: string; texto: string; recibidaEn: string; leida: boolean }[];
};

type Fin = "manual" | "fecha" | "mensajes";

const fechaCorta = (iso: string) => format(new Date(iso), "d MMM", { locale: es });
const fechaHora = (iso: string) => format(new Date(iso), "d MMM, h:mm a", { locale: es });

/**
 * Cobranza insistente por WhatsApp (solo administradores, necesita conexión):
 * mensajes firmes cada N días hasta que el deudor pague, responda o se cumpla
 * el final elegido. Las respuestas llegan aquí y como notificación.
 */
export function CobranzaPanel({
  deudorId,
  nombre,
  saldo,
  ultimoAbono,
}: {
  deudorId: string;
  nombre: string;
  saldo: number;
  ultimoAbono: string | null;
}) {
  const [estado, setEstado] = useState<Estado | null | "sin-red">(null);
  const [editando, setEditando] = useState(false);
  const { errores, mostrar } = useErrores();
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const [cadaDias, setCadaDias] = useState(3);
  const [unidad, setUnidad] = useState<"dias" | "minutos">("dias");
  const [cadaMinutos, setCadaMinutos] = useState(60);
  const [nivel, setNivel] = useState(1);
  const [escalar, setEscalar] = useState(true);
  const [escalarCada, setEscalarCada] = useState(2);
  const [fin, setFin] = useState<Fin>("manual");
  const [terminaEn, setTerminaEn] = useState("");
  const [maxMensajes, setMaxMensajes] = useState(6);
  const [pausarAlResponder, setPausarAlResponder] = useState(true);

  const url = `/api/deudores/${deudorId}/cobranza`;

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error();
      setEstado((await r.json()) as Estado);
    } catch {
      setEstado("sin-red");
    }
  }, [url]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function llamar(method: "PUT" | "PATCH", body: unknown) {
    setGuardando(true);
    setError(null);
    try {
      const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error(j?.error ?? "No se pudo guardar");
      setEstado(j as Estado);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar (¿sin señal?)");
      return false;
    } finally {
      setGuardando(false);
    }
  }

  // Al abrir el detalle, las respuestas quedan como leídas.
  const haySinLeer = estado && estado !== "sin-red" && estado.respuestas.some((r) => !r.leida);
  useEffect(() => {
    if (!haySinLeer) return;
    void fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accion: "leidas" }) });
  }, [haySinLeer, url]);

  function abrirEditor() {
    const c = estado && estado !== "sin-red" ? estado.cobranza : null;
    if (c && c.estado !== "TERMINADA") {
      setCadaDias(c.cadaDias);
      setUnidad(c.cadaMinutos ? "minutos" : "dias");
      setCadaMinutos(c.cadaMinutos ?? 60);
      setNivel(c.nivelInicial);
      setEscalar(!!c.escalarCada);
      setEscalarCada(c.escalarCada ?? 2);
      setFin(c.terminaEn ? "fecha" : c.maxMensajes ? "mensajes" : "manual");
      setTerminaEn(c.terminaEn ? c.terminaEn.slice(0, 10) : "");
      setMaxMensajes(c.maxMensajes ?? 6);
      setPausarAlResponder(c.pausarAlResponder);
    }
    setError(null);
    setEditando(true);
  }

  function erroresDeCaptura() {
    return soloErrores({
      "escalar-cada": escalar && nivel < 3 && errorEntero(escalarCada, 1, 10),
      "max-mensajes": fin === "mensajes" && errorEntero(maxMensajes, 1, 60),
      termina: fin === "fecha" && !terminaEn && "Elige la fecha",
    });
  }

  async function guardar() {
    if (mostrar(erroresDeCaptura())) return;
    const ok = await llamar("PUT", {
      cadaDias,
      cadaMinutos: unidad === "minutos" ? cadaMinutos : null,
      nivelInicial: nivel,
      escalarCada: escalar && nivel < 3 ? escalarCada : null,
      fin,
      terminaEn: fin === "fecha" ? terminaEn || null : null,
      maxMensajes: fin === "mensajes" ? maxMensajes : null,
      pausarAlResponder,
    });
    if (ok) setEditando(false);
  }

  if (estado === null) return null;
  if (estado === "sin-red") {
    return <p className="text-center text-xs text-muted-foreground">Cobranza insistente: necesita conexión.</p>;
  }

  const c = estado.cobranza;
  const enCurso = c && c.estado !== "TERMINADA";
  const ejemplo = (n: number) =>
    textoCobranza({
      nivel: n,
      nombre,
      saldo,
      ultimoAbono: ultimoAbono ? anclarFechaCliente(ultimoAbono) : null,
      deudaDesde: new Date(estado.deudaDesde),
      hoy: new Date(),
    });

  return (
    <Card className={cn(enCurso && c?.estado === "ACTIVA" && "border-amber-500/50")}>
      <CardContent className="space-y-3 p-4 text-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 font-medium">
            <MessageSquareWarning className="size-4" /> Cobranza insistente
          </p>
          {c && (
            <span
              className={cn(
                "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs",
                c.estado === "ACTIVA" && "bg-amber-500/15 text-amber-700 dark:text-amber-400",
                c.estado === "PAUSADA" && "bg-muted text-muted-foreground",
                c.estado === "TERMINADA" && "bg-muted text-muted-foreground"
              )}
            >
              {c.estado === "ACTIVA" ? "Activa" : c.estado === "PAUSADA" ? "En pausa" : "Terminada"}
            </span>
          )}
        </div>

        {c && !editando && (
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>
              {etiquetaIntervalo(c).replace(/^./, (l) => l.toUpperCase())} · {NIVELES[c.nivelInicial - 1].nombre}
              {c.escalarCada ? `, sube cada ${c.escalarCada} mensaje${c.escalarCada === 1 ? "" : "s"}` : ""}
              {c.terminaEn ? ` · hasta el ${fechaCorta(c.terminaEn)}` : c.maxMensajes ? ` · máximo ${c.maxMensajes} mensajes` : ""}
            </p>
            <p>
              Enviados: {c.enviados}
              {c.ultimoEnvio && ` · último ${fechaHora(c.ultimoEnvio)}`}
              {c.proximo && ` · siguiente ${c.cadaMinutos ? fechaHora(c.proximo) : fechaCorta(c.proximo)}`}
            </p>
            {c.motivo && <p>{c.motivo}</p>}
          </div>
        )}

        {estado.aviso && enCurso && <p className="text-xs text-amber-700 dark:text-amber-400">{estado.aviso}</p>}

        {!editando && (
          <div className="flex flex-wrap gap-2">
            {!enCurso && (
              <Button size="sm" disabled={!!estado.impedimento} onClick={abrirEditor}>
                <MessageSquareWarning className="size-4" /> {c ? "Volver a iniciar" : "Iniciar cobranza"}
              </Button>
            )}
            {enCurso && (
              <>
                {c.estado === "ACTIVA" ? (
                  <Button size="sm" variant="outline" disabled={guardando} onClick={() => void llamar("PATCH", { accion: "pausar" })}>
                    <Pause className="size-4" /> Pausar
                  </Button>
                ) : (
                  <Button size="sm" disabled={guardando} onClick={() => void llamar("PATCH", { accion: "reanudar" })}>
                    <Play className="size-4" /> Reanudar
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={guardando} onClick={abrirEditor}>
                  Ajustar
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={guardando}
                  onClick={async () => {
                    if (await confirmar("¿Detener la cobranza de este deudor?", { aceptar: "Detener", peligro: true })) {
                      void llamar("PATCH", { accion: "detener" });
                    }
                  }}
                >
                  <Square className="size-4" /> Detener
                </Button>
              </>
            )}
          </div>
        )}
        {estado.impedimento && !enCurso && <p className="text-xs text-muted-foreground">{estado.impedimento}</p>}

        {editando && (
          <div className="space-y-4 border-t pt-3">
            <div className="space-y-1.5">
              <Label>Cada cuánto</Label>
              <div className="flex gap-1.5">
                <Button type="button" size="sm" variant={unidad === "dias" ? "secondary" : "ghost"} onClick={() => setUnidad("dias")}>
                  Por días
                </Button>
                <Button type="button" size="sm" variant={unidad === "minutos" ? "secondary" : "ghost"} onClick={() => setUnidad("minutos")}>
                  Por minutos
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {unidad === "dias"
                  ? DIAS_POSIBLES.map((d) => (
                      <Button key={d} type="button" size="sm" variant={cadaDias === d ? "default" : "outline"} onClick={() => setCadaDias(d)}>
                        {d === 1 ? "Diario" : `${d} días`}
                      </Button>
                    ))
                  : MINUTOS_POSIBLES.map((m) => (
                      <Button key={m} type="button" size="sm" variant={cadaMinutos === m ? "default" : "outline"} onClick={() => setCadaMinutos(m)}>
                        {m < 60 ? `${m} min` : m === 60 ? "1 hora" : `${m / 60} horas`}
                      </Button>
                    ))}
              </div>
              {unidad === "minutos" && (
                <p className="text-xs text-muted-foreground">
                  Solo sale dentro del horario de envío de tu WhatsApp y cuenta para el tope diario. Intervalos muy cortos
                  hacen más probable que el deudor reporte el número como spam: pon un máximo de mensajes o una fecha de fin.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Intensidad</Label>
              <div className="space-y-2">
                {NIVELES.map((n) => (
                  <button
                    key={n.nivel}
                    type="button"
                    onClick={() => setNivel(n.nivel)}
                    className={cn(
                      "w-full rounded-md border p-2 text-left",
                      nivel === n.nivel ? "border-primary bg-primary/5" : "border-border"
                    )}
                  >
                    <div className="text-xs font-medium">{n.nombre}</div>
                    <div className="mt-1 whitespace-pre-line text-xs text-muted-foreground">
                      {ejemplo(n.nivel).replace(/\*/g, "")}
                    </div>
                  </button>
                ))}
              </div>
              {nivel < 3 && (
                <>
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={escalar} onChange={(e) => setEscalar(e.target.checked)} />
                    Subir de intensidad poco a poco
                  </label>
                  {escalar && (
                    <Campo id="escalar-cada" label="Cada cuántos mensajes" error={errores["escalar-cada"]} className="max-w-44">
                      <CampoCantidad id="escalar-cada" min={1} max={10} value={escalarCada} onChange={setEscalarCada} />
                    </Campo>
                  )}
                </>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Cuándo parar</Label>
              <p className="text-xs text-muted-foreground">Siempre se detiene sola cuando liquida la deuda.</p>
              {(
                [
                  ["manual", "Hasta que yo la detenga"],
                  ["fecha", "En una fecha"],
                  ["mensajes", "Después de cierto número de mensajes"],
                ] as const
              ).map(([valor, texto]) => (
                <label key={valor} className="flex items-center gap-2 text-xs">
                  <input type="radio" name="fin" checked={fin === valor} onChange={() => setFin(valor)} />
                  {texto}
                </label>
              ))}
              {fin === "fecha" && (
                <Campo id="termina" label="Último día" error={errores.termina}>
                  <FechaInput id="termina" value={terminaEn} onChange={setTerminaEn} />
                </Campo>
              )}
              {fin === "mensajes" && (
                <Campo id="max-mensajes" label="Mensajes" error={errores["max-mensajes"]} className="max-w-44">
                  <CampoCantidad id="max-mensajes" min={1} max={60} value={maxMensajes} onChange={setMaxMensajes} />
                </Campo>
              )}
            </div>

            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" checked={pausarAlResponder} onChange={(e) => setPausarAlResponder(e.target.checked)} />
              Pausar cuando el deudor responda (te llega una notificación siempre que responda)
            </label>

            <p className="text-xs text-muted-foreground">
              Salen desde tu WhatsApp automático, en su horario de envío. El primer mensaje sale hoy.
            </p>
            {error && <p className="text-xs text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button size="sm" disabled={guardando} onClick={() => void guardar()}>
                {enCurso ? "Guardar cambios" : "Iniciar cobranza"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEditando(false)}>
                Cancelar
              </Button>
            </div>
          </div>
        )}
        {!editando && error && <p className="text-xs text-destructive">{error}</p>}

        {estado.respuestas.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <p className="flex items-center gap-1.5 text-xs font-medium">
              <MessageCircleReply className="size-4" /> Respuestas
            </p>
            {estado.respuestas.map((r) => (
              <div key={r.id} className={cn("rounded-md bg-muted/50 p-2 text-xs", !r.leida && "ring-1 ring-primary")}>
                <div className="whitespace-pre-line">{r.texto}</div>
                <div className="mt-1 text-[11px] text-muted-foreground">{fechaHora(r.recibidaEn)}</div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
