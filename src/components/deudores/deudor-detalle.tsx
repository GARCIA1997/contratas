"use client";

import { modoLocalActivo } from "@/lib/offline/modo-local";
import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { BellRing, FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { getConfiguracion } from "@/lib/offline/repo";
import { linkWhatsApp } from "@/lib/whatsapp";
import { mensajeRecordatorioAbono } from "@/lib/mensajes-whatsapp";
import { FilaRegistro } from "@/components/fila-registro";
import { CLASE_BOTON_BARRA } from "@/components/nav-bar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FechaInput } from "@/components/ui/fecha-input";
import { Label } from "@/components/ui/label";
import { cn, formatMoneda } from "@/lib/utils";
import { enqueue } from "@/lib/offline/queue";
import { syncDeudores } from "@/lib/offline/sync";
import { rutas } from "@/lib/rutas";
import { useCerrarHacia } from "@/lib/use-navegacion";
import { avisar, confirmar } from "@/lib/dialogo";
import { CobranzaPanel } from "./cobranza-panel";

type AbonoUI = {
  id: string;
  fecha: string;
  monto: number;
  restante: number;
  notas: string | null;
};

type DeudorUI = {
  id: string;
  nombre: string;
  telefono?: string | null;
  deudaInicial: number;
  notas: string | null;
  saldoActual: number;
  abonos: AbonoUI[];
};

function fecha(iso: string) {
  return format(new Date(iso), "d MMM yyyy", { locale: es });
}

export function DeudorDetalle({
  deudor,
  esAdmin,
  ownerId,
}: {
  deudor: DeudorUI;
  esAdmin: boolean;
  /** Presente cuando la página vive en la capa offline (ver repo/useLiveQuery). */
  ownerId?: string | null;
}) {
  const router = useRouter();
  const cerrarHacia = useCerrarHacia();
  const abonos = deudor.abonos;
  const saldo = deudor.saldoActual;
  const config = useLiveQuery(
    () => (ownerId ? getConfiguracion(ownerId) : undefined),
    [ownerId]
  );
  const ultimo = abonos.length > 0 ? abonos[abonos.length - 1] : null;
  const recordatorio = linkWhatsApp(
    deudor.telefono ?? null,
    mensajeRecordatorioAbono({
      nombreApp: config?.nombreApp ?? "Kredired",
      nombre: deudor.nombre,
      deudaInicial: deudor.deudaInicial,
      saldoActual: saldo,
      ultimoAbono: ultimo ? { fecha: new Date(ultimo.fecha), monto: ultimo.monto } : null,
    })
  );

  const [monto, setMonto] = useState("");
  const [fechaAbono, setFechaAbono] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [notas, setNotas] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  // Candado síncrono contra el doble toque en "Agregar abono".
  const enCurso = useRef(false);

  async function agregarAbono(e: React.FormEvent) {
    e.preventDefault();
    if (enCurso.current) return;
    setError(null);
    const montoNum = parseFloat(monto);
    if (!montoNum || montoNum <= 0) return setError("Monto inválido");
    if (montoNum > saldo + 0.01) {
      return setError(`El abono es mayor al saldo (${formatMoneda(saldo)}). Revisa la cantidad.`);
    }

    enCurso.current = true;
    setGuardando(true);
    try {
      if (ownerId) {
        await enqueue(ownerId, "deudor.abonar", {
          deudorId: deudor.id,
          abonoLocalId: crypto.randomUUID(),
          fecha: fechaAbono,
          monto: montoNum,
          notas: notas.trim() || null,
        });
      } else {
        const res = await fetch(`/api/deudores/${deudor.id}/abonos`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fecha: fechaAbono,
            monto: montoNum,
            notas: notas.trim() || null,
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? "No se pudo registrar el abono");
        }
        router.refresh();
      }
      setMonto("");
      setNotas("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo registrar el abono");
    } finally {
      enCurso.current = false;
      setGuardando(false);
    }
  }

  async function eliminar() {
    if (!(await confirmar("¿Eliminar este deudor y su historial?", { aceptar: "Eliminar", peligro: true }))) return;
    if (modoLocalActivo()) return void avisar("Enciende la sincronización para hacer este cambio.");
    const res = await fetch(`/api/deudores/${deudor.id}`, { method: "DELETE" });
    if (res.ok) {
      // Igual que en cobro-vencido: el DELETE ya pasó en el servidor, pero
      // Dexie sigue teniendo el registro hasta el próximo sync — sin esto
      // la lista de deudores lo seguía mostrando hasta un refresh manual.
      if (ownerId) await syncDeudores(ownerId);
      cerrarHacia("/deudores");
      router.refresh();
    } else {
      void avisar("No se pudo eliminar.");
    }
  }

  return (
    <div className="space-y-4 md:max-w-xl">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">{deudor.nombre}</h2>
        <FilaRegistro
          acciones={
            esAdmin && (
              <>
                <Link href={rutas.deudorEditar(deudor.id)} title="Editar" className={CLASE_BOTON_BARRA}>
                  <Pencil />
                  <span className="sr-only">Editar deudor</span>
                </Link>
                <button
                  type="button"
                  onClick={eliminar}
                  title="Eliminar"
                  className={cn(CLASE_BOTON_BARRA, "text-destructive hover:text-destructive")}
                >
                  <Trash2 />
                  <span className="sr-only">Eliminar deudor</span>
                </button>
              </>
            )
          }
        >
          {deudor.notas && (
            <p className="text-sm text-muted-foreground">{deudor.notas}</p>
          )}
        </FilaRegistro>
      </div>

      <Card>
        <CardContent className="grid grid-cols-3 gap-2 p-4 text-center">
          <div>
            <p className="text-xs text-muted-foreground">Deuda inicial</p>
            <p className="font-semibold">{formatMoneda(deudor.deudaInicial)}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Abonado</p>
            <p className="font-semibold">
              {formatMoneda(deudor.deudaInicial - saldo)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Saldo</p>
            <p className="font-semibold text-vencido">{formatMoneda(saldo)}</p>
          </div>
        </CardContent>
      </Card>

      {saldo > 0 && (
        <div className="space-y-1">
          <Button className="w-full" asChild>
            <a href={recordatorio} target="_blank" rel="noopener noreferrer">
              <BellRing className="size-4" /> Recordatorio de abono
            </a>
          </Button>
          {!deudor.telefono && (
            <p className="text-center text-xs text-muted-foreground">
              Sin teléfono: elige el contacto al abrir WhatsApp, o agrégalo en Editar.
            </p>
          )}
        </div>
      )}

      {esAdmin && saldo > 0 && (
        <CobranzaPanel
          deudorId={deudor.id}
          nombre={deudor.nombre}
          saldo={saldo}
          ultimoAbono={ultimo?.fecha ?? null}
        />
      )}

      <Button className="w-full" variant="outline" asChild>
        <Link href={rutas.deudorEstadoCuenta(deudor.id)}>
          <FileText className="size-4" /> Estado de cuenta
        </Link>
      </Button>

      {esAdmin && (
        <Card>
          <CardContent className="p-4">
            <p className="mb-3 flex items-center gap-1 text-sm font-medium">
              <Plus className="size-4" /> Registrar abono
            </p>
            <form onSubmit={agregarAbono} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="fecha">Fecha</Label>
                  <FechaInput
                    id="fecha" value={fechaAbono} onChange={setFechaAbono} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="monto">Monto</Label>
                  <Input
                    id="monto"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={monto}
                    onChange={(e) => setMonto(e.target.value)}
                    required
                  />
                </div>
              </div>
              <Input
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Notas (opcional)"
              />
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button type="submit" className="w-full" disabled={guardando}>
                {guardando ? "Guardando…" : "Agregar abono"}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Fecha</th>
              <th className="px-3 py-2 text-right font-medium">Abono</th>
              <th className="px-3 py-2 text-right font-medium">Restante</th>
            </tr>
          </thead>
          <tbody>
            {abonos.length === 0 && (
              <tr>
                <td
                  colSpan={3}
                  className="px-3 py-6 text-center text-muted-foreground"
                >
                  Sin abonos todavía.
                </td>
              </tr>
            )}
            {abonos.map((a) => (
              <tr key={a.id} className="border-t">
                <td className="px-3 py-2.5">{fecha(a.fecha)}</td>
                <td className="px-3 py-2.5 text-right font-medium text-pagado">
                  {formatMoneda(a.monto)}
                </td>
                <td className="px-3 py-2.5 text-right text-muted-foreground">
                  {formatMoneda(a.restante)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
