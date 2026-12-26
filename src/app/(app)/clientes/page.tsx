"use client";

import Link from "next/link";
import { Plus, UserSearch } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { CLASE_BOTON_BARRA, NavAcciones } from "@/components/nav-bar";
import { ClientesLista } from "@/components/clientes/clientes-lista";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { getClientes } from "@/lib/offline/repo";

export default function ClientesPage() {
  const claims = useAuthClaims();
  const ownerId = claims.ready ? claims.ownerId : null;
  const esAdmin = claims.ready ? claims.esAdmin : false;

  const clientes = useLiveQuery(
    () => (ownerId ? getClientes(ownerId) : undefined),
    [ownerId]
  );

  return (
    <div className="space-y-4">
      {esAdmin && (
        <NavAcciones>
          <Link href="/clientes/buscar-global" title="Buscar en otras carteras" className={CLASE_BOTON_BARRA}>
            <UserSearch />
            <span className="sr-only">Buscar en otras carteras</span>
          </Link>
          <Link href="/clientes/nuevo" title="Nuevo cliente" className={CLASE_BOTON_BARRA}>
            <Plus />
            <span className="sr-only">Nuevo cliente</span>
          </Link>
        </NavAcciones>
      )}

      {clientes ? (
        <ClientesLista clientes={clientes} />
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">
          Cargando…
        </p>
      )}
    </div>
  );
}
