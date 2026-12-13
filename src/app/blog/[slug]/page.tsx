import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BlogFrame, BlogTrialCta } from "@/components/blog/BlogFrame";
import { BLOG_POSTS, formatBlogDate, getBlogPost } from "@/data/blog";
import { SITE_URL } from "@/lib/site";

// Só existem os posts de src/data/blog.ts; qualquer outro endereço dá 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return BLOG_POSTS.map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({ params }: PageProps<"/blog/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const post = getBlogPost(slug);
  if (!post) return {};
  const url = `/blog/${post.slug}`;
  return {
    title: `${post.title} | Blog da Central School`,
    description: post.summary,
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      url,
      siteName: "Central School",
      title: post.title,
      description: post.summary,
      locale: "pt_BR",
      publishedTime: post.publishedAt,
      images: post.video ? [{ url: post.video.poster, width: post.video.width, height: post.video.height, alt: post.title }] : undefined,
      videos: post.video ? [{ url: post.video.src, width: post.video.width, height: post.video.height, type: "video/mp4" }] : undefined,
    },
  };
}

export default async function BlogPostPage({ params }: PageProps<"/blog/[slug]">) {
  const { slug } = await params;
  const post = getBlogPost(slug);
  if (!post) notFound();

  // Dados estruturados: o Google entende que é um post de blog da escola, com vídeo (SEO, 13/12/2026).
  const postUrl = `${SITE_URL}/blog/${post.slug}`;
  const school = { "@type": "EducationalOrganization", "@id": `${SITE_URL}/#escola`, name: "Central School", url: SITE_URL, logo: `${SITE_URL}/logo-stacked.png` };
  const video = post.video
    ? {
        "@type": "VideoObject",
        "@id": `${postUrl}#video`,
        name: post.title,
        description: post.summary,
        thumbnailUrl: [`${SITE_URL}${post.video.poster}`],
        uploadDate: post.publishedAt,
        contentUrl: `${SITE_URL}${post.video.src}`,
        inLanguage: "en",
        publisher: { "@id": `${SITE_URL}/#escola` },
      }
    : null;
  const postJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      school,
      {
        "@type": "BlogPosting",
        "@id": `${postUrl}#post`,
        mainEntityOfPage: postUrl,
        headline: post.title,
        description: post.summary,
        datePublished: post.publishedAt,
        dateModified: post.publishedAt,
        inLanguage: "pt-BR",
        image: post.video ? [`${SITE_URL}${post.video.poster}`] : undefined,
        author: { "@id": `${SITE_URL}/#escola` },
        publisher: { "@id": `${SITE_URL}/#escola` },
        video: video ? { "@id": `${postUrl}#video` } : undefined,
      },
      ...(video ? [video] : []),
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Início", item: SITE_URL },
          { "@type": "ListItem", position: 2, name: "Blog", item: `${SITE_URL}/blog` },
          { "@type": "ListItem", position: 3, name: post.title, item: postUrl },
        ],
      },
    ],
  };

  return (
    <BlogFrame>
      <article className="blog-post">
        <Link href="/blog" className="blog-back">← Todos os posts</Link>
        <header className="blog-post-head">
          <small><span>{post.tag}</span> · <time dateTime={post.publishedAt}>{formatBlogDate(post.publishedAt)}</time></small>
          <h1>{post.title}</h1>
        </header>

        <div className="blog-post-grid">
          {post.video && (
            <div className="blog-video">
              <video
                controls
                playsInline
                preload="metadata"
                poster={post.video.poster}
                width={post.video.width}
                height={post.video.height}
                aria-label={`Vídeo: ${post.title}`}
              >
                <source src={post.video.src} type="video/mp4" />
                Seu navegador não conseguiu abrir o vídeo. <a href={post.video.src}>Baixe aqui</a>.
              </video>
            </div>
          )}

          <div className="blog-post-body">
            {post.intro.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}

            {post.transcript && (
              <section aria-labelledby="blog-transcript">
                <h2 id="blog-transcript">O que é dito no vídeo</h2>
                <ol className="blog-transcript">
                  {post.transcript.map((line) => (
                    <li key={line.en}><b lang="en">{line.en}</b><span>{line.pt}</span></li>
                  ))}
                </ol>
              </section>
            )}

            {post.vocabulary && (
              <section aria-labelledby="blog-vocabulary">
                <h2 id="blog-vocabulary">Para levar com você</h2>
                <dl className="blog-vocab">
                  {post.vocabulary.map((word) => (
                    <div key={word.en}>
                      <dt><b lang="en">{word.en}</b> <span>{word.pt}</span></dt>
                      <dd>{word.note}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </div>
        </div>
      </article>

      <BlogTrialCta />

      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(postJsonLd).replace(/</g, "\\u003c") }} />
    </BlogFrame>
  );
}
