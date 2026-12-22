import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { UserPlus } from "lucide-react";
import { CartaoAcesso } from "@/components/mt/pecas";
import { traduzirErroAuth } from "@/lib/errosAuth";

const Cadastro = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: window.location.origin },
    });
    setLoading(false);
    if (error) {
      toast.error(traduzirErroAuth(error));
    } else {
      toast.success("Conta criada! Enviamos um link de confirmação para o seu e-mail.");
      navigate("/login");
    }
  };

  return (
    <CartaoAcesso
      titulo="Criar conta no MetaTravel"
      rodape={
        <p>
          Já tem conta?{" "}
          <Link to="/login" className="font-bold text-marca underline-offset-4 hover:underline">
            Entrar
          </Link>
        </p>
      }
    >
      <p role="note" className="mt-aviso mb-5 text-sm leading-relaxed">
        As cotações do Buscador serão liberadas em breve. Crie sua conta agora e use o mesmo e-mail e senha quando abrirem.
      </p>
      <form onSubmit={handleSignup} className="space-y-4">
        <div>
          <Label htmlFor="email" className="mb-1.5 block">E-mail</Label>
          <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="password" className="mb-1.5 block">Senha (mínimo 6 caracteres)</Label>
          <Input id="password" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <Button type="submit" variant="gold" className="w-full" disabled={loading}>
          <UserPlus aria-hidden="true" />
          {loading ? "Criando conta..." : "Cadastrar"}
        </Button>
      </form>
    </CartaoAcesso>
  );
};

export default Cadastro;
