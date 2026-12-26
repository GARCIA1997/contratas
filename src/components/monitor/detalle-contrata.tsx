"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { dinero, fechaHora } from "./formato";
import { etiquetaOrigenCliente } from "./origen";
import type { DetalleContrataMonitor } from "@/lib/monitor/contrata-detalle";

const dia = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { timeZone: "UTC", day: "2-digit", month: "short" });

/** Botón "Detalle" de Calidad: contrata, cuotas, movimientos y corrección de cuotas. */
export function DetalleContrata({ id }: { id: string }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [montado, setMontado] = useState(false);
  const [datos, setDatos] = useState<DetalleContrataMonitor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [corrigio, setCorrigio] = useState(false);

  useEffect(() => setMontado(true), []);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const r = await fetch(`/api/monitor/contrata?id=${encodeURIComponent(id)}`, { cache: "no-store" });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error((j as { error?: string } | null)?.error ?? "No se pudo cargar");
      setDatos(j as DetalleContrataMonitor);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    if (!abierto) return;
    setDatos(null);
    void cargar();
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && cerrar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto, cargar]);

  function cerrar() {
    setAbierto(false);
    // La lista de Calidad se recalcula solo si algo cambió.
    if (corrigio) {
      setCorrigio(false);
      router.refresh();
    }
  }

  const contenedor = montado ? document.getElementById("monitor") : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="flex items-center gap-1 rounded-lg bg-primary/15 px-2 py-1 font-label-sm text-label-sm text-primary transition-colors hover:bg-primary/25"
      >
        <span className="material-symbols-outlined text-[15px]">receipt_long</span>
        Detalle
      </button>
      {abierto && contenedor &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-space-sm sm:p-4"
            onClick={(e) => e.target === e.currentTarget && cerrar()}
            role="dialog"
            aria-modal="true"
            aria-label="Detalle de contrata"
          >
            <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-surface-container-low p-space-md shadow-2xl sm:p-space-lg">
              <div className="mb-space-md flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-headline-sm text-on-surface">{datos ? datos.contrata.cliente.nombre : "Detalle de contrata"}</h2>
                  {datos && (
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                      {datos.contrata.espacio} · {datos.contrata.tipo.toLowerCase()} · {dinero(datos.contrata.monto)} en{" "}
                      {datos.contrata.numCuotas} cuotas de {dinero(datos.contrata.abono)}
                      {datos.contrata.beneficiario ? ` · para ${datos.contrata.beneficiario}` : ""} · creada {fechaHora(datos.contrata.creadoEn)}
                    </p>
                  )}
                </div>
                <button type="button" onClick={cerrar} aria-label="Cerrar" className="text-on-surface-variant hover:text-on-surface">
                  <span className="material-symbols-outlined">close</span>
                </button>
              </div>

              {error && <p className="font-body-sm text-error">{error}</p>}
              {!datos && !error && <p className="font-body-sm text-on-surface-variant">Cargando…</p>}
              {datos && (
                <>
                  <Resumen datos={datos} />
                  <h3 className="mb-1 mt-space-md font-label-md text-label-md uppercase tracking-wider text-outline">Cuotas</h3>
                  <table className="tabla-apilada w-full table-fixed text-left font-body-sm text-body-sm">
                    <thead>
                      <tr className="bg-surface-container-lowest font-label-xs text-label-xs uppercase tracking-wider text-outline">
                        <th className="w-8 rounded-l px-2 py-2">#</th>
                        <th className="w-40 px-2 py-2">Fecha</th>
                        <th className="w-28 px-2 py-2">Estado</th>
                        <th className="w-24 px-2 py-2 text-right">Abonado</th>
                        <th className="rounded-r px-2 py-2">Corregir a</th>
                      </tr>
                    </thead>
                    <tbody>
                      {datos.pagos.map((p) => (
                        <FilaCuota
                          key={`${p.id}-${p.montoAbonado}`}
                          pago={p}
                          abono={datos.contrata.abono}
                          bloqueada={datos.contrata.convertidaADeuda}
                          onCorregido={() => {
                            setCorrigio(true);
                            void cargar();
                          }}
                        />
                      ))}
                    </tbody>
                  </table>
                  {datos.contrata.convertidaADeuda && (
                    <p className="mt-2 font-body-sm text-body-sm text-tertiary">Esta contrata ya pasó a deuda: las cuotas se corrigen desde Deudores en la app.</p>
                  )}

                  <h3 className="mb-1 mt-space-md font-label-md text-label-md uppercase tracking-wider text-outline">Movimientos</h3>
                  <Movimientos datos={datos} />

                  {datos.correcciones.length > 0 && (
                    <>
                      <h3 className="mb-1 mt-space-md font-label-md text-label-md uppercase tracking-wider text-outline">Correcciones desde el monitor</h3>
                      <ul className="flex flex-col gap-1 font-body-sm text-body-sm">
                        {datos.correcciones.map((c) => (
                          <li key={c.id} className="text-on-surface-variant">
                            <span className="font-code-sm text-code-sm">{fechaHora(c.creadoEn)}</span> · {c.actor ?? "Monitor"} · cuota {c.detalle?.cuota}:{" "}
                            {dinero(c.detalle?.antes ?? 0)} → {dinero(c.detalle?.despues ?? 0)}
                            {c.detalle?.motivo ? ` · “${c.detalle.motivo}”` : ""}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}

              <div className="mt-space-md flex justify-end">
                <button
                  type="button"
                  onClick={cerrar}
                  className="rounded-lg bg-surface-container px-3 py-1 font-label-sm text-label-sm text-on-surface hover:bg-surface-container-high"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>,
          contenedor
        )}
    </>
  );
}

function Resumen({ datos }: { datos: DetalleContrataMonitor }) {
  const { abono } = datos.contrata;
  const abonado = datos.pagos.reduce((t, p) => t + p.montoAbonado, 0);
  const excedente = datos.pagos.reduce((t, p) => t + Math.max(0, p.montoAbonado - abono), 0);
  const pagadas = datos.pagos.filter((p) => p.pagado).length;
  const caja = "rounded-lg bg-surface-container px-3 py-2";
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div className={caja}>
        <div className="font-label-xs text-label-xs uppercase text-outline">Abonado</div>
        <div className="font-title-md text-title-md text-on-surface">{dinero(abonado)}</div>
      </div>
      <div className={caja}>
        <div className="font-label-xs text-label-xs uppercase text-outline">Cuotas pagadas</div>
        <div className="font-title-md text-title-md text-on-surface">
          {pagadas} / {datos.pagos.length}
        </div>
      </div>
      <div className={caja}>
        <div className="font-label-xs text-label-xs uppercase text-outline">Saldo real</div>
        <div className="font-title-md text-title-md text-on-surface">
          {dinero(datos.pagos.filter((p) => !p.pagado).reduce((t, p) => t + Math.max(0, abono - p.montoAbonado), 0))}
        </div>
      </div>
      <div className={caja}>
        <div className="font-label-xs text-label-xs uppercase text-outline">De más en cuotas</div>
        <div className={`font-title-md text-title-md ${excedente > 0.01 ? "text-error" : "text-on-surface"}`}>{dinero(excedente)}</div>
      </div>
    </div>
  );
}

type Pago = DetalleContrataMonitor["pagos"][number];

function FilaCuota({ pago, abono, bloqueada, onCorregido }: { pago: Pago; abono: number; bloqueada: boolean; onCorregido: () => void }) {
  const [valor, setValor] = useState(String(pago.montoAbonado));
  const [motivo, setMotivo] = useState("");
  const [estado, setEstado] = useState<"listo" | "enviando" | { error: string }>("listo");
  const enCurso = useRef(false);
  const exceso = pago.montoAbonado > abono + 0.01;
  const nuevo = Number(valor);
  const tocado = valor !== String(pago.montoAbonado);
  // Solo se marca inválido lo que se escribió: el monto actual inflado es justo lo que se viene a corregir.
  const valido = !tocado || (valor.trim() !== "" && Number.isFinite(nuevo) && nuevo >= 0 && nuevo <= abono + 0.01);
  const cambia = tocado && valido && Math.abs(nuevo - pago.montoAbonado) > 0.001;

  async function guardar() {
    if (enCurso.current || !cambia) return;
    enCurso.current = true;
    setEstado("enviando");
    try {
      const r = await fetch("/api/monitor/contrata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "corregir_cuota", pagoId: pago.id, montoAbonado: nuevo, motivo: motivo.trim() || null }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error((j as { error?: string } | null)?.error ?? "No se pudo guardar");
      setEstado("listo");
      onCorregido();
    } catch (e) {
      setEstado({ error: (e as Error).message });
    } finally {
      enCurso.current = false;
    }
  }

  return (
    <tr className={exceso ? "bg-error-container/20" : pago.destacada ? "bg-tertiary-container/20" : ""}>
      <td data-etiqueta="Cuota" className="px-2 py-1.5 text-on-surface-variant">{pago.numeroCuota}</td>
      <td data-etiqueta="Fecha" className="px-2 py-1.5 text-on-surface-variant">
        {dia(pago.fechaProgramada)}
        {pago.fechaPago && <span className="block font-label-xs text-label-xs text-outline">pagó {fechaHora(pago.fechaPago)}</span>}
      </td>
      <td data-etiqueta="Estado" className="px-2 py-1.5">
        {exceso ? (
          <span className="text-error">De más ({(pago.montoAbonado / abono).toFixed(1)}×)</span>
        ) : pago.pagado ? (
          <span className="text-secondary">Pagada</span>
        ) : pago.montoAbonado > 0 ? (
          <span className="text-tertiary">Parcial</span>
        ) : (
          <span className="text-on-surface-variant">Pendiente</span>
        )}
      </td>
      <td data-etiqueta="Abonado" className={`px-2 py-1.5 text-right font-code-sm text-code-sm ${exceso ? "text-error" : "text-on-surface"}`}>{dinero(pago.montoAbonado)}</td>
      <td data-etiqueta="Corregir a" className="px-2 py-1">
        {bloqueada ? (
          <span className="text-outline">—</span>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={abono}
              step="0.01"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              aria-label={`Abonado correcto de la cuota ${pago.numeroCuota}`}
              className={`w-24 rounded-md bg-surface-container-lowest px-2 py-1 font-code-sm text-code-sm text-on-surface outline-none ring-1 ${
                valido ? "ring-outline-variant focus:ring-primary" : "ring-error"
              }`}
            />
            {exceso && (
              <button
                type="button"
                onClick={() => setValor(String(abono))}
                className="rounded-md bg-surface-container px-1.5 py-1 font-label-xs text-label-xs text-on-surface-variant hover:bg-surface-container-high"
                title="Dejarla pagada con el abono exacto"
              >
                = {dinero(abono)}
              </button>
            )}
            {cambia && (
              <>
                <input
                  type="text"
                  value={motivo}
                  maxLength={300}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Motivo (opcional)"
                  className="w-40 rounded-md bg-surface-container-lowest px-2 py-1 font-body-sm text-body-sm text-on-surface outline-none ring-1 ring-outline-variant focus:ring-primary"
                />
                <button
                  type="button"
                  disabled={estado === "enviando"}
                  onClick={guardar}
                  className="rounded-md bg-primary px-2 py-1 font-label-sm text-label-sm text-on-primary disabled:opacity-50"
                >
                  {estado === "enviando" ? "…" : "Guardar"}
                </button>
              </>
            )}
            {!valido && <span className="font-label-xs text-label-xs text-error">Entre $0 y {dinero(abono)}</span>}
            {typeof estado === "object" && <span className="font-label-xs text-label-xs text-error">{estado.error}</span>}
          </div>
        )}
      </td>
    </tr>
  );
}

function Movimientos({ datos }: { datos: DetalleContrataMonitor }) {
  if (datos.operaciones.length === 0) {
    return <p className="font-body-sm text-body-sm text-on-surface-variant">Sin movimientos registrados.</p>;
  }
  // Mismo minuto + misma cuota + mismo monto = probable toque repetido.
  const firmas = new Map<string, number>();
  for (const o of datos.operaciones) {
    const f = `${o.creadoEn.slice(0, 16)}|${o.titulo}|${o.cuota}|${o.monto}`;
    firmas.set(f, (firmas.get(f) ?? 0) + 1);
  }
  return (
    <table className="tabla-apilada w-full text-left font-body-sm text-body-sm">
      <thead>
        <tr className="bg-surface-container-lowest font-label-xs text-label-xs uppercase tracking-wider text-outline">
          <th className="rounded-l px-2 py-2">Fecha</th>
          <th className="px-2 py-2">Movimiento</th>
          <th className="px-2 py-2">Desde</th>
          <th className="px-2 py-2 text-right">Monto</th>
          <th className="rounded-r px-2 py-2">Cuotas después</th>
        </tr>
      </thead>
      <tbody>
        {datos.operaciones.map((o) => {
          const repetido = (firmas.get(`${o.creadoEn.slice(0, 16)}|${o.titulo}|${o.cuota}|${o.monto}`) ?? 0) > 1;
          return (
            <tr key={o.id} className={repetido ? "bg-error-container/20" : ""}>
              <td data-etiqueta="Fecha" className="whitespace-nowrap px-2 py-1.5 font-code-sm text-code-sm text-on-surface-variant">{fechaHora(o.creadoEn)}</td>
              <td data-etiqueta="Movimiento" className="px-2 py-1.5 text-on-surface">
                {o.titulo}
                {o.cuota ? ` · cuota ${o.cuota}` : ""}
                {repetido && <span className="ml-1 text-error">(repetido)</span>}
                {!o.completada && <span className="ml-1 text-tertiary">(no terminó)</span>}
              </td>
              <td data-etiqueta="Desde" className="px-2 py-1.5 text-on-surface-variant">{etiquetaOrigenCliente(o.origen) ?? <span className="text-outline">app anterior</span>}</td>
              <td data-etiqueta="Monto" className="px-2 py-1.5 text-right font-code-sm text-code-sm text-on-surface">{o.monto !== null ? dinero(o.monto) : "—"}</td>
              <td data-etiqueta="Cuotas después" className="px-2 py-1.5 font-code-sm text-code-sm text-on-surface-variant">
                {o.despues
                  ? Object.entries(o.despues)
                      .filter(([, m]) => m > 0)
                      .map(([n, m]) => `${n}:${m}`)
                      .join(" ")
                  : "—"}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
