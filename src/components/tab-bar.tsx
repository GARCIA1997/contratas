import Link from "next/link";
import type { NavItem } from "@/components/nav-items";
import { cn } from "@/lib/utils";

/**
 * Tab bar inferior, compartida por la app y el monitor.
 *
 * En una pantalla de detalle se desliza fuera en vez de desmontarse: así se
 * anima al volver. `invisible` la saca también del foco y del lector de
 * pantalla.
 */
export function TabBar({
  items,
  esActivo,
  visible,
  prefetch,
  className,
}: {
  items: NavItem[];
  esActivo: (href: string) => boolean;
  visible: boolean;
  /** `false` si precargar cada pestaña cuesta consultas al servidor. */
  prefetch?: boolean;
  className: string;
}) {
  return (
    <nav
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] transition-[transform,visibility] duration-300 ease-out motion-reduce:transition-none",
        !visible && "invisible translate-y-full",
        className
      )}
    >
      <ul className="glass glass-nav mx-auto flex max-w-lg items-stretch justify-around rounded-[1.75rem] px-1 py-1.5 shadow-[0_8px_32px_-8px_rgba(0,0,0,0.25)]">
        {items.map(({ href, label, icon: Icon }) => {
          const active = esActivo(href);
          return (
            <li key={href} className="min-w-0 flex-1">
              <Link
                href={href}
                prefetch={prefetch}
                className={cn(
                  "relative flex flex-col items-center gap-0.5 rounded-2xl py-2 text-[10px] font-medium leading-none tracking-tight transition-all duration-300",
                  active
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {active && (
                  <span className="absolute inset-x-0.5 inset-y-0.5 -z-10 rounded-2xl bg-primary/12 ring-1 ring-primary/15" />
                )}
                <Icon className="size-5" strokeWidth={active ? 2.3 : 2} />
                <span className="max-w-full truncate px-0.5 leading-tight">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
