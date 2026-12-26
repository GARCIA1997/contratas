"use client";

import { signOut } from "next-auth/react";

export function CerrarSesionMonitor({ className }: { className: string }) {
  return (
    <button type="button" onClick={() => signOut({ callbackUrl: "/monitor/login" })} className={className}>
      <span className="material-symbols-outlined text-[18px]">logout</span>
      <span>Cerrar sesión</span>
    </button>
  );
}
