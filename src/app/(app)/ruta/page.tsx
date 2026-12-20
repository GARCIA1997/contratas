"use client";

import { useEffect, useState, useRef } from "react";
import { coincideBusqueda } from "@/lib/texto";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { Phone, MessageCircle, MapPin, Check, CalendarPlus, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popup } from "@/components/ui/popup";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { CitaCard } from "@/components/citas/cita-card";
import { AbonarModal } from "@/components/clientes/abonar-modal";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import {
  getRutaDelDia,
  getConfiguracion,
  getCitasPendientes,
} from "@/lib/offline/repo";
import { enqueue, espacioEnCola } from "@/lib/offline/queue";
import { db } from "@/lib/offline/db";
import { LimiteOfflineError } from "@/lib/offline/modo-local";
import { linkWhatsApp } from "@/lib/whatsapp";
import { useReciboAutomatico } from "@/lib/whatsapp-auto/use-recibo-automatico";
import { AvisoReciboAutomatico } from "@/components/whatsapp/aviso-recibo-automatico";
import { SeguimientoRecibo } from "@/components/whatsapp/seguimiento-recibo";
import { ElegirPersonas } from "@/components/beneficiarios/elegir-personas";
import { agruparPorPersona, hayBeneficiarios, TITULAR } from "@/lib/cobro-por-persona";
import { useFuncion } from "@/lib/offline/use-funcion";
import {
  mensajeCobro,
  mensajeRecordatorio,
  type CobroContrata,
} from "@/lib/mensajes-whatsapp";
import { formatMoneda } from "@/lib/utils";
import { CONFIG_DEFAULTS } from "@/lib/config";
import {
  agruparCitasPorSemana,
  type FiltroPeriodicidad,
} from "@/lib/citas";
import type { ParadaRuta } from "@/lib/services/ruta";
import { rutas } from "@/lib/rutas";
import { avisar } from "@/lib/dialogo";

/** Para el mensaje de "no hay entregas X pendientes". */
const ETIQUETA_FILTRO: Record<FiltroPeriodicidad, string> = {
  TODAS: "",
  SEMANAL: "semanales",
  QUINCENAL: "quincenales",
  MENSUAL: "mensuales",
  SIN_DEFINIR: "sin periodicidad",
};

function recordatorioDeParada(nombreApp: string, r: ParadaRuta) {
  return mensajeRecordatorio({
    nombreApp,
    clienteNombre: r.nombre,
    total: r.total,
    diasAtrasoMax: r.diasAtrasoMax,
    cuotas: r.cuotas.map((c) => ({
      numeroCuota: c.numeroCuota,
      numCuotas: c.numCuotas,
      pendiente: c.pendiente,
      diasAtraso: c.diasAtraso,
      beneficiario: c.beneficiarioNombre ?? null,
    })),
  });
}

/**
 * En Ruta se cobran cuotas sueltas de varias contratas a la vez, y la parada
 * no sabe a qué contrata pertenece cada una más allá de su id — así que cada
 * contrata se manda como su propio grupo, sin capital ni saldo restante
 * (esos datos no viajan en `ParadaRuta`). El mensaje los omite solo.
 */
function reciboDeParada(nombreApp: string, r: ParadaRuta) {
  const porContrata = new Map<string, CobroContrata>();
  for (const c of r.cuotas) {
    const grupo = porContrata.get(c.contrataId);
    if (grupo) {
      grupo.cuotas.push({ numeroCuota: c.numeroCuota, monto: c.pendiente });
      grupo.subtotal = Math.round((grupo.subtotal + c.pendiente) * 100) / 100;
    } else {
      porContrata.set(c.contrataId, {
        ...(c.beneficiarioNombre ? { beneficiario: c.beneficiarioNombre } : {}),
        numCuotas: c.numCuotas,
        cuotas: [{ numeroCuota: c.numeroCuota, monto: c.pendiente }],
        subtotal: c.pendiente,
      });
    }
  }
  return mensajeCobro({
    nombreApp,
    clienteNombre: r.nombre,
    total: r.total,
    contratas: Array.from(porContrata.values()),
  });
}

