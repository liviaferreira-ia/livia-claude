import type { Metadata } from "next";

// A página é client component e não pode exportar metadata; o layout faz isso por ela (SEO, 13/12/2026).
export const metadata: Metadata = {
  title: "Definir senha | Central School",
  robots: { index: false, follow: false },
};

export default function DefinirSenhaLayout({ children }: LayoutProps<"/definir-senha">) {
  return children;
}
