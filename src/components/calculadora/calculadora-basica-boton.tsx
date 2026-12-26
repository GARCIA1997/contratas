"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Calculator } from "lucide-react";
import { Popup } from "@/components/ui/popup";
import { CalculadoraBasica } from "@/components/calculadora/calculadora-basica";

/**
 * Ícono en el encabezado (junto a "preparar sin señal") que abre la
 * calculadora básica en un popup — a propósito en el header común y no
 * dentro de una sola pantalla: es una cuenta rápida que se necesita en
 * cualquier momento (cobrando, entregando, revisando un estado de cuenta),
 * no algo atado a un flujo en particular.
 */
export function CalculadoraBasicaBoton() {
  const [abierta, setAbierta] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierta(true)}
        title="Calculadora"
        className="grid h-11 w-9 shrink-0 place-items-center rounded-full transition-colors hover:text-primary active:opacity-60"
      >
        <Calculator className="size-5" />
        <span className="sr-only">Calculadora</span>
      </button>

      {/* Al body: dentro de la barra quedaría por debajo del tab bar. */}
      {abierta &&
        createPortal(
          <Popup open onClose={() => setAbierta(false)} className="max-w-[280px]">
            <CalculadoraBasica />
          </Popup>,
          document.body
        )}
    </>
  );
}
