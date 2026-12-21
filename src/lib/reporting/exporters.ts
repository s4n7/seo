import PDFDocument from 'pdfkit';
import type { ReportPayload, ReportSection } from './builders';

/**
 * Report exporters (spec §12.5): PDF, CSV, JSON.
 * PDF: pdfkit, standard Helvetica fonts, A4 with margins and page numbers.
 * CSV: one row set per table section (section name prefixed).
 */

export interface StoredReport {
  id: string;
  type: string;
  title: string;
  payload: ReportPayload;
  created_at: string;
  data_sources: unknown;
  unavailable: unknown;
  period_start: string | null;
  period_end: string | null;
}

/* ----------------------------- PDF --------------------------------- */

function sanitize(text: string): string {
  // pdfkit standard fonts are WinAnsi; replace characters outside Latin-1.
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x20-\xFF]/g, '');
}

const PAGE_W = 595.28; // A4
const MARGIN = 50;
const CONTENT_W = PAGE_W - MARGIN * 2;

export async function exportReportPdf(report: StoredReport): Promise<Buffer> {
  const payload = report.payload;
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const doc = new PDFDocument({ size: 'A4', margin: MARGIN, info: { Title: sanitize(payload.meta.title), Producer: 'SEO Intelligence Platform' } });

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    /* Cover */
    doc.font('Helvetica-Bold').fontSize(22).fillColor('#111827').text(sanitize('SEO Intelligence Platform'), { align: 'left' });
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#0f172a').text(sanitize(payload.meta.title));
    doc.font('Helvetica').fontSize(10).fillColor('#475569');
    doc.text(`Type: ${payload.meta.type.toUpperCase()} report`);
    doc.text(`Generated: ${new Date(report.created_at).toLocaleString('en-US')}`);
    if (payload.meta.project) doc.text(`Project: ${sanitize(payload.meta.project.name)} (${sanitize(payload.meta.project.url)})`);
    if (payload.meta.period) doc.text(`Period: ${payload.meta.period.start} → ${payload.meta.period.end}`);
    doc.moveDown(1);

    /* Executive summary */
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#0f172a').text('Executive Summary');
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(10).fillColor('#1f2937').text(sanitize(payload.executiveSummary.summary), { lineGap: 3 });
    doc.moveDown(0.4);
    if (payload.executiveSummary.topActions.length > 0) {
      doc.font('Helvetica-Bold').fontSize(11).text('Top Actions');
      doc.moveDown(0.2);
      doc.font('Helvetica').fontSize(9.5).fillColor('#374151');
      payload.executiveSummary.topActions.forEach((a, i) => {
        doc.text(`${i + 1}. ${sanitize(a)}`, { indent: 12 });
      });
      doc.moveDown(0.4);
    }
    if (payload.executiveSummary.limitations.length > 0) {
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#92400e').text('Limitations & Unavailable Data');
      doc.moveDown(0.2);
      doc.font('Helvetica').fontSize(9.5).fillColor('#78350f');
      payload.executiveSummary.limitations.forEach((l) => doc.text(`- ${sanitize(l)}`, { indent: 12 }));
      doc.moveDown(0.6);
    }
    const summarySource = payload.executiveSummary.source === 'ai' ? 'Narrative written by GLM (labeled AI output; all cited numbers are measured).' : 'Narrative generated deterministically from report data.';
    doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#6b7280').text(summarySource);

    /* Sections */
    for (const section of payload.sections) {
      doc.addPage().font('Helvetica-Bold').fontSize(13).fillColor('#0f172a').text(sanitize(section.title));
      doc.moveDown(0.3);
      renderSection(doc, section);
    }

    /* Footer with data sources on last page */
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('Data Sources');
    doc.font('Helvetica').fontSize(9).fillColor('#374151');
    (payload.meta.dataSources.length > 0 ? payload.meta.dataSources : ['(none recorded)']).forEach((s) => doc.text(`- ${sanitize(s)}`));
    if (payload.meta.unavailable.length > 0) {
      doc.moveDown(0.3);
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#92400e').text('Unavailable Measurements');
      doc.font('Helvetica').fontSize(9).fillColor('#78350f');
      payload.meta.unavailable.forEach((s) => doc.text(`- ${sanitize(s)}`));
    }

    /* Page numbers */
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(8).fillColor('#9ca3af').text(
        `${i + 1} / ${range.count}`,
        MARGIN,
        doc.page.height - 30,
        { width: CONTENT_W, align: 'center', lineBreak: false }
      );
    }

    doc.end();
  });
}

