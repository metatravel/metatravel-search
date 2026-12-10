import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Props = {
  onClose: () => void;
  /** id do elemento que dá nome ao diálogo (título) */
  labelledBy: string;
  className?: string;
  children: ReactNode;
};

const FOCAVEIS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Diálogo acessível sem dependência extra:
 * - role="dialog" + aria-modal + aria-labelledby
 * - Esc fecha; clique no fundo fecha
 * - foco entra no diálogo ao abrir e fica preso nele (Tab/Shift+Tab)
 * - foco volta para o elemento que abriu ao fechar
 * - trava o scroll da página enquanto aberto
 */
const Modal = ({ onClose, labelledBy, className, children }: Props) => {
  const painelRef = useRef<HTMLDivElement>(null);
  // onClose costuma ser uma arrow nova a cada render; guardamos em ref para o efeito
  // de foco rodar uma vez só (na abertura), não a cada re-render do pai.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    const painel = painelRef.current;
    const primeiro = painel?.querySelector<HTMLElement>(FOCAVEIS);
    (primeiro ?? painel)?.focus();

    const scrollAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !painel) return;
      const focaveis = Array.from(painel.querySelectorAll<HTMLElement>(FOCAVEIS));
      if (!focaveis.length) { e.preventDefault(); return; }
      const first = focaveis[0];
      const last = focaveis[focaveis.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = scrollAnterior;
      anterior?.focus?.();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={onClose}>
      <div
        ref={painelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={cn("relative bg-card border border-border shadow rounded-lg w-full outline-none", className)}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
};

export default Modal;
