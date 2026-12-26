"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { TabBar } from "@/components/tab-bar";
import { NAV_ITEMS as items } from "@/components/nav-items";
import { esPantallaRaiz } from "@/lib/navegacion";

export function BottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const visible = esPantallaRaiz(pathname);

  // El prefetch automático de <Link> (en viewport) no siempre alcanza a
  // poblar la caché del service worker a tiempo — al ser la navegación
  // principal de la app, forzarlo aquí garantiza que las 5 pestañas
  // funcionen sin conexión desde el primer momento, no solo tras visitarlas.
  useEffect(() => {
    for (const { href } of items) {
      if (href !== pathname) router.prefetch(href);
    }
  }, [router, pathname]);

  return (
    // md:hidden: a partir de tablet la navegación vive en SidebarNav. Se
    // monta siempre, también oculta, para que el prefetch siga corriendo.
    <TabBar
      items={items}
      visible={visible}
      esActivo={(href) => (href === "/" ? pathname === "/" : pathname.startsWith(href))}
      className="md:hidden"
    />
  );
}
