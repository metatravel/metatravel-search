import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

type Props = {
  onClose: () => void;
  /** id do elemento que dá nome ao diálogo (título) */
  labelledBy: string;
  className?: string;
  children: ReactNode;
};

const FOCAVEIS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

/** Elementos realmente navegáveis por Tab: visíveis e sem tabindex negativo. */
function focaveisDe(raiz: HTMLElement): HTMLElement[] {
  return Array.from(raiz.querySelectorAll<HTMLElement>(FOCAVEIS)).filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el.closest("[inert]") || el.getAttribute("aria-hidden") === "true") return false;
    return el.getClientRects().length > 0;
  });
}

/**
 * Diálogo acessível sem dependência extra:
 * - renderizado em portal no body; o resto da página fica `inert` enquanto aberto
 *   (leitor de tela e foco programático não alcançam o fundo)
 * - role="dialog" + aria-modal + aria-labelledby
 * - Esc fecha; clique no fundo fecha
 * - foco entra no diálogo ao abrir e fica preso nele (Tab/Shift+Tab, foco perdido volta)
 * - foco volta para o elemento que abriu ao fechar
 * - trava o scroll da página enquanto aberto
 */
const Modal = ({ onClose, labelledBy, className, children }: Props) => {
  const painelRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  // onClose costuma ser uma arrow nova a cada render; guardamos em ref para o efeito
  // de foco rodar uma vez só (na abertura), não a cada re-render do pai.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    const painel = painelRef.current;
    const overlay = overlayRef.current;
    if (!painel || !overlay) return;

    // Torna inerte tudo que não é o diálogo (lembrando quem já era inerte antes).
    const inertizados: Element[] = [];
    for (const el of Array.from(document.body.children)) {
      if (el === overlay || el.hasAttribute("inert")) continue;
      el.setAttribute("inert", "");
      inertizados.push(el);
    }

    (focaveisDe(painel)[0] ?? painel).focus();

    const scrollAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const focaveis = focaveisDe(painel);
      if (!focaveis.length) { e.preventDefault(); painel.focus(); return; }
      const first = focaveis[0];
      const last = focaveis[focaveis.length - 1];
      const ativo = document.activeElement;
      const dentro = ativo instanceof Node && painel.contains(ativo) && ativo !== painel;
      if (!dentro) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (e.shiftKey && ativo === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && ativo === last) { e.preventDefault(); first.focus(); }
    };
    // Foco que escapar do diálogo (clique programático, extensão) é trazido de volta.
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof Node && !painel.contains(e.target)) {
        (focaveisDe(painel)[0] ?? painel).focus();
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      for (const el of inertizados) el.removeAttribute("inert");
      document.body.style.overflow = scrollAnterior;
      anterior?.focus?.();
    };
  }, []);

  return createPortal(
    <div ref={overlayRef} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={onClose}>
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
    </div>,
    document.body,
  );
};

export default Modal;
