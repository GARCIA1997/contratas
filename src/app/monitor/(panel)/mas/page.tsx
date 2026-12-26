import Link from "next/link";
import { getSalud } from "@/lib/monitor/datos";
import { SECCIONES } from "@/lib/monitor/navegacion";
import { CerrarSesionMonitor } from "@/components/monitor/cerrar-sesion";
import { rangoDeParams } from "../../_rango";

export const dynamic = "force-dynamic";

const RENGLON = "flex min-h-12 items-center gap-space-md px-space-md py-space-sm font-body-lg text-body-lg text-on-surface";

/** Pestaña "Más" del celular: las secciones que no caben en el tab bar. */
export default async function MasPage({ searchParams }: { searchParams: { rango?: string } }) {
  const rango = rangoDeParams(searchParams);
  const salud = await getSalud();
  const ok = salud.db && salud.operacionesAtoradas === 0;

  return (
    <>
      <nav className="divide-y divide-outline-variant/30 rounded-xl bg-surface-container-low">
        {SECCIONES.filter((s) => !s.esPestana).map((s) => (
          <Link key={s.href} href={`${s.href}?rango=${rango}`} prefetch={false} className={RENGLON}>
            <span className="material-symbols-outlined text-[20px] text-primary">{s.icono}</span>
            <span className="flex-1">{s.texto}</span>
            <span className="material-symbols-outlined text-[20px] text-outline">chevron_right</span>
          </Link>
        ))}
      </nav>
      <div className="divide-y divide-outline-variant/30 rounded-xl bg-surface-container-low">
        <Link href="/config" className={RENGLON}>
          <span className="material-symbols-outlined text-[20px] text-primary">arrow_back</span>
          Volver a Kredired
        </Link>
        <CerrarSesionMonitor className={`${RENGLON} w-full text-left text-error`} />
      </div>
      <p className="text-center font-body-sm text-body-sm text-on-surface-variant">
        <span className={ok ? "text-secondary" : "text-error"}>{ok ? "Sistemas OK" : "Revisar sistema"}</span> · v{salud.version}
      </p>
    </>
  );
}
