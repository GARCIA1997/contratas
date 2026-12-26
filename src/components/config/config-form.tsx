"use client";

import { modoLocalActivo } from "@/lib/offline/modo-local";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ModoQuincenal } from "@prisma/client";
import { Campo } from "@/components/formularios/campo";
import { CampoCantidad } from "@/components/formularios/campo-cantidad";
import { CampoMonto } from "@/components/formularios/campo-monto";
import { Formulario, Seccion } from "@/components/formularios/formulario";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import type { ConfigView } from "@/lib/config";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { syncConfiguracion } from "@/lib/offline/sync";
import { soltarGuardia } from "@/lib/guardia-salida";
import { useErrores } from "@/lib/use-errores";
import { errorEntero, soloErrores } from "@/lib/validar-captura";

const MAXIMO_CUOTAS = 52;

const TASAS = [
  { id: "tasaSemanal", label: "Semanal" },
  { id: "tasaQuincenal", label: "Quincenal" },
  { id: "tasaMensual", label: "Mensual" },
] as const;

const CUOTAS = [
  { id: "cuotasPorDefecto", label: "Por defecto" },
  { id: "maxCuotas", label: "Máximo" },
] as const;

type Captura = Record<(typeof TASAS)[number]["id"], string> & Record<(typeof CUOTAS)[number]["id"], number>;

/** Una tasa de 0 es válida; una vacía no, para no guardarla como 0 sin querer. */
function erroresConfig(c: Captura) {
  return soloErrores({
    ...Object.fromEntries(TASAS.map(({ id }) => [id, c[id] === "" && "Falta"])),
    ...Object.fromEntries(CUOTAS.map(({ id }) => [id, errorEntero(c[id], 1, MAXIMO_CUOTAS)])),
  });
}

export function ConfigForm({
  inicial,
  soloLectura,
}: {
  inicial: ConfigView;
  soloLectura: boolean;
}) {
  const router = useRouter();
  const claims = useAuthClaims();
  const [c, setC] = useState({
    tasaSemanal: String(inicial.tasaSemanal),
    tasaQuincenal: String(inicial.tasaQuincenal),
    tasaMensual: String(inicial.tasaMensual),
    cuotasPorDefecto: inicial.cuotasPorDefecto,
    maxCuotas: inicial.maxCuotas,
    modoFechasQuincenal: inicial.modoFechasQuincenal as ModoQuincenal,
    diaCobroSemanal: String(inicial.diaCobroSemanal),
  });
  const { errores, mostrar, limpiar } = useErrores();
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [guardando, setGuardando] = useState(false);

  function set<K extends keyof typeof c>(k: K, v: (typeof c)[K]) {
    setC((prev) => ({ ...prev, [k]: v }));
    setOk(false);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setOk(false);
    if (modoLocalActivo()) return setError("Enciende la sincronización para hacer este cambio.");
    if (mostrar(erroresConfig(c))) return;
    setGuardando(true);
    const res = await fetch("/api/configuracion", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // Marca fija de la app: no editable desde aquí.
        nombreApp: inicial.nombreApp,
        colorPrimario: inicial.colorPrimario,
        logoUrl: inicial.logoUrl,
        tasaSemanal: Number(c.tasaSemanal),
        tasaQuincenal: Number(c.tasaQuincenal),
        tasaMensual: Number(c.tasaMensual),
        cuotasPorDefecto: c.cuotasPorDefecto,
        maxCuotas: c.maxCuotas,
        modoFechasQuincenal: c.modoFechasQuincenal,
        diaCobroSemanal: parseInt(c.diaCobroSemanal),
      }),
    });
    setGuardando(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "No se pudo guardar");
      return;
    }
    if (claims.ready && claims.ownerId) await syncConfiguracion(claims.ownerId);
    await soltarGuardia();
    setOk(true);
    router.refresh();
  }

  const disabled = soloLectura || guardando;

  return (
    <Formulario onSubmit={onSubmit} onCampo={limpiar}>
      <Seccion titulo="Tasas: interés por cada $1,000">
        <div className="grid grid-cols-3 gap-2">
          {TASAS.map(({ id, label }) => (
            <Campo key={id} id={id} label={label} error={errores[id]}>
              <CampoMonto id={id} value={c[id]} onChange={(v) => set(id, v)} disabled={disabled} className="pr-2" />
            </Campo>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Calculado para un plazo de <strong>{c.cuotasPorDefecto || inicial.cuotasPorDefecto} pagos</strong>. Si una
          contrata lleva más o menos cuotas, el interés total sube o baja en la misma proporción: el doble de plazo
          paga el doble de interés.
        </p>
      </Seccion>

      <Seccion titulo="Cuotas">
        <div className="grid grid-cols-2 gap-3">
          {CUOTAS.map(({ id, label }) => (
            <Campo key={id} id={id} label={label} error={errores[id]}>
              <CampoCantidad
                id={id}
                min={1}
                max={MAXIMO_CUOTAS}
                value={c[id]}
                onChange={(n) => {
                  limpiar(id);
                  set(id, n);
                }}
                disabled={disabled}
              />
            </Campo>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          «Por defecto» también es el plazo de referencia de las tasas.
        </p>
      </Seccion>

      <Seccion titulo="Días de cobro">
          <div className="space-y-1.5">
            <Label htmlFor="modo">Modo fechas quincenales</Label>
            <Select
              id="modo"
              value={c.modoFechasQuincenal}
              onChange={(e) =>
                set("modoFechasQuincenal", e.target.value as ModoQuincenal)
              }
              disabled={disabled}
            >
              <option value="QUINCE_DIAS">Cada 15 días</option>
              <option value="DIAS_1_Y_15">Días 1 y 15 del mes</option>
              <option value="DIAS_15_Y_ULTIMO">Días 15 y último del mes</option>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="diaCobroSemanal">Día de cobro semanal</Label>
            <Select
              id="diaCobroSemanal"
              value={c.diaCobroSemanal}
              onChange={(e) => set("diaCobroSemanal", e.target.value)}
              disabled={disabled}
            >
              <option value="1">Lunes</option>
              <option value="2">Martes</option>
              <option value="3">Miércoles</option>
              <option value="4">Jueves</option>
              <option value="5">Viernes</option>
              <option value="6">Sábado</option>
              <option value="0">Domingo</option>
            </Select>
            <p className="text-xs text-muted-foreground">
              Las contratas semanales nuevas se alinean para que todas sus
              cuotas caigan en este día.
            </p>
          </div>
      </Seccion>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {ok && <p role="status" className="text-sm text-pagado">Configuración guardada.</p>}

      {!soloLectura && (
        <Button type="submit" size="lg" className="w-full" disabled={guardando}>
          {guardando ? "Guardando…" : "Guardar configuración"}
        </Button>
      )}
    </Formulario>
  );
}
