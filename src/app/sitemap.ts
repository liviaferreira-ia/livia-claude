import type { MetadataRoute } from "next";
import { BLOG_POSTS } from "@/data/blog";
import { SITE_URL } from "@/lib/site";

/**
 * Mapa do site para o Google (13/12/2026). Post novo do blog entra sozinho (vem de src/data/blog.ts).
 * Página pública nova fora do blog: acrescentar aqui.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const newestPost = BLOG_POSTS.map((post) => post.publishedAt).sort().at(-1);
  return [
    { url: SITE_URL, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE_URL}/experimente`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/blog`, lastModified: newestPost, changeFrequency: "weekly", priority: 0.8 },
    ...BLOG_POSTS.map((post) => ({
      url: `${SITE_URL}/blog/${post.slug}`,
      lastModified: post.publishedAt,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    { url: `${SITE_URL}/privacidade`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/termos-teste`, changeFrequency: "yearly", priority: 0.2 },
  ];
}
