import { describe, expect, it } from "vitest";
import { traduzirErroAuth } from "./errosAuth";

describe("traduzirErroAuth", () => {
  it("usa o código do erro quando existe, com a mensagem inteira", () => {
    expect(traduzirErroAuth({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe("E-mail ou senha incorretos.");
    expect(traduzirErroAuth({ code: "email_not_confirmed" })).toBe(
      "Confirme seu e-mail antes de entrar. O link está na mensagem que enviamos (veja também o spam).",
    );
    expect(traduzirErroAuth({ code: "over_email_send_rate_limit" })).toBe(
      "Muitos e-mails enviados em pouco tempo. Aguarde alguns minutos e tente de novo.",
    );
  });

  it("o código vale mais que um texto que diria outra coisa", () => {
    expect(traduzirErroAuth({ code: "invalid_credentials", message: "User already registered" })).toBe("E-mail ou senha incorretos.");
  });

  it("senha: repete o mínimo que o servidor mandou e não inventa regra fixa", () => {
    expect(traduzirErroAuth({ code: "weak_password", message: "Password should be at least 6 characters." })).toBe(
      "A senha precisa ter pelo menos 6 caracteres.",
    );
    expect(traduzirErroAuth({ message: "Password should be at least 10 characters" })).toBe("A senha precisa ter pelo menos 10 caracteres.");
    const fraca = traduzirErroAuth({ code: "weak_password", message: "Password is known to be weak and easy to guess" });
    expect(fraca).toBe("Senha fraca. Escolha uma senha mais longa e difícil de adivinhar.");
    expect(fraca).not.toMatch(/\d/);
  });

  it("reconhece o texto quando o código falta ou é desconhecido", () => {
    expect(traduzirErroAuth({ message: "Error sending confirmation email" })).toBe(
      "Não conseguimos enviar o e-mail agora. Tente de novo em alguns minutos.",
    );
    expect(traduzirErroAuth({ message: "Error sending recovery email" })).toBe(
      "Não conseguimos enviar o e-mail agora. Tente de novo em alguns minutos.",
    );
    expect(traduzirErroAuth({ code: "unexpected_failure", message: "User already registered" })).toBe(
      "Este e-mail já tem conta. Entre ou use \"Esqueci minha senha\".",
    );
    expect(traduzirErroAuth({ message: "Email rate limit exceeded" })).toBe("Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.");
  });

  it("não traduz o que não reconhece e tem resposta para erro vazio", () => {
    expect(traduzirErroAuth({ message: "Something new" })).toBe("Something new");
    expect(traduzirErroAuth({ message: "Email address is registered elsewhere" })).toBe("Email address is registered elsewhere");
    expect(traduzirErroAuth({})).toBe("Algo deu errado. Tente de novo.");
    expect(traduzirErroAuth(null)).toBe("Algo deu errado. Tente de novo.");
  });
});
