/** Respuesta inmediata al tocar una sección: las consultas pueden tardar. */
export default function CargandoPanel() {
  return (
    <div role="status" aria-label="Cargando" className="flex flex-col gap-space-md">
      {["h-20", "h-40", "h-64"].map((alto) => (
        <div key={alto} className={`${alto} animate-pulse rounded-xl bg-surface-container-low`} />
      ))}
    </div>
  );
}
