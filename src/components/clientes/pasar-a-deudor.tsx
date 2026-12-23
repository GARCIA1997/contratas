"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { UserX } from "lucide-react";
import type { TipoContrata } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Popup } from "@/components/ui/popup";
import { avisar } from "@/lib/dialogo";
import { mensajeDeError } from "@/lib/offline/conexion";
import { guardarOperacion } from "@/lib/offline/guardar";
import { syncContratas, syncDeudores } from "@/lib/offline/sync";
import { useIdempotencia } from "@/lib/offline/use-idempotencia";
import { resumenPaseADeudor, type ContrataDePase } from "@/lib/pase-deudor";
import type { ResultadoPaseADeudor } from "@/lib/services/pase-deudor";
import { formatMoneda } from "@/lib/utils";

const TIPO_LABEL: Record<TipoContrata, string> = {
  SEMANAL: "Semanal",
  QUINCENAL: "Quincenal",
  MENSUAL: "Mensual",
};

type Props = {
  ownerId: string;
  cliente: { id: string; nombre: string; contratas: ContrataDePase[] };
  citasPendientes: number;
};

/** Guarda el pase (servidor o cola) y avisa el resultado. */
function usePaseADeudor(ownerId: string, clienteId: string, alTerminar: () => void) {
  const idem = useIdempotencia();
  // Candado síncrono: el estado tarda un render y dos toques rápidos pasarían.
  const enCurso = useRef(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pasar(resumen: { contratas: { id: string }[]; total: number }) {
    if (enCurso.current) return;
    enCurso.current = true;
    setGuardando(true);
    setError(null);
    try {
      const payload = {
        clienteId,
        contrataIds: resumen.contratas.map((c) => c.id),
        total: resumen.total,
        origen: "cliente:pasar-a-deudor",
      };
      const r = await guardarOperacion<ResultadoPaseADeudor>({
        ownerId,
        clave: idem.clave(),
        lote: [{ type: "cliente.pasarADeudor", payload }],
      });
      idem.confirmado();
      if (r.enServidor) await Promise.all([syncContratas(ownerId), syncDeudores(ownerId)]);
      alTerminar();
      void avisar(
        r.enServidor
          ? `${r.datos.deudorNombre} pasó a Deudores con ${formatMoneda(r.datos.montoTransferido)}.\nDeuda acumulada: ${formatMoneda(r.datos.deudaAcumulada)}.`
          : "Guardado en el teléfono. Aparecerá en Deudores en cuanto haya conexión."
      );
    } catch (e) {
      // Rechazada: el siguiente intento lleva otro resumen, es otra operación.
      idem.confirmado();
      setError(mensajeDeError(e, "No se pudo pasar a Deudores"));
      await syncContratas(ownerId).catch(() => undefined);
    } finally {
      enCurso.current = false;
      setGuardando(false);
    }
  }

  return { pasar, guardando, error, limpiarError: () => setError(null) };
}

export function PasarADeudor({ ownerId, cliente, citasPendientes }: Props) {
  const [abierto, setAbierto] = useState(false);
  const pase = usePaseADeudor(ownerId, cliente.id, () => setAbierto(false));
  const resumen = resumenPaseADeudor(cliente.contratas);
  if (resumen.contratas.length === 0) return null;

  const cerrar = () => {
    if (pase.guardando) return;
    pase.limpiarError();
    setAbierto(false);
  };

  return (
    <>
      <Button variant="outline" className="w-full text-destructive" onClick={() => setAbierto(true)}>
        <UserX className="size-4" /> Pasar a deudor
      </Button>
      {abierto &&
        createPortal(
          <Popup open onClose={cerrar} className="max-w-sm space-y-4 text-left">
            <p className="text-base font-semibold">¿Pasar a {cliente.nombre} a Deudores?</p>
            <ResumenPase resumen={resumen} citasPendientes={citasPendientes} />
            {pase.error && <p className="text-sm text-destructive">{pase.error}</p>}
            <div className="flex flex-col gap-2">
              <Button variant="destructive" disabled={pase.guardando} onClick={() => pase.pasar(resumen)}>
                {pase.guardando ? "Pasando…" : `Sí, pasar ${formatMoneda(resumen.total)} a deuda`}
              </Button>
              <Button variant="ghost" disabled={pase.guardando} onClick={cerrar}>
                Cancelar
              </Button>
            </div>
          </Popup>,
          document.body
        )}
    </>
  );
}

function ResumenPase({
  resumen,
  citasPendientes,
}: {
  resumen: { contratas: ContrataDePase[]; total: number };
  citasPendientes: number;
}) {
  return (
    <>
      <ul className="space-y-1.5">
        {resumen.contratas.map((c) => (
          <li
            key={c.id}
            className="flex items-center justify-between gap-2 rounded-2xl border border-border/60 bg-secondary/30 px-3 py-2 text-sm"
          >
            <div className="min-w-0">
              <p className="font-medium">
                {TIPO_LABEL[c.tipo]} de {formatMoneda(c.monto)}
              </p>
              <p className="text-xs text-muted-foreground">
                {c.pagados} de {c.total} cuotas pagadas
              </p>
            </div>
            <span className="shrink-0 font-semibold">{formatMoneda(c.saldo)}</span>
          </li>
        ))}
        <li className="flex justify-between px-3 pt-1 text-sm font-semibold">
          <span>Total que pasa a deuda</span>
          <span className="text-destructive">{formatMoneda(resumen.total)}</span>
        </li>
      </ul>
      <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
        <li>Estas contratas dejan de estar activas: salen de la Ruta y de la cartera, y ya no aceptan cobros.</li>
        <li>El total se registra en Deudores. Si ya tiene una deuda, se le suma.</li>
        <li>Se detienen los recordatorios de sus cuotas.</li>
        {citasPendientes > 0 && <li>Tiene {citasPendientes} cita(s) pendientes: no se cancelan solas.</li>}
        <li className="font-medium text-foreground">No se puede deshacer desde la app.</li>
      </ul>
    </>
  );
}
