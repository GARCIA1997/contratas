"use client";

import type { ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { CircleAlert, CircleEllipsis, LayoutDashboard, MessageCircle, RefreshCw, WalletCards, type LucideIcon } from "lucide-react";
import { CLASE_BOTON_BARRA, MarcoNavegacion } from "@/components/nav-bar";
import type { NavItem } from "@/components/nav-items";
import { TabBar } from "@/components/tab-bar";
import { MAS, NAV_MONITOR, SECCIONES } from "@/lib/monitor/navegacion";
import { useRegistrarNavegacion, useVolver } from "@/lib/use-navegacion";
import { cn } from "@/lib/utils";

// Lucide y no Material Symbols: va en el bundle. La fuente de íconos llega de
// internet y, mientras carga, en el tab bar se leería el nombre del ícono.
const ICONO: Record<string, LucideIcon> = {
  "/monitor": LayoutDashboard,
  "/monitor/errores": CircleAlert,
  "/monitor/negocio": WalletCards,
  "/monitor/whatsapp": MessageCircle,
};

const PESTANAS: NavItem[] = [
  ...SECCIONES.filter((s) => s.esPestana).map((s) => ({ href: s.href, label: s.texto, icon: ICONO[s.href] })),
  { href: MAS, label: "Más", icon: CircleEllipsis },
];

/**
 * Navegación del monitor por debajo de `lg`: la misma barra y el mismo tab
 * bar que la app. En escritorio no se dibuja (ahí está la barra lateral).
 */
export function NavegacionMovil({ onRefrescar, children }: { onRefrescar: () => void; children: ReactNode }) {
  useRegistrarNavegacion(NAV_MONITOR);
  const volver = useVolver(NAV_MONITOR);
  const pathname = usePathname();
  const params = useSearchParams();
  const pantalla = NAV_MONITOR.pantalla(pathname, new URLSearchParams(params.toString()));
  const rango = params.get("rango");
  const conRango = (href: string) => (rango ? `${href}?rango=${rango}` : href);

  return (
    <>
      <MarcoNavegacion
        pantalla={pantalla}
        onVolver={volver}
        tituloGrande={pantalla.esRaiz}
        ancho=""
        className="lg:hidden"
        controles={
          <button type="button" onClick={onRefrescar} title="Actualizar" className={CLASE_BOTON_BARRA}>
            <RefreshCw />
            <span className="sr-only">Actualizar</span>
          </button>
        }
      >
        <div
          className={cn(
            "lg:pb-0",
            pantalla.esRaiz ? "pb-28" : "pb-[calc(env(safe-area-inset-bottom)+1rem)]"
          )}
        >
          {children}
        </div>
      </MarcoNavegacion>
      <TabBar
        items={PESTANAS.map((p) => ({ ...p, href: conRango(p.href) }))}
        esActivo={(href) => href.split("?")[0] === pathname}
        visible={pantalla.esRaiz}
        // Cada precarga ejecutaría consultas del panel en el servidor.
        prefetch={false}
        className="lg:hidden"
      />
    </>
  );
}
