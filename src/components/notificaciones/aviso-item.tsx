import type { ComponentProps } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { AlertTriangle, ChartNoAxesCombined, HandCoins, MessageCircle, type LucideIcon } from "lucide-react";
import type { TipoNotificacion } from "@prisma/client";
import type { NotificacionLocal } from "@/lib/offline/db";
import { cn } from "@/lib/utils";

const ICONO: Record<TipoNotificacion, LucideIcon> = {
  COBROS_HOY: HandCoins,
  RESPUESTA_DEUDOR: MessageCircle,
  RESUMEN_SEMANAL: ChartNoAxesCombined,
  INCIDENTE_WHATSAPP: AlertTriangle,
};

export function AvisoItem({
  aviso,
  onClick,
}: {
  aviso: NotificacionLocal;
  onClick: ComponentProps<typeof Link>["onClick"];
}) {
  const Icono = ICONO[aviso.tipo];
  return (
    <Link
      href={aviso.url}
      onClick={onClick}
      className="glass-card flex gap-3 rounded-2xl p-3.5 transition-transform active:scale-[0.99]"
    >
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-full",
          aviso.tipo === "INCIDENTE_WHATSAPP" ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"
        )}
      >
        <Icono className="size-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("text-sm", aviso.leida ? "font-medium" : "font-semibold")}>{aviso.titulo}</span>
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground">
            {format(new Date(aviso.creadaEn), "HH:mm")}
            {!aviso.leida && (
              <span className="size-2 rounded-full bg-primary">
                <span className="sr-only">Sin leer</span>
              </span>
            )}
          </span>
        </span>
        <span className="mt-0.5 block break-words text-sm text-muted-foreground">{aviso.cuerpo}</span>
      </span>
    </Link>
  );
}
