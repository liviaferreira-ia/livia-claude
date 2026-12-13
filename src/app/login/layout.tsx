import type { Metadata } from "next";

// A página é client component e não pode exportar metadata; o layout faz isso por ela (SEO, 13/12/2026).
export const metadata: Metadata = {
  title: "Entrar | Central School",
  robots: { index: false, follow: true },
};

export default function LoginLayout({ children }: LayoutProps<"/login">) {
  return children;
}