function renderSection(doc: PDFKit.PDFDocument, section: ReportSection): void {
  doc.font('Helvetica').fontSize(10).fillColor('#1f2937');
  switch (section.kind) {
    case 'text':
      doc.text(sanitize(section.text ?? ''), { lineGap: 3 });
      break;
    case 'list':
      (section.items ?? []).forEach((item) => doc.text(`- ${sanitize(item)}`, { indent: 12 }));
      break;
    case 'score': {
      const score = section.score?.value ?? 0;
      doc.font('Helvetica-Bold').fontSize(30).fillColor(score >= 80 ? '#059669' : score >= 60 ? '#d97706' : '#dc2626').text(`${score} / 100`, { align: 'center' });
      doc.moveDown(0.2);
      doc.font('Helvetica-Oblique').fontSize(9).fillColor('#6b7280').text(sanitize(section.score?.label ?? ''), { align: 'center' });
      break;
    }
    case 'table': {
      const table = section.table;
      if (!table || table.rows.length === 0) {
        doc.font('Helvetica-Oblique').fontSize(9.5).fillColor('#6b7280').text('(no data in this section)');
        break;
      }
      const columns = table.columns;
      const colW = Math.floor(CONTENT_W / columns.length);
      const header = () => {
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#111827');
        let x = MARGIN;
        columns.forEach((c) => {
          doc.text(sanitize(c), x, doc.y, { width: colW - 6, lineBreak: false, ellipsis: true, height: 24 });
          x += colW;
        });
        doc.moveDown(0.5);
        doc.moveTo(MARGIN, doc.y).lineTo(MARGIN + CONTENT_W, doc.y).lineWidth(0.75).strokeColor('#cbd5e1').stroke();
        doc.moveDown(0.4);
      };
      header();
      doc.font('Helvetica').fontSize(8).fillColor('#374151');
      let rowsThisPage = 0;
      for (const row of table.rows.slice(0, 60)) {
        if (rowsThisPage > 0 && rowsThisPage % 28 === 0) {
          doc.addPage();
          header();
        }
        const yBefore = doc.y;
        let x = MARGIN;
        row.forEach((cell) => {
          const text = cell === null || cell === undefined ? '—' : sanitize(String(cell));
          doc.text(text, x, yBefore, { width: colW - 6, height: 34, lineBreak: false, ellipsis: true });
          x += colW;
        });
        doc.y = yBefore + 18;
        rowsThisPage++;
      }
      if (table.note) {
        doc.moveDown(0.4);
        doc.font('Helvetica-Oblique').fontSize(8).fillColor('#6b7280').text(sanitize(table.note), { width: CONTENT_W });
      }
      break;
    }
  }
}

/* ----------------------------- CSV --------------------------------- */

function csvEscape(value: string | number | null): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportReportCsv(report: StoredReport): string {
  const payload = report.payload;
  const lines: string[] = [];

  lines.push(`report_type,${csvEscape(payload.meta.type)}`);
  lines.push(`title,${csvEscape(payload.meta.title)}`);
  lines.push(`generated_at,${csvEscape(report.created_at)}`);
  lines.push(`project,${csvEscape(payload.meta.project?.name ?? '')}`);
  lines.push('executive_summary,' + csvEscape(payload.executiveSummary.summary.replace(/\n/g, ' ')));
  payload.executiveSummary.topActions.forEach((a, i) => lines.push(`top_action_${i + 1},${csvEscape(a)}`));
  payload.meta.dataSources.forEach((s, i) => lines.push(`data_source_${i + 1},${csvEscape(s)}`));
  payload.meta.unavailable.forEach((s, i) => lines.push(`unavailable_${i + 1},${csvEscape(s)}`));
  lines.push('');

  for (const section of payload.sections) {
    if (section.kind === 'table' && section.table) {
      const name = section.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      lines.push(`# ${section.title}`);
      lines.push(section.table.columns.map(csvEscape).join(','));
      for (const row of section.table.rows) {
        lines.push(row.map(csvEscape).join(','));
      }
      lines.push('');
    } else if (section.kind === 'score' && section.score) {
      lines.push(`# ${section.title}`);
      lines.push('score,label');
      lines.push(`${section.score.value},${csvEscape(section.score.label)}`);
      lines.push('');
    } else if (section.kind === 'text' && section.text) {
      lines.push(`# ${section.title}`);
      lines.push('content');
      lines.push(csvEscape(section.text.replace(/\n/g, ' ')));
      lines.push('');
    } else if (section.kind === 'list' && section.items) {
      lines.push(`# ${section.title}`);
      lines.push('item');
      section.items.forEach((i) => lines.push(csvEscape(i)));
      lines.push('');
    }
  }

  return lines.join('\n');
}

/* ----------------------------- JSON -------------------------------- */

export function exportReportJson(report: StoredReport): string {
  return JSON.stringify(
    {
      id: report.id,
      type: report.type,
      title: report.title,
      created_at: report.created_at,
      period: { start: report.period_start, end: report.period_end },
      data_sources: report.data_sources,
      unavailable: report.unavailable,
      payload: report.payload,
    },
    null,
    2
  );
}
