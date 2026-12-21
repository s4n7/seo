import * as cheerio from 'cheerio';

/**
 * Article content extraction from uploads (spec §10.1).
 * DOCX via mammoth, PDF via pdf-parse, TXT/MD direct, HTML → text.
 * The original content is always preserved alongside the extraction.
 */

import type { AllowedDocType } from '@/lib/security/file-validation';

export interface ExtractedArticle {
  text: string;
  format: 'markdown' | 'text' | 'html';
  title: string | null;
  wordCount: number;
}

export async function extractDocx(buffer: Buffer): Promise<ExtractedArticle> {
  const mammoth = await import('mammoth');
  const { value: html } = await mammoth.convertToHtml({ buffer });
  const $ = cheerio.load(html);
  const title = $('h1').first().text().trim() || null;
  // Keep a light markdown structure: headings + paragraphs.
  const parts: string[] = [];
  $('h1, h2, h3, h4, p, li').each((_i, el) => {
    const tag = (el as unknown as { tagName?: string }).tagName?.toLowerCase() ?? 'p';
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (tag === 'h1') parts.push(`# ${text}`);
    else if (tag === 'h2') parts.push(`## ${text}`);
    else if (tag === 'h3') parts.push(`### ${text}`);
    else if (tag === 'h4') parts.push(`#### ${text}`);
    else if (tag === 'li') parts.push(`- ${text}`);
    else parts.push(text);
  });
  const markdown = parts.join('\n\n');
  const plain = $('body').text().replace(/\s+/g, ' ').trim();
  return {
    text: markdown || plain,
    format: 'markdown',
    title,
    wordCount: plain ? plain.split(/\s+/).filter(Boolean).length : 0,
  };
}

export async function extractPdf(buffer: Buffer): Promise<ExtractedArticle> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { text } = await extractText(pdf, { mergePages: true });
  const joined = Array.isArray(text) ? text.join('\n\n') : text;
  const clean = (joined ?? '').replace(/\r/g, '').trim();
  // Reconstruct basic paragraph breaks from PDF line flow.
  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return {
    text: paragraphs.join('\n\n'),
    format: 'text',
    title: null,
    wordCount: clean ? clean.split(/\s+/).filter(Boolean).length : 0,
  };
}

export function extractPlainText(content: string, format: 'txt' | 'md'): ExtractedArticle {
  const text = content.replace(/\r\n/g, '\n').trim();
  const titleMatch = text.match(/^#\s+(.+)$/m);
  return {
    text,
    format: format === 'md' ? 'markdown' : 'text',
    title: titleMatch ? titleMatch[1].trim() : null,
    wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0,
  };
}

export function extractFromHtml(html: string): ExtractedArticle {
  const $ = cheerio.load(html);
  const title = $('head title').first().text().trim() || $('h1').first().text().trim() || null;
  const contentRoot = $('article').first().length ? $('article').first() : $('main').first().length ? $('main').first() : $('body');
  const parts: string[] = [];
  contentRoot.find('h1, h2, h3, h4, p, li').each((_i, el) => {
    const tag = (el as unknown as { tagName?: string }).tagName?.toLowerCase() ?? 'p';
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (tag === 'h1') parts.push(`# ${text}`);
    else if (tag === 'h2') parts.push(`## ${text}`);
    else if (tag === 'h3') parts.push(`### ${text}`);
    else if (tag === 'h4') parts.push(`#### ${text}`);
    else if (tag === 'li') parts.push(`- ${text}`);
    else parts.push(text);
  });
  const markdown = parts.join('\n\n') || contentRoot.text().replace(/\s+/g, ' ').trim();
  return { text: markdown, format: 'markdown', title, wordCount: markdown ? markdown.split(/\s+/).filter(Boolean).length : 0 };
}

export async function extractArticle(buffer: Buffer, type: AllowedDocType, filename: string): Promise<ExtractedArticle> {
  switch (type) {
    case 'docx':
      return extractDocx(buffer);
    case 'pdf':
      return extractPdf(buffer);
    case 'md':
      return extractPlainText(buffer.toString('utf-8'), 'md');
    case 'txt':
      return extractPlainText(buffer.toString('utf-8'), 'txt');
    default:
      throw new Error(`Unsupported file type: ${type} (${filename})`);
  }
}
