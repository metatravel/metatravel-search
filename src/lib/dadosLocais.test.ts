import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAVE_DONO, conferirDonoDosDados, limparDadosLocais } from "./dadosLocais";

const SESSAO_SUPABASE = "sb-fakeproj-auth-token";

describe("dados do Buscador guardados no navegador", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem("mt_conexoes_form", '{"origens":["GRU"]}');
    localStorage.setItem("mt_recent_searches", "[]");
    sessionStorage.setItem("mt_explorar_ultimo", "{}");
    localStorage.setItem(SESSAO_SUPABASE, "sessao");
  });

  it("ao sair, apaga só o que é do Buscador e mantém a sessão do Supabase", () => {
    limparDadosLocais();
    expect(localStorage.getItem("mt_conexoes_form")).toBeNull();
    expect(localStorage.getItem("mt_recent_searches")).toBeNull();
    expect(sessionStorage.getItem("mt_explorar_ultimo")).toBeNull();
    expect(localStorage.getItem(SESSAO_SUPABASE)).toBe("sessao");
  });

  it("outra conta entrando apaga os dados da anterior e vira a dona", () => {
    localStorage.setItem(CHAVE_DONO, "conta-a");
    sessionStorage.setItem(CHAVE_DONO, "conta-a");
    conferirDonoDosDados("conta-b");
    expect(localStorage.getItem("mt_conexoes_form")).toBeNull();
    expect(sessionStorage.getItem("mt_explorar_ultimo")).toBeNull();
    expect(localStorage.getItem(CHAVE_DONO)).toBe("conta-b");
    expect(sessionStorage.getItem(CHAVE_DONO)).toBe("conta-b");
    expect(localStorage.getItem(SESSAO_SUPABASE)).toBe("sessao");
  });

  it("a mesma conta mantém o que guardou", () => {
    localStorage.setItem(CHAVE_DONO, "conta-a");
    sessionStorage.setItem(CHAVE_DONO, "conta-a");
    conferirDonoDosDados("conta-a");
    expect(localStorage.getItem("mt_conexoes_form")).toBe('{"origens":["GRU"]}');
    expect(sessionStorage.getItem("mt_explorar_ultimo")).toBe("{}");
  });

  it("dono desconhecido (dados de antes desta versão) é tratado como outra conta", () => {
    conferirDonoDosDados("conta-a");
    expect(localStorage.getItem("mt_conexoes_form")).toBeNull();
    expect(localStorage.getItem(CHAVE_DONO)).toBe("conta-a");
  });

  it("aba antiga com sessionStorage de outra conta é limpa mesmo com o localStorage já trocado", () => {
    localStorage.setItem(CHAVE_DONO, "conta-b");
    sessionStorage.setItem(CHAVE_DONO, "conta-a");
    conferirDonoDosDados("conta-b");
    expect(localStorage.getItem("mt_conexoes_form")).toBe('{"origens":["GRU"]}');
    expect(sessionStorage.getItem("mt_explorar_ultimo")).toBeNull();
    expect(sessionStorage.getItem(CHAVE_DONO)).toBe("conta-b");
  });

  describe("remoção que falha", () => {
    afterEach(() => vi.restoreAllMocks());

    it("não marca a nova conta como dona se os dados da anterior ficaram", () => {
      localStorage.setItem(CHAVE_DONO, "conta-a");
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {});
      conferirDonoDosDados("conta-b");
      expect(localStorage.getItem("mt_conexoes_form")).toBe('{"origens":["GRU"]}');
      expect(localStorage.getItem(CHAVE_DONO)).toBe("conta-a");
    });
  });
});
