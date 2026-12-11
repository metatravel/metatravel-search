import { describe, expect, it } from "vitest";
import { formatDataBR } from "./datas";

describe("formatDataBR", () => {
  it("não volta um dia no fuso do Brasil (bug do Histórico: 15/03 aparecia 14/03)", () => {
    expect(formatDataBR("2027-03-15")).toBe("15/03/2027");
    expect(formatDataBR("2027-01-01")).toBe("01/01/2027");
  });
  it("aceita data com hora vinda da API", () => {
    expect(formatDataBR("2027-03-15T00:00:00")).toBe("15/03/2027");
  });
});
