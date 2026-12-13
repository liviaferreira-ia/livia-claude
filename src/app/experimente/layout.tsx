import type { Metadata } from "next";

// A página é client component e não pode exportar metadata; o layout faz isso por ela (SEO, 13/12/2026).
export const metadata: Metadata = {
  title: "Teste grátis por 7 dias | Central School",
  description: "Crie sua conta e pratique inglês por 7 dias na plataforma da Central School: trilha do seu nível, conversa com IA, situações reais e jogos. Sem cartão e sem cobrança automática.",
  alternates: { canonical: "/experimente" },
};

export default function ExperimenteLayout({ children }: LayoutProps<"/experimente">) {
  return children;
}
