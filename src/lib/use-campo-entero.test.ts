import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useCampoEntero } from "./use-campo-entero";

let raiz: Root;
let caja: HTMLDivElement;
let valor: number;
let cambiarPorFuera: (n: number) => void;

function Prueba() {
  const [n, setN] = useState(14);
  valor = n;
  cambiarPorFuera = setN;
  return createElement("input", useCampoEntero(n, setN));
}

function escribir(texto: string) {
  const campo = caja.querySelector("input")!;
  const asignar = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    asignar.call(campo, texto);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return campo.value;
}

describe("useCampoEntero", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    caja = document.createElement("div");
    raiz = createRoot(caja);
    act(() => raiz.render(createElement(Prueba)));
  });
  afterEach(() => act(() => raiz.unmount()));

  it("se queda vacío al borrarlo y acepta otra cifra", () => {
    expect(escribir("")).toBe("");
    expect(valor).toBe(0);
    expect(escribir("20")).toBe("20");
    expect(valor).toBe(20);
  });

  it("no corrige lo escrito aunque esté fuera de rango", () => {
    expect(escribir("999")).toBe("999");
    expect(valor).toBe(999);
  });

  it("toma el valor nuevo si cambia por fuera del campo", () => {
    escribir("");
    act(() => cambiarPorFuera(12));
    expect(caja.querySelector("input")!.value).toBe("12");
  });
});
