"use client";

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { CalculadoraBasicaBoton } from "@/components/calculadora/calculadora-basica-boton";
import { ControlSync } from "@/components/offline/control-sync";
import { pantallaDe, type Pantalla } from "@/lib/navegacion";
import { puedeSalir } from "@/lib/guardia-salida";
import { useRegistrarNavegacion, useVolver } from "@/lib/use-navegacion";
import { cn } from "@/lib/utils";

const RanuraAcciones = createContext<HTMLElement | null>(null);

/** Botón de ícono dentro de una cápsula de la barra. 44px de alto para el dedo. */
export const CLASE_BOTON_BARRA =
  "grid h-11 w-9 shrink-0 place-items-center rounded-full text-foreground transition-colors hover:text-primary active:opacity-60 disabled:opacity-40 [&_svg]:size-5";

/** Cápsula de vidrio que agrupa botones de ícono. */
export const CAPSULA = "nav-vidrio flex items-center rounded-full px-1 empty:hidden";

// Al pasar de estos puntos el contenido ya corre bajo la barra (fondo) y el
// título grande ya se ocultó (título compacto).
const SCROLL_FONDO = 4;
const SCROLL_TITULO = 36;

function suscribirScroll(cb: () => void) {
  window.addEventListener("scroll", cb, { passive: true });
  return () => window.removeEventListener("scroll", cb);
}

function usePasoScroll(limite: number): boolean {
  return useSyncExternalStore(
    suscribirScroll,
    () => window.scrollY > limite,
    () => false
  );
}

/**
 * Barra de navegación única de la app, con el contenido debajo.
 *
 * Las acciones propias de cada pantalla llegan con `NavAcciones`.
 */
export function NavBar({ ownerId, children }: { ownerId: string; children: ReactNode }) {
  useRegistrarNavegacion();
  const volver = useVolver();
  const pathname = usePathname();
  const pantalla = pantallaDe(pathname, new URLSearchParams(useSearchParams().toString()));

  return (
    <MarcoNavegacion
      pantalla={pantalla}
      onVolver={async () => {
        if (await puedeSalir()) await volver();
      }}
      // Inicio saluda por nombre en su contenido: ese es su título grande.
      tituloGrande={pantalla.esRaiz && pathname !== "/"}
      ancho="max-w-lg md:max-w-3xl lg:max-w-5xl"
      controles={
        <>
          <ControlSync ownerId={ownerId} soloIcono={!pantalla.esRaiz} />
          <CalculadoraBasicaBoton />
        </>
      }
    >
      {children}
    </MarcoNavegacion>
  );
}

/**
 * El dibujo de la barra, compartido por la app y el monitor.
 *
 * - Raíz: título grande que se compacta al hacer scroll, sin botón de atrás.
 * - Detalle: botón de atrás y título corto, siempre visibles.
 */
export function MarcoNavegacion({
  pantalla,
  onVolver,
  tituloGrande,
  controles,
  ancho,
  className,
  children,
}: {
  pantalla: Pantalla;
  onVolver: () => void;
  tituloGrande: boolean;
  /** Botones fijos de la derecha, iguales en todas las pantallas. */
  controles: ReactNode;
  /** Ancho máximo, para que la barra quede alineada con el contenido. */
  ancho: string;
  /** Clases de la barra y del título grande (p. ej. ocultarlos en escritorio). */
  className?: string;
  children: ReactNode;
}) {
  const [ranura, setRanura] = useState<HTMLElement | null>(null);
  const conFondo = usePasoScroll(SCROLL_FONDO);
  const compacto = usePasoScroll(SCROLL_TITULO);

  return (
    <RanuraAcciones.Provider value={ranura}>
      <header className={cn("sticky top-0 z-40 pt-[env(safe-area-inset-top)]", className)}>
        {/* El desenfoque va en una capa hermana: en el propio header haría
            que lo `fixed` de adentro se midiera contra la barra. */}
        <div
          aria-hidden
          className={cn(
            "nav-fondo absolute inset-0 -z-10 transition-opacity duration-200",
            conFondo ? "opacity-100" : "opacity-0"
          )}
        />
        <div className={cn("mx-auto flex h-14 items-center gap-1.5 px-3 md:px-4", ancho)}>
          {!pantalla.esRaiz && <BotonAtras onClick={onVolver} />}
          <TituloBarra
            titulo={pantalla.titulo}
            esEncabezado={!pantalla.esRaiz}
            visible={!pantalla.esRaiz || compacto}
          />
          <div ref={setRanura} className={CAPSULA} />
          <div className={CAPSULA}>{controles}</div>
        </div>
      </header>
      {tituloGrande && (
        <h1 className={cn("mx-auto px-4 pt-1 text-3xl font-bold tracking-tight", ancho, className)}>
          {pantalla.titulo}
        </h1>
      )}
      {children}
    </RanuraAcciones.Provider>
  );
}

function BotonAtras({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Atrás"
      className="nav-vidrio grid size-11 shrink-0 place-items-center rounded-full transition-transform active:scale-95"
    >
      <ChevronLeft className="-ml-0.5 size-6" />
    </button>
  );
}

function TituloBarra({
  titulo,
  esEncabezado,
  visible,
}: {
  titulo: string;
  /** En las raíces el encabezado es el título grande; este solo lo repite. */
  esEncabezado: boolean;
  visible: boolean;
}) {
  const Etiqueta = esEncabezado ? "h1" : "p";
  return (
    <Etiqueta
      aria-hidden={!esEncabezado}
      className={cn(
        "min-w-0 flex-1 truncate pl-1 text-[17px] font-semibold tracking-tight transition-opacity duration-200",
        visible ? "opacity-100" : "opacity-0"
      )}
    >
      {titulo}
    </Etiqueta>
  );
}

/** Acciones de la pantalla actual, dibujadas a la derecha de la barra. */
export function NavAcciones({ children }: { children: ReactNode }) {
  const ranura = useContext(RanuraAcciones);
  return ranura ? createPortal(children, ranura) : null;
}
