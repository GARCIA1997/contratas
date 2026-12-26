import { useCallback, useState } from "react";
import type { Errores } from "@/lib/validar-captura";

/** Errores por campo de un formulario. La clave es el `id` del campo. */
export function useErrores() {
  const [errores, setErrores] = useState<Errores>({});

  /** Los pinta y lleva al primero. Devuelve `true` si había alguno. */
  const mostrar = useCallback((nuevos: Errores) => {
    setErrores(nuevos);
    const [primero] = Object.keys(nuevos);
    if (!primero) return false;
    const campo = document.getElementById(primero);
    campo?.focus({ preventScroll: true });
    campo?.scrollIntoView({ block: "center", behavior: "smooth" });
    return true;
  }, []);

  /** Se llama al corregir un campo: su error deja de aplicar. */
  const limpiar = useCallback((...campos: string[]) => {
    setErrores((previos) =>
      campos.some((c) => c in previos)
        ? Object.fromEntries(Object.entries(previos).filter(([c]) => !campos.includes(c)))
        : previos
    );
  }, []);

  return { errores, mostrar, limpiar };
}
