import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Plane } from "lucide-react";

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
    if (error) toast.error(error.message);
    else toast.success("Se o e-mail estiver cadastrado, você receberá o link para definir a senha.");
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Login realizado!");
      navigate(destinoAposLogin, { replace: true });
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1 flex items-center justify-center pt-20 pb-12 px-4">
        <div className="w-full max-w-md">
          <div className="text-center mb-8">
            <Plane className="h-10 w-10 text-gold mx-auto mb-3" />
            <h1 className="text-2xl font-bold text-foreground">Entrar no MetaTravel</h1>
          </div>
          <form onSubmit={handleLogin} className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-sm">
            <div className="space-y-2">
              <Label htmlFor="email">E-mail</Label>
              <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Senha</Label>
              <Input id="password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <Button type="submit" variant="gold" className="w-full" disabled={loading}>
              {loading ? "Entrando..." : "Entrar"}
            </Button>
            <p className="text-sm text-center text-muted-foreground">
              <button type="button" onClick={recuperarSenha} className="text-gold font-medium hover:underline">
                Esqueci minha senha
              </button>
            </p>
            <p className="text-sm text-center text-muted-foreground">
              Não tem conta?{" "}
              <Link to="/cadastro" className="text-gold font-medium hover:underline">Cadastre-se</Link>
            </p>
          </form>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Login;
