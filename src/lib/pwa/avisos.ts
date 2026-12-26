/**
 * Avisos push de este teléfono: suscribirlo, darlo de baja y saber si toca
 * activarlo solo. El permiso lo da la persona con un toque (iOS lo exige);
 * a partir de ahí se quedan activos hasta que ella misma los apague.
 */
export type EstadoAvisos = "no-soportado" | "deshabilitado" | "bloqueado" | "activa" | "inactiva";

const CLAVE_APAGADOS = "kredired:avisos-apagados";
const CLAVE_POSPUESTO = "kredired:avisos-banner-oculto-hasta";
/** Si dice "ahora no", no se le vuelve a insistir por 2 semanas. */
const DIAS_POSPUESTO = 14;

function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function guardar(clave: string, valor: string | null) {
  try {
    if (valor === null) localStorage.removeItem(clave);
    else localStorage.setItem(clave, valor);
  } catch {
    // Sin storage (modo privado) solo se pierde la preferencia: se vuelve a
    // ofrecer en la siguiente sesión.
  }
}

function leer(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}

/** Los apagó a propósito en este teléfono: no se reactivan ni se ofrecen. */
export const avisosApagados = () => leer(CLAVE_APAGADOS) === "1";
export const avisosPospuestos = (ahora = Date.now()) => ahora < Number(leer(CLAVE_POSPUESTO) ?? 0);
export const posponerAvisos = (ahora = Date.now()) =>
  guardar(CLAVE_POSPUESTO, String(ahora + DIAS_POSPUESTO * 86_400_000));

async function clavePublica(): Promise<string | null> {
  const res = await fetch("/api/push/public-key");
  if (!res.ok) throw new Error("No se pudo consultar la configuración de avisos");
  const data: { enabled: boolean; key?: string } = await res.json();
  return data.enabled && data.key ? data.key : null;
}

export async function estadoAvisos(): Promise<EstadoAvisos> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return "no-soportado";
  if (!(await clavePublica())) return "deshabilitado";
  if (Notification.permission === "denied") return "bloqueado";
  const reg = await navigator.serviceWorker.ready;
  return (await reg.pushManager.getSubscription()) ? "activa" : "inactiva";
}

/** Pide permiso si hace falta (requiere un toque) y suscribe este teléfono. */
export async function activarAvisos(): Promise<EstadoAvisos> {
  // Primero el permiso: iOS lo rechaza si antes hubo una espera de red.
  const permiso = await Notification.requestPermission();
  // "default" = cerró la pregunta sin responder: se puede volver a pedir.
  if (permiso !== "granted") return permiso === "denied" ? "bloqueado" : "inactiva";
  const clave = await clavePublica();
  if (!clave) throw new Error("Push no configurado");
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(clave),
  });
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sub.toJSON()),
  });
  if (!res.ok) {
    // Sin registro en el servidor, "activa" sería mentira: nunca llegaría nada.
    await sub.unsubscribe();
    throw new Error("No se pudo registrar el teléfono");
  }
  guardar(CLAVE_APAGADOS, null);
  return "activa";
}

export async function desactivarAvisos(): Promise<void> {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    await sub.unsubscribe();
  }
  guardar(CLAVE_APAGADOS, "1");
}

/**
 * Al abrir la app: con el permiso ya dado, activa los avisos sin preguntar.
 * Devuelve true si falta el permiso y conviene ofrecerlo.
 */
export async function activarPorDefecto(): Promise<boolean> {
  if (avisosApagados() || (await estadoAvisos()) !== "inactiva") return false;
  if (Notification.permission === "granted") {
    await activarAvisos();
    return false;
  }
  return !avisosPospuestos();
}
