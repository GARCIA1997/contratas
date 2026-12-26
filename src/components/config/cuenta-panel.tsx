"use client";

import { signOut, useSession } from "next-auth/react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { VersionBadge } from "@/components/version-badge";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";

/** Quién tiene la sesión, con qué rol, qué versión corre y cómo salir. */
export function CuentaPanel() {
  const claims = useAuthClaims();
  const { data: session } = useSession();
  const nombre = claims.ready ? claims.nombre : null;
  // Sin señal no hay sesión de NextAuth: el rol sale de los claims guardados.
  const rolLocal = claims.ready && claims.esAdmin ? "ADMIN" : "VIEWER";
  const rol = session?.user?.rol ?? rolLocal;

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{nombre ?? "Mi cuenta"}</p>
            <VersionBadge />
          </div>
          <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
            {rol}
          </span>
        </div>
        <Button
          variant="outline"
          className="w-full text-destructive"
          onClick={() => signOut({ callbackUrl: "/login" })}
        >
          <LogOut className="size-4" /> Cerrar sesión
        </Button>
      </CardContent>
    </Card>
  );
}
