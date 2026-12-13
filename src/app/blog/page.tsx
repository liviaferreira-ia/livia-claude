import type { Metadata } from "next";
import Link from "next/link";
import { BlogFrame, BlogTrialCta } from "@/components/blog/BlogFrame";
import { BLOG_POSTS, formatBlogDate } from "@/data/blog";
import { SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Blog | Central School",
  description: "Histórias, vídeos e dicas para praticar inglês um pouco a cada dia, com legenda em inglês e português.",
  alternates: { canonical: "/blog" },
  openGraph: {
    type: "website",
    url: "/blog",
    siteName: "Central School",
    title: "Blog | Central School",
    description: "Histórias, vídeos e dicas para praticar inglês um pouco a cada dia.",
    locale: "pt_BR",
  },
};

export default function BlogIndexPage() {
  return (
    <BlogFrame>
      <section className="blog-hero">
        <span className="lp-eyebrow">Blog da Central School</span>
        <h1>Inglês para ver, ouvir e usar</h1>
        <p>Histórias curtas, vídeos com legenda em inglês e português e dicas para praticar um pouco a cada dia.</p>
      </section>

      <section className="blog-list" aria-label="Posts">
        {BLOG_POSTS.map((post) => (
          <article className="blog-card" key={post.slug}>
            <Link href={`/blog/${post.slug}`} className="blog-card-link">
              {post.video && (
                <div className="blog-card-media">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={post.video.poster} alt="" width={post.video.width} height={post.video.height} loading="lazy" />
                  <span className="blog-card-play" aria-hidden>▶</span>
                </div>
              )}
              <div className="blog-card-body">
                <small><span>{post.tag}</span> · <time dateTime={post.publishedAt}>{formatBlogDate(post.publishedAt)}</time></small>
                <h2>{post.title}</h2>
                <p>{post.summary}</p>
                <span className="blog-card-more">Assistir e ler →</span>
              </div>
            </Link>
          </article>
        ))}
      </section>

      <BlogTrialCta />
    </BlogFrame>
  );
}
