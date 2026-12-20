/**
 * Normaliza texto para comparar nombres sin que importen acentos, mayúsculas
 * ni espacios extra — en campo el mismo cliente puede quedar capturado como
 * "José Pérez" o "jose perez" según quién lo haya escrito.
 */
export function normalizarTexto(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Deja solo dígitos — para comparar teléfonos sin importar espacios, guiones o +52. */
export function soloDigitos(s: string): string {
  return s.replace(/\D/g, "");
}

/**
 * ¿El texto coincide con lo que se escribió en un buscador? Sin importar
 * acentos, mayúsculas, espacios de más ni el orden de las palabras:
 * "perez jose", "José Pérez" y "jose  PEREZ" encuentran a "José Pérez".
 * Cada palabra buscada debe aparecer (al inicio o dentro de alguna palabra).
 * Si se escriben 3+ dígitos y nada más, también busca en los teléfonos.
 */
export function coincideBusqueda(
  textos: string | (string | null | undefined)[],
  consulta: string,
  telefonos: (string | null | undefined)[] = []
): boolean {
  const q = normalizarTexto(consulta).replace(/\s+/g, " ");
  if (!q) return true;
  const lista = (Array.isArray(textos) ? textos : [textos]).filter((t): t is string => !!t);
  const digitos = soloDigitos(q);
  if (digitos.length >= 3 && digitos.length === q.replace(/[\s\-+()]/g, "").length) {
    if (telefonos.some((t) => !!t && soloDigitos(t).includes(digitos))) return true;
  }
  const texto = normalizarTexto(lista.join(" ")).replace(/\s+/g, " ");
  return q.split(" ").every((palabra) => texto.includes(palabra));
}
