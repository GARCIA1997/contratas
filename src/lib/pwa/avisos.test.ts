import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activarAvisos, activarPorDefecto, desactivarAvisos, posponerAvisos } from "@/lib/pwa/avisos";

let suscripcion: { endpoint: string; unsubscribe: () => Promise<void>; toJSON: () => object } | null;
let permiso: NotificationPermission;
let registroOk: boolean;
const subscribe = vi.fn(async () => {
  suscripcion = {
    endpoint: "https://push.example/1",
    unsubscribe: async () => void (suscripcion = null),
    toJSON: () => ({ endpoint: "https://push.example/1" }),
  };
  return suscripcion;
});

beforeEach(() => {
  localStorage.clear();
  subscribe.mockClear();
  suscripcion = null;
  permiso = "granted";
  registroOk = true;
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", {
    get permission() {
      return permiso;
    },
    requestPermission: vi.fn(async () => permiso),
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager: { subscribe, getSubscription: async () => suscripcion } }) },
  });
  vi.stubGlobal("fetch", async (url: string) =>
    url === "/api/push/public-key"
      ? new Response(JSON.stringify({ enabled: true, key: "AAAA" }))
      : new Response("{}", { status: registroOk ? 201 : 500 })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("avisos activos por defecto", () => {
  it("con el permiso ya dado se activan sin preguntar", async () => {
    expect(await activarPorDefecto()).toBe(false);
    expect(subscribe).toHaveBeenCalledOnce();
  });

  it("sin permiso lo ofrece, y respeta «ahora no»", async () => {
    permiso = "default";
    expect(await activarPorDefecto()).toBe(true);
    expect(subscribe).not.toHaveBeenCalled();
    posponerAvisos();
    expect(await activarPorDefecto()).toBe(false);
  });

  it("no reactiva lo que la persona apagó, hasta que lo prenda ella", async () => {
    await activarAvisos();
    await desactivarAvisos();
    subscribe.mockClear();
    expect(await activarPorDefecto()).toBe(false);
    expect(subscribe).not.toHaveBeenCalled();
    expect(await activarAvisos()).toBe("activa");
  });

  it("si el servidor no la registra, no queda como activa", async () => {
    registroOk = false;
    await expect(activarAvisos()).rejects.toThrow();
    expect(suscripcion).toBeNull();
  });
});
