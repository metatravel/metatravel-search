import { describe, expect, it } from "vitest";
import { podeCotar } from "./permissao";

describe("podeCotar", () => {
  it("libera cotador e admin, com a mesma regra do backend", () => {
    expect(podeCotar({ app_metadata: { role: "cotador" } })).toBe(true);
    expect(podeCotar({ app_metadata: { role: "admin" } })).toBe(true);
    expect(podeCotar({ app_metadata: { role: "COTADOR" } })).toBe(true);
  });

  it("barra conta sem papel, com outro papel ou sem sessão", () => {
    expect(podeCotar({ app_metadata: {} })).toBe(false);
    expect(podeCotar({ app_metadata: { role: "cliente" } })).toBe(false);
    expect(podeCotar({ app_metadata: { role: 1 } as never })).toBe(false);
    expect(podeCotar(null)).toBe(false);
    expect(podeCotar(undefined)).toBe(false);
  });
});
