import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { LogIn } from "lucide-react";
import { CartaoAcesso } from "@/components/mt/pecas";
import { traduzirErroAuth } from "@/lib/errosAuth";

const Login = () => {
  const navigate = useNavigate();
  const location = useLocation();
  // Rota de onde o usuário veio (RequireAuth). Só aceitamos caminho interno, nunca URL externa.
  const from = (location.state as { from?: unknown } | null)?.from;
  const destinoAposLogin =
    typeof from === "string" && /^\/(?![/\\])/.test(from) ? from : "/busca";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const recuperarSenha = async () => {
    if (!email) {
      toast.error("Informe o e-mail para recuperar a senha.");
      return;
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/definir-senha`,
    });
    if (error) toast.error(traduzirErroAuth(error));
    else toast.success("Se o e-mail estiver cadastrado, você receberá o link para definir a senha.");
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      toast.error(traduzirErroAuth(error));
    } else {
      toast.success("Login realizado!");
      navigate(destinoAposLogin, { replace: true });
    }
  };

  return (
    <CartaoAcesso
      titulo="Entrar no MetaTravel"
      rodape={
        <>
          <p>
            <button
              type="button"
              onClick={recuperarSenha}
              className="font-semibold text-marca underline-offset-4 hover:underline"
            >
              Esqueci minha senha
            </button>
          </p>
          <p>
            Não tem conta?{" "}
            <Link to="/cadastro" className="font-bold text-marca underline-offset-4 hover:underline">
              Cadastre-se
            </Link>
          </p>
        </>
      }
    >
      <form onSubmit={handleLogin} className="space-y-4">
        <div>
          <Label htmlFor="email" className="mb-1.5 block">E-mail</Label>
          <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="password" className="mb-1.5 block">Senha</Label>
          <Input id="password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <Button type="submit" className="w-full" disabled={loading}>
          <LogIn aria-hidden="true" />
          {loading ? "Entrando..." : "Entrar"}
        </Button>
      </form>
    </CartaoAcesso>
  );
};

export default Login;
