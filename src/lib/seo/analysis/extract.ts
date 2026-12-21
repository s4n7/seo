import * as cheerio from 'cheerio';

/**
 * HTML metadata & content extraction (on-page facts, no judgments here).
 * Pure function — the primary target of unit tests.
 */

export interface ExtractedLink {
  href: string;
  anchor: string;
  rel: string | null;
  nofollow: boolean;
}

export interface ExtractedImage {
  src: string;
  alt: string | null;
  filename: string;
}

export interface ExtractedPage {
  title: string | null;
  titleLength: number;
  metaDescription: string | null;
  metaDescriptionLength: number;
  metaRobots: string | null;
  canonical: string | null;
  lang: string | null;
  viewport: string | null;
  charset: string | null;
  h1: string[]; // all H1s (spec: exactly one)
  headings: { level: number; text: string }[];
  jsonLd: unknown[];
  microdataItemCount: number;
  text: string;
  wordCount: number;
  firstParagraph: string | null;
  images: ExtractedImage[];
  internalLinks: ExtractedLink[];
  externalLinks: ExtractedLink[];
  mixedContent: string[];
  https: boolean;
  publishedTime: string | null;
  modifiedTime: string | null;
  ogTags: Record<string, string>;
}

const CONTENT_EXCLUDE = 'script, style, noscript, template, nav, footer, aside, form, iframe, svg, button, select';

export function extractPage(html: string, baseUrl: string): ExtractedPage {
  const $ = cheerio.load(html);
  const base = (() => {
    try {
      return new URL($('base[href]').attr('href') ?? baseUrl, baseUrl);
    } catch {
      return new URL(baseUrl);
    }
  })();

  const normalizeHref = (href: string): URL | null => {
    try {
      return new URL(href, base);
    } catch {
      return null;
    }
  };

  const title = $('head title').first().text().trim() || null;
  const metaDescription = $('meta[name="description"]').attr('content')?.trim() || null;
  const metaRobots = $('meta[name="robots"]').attr('content')?.trim() || null;
  const canonicalHref = $('link[rel="canonical"]').attr('href');
  const canonical = canonicalHref ? normalizeHref(canonicalHref)?.href ?? canonicalHref : null;
  const lang = $('html').attr('lang') || null;
  const viewport = $('meta[name="viewport"]').attr('content') || null;
  const charset = $('meta[charset]').attr('charset') || $('meta[http-equiv="Content-Type"]').attr('content') || null;

  const h1: string[] = [];
  $('h1').each((_i, el) => {
    h1.push($(el).text().replace(/\s+/g, ' ').trim());
  });
  const headings: { level: number; text: string }[] = [];
  $('h1, h2, h3, h4, h5, h6').each((_i, el) => {
    const tag = (el as unknown as { tagName?: string }).tagName?.toLowerCase() ?? 'h6';
    const level = Number(tag[1]);
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text) headings.push({ level, text });
  });

  const jsonLd: unknown[] = [];
  $('script[type="application/ld+json"]').each((_i, el) => {
    const raw = $(el).contents().text();
    try {
      jsonLd.push(JSON.parse(raw));
    } catch {
      jsonLd.push({ __invalid: raw.slice(0, 120) });
    }
  });
  const microdataItemCount = $('[itemscope]').length;

  // Content extraction: prefer semantic containers, fall back to body.
  const contentRoot =
    $('main article').first().length ||
    $('article').first().length ||
    $('main').first().length ||
    $('[role="main"]').first().length
    ? $('main article, article, main, [role="main"]').first()
    : $('body');
  const contentClone = cheerio.load(contentRoot.html() ?? $.html());
  contentClone(CONTENT_EXCLUDE).remove();
  const text = contentClone('body').text().replace(/\s+/g, ' ').trim();
  const firstParagraph =
    contentClone('p')
      .map((_i, el) => contentClone(el).text().replace(/\s+/g, ' ').trim())
      .get()
      .find((t) => t.length > 40) ?? null;

  const isHttps = base.protocol === 'https:';
  const mixedContent: string[] = [];
  if (isHttps) {
    $('img[src], script[src], link[href], iframe[src], source[src], video[src], audio[src]').each((_i, el) => {
      const attr = 'src' in el.attribs ? 'src' : 'href';
      const value = $(el).attr(attr);
      if (value && /^http:\/\//i.test(value)) mixedContent.push(value.slice(0, 120));
    });
  }

  const images: ExtractedImage[] = [];
  const internalLinks: ExtractedLink[] = [];
  const externalLinks: ExtractedLink[] = [];
  const seenLinks = new Set<string>();

  $('img[src]').each((_i, el) => {
    const src = $(el).attr('src') ?? '';
    const url = normalizeHref(src);
    if (!url || url.protocol.startsWith('data:')) return;
    const filename = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    images.push({ src: url.href, alt: $(el).attr('alt') ?? null, filename });
  });

  $('a[href]').each((_i, el) => {
    const href = $(el).attr('href') ?? '';
    if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) return;
    const url = normalizeHref(href);
    if (!url) return;
    const key = url.href;
    if (seenLinks.has(key)) return;
    seenLinks.add(key);
    const anchor = $(el).text().replace(/\s+/g, ' ').trim();
    const rel = $(el).attr('rel') ?? null;
    const link: ExtractedLink = { href: url.href, anchor, rel, nofollow: rel?.toLowerCase().includes('nofollow') ?? false };
    if (url.host === base.host) internalLinks.push(link);
    else externalLinks.push(link);
  });

  const articleTime = $('article time[datetime]').first().attr('datetime') ?? null;
  const metaPublished =
    $('meta[property="article:published_time"]').attr('content') ??
    $('meta[name="date"]').attr('content') ??
    articleTime;
  const metaModified =
    $('meta[property="article:modified_time"]').attr('content') ??
    $('meta[name="last-modified"]').attr('content') ??
    null;

  const ogTags: Record<string, string> = {};
  $('meta[property^="og:"]').each((_i, el) => {
    const prop = $(el).attr('property');
    const content = $(el).attr('content');
    if (prop && content) ogTags[prop] = content;
  });

  const words = text ? text.split(/\s+/).filter((w) => w.length > 0) : [];

  return {
    title,
    titleLength: title?.length ?? 0,
    metaDescription,
    metaDescriptionLength: metaDescription?.length ?? 0,
    metaRobots,
    canonical,
    lang,
    viewport,
    charset,
    h1,
    headings,
    jsonLd,
    microdataItemCount,
    text,
    wordCount: words.length,
    firstParagraph,
    images,
    internalLinks,
    externalLinks,
    mixedContent,
    https: isHttps,
    publishedTime: metaPublished ?? null,
    modifiedTime: metaModified,
    ogTags,
  };
}
