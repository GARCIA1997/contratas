"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { CLASE_BOTON_BARRA } from "@/components/nav-bar";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { syncAll } from "@/lib/offline/sync";
import { guardarOperacion } from "@/lib/offline/guardar";
import { mensajeDeError } from "@/lib/offline/conexion";
import { avisar, confirmar } from "@/lib/dialogo";
import { useCerrarHacia } from "@/lib/use-navegacion";
import { cn } from "@/lib/utils";

export function EliminarCliente({
  id,
  deshabilitado,
}: {
  id: string;
  deshabilitado: boolean;
}) {
  const router = useRouter();
  const cerrarHacia = useCerrarHacia();
  const claims = useAuthClaims();
  const [borrando, setBorrando] = useState(false);

  async function eliminar() {
    if (deshabilitado) {
      void avisar("El cliente tiene contratas y no puede eliminarse.");
      return;
    }
    if (!(await confirmar("¿Eliminar este cliente?", { aceptar: "Eliminar", peligro: true }))) return;
    setBorrando(true);

    const ownerId = claims.ready ? claims.ownerId : null;
    try {
      const r = await guardarOperacion({
        ownerId,
        clave: crypto.randomUUID(),
        lote: [{ type: "cliente.eliminar", payload: { clienteId: id } }],
      });
      if (r.enServidor && ownerId) await syncAll(ownerId, { forzar: true });
      await cerrarHacia("/clientes");
      if (r.enServidor) router.refresh();
    } catch (e) {
      setBorrando(false);
      void avisar(mensajeDeError(e, "No se pudo eliminar."));
    }
  }

  return (
    <button
      type="button"
      onClick={eliminar}
      disabled={borrando || deshabilitado}
      title={deshabilitado ? "Tiene contratas asociadas" : "Eliminar"}
      className={cn(CLASE_BOTON_BARRA, "text-destructive hover:text-destructive")}
    >
      <Trash2 />
      <span className="sr-only">Eliminar cliente</span>
    </button>
  );
}
