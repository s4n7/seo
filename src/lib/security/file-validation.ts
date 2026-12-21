/**
 * File upload validation (spec §16 "File validation", §10.1).
 * Uploads are buffered in memory and validated by magic bytes —
 * nothing is ever written to a predictable filesystem path.
 */

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_DOC_TYPES = ['docx', 'pdf', 'txt', 'md'] as const;
export type AllowedDocType = (typeof ALLOWED_DOC_TYPES)[number];

const ALLOWED_MIME: Record<AllowedDocType, string[]> = {
  docx: [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/octet-stream', // some browsers send this for .docx
  ],
  pdf: ['application/pdf'],
  txt: ['text/plain', 'text/markdown', 'application/octet-stream'],
  md: ['text/markdown', 'text/plain'],
};

export class FileValidationError extends Error {}

export interface ValidatedUpload {
  type: AllowedDocType;
  buffer: Buffer;
  originalName: string;
  sizeBytes: number;
}

function extensionOf(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

function detectTypeByMagic(buf: Buffer): AllowedDocType | null {
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
    // ZIP container: docx. (A bare .zip must not pass as docx content-wise,
    // mammoth will fail later, but require the extension to match.)
    return 'docx';
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
  if (looksLikeText(buf)) return 'txt';
  return null;
}

function looksLikeText(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  let suspicious = 0;
  for (const byte of sample) {
    if (byte === 0) return false; // NUL bytes => binary
    if (byte < 7 || (byte > 13 && byte < 32)) suspicious++;
  }
  return suspicious / Math.max(1, sample.length) < 0.05;
}

export function validateUploadedFile(file: File): ValidatedUpload {
  const name = file.name || 'upload';
  const ext = extensionOf(name);
  if (!ALLOWED_DOC_TYPES.includes(ext as AllowedDocType)) {
    throw new FileValidationError(`Unsupported file type ".${ext || '?'}". Allowed: ${ALLOWED_DOC_TYPES.join(', ')}`);
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new FileValidationError(`File exceeds the ${(MAX_UPLOAD_BYTES / 1024 / 1024).toFixed(0)} MB limit`);
  }
  if (file.size === 0) {
    throw new FileValidationError('File is empty');
  }
  const declaredType = ext as AllowedDocType;
  if (file.type && !ALLOWED_MIME[declaredType].includes(file.type)) {
    throw new FileValidationError(`Content type "${file.type}" does not match extension ".${ext}"`);
  }
  return { type: declaredType, buffer: Buffer.alloc(0), originalName: name, sizeBytes: file.size };
}

/** Second-stage validation once the bytes are available (magic bytes). */
export function validateContent(type: AllowedDocType, buf: Buffer): void {
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new FileValidationError('File content exceeds size limit');
  }
  if (buf.length === 0) throw new FileValidationError('File is empty');
  const detected = detectTypeByMagic(buf);
  // PDF and DOCX must match magic bytes exactly; txt/md accept text content.
  if (type === 'pdf' && detected !== 'pdf') {
    throw new FileValidationError('File does not contain valid PDF content');
  }
  if (type === 'docx' && detected !== 'docx') {
    throw new FileValidationError('File is not a valid DOCX document');
  }
  if ((type === 'txt' || type === 'md') && detected === null) {
    throw new FileValidationError('File does not appear to be a text document');
  }
}
