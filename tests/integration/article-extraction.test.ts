import { describe, it, expect } from 'vitest';
import { extractArticle, extractPlainText, extractFromHtml } from '@/lib/articles/extract';
import { crc32 } from './zip-utils';

/** Minimal stored (uncompressed) ZIP builder — enough for a valid DOCX container. */
function buildStoredZip(files: { name: string; data: Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x2100, 12); // date (2016-01-01)
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, file.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x2100, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += 30 + nameBuf.length + file.data.length;
  }

  const centralSize = centralParts.reduce((a, p) => a + p.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>First paragraph of the test document with enough words to matter for analysis.</w:t></w:r></w:p>
<w:p><w:r><w:t>Second paragraph continues the article content here with additional detail.</w:t></w:r></w:p>
</w:body></w:document>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`;

describe('article file extraction (spec §10.1)', () => {
  it('extracts plain text and markdown with title detection', () => {
    const txt = extractPlainText('# My Great Post\n\nFirst paragraph of the post.\n\n## Section\n\nMore content here.', 'md');
    expect(txt.title).toBe('My Great Post');
    expect(txt.format).toBe('markdown');
    expect(txt.wordCount).toBeGreaterThan(8);

    const plain = extractPlainText('Just plain words in a text file. '.repeat(5), 'txt');
    expect(plain.format).toBe('text');
    expect(plain.title).toBeNull();
  });

  it('extracts HTML articles to markdown with headings', () => {
    const html = '<html><head><title>Doc</title></head><body><article><h1>Title H1</h1><p>Paragraph text.</p><h2>Section</h2><p>More text.</p></article></body></html>';
    const result = extractFromHtml(html);
    expect(result.title).toBe('Doc');
    expect(result.text).toContain('# Title H1');
    expect(result.text).toContain('## Section');
    expect(result.format).toBe('markdown');
  });

  it('extracts DOCX files (real mammoth conversion of a hand-built OOXML zip)', async () => {
    const docx = buildStoredZip([
      { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES, 'utf8') },
      { name: 'word/document.xml', data: Buffer.from(DOCUMENT_XML, 'utf8') },
    ]);
    const result = await extractArticle(docx, 'docx', 'article.docx');
    expect(result.format).toBe('markdown');
    expect(result.text).toContain('First paragraph of the test document');
    expect(result.text).toContain('Second paragraph');
    expect(result.wordCount).toBeGreaterThan(10);
  });

  it('extracts PDF files (real pdf-parse conversion of a pdfkit document)', async () => {
    const PDFKit = (await import('pdfkit')).default;
    const chunks: Buffer[] = [];
    const doc = new PDFKit();
    await new Promise<void>((resolve, reject) => {
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve());
      doc.on('error', reject);
      doc.text('This is the first line of the PDF article.').text('This is the second line with more words.').end();
    });
    const buffer = Buffer.concat(chunks);
    const result = await extractArticle(buffer, 'pdf', 'article.pdf');
    expect(result.format).toBe('text');
    expect(result.text).toContain('PDF article');
    expect(result.wordCount).toBeGreaterThan(10);
  });

  it('rejects unsupported types', async () => {
    await expect(extractArticle(Buffer.from('x'), 'exe' as never, 'file.exe')).rejects.toThrow(/unsupported/i);
  });
});
