"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { NavegacionMovil } from "@/components/monitor/barra-movil";
import { CerrarSesionMonitor } from "@/components/monitor/cerrar-sesion";
import { SECCIONES } from "@/lib/monitor/navegacion";
import { cn } from "@/lib/utils";

/**
 * Armazón del monitor. En escritorio (lg), barra lateral + barra superior,
 * con el marcado y clases del HTML que exporta Stitch. Por debajo de lg, la
 * misma navegación que la app (ver NavegacionMovil), con el periodo y la
 * búsqueda dentro del contenido de las pantallas que los usan.
 */

const RANGOS = [
  { valor: "hoy", texto: "Hoy" },
  { valor: "7d", texto: "7 días" },
  { valor: "30d", texto: "30 días" },
];

const ACTIVO =
  "bg-primary-container text-on-primary-container font-headline-sm font-semibold rounded-lg shadow-[0_0_0_1px_#0F7BFF,0_0_12px_rgba(15,123,255,0.35)]";
const INACTIVO =
  "rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-all font-body-md text-body-md";

/** Cada cuánto se vuelven a pedir los datos (el monitor es "en vivo"). */
const REFRESCO_MS = 60_000;

export function MonitorShell({
  nombre,
  version,
  saludOk,
  children,
}: {
  nombre: string;
  version: string;
  saludOk: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const rango = params.get("rango") ?? "hoy";
  const [actualizado, setActualizado] = useState(() => Date.now());
  const [ahora, setAhora] = useState(() => Date.now());
  const [busqueda, setBusqueda] = useState(params.get("q") ?? "");
  const seccion = SECCIONES.find((x) => x.href === pathname);
  const enRegistro = params.has("id") || params.has("cuenta");

  useEffect(() => {
    const t = setInterval(() => {
      router.refresh();
      setActualizado(Date.now());
    }, REFRESCO_MS);
    const reloj = setInterval(() => setAhora(Date.now()), 15_000);
    return () => {
      clearInterval(t);
      clearInterval(reloj);
    };
  }, [router]);

  function conRango(valor: string) {
    const p = new URLSearchParams(params.toString());
    p.set("rango", valor);
    return `${pathname}?${p.toString()}`;
  }

  function refrescar() {
    router.refresh();
    setActualizado(Date.now());
  }

  function buscar(e: React.FormEvent) {
    e.preventDefault();
    const q = busqueda.trim();
    const destino = pathname === "/monitor" ? "/monitor/actividad" : pathname;
    const p = new URLSearchParams(params.toString());
    if (q) p.set("q", q);
    else p.delete("q");
    const url = `${destino}?${p.toString()}`;
    // Filtrar la misma pantalla no es entrar a otra: "atrás" sale de ella.
    if (destino === pathname) router.replace(url);
    else router.push(url);
  }

  const minutos = Math.floor((ahora - actualizado) / 60_000);

  return (
    <>
      <aside className="fixed left-0 top-0 z-50 hidden h-full w-64 flex-col justify-between overflow-y-auto bg-surface-container-low p-space-md shadow-[0_1px_8px_rgba(0,0,0,0.04)] lg:flex">
        <div className="flex flex-col gap-space-md">
          <div className="flex items-center gap-space-sm px-space-xs py-space-xs">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="Kredired" className="h-8 w-8 rounded-lg object-contain" src="/icons/kredired.png" />
            <div className="flex flex-col">
              <span className="font-headline-sm text-headline-sm text-on-surface">Kredired</span>
              <span className="font-label-xs text-label-xs uppercase tracking-wider text-on-surface-variant">
                Monitor Ops
              </span>
            </div>
          </div>
          <div className="px-space-xs">
            <div className="inline-flex items-center gap-space-xs rounded bg-surface-container-high px-space-sm py-space-xs text-primary">
              <span className={cn("h-1.5 w-1.5 rounded-full", saludOk ? "bg-secondary" : "bg-error")} />
              <span className="font-code-sm text-code-sm uppercase">
                {process.env.NODE_ENV === "production" ? "Producción" : "Local"}
              </span>
            </div>
          </div>
          <nav className="mt-space-sm flex flex-col gap-space-xs">
            {SECCIONES.map((n) => {
              const activo = n.href === "/monitor" ? pathname === "/monitor" : pathname.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={`${n.href}?rango=${rango}`}
                  aria-current={activo ? "page" : undefined}
                  className={cn("flex items-center gap-space-sm px-space-sm py-space-sm", activo ? ACTIVO : INACTIVO)}
                >
                  <span className="material-symbols-outlined text-[18px]">{n.icono}</span>
                  <span>{n.texto}</span>
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="flex flex-col gap-space-xs pt-space-md">
          <Link href="/config" className={cn("flex items-center gap-space-sm px-space-sm py-space-sm", INACTIVO)}>
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            <span>Volver a Kredired</span>
          </Link>
          <CerrarSesionMonitor className={cn("flex items-center gap-space-sm px-space-sm py-space-sm text-left", INACTIVO)} />
          <div className="flex items-center justify-between rounded-lg bg-surface-container px-space-sm py-space-sm">
            <div className="flex items-center gap-space-xs">
              <span className="relative flex h-2 w-2">
                <span
                  className={cn(
                    "absolute inline-flex h-full w-full animate-ping rounded-full opacity-75",
                    saludOk ? "bg-secondary" : "bg-error"
                  )}
                />
                <span className={cn("relative inline-flex h-2 w-2 rounded-full", saludOk ? "bg-secondary" : "bg-error")} />
              </span>
              <span className={cn("font-label-xs text-label-xs", saludOk ? "text-secondary" : "text-error")}>
                {saludOk ? "Sistemas OK" : "Revisar sistema"}
              </span>
            </div>
            <span className="font-code-sm text-code-sm text-on-surface-variant">v{version}</span>
          </div>
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 hidden bg-surface/80 shadow-[0_1px_8px_rgba(0,0,0,0.04)] backdrop-blur-xl lg:block">
          <div className="flex w-full flex-wrap items-center justify-between gap-space-sm px-margin py-space-sm lg:h-16 lg:flex-nowrap lg:gap-space-md lg:px-margin-desktop lg:py-0">
            <div className="flex items-center gap-space-sm lg:gap-space-lg">
              <div className="hidden items-center gap-space-xs rounded-full bg-surface-container px-space-sm py-space-xs md:flex">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-secondary opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-secondary" />
                </span>
                <span className="font-label-xs text-label-xs text-on-surface-variant">
                  {minutos < 1 ? "Actualizado hace un momento" : `Actualizado hace ${minutos} min`}
                </span>
              </div>
              <SelectorRango rango={rango} enlace={conRango} />
            </div>
            <div className="flex w-full items-center gap-space-sm sm:w-auto lg:gap-space-md">
              <Buscador valor={busqueda} onCambio={setBusqueda} onBuscar={buscar} className="sm:w-64" />
              <button
                type="button"
                onClick={refrescar}
                title="Refrescar métricas"
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant transition-colors hover:bg-surface-container-high hover:text-on-surface"
              >
                <span className="material-symbols-outlined text-[20px]">refresh</span>
              </button>
              <div className="hidden items-center gap-space-sm pl-space-xs sm:flex">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary">
                  <span className="material-symbols-outlined text-[18px] text-on-primary">person</span>
                </div>
                <div className="hidden flex-col text-left xl:flex">
                  <span className="font-title-md text-title-md leading-none text-on-surface">{nombre}</span>
                  <span className="font-label-xs text-label-xs text-on-surface-variant">Acceso al monitor</span>
                </div>
              </div>
            </div>
          </div>
        </header>
        <NavegacionMovil onRefrescar={refrescar}>
          <main className="relative w-full bg-surface px-margin lg:px-margin-desktop">
            {!enRegistro && (seccion?.conRango || seccion?.conBusqueda) && (
              <div className="flex flex-col gap-space-sm pt-space-sm lg:hidden">
                {seccion.conRango && <SelectorRango rango={rango} enlace={conRango} />}
                {seccion.conBusqueda && <Buscador valor={busqueda} onCambio={setBusqueda} onBuscar={buscar} />}
              </div>
            )}
            <div className="flex w-full flex-col gap-space-md py-space-md lg:gap-space-lg">{children}</div>
          </main>
        </NavegacionMovil>
      </div>
    </>
  );
}

/** Periodo de los datos. En celular ocupa todo el ancho, como control segmentado. */
function SelectorRango({ rango, enlace }: { rango: string; enlace: (valor: string) => string }) {
  return (
    <div className="flex items-center rounded-lg bg-surface-container p-space-xs">
      {RANGOS.map((r) => (
        <Link
          key={r.valor}
          href={enlace(r.valor)}
          replace
          className={cn(
            "flex-1 rounded px-space-sm py-space-sm text-center font-body-sm text-body-sm transition-colors lg:flex-none lg:py-space-xs",
            rango === r.valor
              ? "bg-surface-container-high font-medium text-on-surface"
              : "text-on-surface-variant hover:text-on-surface"
          )}
        >
          {r.texto}
        </Link>
      ))}
    </div>
  );
}

function Buscador({
  valor,
  onCambio,
  onBuscar,
  className,
}: {
  valor: string;
  onCambio: (v: string) => void;
  onBuscar: (e: React.FormEvent) => void;
  className?: string;
}) {
  return (
    <form onSubmit={onBuscar} className="relative flex items-center">
      <span className="material-symbols-outlined absolute left-space-sm text-[18px] text-outline">search</span>
      <input
        value={valor}
        onChange={(e) => onCambio(e.target.value)}
        className={cn(
          "h-10 w-full rounded-lg bg-surface-container-lowest pl-8 pr-3 font-body-sm text-body-sm text-on-surface placeholder:text-outline focus:outline-none focus:ring-1 focus:ring-primary lg:h-9",
          className
        )}
        placeholder="Buscar…"
        type="search"
        enterKeyHint="search"
      />
    </form>
  );
}
