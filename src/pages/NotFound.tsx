import { useLocation } from "react-router-dom";
import { useEffect } from "react";
import { Home, MapPinOff } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Estado } from "@/components/mt/pecas";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <Estado
      icone={<MapPinOff />}
      titulo="Página não encontrada"
      acoes={
        // Mesmo destino de antes (link comum para a raiz).
        <a href="/" className={buttonVariants()}>
          <Home aria-hidden="true" /> Voltar para o início
        </a>
      }
    >
      <p>
        Erro 404 · o endereço <code className="mt-iata [overflow-wrap:anywhere]">{location.pathname}</code> não existe.
      </p>
    </Estado>
  );
};

export default NotFound;
