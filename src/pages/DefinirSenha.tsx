import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { KeyRound, LogIn } from "lucide-react";
import { CartaoAcesso } from "@/components/mt/pecas";
import { traduzirErroAuth } from "@/lib/errosAuth";

/**
 * Define (ou redefine) a senha de um usuário que chegou por link de convite
 * ou de recuperação do Supabase. O supabase-js lê o token do link e cria a
 * sessão; aqui só gravamos a senha nova.
 */
const DefinirSenha = () => {
  const navigate = useNavigate();
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [loading, setLoading] = useState(false);
  const [temSessao, setTemSessao] = useState<boolean | null>(null);

  useEffect(() => {
    let ativo = true;
    const verificar = async () => {
      const { data } = await supabase.auth.getSession();
      if (ativo) setTemSessao(!!data.session);
    };
    verificar();
    const { data: sub } = supabase.auth.onAuthStateChange((_evento, session) => {
      if (ativo) setTemSessao(!!session);
    });
    return () => {
      ativo = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (senha.length < 8) {
      toast.error("A senha precisa ter pelo menos 8 caracteres.");
      return;
    }
    if (senha !== confirmacao) {
      toast.error("As senhas não conferem.");
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password: senha });
    setLoading(false);
    if (error) {
      toast.error(traduzirErroAuth(error));
      return;
    }
    toast.success("Senha definida. Você já está conectado.");
    navigate("/busca");
  };

  return (
    <CartaoAcesso titulo="Definir senha">
      {temSessao === false ? (
        <>
          <p className="mt-aviso justify-center text-center">
            O link de acesso expirou ou já foi usado. Peça um novo convite ao administrador
            ou use a recuperação de senha na tela de login.
          </p>
          <Button className="mt-5 w-full" onClick={() => navigate("/login")}>
            <LogIn aria-hidden="true" />
            Ir para o login
          </Button>
        </>
      ) : (
        <form onSubmit={salvar} className="space-y-4">
          <div>
            <Label htmlFor="senha" className="mb-1.5 block">Nova senha</Label>
            <Input
              id="senha"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="confirmacao" className="mb-1.5 block">Confirmar senha</Label>
            <Input
              id="confirmacao"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmacao}
              onChange={(e) => setConfirmacao(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full" disabled={loading || temSessao === null}>
            <KeyRound aria-hidden="true" />
            {loading ? "Salvando..." : "Salvar senha"}
          </Button>
        </form>
      )}
    </CartaoAcesso>
  );
};

export default DefinirSenha;
