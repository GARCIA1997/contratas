"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BarraGuardar } from "@/components/formularios/barra-guardar";
import { Campo } from "@/components/formularios/campo";
import { CampoMonto } from "@/components/formularios/campo-monto";
import { Formulario, Seccion } from "@/components/formularios/formulario";
import { Input } from "@/components/ui/input";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { syncAll } from "@/lib/offline/sync";
import { guardarOperacion } from "@/lib/offline/guardar";
import { mensajeDeError } from "@/lib/offline/conexion";
import { useIdempotencia } from "@/lib/offline/use-idempotencia";
import { rutas } from "@/lib/rutas";
import { useErrores } from "@/lib/use-errores";
import { soloErrores } from "@/lib/validar-captura";
import { useCerrarHacia } from "@/lib/use-navegacion";

export type DeudorInicial = {
  id: string;
  nombre: string;
  telefono: string | null;
  deudaInicial: number;
  notas: string | null;
};

export function DeudorForm({ inicial }: { inicial?: DeudorInicial }) {
  const router = useRouter();
  const cerrarHacia = useCerrarHacia();
  const claims = useAuthClaims();
  const idem = useIdempotencia();
  const editando = !!inicial;

  const [nombre, setNombre] = useState(inicial?.nombre ?? "");
  const [telefono, setTelefono] = useState(inicial?.telefono ?? "");
  const [deudaInicial, setDeudaInicial] = useState(
    inicial ? String(inicial.deudaInicial) : ""
  );
  const [notas, setNotas] = useState(inicial?.notas ?? "");
  const { errores, mostrar, limpiar } = useErrores();
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mostrar(soloErrores({ nombre: !nombre.trim() && "Escribe el nombre" }))) return;

    setGuardando(true);

    const datos = {
      nombre: nombre.trim(),
      telefono: telefono.trim() || null,
      deudaInicial: Number(deudaInicial),
      notas: notas.trim() || null,
    };

    const ownerId = claims.ready ? claims.ownerId : null;
    // Id generado aquí también con señal: si la petición se cae a medio
    // camino y pasa a la cola, el servidor reconoce el alta en vez de
    // duplicarla (ver guardar.ts).
    const id = editando ? inicial!.id : crypto.randomUUID();
    try {
      const r = await guardarOperacion({
        ownerId,
        clave: idem.clave(),
        lote: [
          editando
            ? { type: "deudor.editar", payload: { deudorId: id, input: datos } }
            : { type: "deudor.crear", payload: { id, ownerId, ...datos } },
        ],
      });
      idem.confirmado();
      if (r.enServidor && ownerId) await syncAll(ownerId, { forzar: true });
      await cerrarHacia(rutas.deudor(id));
      if (r.enServidor) router.refresh();
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="space-y-4 md:max-w-xl">
      <Formulario onSubmit={onSubmit} onCampo={limpiar}>
        <Seccion titulo="Deuda">
          <Campo id="deuda" label="Deuda inicial">
            <CampoMonto id="deuda" grande placeholder="0" value={deudaInicial} onChange={setDeudaInicial} />
          </Campo>
        </Seccion>

        <Seccion titulo="Deudor">
          <Campo id="nombre" label="Nombre" error={errores.nombre}>
            <Input id="nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre y apellido" />
          </Campo>
          <Campo id="telefono" label="Teléfono">
            <Input id="telefono" type="tel" inputMode="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} placeholder="Para recordatorios por WhatsApp" />
          </Campo>
          <Campo id="notas" label="Notas">
            <Input id="notas" value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Opcional" />
          </Campo>
        </Seccion>

        <BarraGuardar
          texto={editando ? "Guardar cambios" : "Crear deudor"}
          guardando={guardando}
          error={error}
        />
      </Formulario>
    </div>
  );
}
