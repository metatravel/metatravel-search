import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { KeyRound } from "lucide-react";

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
      toast.error(error.message);
      return;
    }
    toast.success("Senha definida. Você já está conectado.");
    navigate("/busca");
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1 flex items-center justify-center pt-20 pb-12 px-4">
        <div className="w-full max-w-md">
          <div className="text-center mb-8">
            <KeyRound className="h-10 w-10 text-gold mx-auto mb-3" />
            <h1 className="text-2xl font-bold text-foreground">Definir senha</h1>
          </div>

          {temSessao === false ? (
            <div className="bg-card border border-border rounded-xl p-6 text-center space-y-4 shadow-sm">
              <p className="text-muted-foreground">
                O link de acesso expirou ou já foi usado. Peça um novo convite ao administrador
                ou use a recuperação de senha na tela de login.
              </p>
              <Button variant="outline" onClick={() => navigate("/login")}>Ir para o login</Button>
            </div>
          ) : (
            <form onSubmit={salvar} className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-sm">
              <div className="space-y-2">
                <Label htmlFor="senha">Nova senha</Label>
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
              <div className="space-y-2">
                <Label htmlFor="confirmacao">Confirmar senha</Label>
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
              <Button type="submit" variant="gold" className="w-full" disabled={loading || temSessao === null}>
                {loading ? "Salvando..." : "Salvar senha"}
              </Button>
            </form>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default DefinirSenha;
