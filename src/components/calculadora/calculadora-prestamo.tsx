"use client";

import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { obtenerPreview } from "@/lib/offline/entrega-local";
import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { Calculator } from "lucide-react";
import type { TipoContrata } from "@prisma/client";
import { Campo } from "@/components/formularios/campo";
import { CampoCantidad } from "@/components/formularios/campo-cantidad";
import { CampoMonto } from "@/components/formularios/campo-monto";
import { Seccion } from "@/components/formularios/formulario";
import { Opciones, OPCIONES_PERIODO } from "@/components/formularios/opciones";
import { Button } from "@/components/ui/button";
import { FechaInput } from "@/components/ui/fecha-input";
import { Card, CardContent } from "@/components/ui/card";
import { useErrores } from "@/lib/use-errores";
import { formatMoneda } from "@/lib/utils";
import { errorEntero, errorMonto, soloErrores } from "@/lib/validar-captura";
import { anclarFechaCliente } from "@/lib/fechas";
import { hoyISO } from "@/lib/hoy";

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
  const [fechaInicio, setFechaInicio] = useState(hoyISO());
  const [abonoSugerido, setAbonoSugerido] = useState<number | null>(null);
  const [fechas, setFechas] = useState<string[]>([]);
  const [montoCalculado, setMontoCalculado] = useState(0);
  const [cargando, setCargando] = useState(false);
  const { errores, mostrar, limpiar } = useErrores();
  const [error, setError] = useState<string | null>(null);

  // Solo calcula cuando se toca el botón — con todos los factores tomados
  // en ese momento. Nada de recalcular sobre la marcha mientras se escribe.
  async function calcular() {
    const hayErrores = mostrar(
      soloErrores({
        "calc-monto": errorMonto(monto),
        "calc-cuotas": errorEntero(numCuotas, 1, maxCuotas),
        "calc-fecha": !fechaInicio && "Elige la fecha",
      })
    );
    if (hayErrores) return;
    const montoNum = Number(monto);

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
      <form
        noValidate
        className="space-y-4"
        onChange={(e) => {
          if (e.target instanceof HTMLElement) limpiar(e.target.id);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void calcular();
        }}
      >
        <Seccion titulo="Préstamo">
          <Campo id="calc-monto" label="Monto a prestar" error={errores["calc-monto"]}>
            <CampoMonto id="calc-monto" grande placeholder="0" value={monto} onChange={setMonto} />
          </Campo>
          <Opciones etiqueta="Cada cuánto paga" value={tipo} onChange={setTipo} opciones={OPCIONES_PERIODO} className="grid-cols-3" />
          <div className="grid grid-cols-2 gap-3">
            <Campo id="calc-cuotas" label="Cuotas" error={errores["calc-cuotas"]}>
              <CampoCantidad
                id="calc-cuotas"
                min={1}
                max={maxCuotas}
                value={numCuotas}
                onChange={(n) => {
                  limpiar("calc-cuotas");
                  setNumCuotas(n);
                }}
              />
            </Campo>
            <Campo id="calc-fecha" label="Primer pago" error={errores["calc-fecha"]}>
              <FechaInput id="calc-fecha" value={fechaInicio} onChange={setFechaInicio} />
            </Campo>
          </div>
        </Seccion>

        <Button type="submit" size="lg" className="w-full" disabled={cargando}>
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
