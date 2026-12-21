import { withAuth, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { validateUploadedFile, validateContent, MAX_UPLOAD_BYTES, type AllowedDocType } from '@/lib/security/file-validation';
import { extractArticle } from '@/lib/articles/extract';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Article file upload (spec §10.1): DOCX / PDF / TXT / MD, max 10 MB,
 * validated by magic bytes. The original bytes are preserved in the
 * article record's provenance; extracted text is stored as the content.
 */
export const POST = withAuth(
  async (ctx) => {
    let formData: FormData;
    try {
      formData = await ctx.request.formData();
    } catch {
      return jsonError('Expected multipart/form-data upload', 422);
    }

    const file = formData.get('file');
    if (!(file instanceof File)) return jsonError('Missing "file" field', 422);
    if (file.size > MAX_UPLOAD_BYTES) return jsonError('File exceeds the 10 MB limit', 413);

    // Stage 1: name/extension/content-type validation.
    let validated;
    try {
      validated = validateUploadedFile(file);
    } catch (e) {
      return jsonError(e instanceof Error ? e.message : 'Invalid file', 422);
    }

    // Stage 2: read bytes and validate magic bytes.
    let buffer: Buffer;
    try {
      buffer = Buffer.from(await file.arrayBuffer());
    } catch {
      return jsonError('Could not read the uploaded file', 422);
    }
    try {
      validateContent(validated.type, buffer);
    } catch (e) {
      return jsonError(e instanceof Error ? e.message : 'File content validation failed', 422);
    }

    // Stage 3: extract text.
    let extracted;
    try {
      extracted = await extractArticle(buffer, validated.type as AllowedDocType, validated.originalName);
    } catch (e) {
      return jsonError(`Could not extract text: ${e instanceof Error ? e.message : 'unknown extraction error'}`, 422);
    }
    if (extracted.wordCount < 30) return jsonError('The file contains too little text to analyze.', 422);

    const projectId = formData.get('projectId');
    const topic = formData.get('topic');
    const focusKeyword = formData.get('focusKeyword');
    const country = formData.get('country');
    const language = formData.get('language');
    const category = formData.get('category');

    const { data: article, error } = await ctx.supabase
      .from('articles')
      .insert({
        user_id: ctx.userId,
        project_id: typeof projectId === 'string' && projectId.length === 36 ? projectId : null,
        title: extracted.title,
        original_content: extracted.text,
        current_content: null,
        content_format: extracted.format === 'markdown' ? 'markdown' : 'text',
        source_type: 'upload',
        source_url: null,
        focus_keyword: typeof focusKeyword === 'string' && focusKeyword ? focusKeyword : null,
        topic: typeof topic === 'string' && topic ? topic : null,
        country: typeof country === 'string' && country.length === 2 ? country : 'US',
        language: typeof language === 'string' && language ? language : 'en',
        category: typeof category === 'string' && category ? category : null,
      })
      .select('id, title')
      .single();
    if (error || !article) return jsonError('Could not save the uploaded article.', 400);

    await audit(ctx, 'articles.upload', 'article', article.id, {
      filename: validated.originalName,
      type: validated.type,
      size: validated.sizeBytes,
      words: extracted.wordCount,
    });
    return jsonOk({ articleId: article.id, title: extracted.title ?? article.title, wordCount: extracted.wordCount, format: extracted.format }, 201);
  },
  { rateLimitAction: 'articles.upload', mutating: true }
);
