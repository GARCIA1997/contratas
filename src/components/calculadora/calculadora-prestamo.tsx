"use client";

import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { obtenerPreview } from "@/lib/offline/entrega-local";
import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { Calculator } from "lucide-react";
import type { TipoContrata } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FechaInput } from "@/components/ui/fecha-input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { formatMoneda, cn } from "@/lib/utils";
import { useCampoEntero } from "@/lib/use-campo-entero";
import { anclarFechaCliente } from "@/lib/fechas";

const TIPOS: { key: TipoContrata; label: string }[] = [
  { key: "SEMANAL", label: "Semanal" },
  { key: "QUINCENAL", label: "Quincenal" },
  { key: "MENSUAL", label: "Mensual" },
];

function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function CalculadoraPrestamo({
  cuotasPorDefecto,
  maxCuotas,
}: {
  cuotasPorDefecto: number;
  maxCuotas: number;
}) {
  const claims = useAuthClaims();
  const ownerId = claims.ready ? claims.ownerId : null;
  const [tipo, setTipo] = useState<TipoContrata>("SEMANAL");
  const [monto, setMonto] = useState("");
  const [numCuotas, setNumCuotas] = useState(cuotasPorDefecto);
  const campoCuotas = useCampoEntero(numCuotas, setNumCuotas);
  const [fechaInicio, setFechaInicio] = useState(hoyISO());
  const [abonoSugerido, setAbonoSugerido] = useState<number | null>(null);
  const [fechas, setFechas] = useState<string[]>([]);
  const [montoCalculado, setMontoCalculado] = useState(0);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Solo calcula cuando se toca el botón — con todos los factores tomados
  // en ese momento. Nada de recalcular sobre la marcha mientras se escribe.
  async function calcular() {
    const montoNum = parseFloat(monto);
    if (!montoNum || montoNum <= 0) {
      setError("Ingresa un monto válido");
      return;
    }
    if (!fechaInicio) {
      setError("Elige una fecha de inicio");
      return;
    }
    if (!numCuotas || numCuotas < 1) {
      setError("El número de cuotas debe ser al menos 1");
      return;
    }

    setCargando(true);
    setError(null);
    try {
      // Mismo cálculo con o sin señal (en modo local se hace en el teléfono).
      const data = await obtenerPreview(ownerId, {
        tipo,
        monto: montoNum,
        fechaInicio,
        numCuotas,
      });
      if (!data) throw new Error("No se pudo calcular");
      setAbonoSugerido(data.abonoSugerido);
      setFechas(data.fechas);
      setMontoCalculado(montoNum);
    } catch {
      setError("No se pudo calcular. Intenta de nuevo.");
      setAbonoSugerido(null);
      setFechas([]);
    } finally {
      setCargando(false);
    }
  }

  const totalAPagar = abonoSugerido ? abonoSugerido * fechas.length : 0;
  const interesTotal = abonoSugerido ? totalAPagar - montoCalculado : 0;
  const ultimaFecha = fechas.length > 0 ? fechas[fechas.length - 1] : null;

  return (
    <div className="space-y-4">
      <div className="flex gap-1 rounded-full bg-muted p-1">
        {TIPOS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTipo(t.key)}
            className={cn(
              "flex-1 rounded-full py-1.5 text-center text-xs font-medium transition-colors sm:text-sm",
              tipo === t.key
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void calcular();
        }}
      >
        <Card>
          <CardContent className="space-y-3 p-4">
            <div>
              <Label htmlFor="calc-monto">Monto a prestar</Label>
              <Input
                id="calc-monto"
                type="number"
                inputMode="decimal"
                placeholder="0.00"
                value={monto}
                onChange={(e) => setMonto(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="calc-cuotas"># de cuotas</Label>
                <Input
                  id="calc-cuotas"
                  {...campoCuotas}
                  min={1}
                  max={maxCuotas}
                  required
                />
              </div>
              <div>
                <Label htmlFor="calc-fecha">Fecha de inicio</Label>
                <FechaInput
                  id="calc-fecha" value={fechaInicio} onChange={setFechaInicio} />
              </div>
            </div>
          </CardContent>
        </Card>

        <Button type="submit" className="mt-3 w-full" disabled={cargando}>
          <Calculator className="size-4" />
          {cargando ? "Calculando…" : "Calcular"}
        </Button>
      </form>

      {error && <p className="text-xs text-vencido">{error}</p>}

      {abonoSugerido !== null && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center justify-between border-b pb-3">
              <p className="text-sm text-muted-foreground">
                Abono sugerido por cuota
              </p>
              <p className="text-xl font-bold text-primary">
                {formatMoneda(abonoSugerido)}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-xs text-muted-foreground">Total a pagar</p>
                <p className="text-sm font-semibold">
                  {formatMoneda(totalAPagar)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  Interés estimado
                </p>
                <p className="text-sm font-semibold text-pagado">
                  {formatMoneda(interesTotal)}
                </p>
              </div>
            </div>
            {ultimaFecha && (
              <p className="text-xs text-muted-foreground">
                Última cuota:{" "}
                {format(anclarFechaCliente(ultimaFecha), "d 'de' MMMM yyyy", {
                  locale: es,
                })}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {abonoSugerido !== null && (
        <Button className="w-full" asChild>
          <Link href={`/contratas/nueva?tipo=${tipo}`}>
            <Calculator className="size-4" /> Crear esta contrata
          </Link>
        </Button>
      )}
    </div>
  );
}
