import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/**
 * Regras para os robôs de busca (13/12/2026). Área logada, API e telas de conta ficam de fora;
 * login e definir senha continuam visíveis ao robô só para ele ler o "noindex" delas.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/auth/", "/aluno", "/professor", "/bem-vindo", "/onboarding", "/continuar", "/pagamento-pendente"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
