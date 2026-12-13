import Link from "next/link";
import type { ReactNode } from "react";
import { Crest } from "@/components/Crest";
import { ThemeToggle } from "@/components/ThemeToggle";
import { PrivacyConsent, PrivacyPreferencesButton } from "@/components/PrivacyConsent";

/** Topo e rodapé das páginas do blog, no mesmo estilo do site de vendas. */
export function BlogFrame({ children }: { children: ReactNode }) {
  return (
    <div className="blog-page">
      <header className="blog-header">
        <Link href="/" className="lp-brand" aria-label="Central School: página inicial">
          <Crest size={34} />
          <div><b>Central School</b><small>ENGLISH AS A LIFESTYLE</small></div>
        </Link>
        <nav className="blog-nav" aria-label="Navegação do blog">
          <Link href="/">Início</Link>
          <Link href="/blog">Blog</Link>
        </nav>
        <div className="blog-header-cta">
          <ThemeToggle />
          <Link href="/experimente" className="btn primary">Testar grátis</Link>
        </div>
      </header>

      <main className="blog-main">{children}</main>

      <footer className="lp-footer blog-footer">
        <Link href="/" className="lp-brand"><Crest size={30} /><div><b>Central School</b><small>ENGLISH AS A LIFESTYLE</small></div></Link>
        <div className="lp-footer-links">
          <Link href="/">Início</Link>
          <Link href="/blog">Blog</Link>
          <Link href="/login">Área do aluno</Link>
          <Link href="/privacidade">Privacidade</Link>
          <PrivacyPreferencesButton />
        </div>
        <div>© {new Date().getFullYear()} Central School · Desenvolvido por <a href="https://bigbangagencia.com.br" target="_blank" rel="noopener">Big Bang Agência</a> ❤️</div>
      </footer>
      <PrivacyConsent />
    </div>
  );
}

/** Convite para o teste grátis, no fim da lista e de cada post. */
export function BlogTrialCta() {
  return (
    <aside className="blog-cta">
      <div>
        <span className="lp-eyebrow">Pratique o que acabou de ver</span>
        <h2>Inglês um pouco a cada dia</h2>
        <p>Trilha do seu nível, conversa com IA, situações reais e jogos. Conheça a plataforma por 7 dias, sem cartão.</p>
      </div>
      <Link href="/experimente" className="btn primary">Começar meus 7 dias grátis →</Link>
    </aside>
  );
}
