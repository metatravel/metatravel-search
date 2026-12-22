import { describe, expect, it } from "vitest";
import { traduzirErroAuth } from "./errosAuth";

describe("traduzirErroAuth", () => {
  it("usa o código do erro quando existe", () => {
    expect(traduzirErroAuth({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe("E-mail ou senha incorretos.");
    expect(traduzirErroAuth({ code: "email_not_confirmed" })).toMatch(/^Confirme seu e-mail/);
    expect(traduzirErroAuth({ code: "over_email_send_rate_limit" })).toMatch(/^Muitos e-mails/);
  });

  it("reconhece o texto quando o código falta ou é desconhecido", () => {
    expect(traduzirErroAuth({ message: "Error sending confirmation email" })).toMatch(/^Não conseguimos enviar o e-mail/);
    expect(traduzirErroAuth({ code: "unexpected_failure", message: "User already registered" })).toMatch(/^Este e-mail já tem conta/);
  });

  it("mantém o texto original quando não reconhece e tem resposta para erro vazio", () => {
    expect(traduzirErroAuth({ message: "Something new" })).toBe("Something new");
    expect(traduzirErroAuth({})).toBe("Algo deu errado. Tente de novo.");
    expect(traduzirErroAuth(null)).toBe("Algo deu errado. Tente de novo.");
  });
});
