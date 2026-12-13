/**
 * Posts do blog público (centralschool.com.br/blog). Criado em 13/12/2026.
 *
 * Quem publica é a Big Bang (decisão do Fabio em 13/12/2026): post novo entra aqui, no topo
 * da lista, e os arquivos dele (vídeo leve para a web + capa) ficam em
 * public/blog/<slug>/. Vídeo vertical: reduzir para 720x1280 antes de subir (o original de
 * 1080x1920 pesa uns 24 MB; o reduzido, uns 5 MB).
 */

export type BlogLine = { en: string; pt: string };
export type BlogWord = { en: string; pt: string; note: string };

export type BlogPost = {
  slug: string;
  title: string;
  /** Uma frase para a lista de posts e para a prévia do link no WhatsApp e nas redes. */
  summary: string;
  /** Data de publicação, AAAA-MM-DD. */
  publishedAt: string;
  tag: string;
  video?: { src: string; poster: string; width: number; height: number };
  intro: string[];
  /** Fala do vídeo, em inglês, com a tradução. */
  transcript?: BlogLine[];
  vocabulary?: BlogWord[];
};

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "historia-da-arvore-de-natal",
    title: "A história da árvore de Natal, em inglês",
    summary:
      "Como uma imagem da Rainha Vitória e do Príncipe Albert, em 1848, espalhou a árvore de Natal pela Inglaterra. Vídeo curto com legenda em inglês e português.",
    publishedAt: "2026-12-13",
    tag: "Natal",
    video: {
      src: "/blog/historia-da-arvore-de-natal/video.mp4",
      poster: "/blog/historia-da-arvore-de-natal/capa.jpg",
      width: 720,
      height: 1280,
    },
    intro: [
      "Em 1848, uma imagem da Rainha Vitória e do Príncipe Albert ao redor da árvore de Natal apareceu em Londres. A partir dali, a árvore saiu do palácio e entrou nas casas de toda a Inglaterra.",
      "O vídeo tem menos de meio minuto. Experimente assistir duas vezes: na primeira, só ouvindo o inglês; na segunda, acompanhando a legenda.",
    ],
    transcript: [
      { en: "One tree changed Christmas forever.", pt: "Uma árvore mudou o Natal para sempre." },
      { en: "In 1848, a picture of Queen Victoria and Prince Albert around their Christmas tree appeared in London, and all of England wanted one too.", pt: "Em 1848, uma imagem da Rainha Vitória e do Príncipe Albert ao redor da árvore de Natal deles apareceu em Londres, e toda a Inglaterra quis uma também." },
      { en: "From a palace room to every home.", pt: "Do salão de um palácio para todos os lares." },
      { en: "That is how the Christmas tree became Christmas.", pt: "Foi assim que a árvore virou sinônimo de Natal." },
    ],
    vocabulary: [
      { en: "changed … forever", pt: "mudou … para sempre", note: "\"Changed\" é o passado de \"change\". \"Forever\" vem no fim da frase." },
      { en: "appeared", pt: "apareceu", note: "Passado regular de \"appear\": é só acrescentar -ed." },
      { en: "wanted one too", pt: "quis uma também", note: "\"One\" ocupa o lugar de \"a Christmas tree\", para não repetir a palavra." },
      { en: "every home", pt: "todos os lares", note: "Depois de \"every\", o substantivo fica no singular: every home, every day." },
      { en: "became", pt: "virou, tornou-se", note: "Passado irregular de \"become\" (become, became, become)." },
    ],
  },
];

export function getBlogPost(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((post) => post.slug === slug);
}

/** "13 de dezembro de 2026", sem depender do fuso do servidor. */
export function formatBlogDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const months = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  return `${day} de ${months[month - 1]} de ${year}`;
}
