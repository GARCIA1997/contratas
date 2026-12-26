"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BottomNav } from "@/components/bottom-nav";
import { NavBar } from "@/components/nav-bar";
import { SidebarNav } from "@/components/sidebar-nav";
import { OfflineBootstrap } from "@/components/offline/offline-bootstrap";
import { OfflineToast } from "@/components/offline/offline-toast";
import { InstalarAndroidBanner } from "@/components/pwa/instalar-android-banner";
import { AbrirEnAppElegida } from "@/components/whatsapp/abrir-en-app-elegida";
import { DialogoGlobal } from "@/components/ui/dialogo-global";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { esPantallaRaiz } from "@/lib/navegacion";
import { cn } from "@/lib/utils";

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const claims = useAuthClaims();
  const router = useRouter();
  const conTabBar = esPantallaRaiz(usePathname());

  const ownerId = claims.ready ? claims.ownerId : null;

  useEffect(() => {
    if (claims.ready && !ownerId) {
      router.replace("/login");
    }
  }, [claims.ready, ownerId, router]);

  // Nota: este gate es solo de UI para decidir qué renderizar sin depender
  // de un round-trip al servidor (funciona offline con claims cacheados).
  // La autorización real sigue viviendo en requireUser/requireAdmin de cada
  // API route — este chequeo no reemplaza esa barrera.
  if (!claims.ready || !ownerId) {
    return null;
  }

  return (
    // md:flex + SidebarNav: a partir de tablet la navegación pasa a un
    // sidebar fijo a la izquierda (BottomNav se oculta) y el contenido usa
    // el ancho disponible en vez de quedar centrado a 512px. Sin prefijo
    // `md:`/`lg:` nada cambia — el celular queda pixel-igual.
    <div className="min-h-dvh md:flex">
      <DialogoGlobal />
      <OfflineToast />
      <InstalarAndroidBanner />
      <OfflineBootstrap ownerId={ownerId} />
      <AbrirEnAppElegida />
      <SidebarNav />
      <div className="min-w-0 flex-1">
        <NavBar ownerId={ownerId}>
          <main
            className={cn(
              "mx-auto max-w-lg px-4 pt-2 md:max-w-3xl md:pb-8 lg:max-w-5xl",
              // El hueco de abajo es para el tab bar; sin él sobraba media pantalla.
              conTabBar ? "pb-32" : "pb-[calc(env(safe-area-inset-bottom)+2rem)]"
            )}
          >
            {children}
          </main>
        </NavBar>
      </div>
      <BottomNav />
    </div>
  );
}
