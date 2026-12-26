import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COLOR_BARRA_ESTADO } from "./theme";

function hslAHex(h: number, s: number, l: number): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const canal = (n: number) => {
    const k = (n + h / 30) % 12;
    const valor = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(valor * 255).toString(16).padStart(2, "0");
  };
  return `#${canal(0)}${canal(8)}${canal(4)}`;
}

describe("COLOR_BARRA_ESTADO", () => {
  it("es el mismo color que el fondo de cada tema", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const fondos = Array.from(css.matchAll(/--background: (\d+) (\d+)% (\d+)%;/g), (m) =>
      hslAHex(Number(m[1]), Number(m[2]), Number(m[3]))
    );
    expect(fondos).toEqual([COLOR_BARRA_ESTADO.light, COLOR_BARRA_ESTADO.dark]);
  });

  it("es el mismo color que el fondo del monitor", () => {
    const css = readFileSync("src/app/monitor/monitor.css", "utf8");
    const fondos = Array.from(css.matchAll(/\n {2}background: (#[0-9a-f]{6});/g), (m) => m[1]);
    expect(fondos.slice(0, 2)).toEqual([COLOR_BARRA_ESTADO.monitor, COLOR_BARRA_ESTADO.monitor]);
  });
});