function Parada({
  parada,
  nombreApp,
  cobrando,
  onSolicitarCobro,
  ownerId,
}: {
  parada: ParadaRuta;
  nombreApp: string;
  cobrando: boolean;
  onSolicitarCobro: (parada: ParadaRuta) => void;
  ownerId: string | null;
}) {
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link
              href={rutas.cliente(parada.clienteId)}
              className="truncate text-sm font-semibold hover:underline"
            >
              {parada.nombre}
            </Link>
            {parada.direccion && (
              <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                <MapPin className="size-3 shrink-0" />
                {parada.direccion}
              </p>
            )}
          </div>
          <Badge
            variant={parada.diasAtrasoMax > 0 ? "vencido" : "pendiente"}
            className="shrink-0"
          >
            {parada.diasAtrasoMax > 0
              ? `${parada.diasAtrasoMax}d atraso`
              : parada.diasAtrasoMax < 0
                ? `En ${-parada.diasAtrasoMax}d`
                : "Hoy"}
          </Badge>
        </div>

        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">
            {parada.cuotas.length}{" "}
            {parada.cuotas.length === 1 ? "cuota" : "cuotas"}
          </p>
          <p className="text-lg font-bold text-primary">
            {formatMoneda(parada.total)}
          </p>
        </div>

        {/* Dos renglones de dos: arriba contactar (llamar / WhatsApp),
            abajo registrar dinero (abonar / cobrado). Separa lo que solo
            comunica de lo que mueve saldo — "Cobrado" queda lejos de
            "Llamar", que era el toque accidental fácil en la calle. */}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="sm" disabled={!parada.telefono} asChild>
            <a href={parada.telefono ? `tel:${parada.telefono}` : undefined}>
              <Phone className="size-4" /> Llamar
            </a>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a
              href={linkWhatsApp(
                parada.telefono,
                recordatorioDeParada(nombreApp, parada)
              )}
              target="_blank"
              rel="noopener noreferrer"
            >
              <MessageCircle className="size-4" /> WhatsApp
            </a>
          </Button>

          {ownerId ? (
            <AbonarModal
              clienteId={parada.clienteId}
              ownerId={ownerId}
              nombreApp={nombreApp}
              clienteNombre={parada.nombre}
              telefono={parada.telefono}
              size="sm"
              origen="ruta"
            />
          ) : (
            // Sin ownerId todavía (claims cargando) se deja la celda vacía
            // para que "Cobrado" no se recorra a la columna izquierda.
            <div />
          )}
          <Button
            size="sm"
            disabled={cobrando}
            onClick={() => onSolicitarCobro(parada)}
          >
            <Check className="size-4" /> Cobrado
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Lo que le falta HOY a una cuota según la copia del teléfono (null = no se encontró). */
async function pendienteActual(contrataId: string, numeroCuota: number): Promise<number | null> {
  if (!db) return null;
  const [contrata, pagos] = await Promise.all([
    db.contratas.get(contrataId),
    db.pagos.where("contrataId").equals(contrataId).toArray(),
  ]);
  const pago = pagos.find((p) => p.numeroCuota === numeroCuota);
  if (!contrata || !pago) return null;
  if (pago.pagado) return 0;
  return Math.round((contrata.abono - pago.montoAbonado) * 100) / 100;
}

export default function RutaDelDiaPage() {
  const claims = useAuthClaims();
  const router = useRouter();
  const ownerId = claims.ready ? claims.ownerId : null;

  const paradas = useLiveQuery(
    () => (ownerId ? getRutaDelDia(ownerId) : undefined),
    [ownerId]
  );
  const [vista, setVista] = useState<"COBRAR" | "ENTREGAR">("COBRAR");
  const [busqueda, setBusqueda] = useState("");
  const [filtroEntrega, setFiltroEntrega] = useState<FiltroPeriodicidad>("TODAS");
  const citas = useLiveQuery(
    () => (ownerId ? getCitasPendientes(ownerId) : undefined),
    [ownerId]
  );
  const config = useLiveQuery(
    () => (ownerId ? getConfiguracion(ownerId) : undefined),
    [ownerId]
  );
  const nombreApp = config?.nombreApp ?? CONFIG_DEFAULTS.nombreApp;

  // Modal de confirmación de cobro — vive UNA sola vez aquí, no por
  // tarjeta. Dos motivos:
  // 1. `Card` usa `.glass-card` (`backdrop-filter`), que en CSS crea un
  //    nuevo "containing block" para hijos `position: fixed` — un Popup
  //    anidado dentro de una Card quedaba atrapado dentro de su caja en vez
  //    de cubrir la pantalla, y el botón "Cancelar" se lo comía la
  //    siguiente tarjeta. Al vivir aquí, fuera de cualquier Card, el fixed
  //    se posiciona contra el viewport como debe ser.
  // 2. Un solo estado (en vez de uno por Parada) garantiza que solo pueda
  //    haber un modal de cobro abierto a la vez — antes se podían abrir
  //    varios si se tocaba "Cobrado" en más de una tarjeta seguido.
  const [confirmando, setConfirmando] = useState<ParadaRuta | null>(null);
  // Función "beneficiarios": de quién se cobra (todos marcados = pago completo).
  const conBeneficiarios = useFuncion("beneficiarios");
  const [personasSel, setPersonasSel] = useState<string[]>([]);
  const personasParada =
    confirmando && conBeneficiarios && hayBeneficiarios(confirmando.cuotas)
      ? agruparPorPersona(confirmando.cuotas, confirmando.nombre, (q) => q.pendiente)
      : null;
  // Lo que de verdad se cobra: la parada completa o solo las personas marcadas.
  const aCobrar: ParadaRuta | null =
    confirmando && personasParada
      ? (() => {
          const cuotas = confirmando.cuotas.filter((q) => personasSel.includes(q.beneficiarioId ?? TITULAR));
          return { ...confirmando, cuotas, total: Math.round(cuotas.reduce((s, q) => s + q.pendiente, 0) * 100) / 100 };
        })()
      : confirmando;
  const cobraTodo = !personasParada || personasSel.length === personasParada.length;
  function solicitarCobro(parada: ParadaRuta) {
    setPersonasSel(
      agruparPorPersona(parada.cuotas, parada.nombre, (q) => q.pendiente).map((p) => p.clave)
    );
    setConfirmando(parada);
  }
  const reciboAutomatico = useReciboAutomatico(ownerId);
  // Último cobro hecho con recibo automático: se sigue su envío en un aviso
  // flotante (el popup ya se cerró).
  const [seguimiento, setSeguimiento] = useState<{ parada: ParadaRuta; claves: string[] } | null>(null);
  const [cobrandoId, setCobrandoId] = useState<string | null>(null);
  // Candado síncrono: dos toques a "Cobrado" antes del siguiente render
  // encolaban las cuotas dos veces.
  const cobrando = useRef(false);

  async function marcarCobrado(parada: ParadaRuta) {
    if (cobrando.current) return;
    cobrando.current = true;
    setConfirmando(null);
    setCobrandoId(parada.clienteId);
    try {
      // Todas las cuotas del cliente o ninguna: si el límite de movimientos
      // sin sincronizar cortara a la mitad, quedaría medio cobrado.
      if ((await espacioEnCola(ownerId as string)) < parada.cuotas.length) {
        void avisar(new LimiteOfflineError().message);
        return;
      }
      const claves: string[] = [];
      for (const cuota of parada.cuotas) {
        // Se vuelve a leer la cuota del teléfono justo antes de cobrar: si la
        // lista estaba desfasada y la cuota ya se pagó (o se abonó parte), no
        // se cobra otra vez ni se manda de más.
        const pendiente = await pendienteActual(cuota.contrataId, cuota.numeroCuota);
        if (pendiente === null || pendiente <= 0) continue;
        const clave = await enqueue(ownerId as string, "contrata.pago.abonar", {
          contrataId: cuota.contrataId,
          numeroCuota: cuota.numeroCuota,
          monto: Math.min(cuota.pendiente, pendiente),
          origen: "ruta:cobrado",
        });
        if (clave) claves.push(clave);
      }
      if (reciboAutomatico && parada.telefono) setSeguimiento({ parada, claves });
    } finally {
      cobrando.current = false;
      setCobrandoId(null);
    }
  }

  // Esta es literalmente la pantalla de "voy a salir a cobrar y puedo
  // perder la señal" — a diferencia de los prefetch puntuales de otras
  // pantallas (que solo cubren lo que ya visitaste), aquí se precarga de
  // una vez TODA la ruta del día, incluyendo clientes que nunca abriste,
  // para no quedar pegado en pantalla negra al tocarlos sin conexión.
  useEffect(() => {
    if (!paradas) return;
    for (const p of paradas) {
      router.prefetch(rutas.cliente(p.clienteId));
    }
  }, [paradas, router]);

  // Solo filtra "Cobrar" — Entregar tiene su propio segmentado por
  // periodicidad y mezclar los dos controles en una sola pantalla confunde
  // más de lo que ayuda. El total de arriba (paradas pendientes / dinero
  // del día) también refleja el filtro: si buscas a alguien, quieres ver
  // SU total, no el de toda la ruta.
  const paradasFiltradas = (paradas ?? []).filter((p) => coincideBusqueda(p.nombre, busqueda));
  const totalDia = paradasFiltradas.reduce((s, p) => s + p.total, 0);
  // Las secciones por semana de la pestaña "Entregar". Se calcula siempre
  // (es barato y puro) para no meter un hook condicional.
  const semanas = agruparCitasPorSemana(citas ?? [], filtroEntrega);
  // Cuántas quedan sin periodicidad — para explicar un filtro vacío en vez
  // de dejarlo mudo (ver el mensaje de la lista vacía).
  const sinPeriodicidad = agruparCitasPorSemana(
    citas ?? [],
    "SIN_DEFINIR"
  ).reduce((n, s) => n + s.citas.length, 0);

  return (
    <div className="space-y-4">
      {/* Sin saludo: Ruta es la pantalla que se usa de pie en la calle y
          cada renglón de arriba empuja las paradas fuera de la vista. El
          saludo ya está en Inicio, que es donde tiene sentido. */}
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight">
          {vista === "COBRAR" ? "Ruta de cobro de hoy" : "Contratas por entregar"}
        </h1>
        <Button variant="outline" size="sm" asChild>
          <Link href="/citas/nueva">
            <CalendarPlus className="size-4" /> Agendar
          </Link>
        </Button>
      </div>

      <SegmentedControl
        value={vista}
        onChange={setVista}
        options={[
          { value: "COBRAR", label: "Cobrar" },
          { value: "ENTREGAR", label: "Entregar" },
        ]}
      />

      {vista === "COBRAR" ? (
        <>
          {paradas && paradas.length > 0 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar cliente en la ruta de hoy…"
                className="pl-9 pr-9"
              />
              {busqueda && (
                <button
                  type="button"
                  onClick={() => setBusqueda("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-4" />
                  <span className="sr-only">Limpiar búsqueda</span>
                </button>
              )}
            </div>
          )}

          {paradasFiltradas.length > 0 && (
            <Card>
              <CardContent className="flex items-center justify-between p-4">
                <div>
                  <p className="text-xs text-muted-foreground">
                    {paradasFiltradas.length}{" "}
                    {paradasFiltradas.length === 1 ? "parada" : "paradas"}{" "}
                    {busqueda ? "encontradas" : "pendientes"}
                  </p>
                  <p className="text-lg font-bold">{formatMoneda(totalDia)}</p>
                </div>
              </CardContent>
            </Card>
          )}

          <div className="space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0 lg:grid-cols-3">
            {paradasFiltradas.map((p) => (
              <Parada
                key={p.clienteId}
                parada={p}
                nombreApp={nombreApp}
                cobrando={cobrandoId === p.clienteId}
                onSolicitarCobro={solicitarCobro}
                ownerId={ownerId}
              />
            ))}
          </div>

          {paradas && paradas.length === 0 && (
            <p className="py-10 text-center text-xs text-muted-foreground">
              No hay cobros pendientes para hoy.
            </p>
          )}

          {paradas && paradas.length > 0 && paradasFiltradas.length === 0 && (
            <p className="py-10 text-center text-xs text-muted-foreground">
              Nadie en la ruta de hoy coincide con «{busqueda}».
            </p>
          )}
        </>
      ) : (
        <>
          <SegmentedControl
            value={filtroEntrega}
            onChange={setFiltroEntrega}
            options={[
              { value: "TODAS", label: "Todas" },
              { value: "SEMANAL", label: "Semanal" },
              { value: "QUINCENAL", label: "Quincenal" },
              { value: "MENSUAL", label: "Mensual" },
            ]}
          />

          {semanas.length > 0 ? (
            <div className="space-y-5">
              {semanas.map((s) => (
                <section key={s.clave} className="space-y-3">
                  {/* Encabezado de sección: pegajoso para que al recorrer
                      una semana larga siga a la vista de qué semana y de
                      cuánto dinero se está hablando. */}
                  {/* El offset se pega justo debajo del AppHeader, que es
                      `sticky top-0` con 0.75rem de padding + 3.5rem de alto
                      (más el safe-area del notch). Con `top-2` el
                      encabezado de sección se metía DEBAJO de la barra y no
                      se veía. z-10 < z-40 del header, para que sea la barra
                      la que quede encima. */}
                  <div className="sticky top-[calc(env(safe-area-inset-top)+4.75rem)] z-10 flex items-center justify-between gap-2 rounded-full border border-border/60 bg-background/80 px-3 py-1.5 backdrop-blur">
                    {/* Sin `capitalize`: pondría mayúscula a cada palabra
                        ("31 Ago – 6 Sep · 8 Entregas") y en español los
                        meses van en minúscula. */}
                    <p className="text-xs font-semibold">
                      {s.titulo}
                      <span className="ml-1.5 font-normal text-muted-foreground">
                        · {s.citas.length}{" "}
                        {s.citas.length === 1 ? "entrega" : "entregas"}
                      </span>
                    </p>
                    <p className="shrink-0 text-sm font-bold text-primary">
                      {formatMoneda(s.total)}
                    </p>
                  </div>
                  <div className="space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0 lg:grid-cols-3">
                    {s.citas.map((c) => (
                      <CitaCard key={c.id} cita={c} ownerId={ownerId as string} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : citas && citas.length > 0 ? (
            <div className="space-y-1 py-10 text-center">
              <p className="text-xs text-muted-foreground">
                No hay entregas {ETIQUETA_FILTRO[filtroEntrega]} pendientes.
              </p>
              {/* Las citas agendadas antes de que existiera el campo de
                  periodicidad no salen en ningún filtro, solo en "Todas".
                  Sin este aviso, el filtro vacío parece un error de la app
                  en vez de un dato que falta capturar. */}
              {sinPeriodicidad > 0 && (
                <p className="text-xs text-muted-foreground">
                  Tienes{" "}
                  <span className="font-semibold text-foreground">
                    {sinPeriodicidad}
                  </span>{" "}
                  {sinPeriodicidad === 1 ? "entrega" : "entregas"} sin
                  clasificar; {sinPeriodicidad === 1 ? "aparece" : "aparecen"}{" "}
                  en «Todas». Al reagendarlas puedes indicar cada cuánto
                  pagarán.
                </p>
              )}
            </div>
          ) : (
            <p className="py-10 text-center text-xs text-muted-foreground">
              Sin citas agendadas.
            </p>
          )}
        </>
      )}

      {seguimiento && (
        <div className="fixed inset-x-3 bottom-24 z-40 mx-auto max-w-md space-y-2 rounded-2xl border bg-background/95 p-3 shadow-lg backdrop-blur">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm">
              <span className="font-semibold text-pagado">Cobro registrado</span> · {seguimiento.parada.nombre}
            </p>
            <Button variant="ghost" size="sm" onClick={() => setSeguimiento(null)}>
              Cerrar
            </Button>
          </div>
          <SeguimientoRecibo
            ownerId={ownerId}
            telefono={seguimiento.parada.telefono}
            claves={seguimiento.claves}
            onOcultar={() => setSeguimiento(null)}
            botonManual={
              <Button className="w-full" size="sm" asChild>
                <a
                  href={linkWhatsApp(seguimiento.parada.telefono, reciboDeParada(nombreApp, seguimiento.parada))}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <MessageCircle className="size-4" /> Enviar recibo manualmente
                </a>
              </Button>
            }
          />
        </div>
      )}

      {confirmando && aCobrar && (
        <Popup open onClose={() => setConfirmando(null)} className={personasParada ? "max-w-sm" : undefined}>
          <p className="text-sm font-semibold">{confirmando.nombre}</p>
          <p className="text-xs text-muted-foreground">
            {personasParada ? "¿De quién cobras?" : "Confirmar cobro"}
          </p>
          {personasParada && (
            <div className="pt-2">
              <ElegirPersonas
                personas={personasParada}
                seleccion={personasSel}
                onChange={setPersonasSel}
                detalle={(p) =>
                  p.items.length === 1
                    ? `Cuota ${p.items[0].numeroCuota} de ${p.items[0].numCuotas}`
                    : `${p.items.length} cuotas`
                }
              />
            </div>
          )}
          <p className="py-2 text-3xl font-bold text-pagado">
            {formatMoneda(aCobrar.total)}
          </p>
          <div className="flex flex-col gap-2 pt-2">
            {/* El envío se dispara desde el propio click del <a> (navegación
                nativa del navegador, siempre confiable) mientras el cobro
                corre en paralelo por el onClick — esperar a que el cobro
                termine antes de abrir WhatsApp arriesgaría que el navegador
                bloquee la apertura por no venir de un click síncrono. */}
            {reciboAutomatico && confirmando.telefono ? (
              <>
                <Button disabled={aCobrar.cuotas.length === 0} onClick={() => marcarCobrado(aCobrar)}>
                  {personasParada ? (cobraTodo ? "Cobrar todo" : "Cobrar seleccionados") : "Cobrar"}
                </Button>
                <AvisoReciboAutomatico />
              </>
            ) : (
              <>
                {aCobrar.cuotas.length === 0 ? (
                  // Un <a> no se deshabilita: sin nada marcado ni siquiera se dibuja
                  // (abriría WhatsApp con un recibo de $0).
                  <Button disabled>
                    <MessageCircle className="size-4" /> Cobrar y enviar recibo
                  </Button>
                ) : (
                  <Button asChild onClick={() => marcarCobrado(aCobrar)}>
                    <a
                      href={linkWhatsApp(
                        confirmando.telefono,
                        reciboDeParada(nombreApp, aCobrar)
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <MessageCircle className="size-4" />
                      {personasParada && !cobraTodo ? "Cobrar seleccionados y enviar recibo" : "Cobrar y enviar recibo"}
                    </a>
                  </Button>
                )}
                <Button variant="outline" disabled={aCobrar.cuotas.length === 0} onClick={() => marcarCobrado(aCobrar)}>
                  {personasParada ? (cobraTodo ? "Solo cobrar todo" : "Solo cobrar seleccionados") : "Solo cobrar"}
                </Button>
              </>
            )}
            <Button variant="ghost" onClick={() => setConfirmando(null)}>
              Cancelar
            </Button>
          </div>
        </Popup>
      )}
    </div>
  );
}
