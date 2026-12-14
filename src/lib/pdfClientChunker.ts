import { PDFDocument } from 'pdf-lib';

export type StepStatus = 'waiting' | 'running' | 'done' | 'partial' | 'failed';
export type PipelineOutcome = 'idle' | 'running' | 'success' | 'partial' | 'failed';

export interface ClientPdfChunk {
  startPage: number;
  endPage: number;
  totalPages: number;
  byteLength: number;
  bytes: Uint8Array;
}

export interface AdaptivePdfSliceResult {
  totalPages: number;
  chunks: ClientPdfChunk[];
  oversizedSinglePages: { page: number; byteLength: number }[];
}

/** Vercel serverless function hard request body cap is 4.5 MB; keep PDF chunks safely under 3.2 MB (leaving FormData overhead room). */
export const MAX_VERCEL_CHUNK_BYTES = Math.floor(3.2 * 1024 * 1024);

/**
 * Splits a File/ArrayBuffer PDF entirely in the browser using `pdf-lib`,
 * adaptively shrinking page range (4 -> 2 -> 1 page) whenever a slice exceeds `maxBytes`.
 */
export async function slicePdfIntoAdaptiveChunks(
  arrayBuffer: ArrayBuffer,
  options?: {
    targetPagesPerChunk?: number;
    maxChunkBytes?: number;
  }
): Promise<AdaptivePdfSliceResult> {
  const targetPages = Math.max(1, options?.targetPagesPerChunk ?? 4);
  const maxBytes = options?.maxChunkBytes ?? MAX_VERCEL_CHUNK_BYTES;

  const srcDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const chunks: ClientPdfChunk[] = [];
  const oversizedSinglePages: { page: number; byteLength: number }[] = [];

  const buildSlice = async (startIdx0: number, endIdx0Inclusive: number): Promise<Uint8Array> => {
    const out = await PDFDocument.create();
    const indices: number[] = [];
    for (let i = startIdx0; i <= endIdx0Inclusive; i++) {
      indices.push(i);
    }
    const copied = await out.copyPages(srcDoc, indices);
    copied.forEach((p) => out.addPage(p));
    return out.save();
  };

  let cursor = 0;
  while (cursor < totalPages) {
    let span = Math.min(targetPages, totalPages - cursor);
    let savedBytes: Uint8Array | null = null;

    while (span >= 1) {
      const candidateBytes = await buildSlice(cursor, cursor + span - 1);
      if (candidateBytes.byteLength <= maxBytes || span === 1) {
        savedBytes = candidateBytes;
        break;
      }
      // Shrink chunk size so upload never hits Vercel's 4.5 MB 413 limit
      span = Math.max(1, Math.floor(span / 2));
    }

    const finalBytes = savedBytes!;
    if (finalBytes.byteLength > maxBytes) {
      oversizedSinglePages.push({
        page: cursor + 1,
        byteLength: finalBytes.byteLength,
      });
    } else {
      chunks.push({
        startPage: cursor + 1,
        endPage: cursor + span,
        totalPages,
        byteLength: finalBytes.byteLength,
        bytes: finalBytes,
      });
    }

    cursor += span;
  }

  return { totalPages, chunks, oversizedSinglePages };
}

/**
 * Splits a multi-page ClientPdfChunk cleanly into two equal halves in browser memory
 * so dense Maths/Reasoning batches that approach serverless timeouts retry automatically as smaller page ranges.
 */
export async function splitChunkInHalf(
  chunk: ClientPdfChunk
): Promise<[ClientPdfChunk, ClientPdfChunk] | null> {
  const pageSpan = chunk.endPage - chunk.startPage + 1;
  if (pageSpan <= 1) return null;

  const doc = await PDFDocument.load(chunk.bytes, { ignoreEncryption: true });
  const actualPages = doc.getPageCount();
  if (actualPages <= 1) return null;

  const mid = Math.ceil(actualPages / 2);

  const buildHalf = async (fromIdx0: number, toIdx0Exclusive: number): Promise<Uint8Array> => {
    const out = await PDFDocument.create();
    const indices: number[] = [];
    for (let i = fromIdx0; i < toIdx0Exclusive; i++) {
      indices.push(i);
    }
    const copied = await out.copyPages(doc, indices);
    copied.forEach((p) => out.addPage(p));
    return out.save();
  };

  const [bytesFirst, bytesSecond] = await Promise.all([
    buildHalf(0, mid),
    buildHalf(mid, actualPages),
  ]);

  return [
    {
      startPage: chunk.startPage,
      endPage: chunk.startPage + mid - 1,
      totalPages: chunk.totalPages,
      byteLength: bytesFirst.byteLength,
      bytes: bytesFirst,
    },
    {
      startPage: chunk.startPage + mid,
      endPage: chunk.endPage,
      totalPages: chunk.totalPages,
      byteLength: bytesSecond.byteLength,
      bytes: bytesSecond,
    },
  ];
}

export function isTimeoutOrHeavyError(status: number, errorMessage?: string): boolean {
  if (status === 504 || status === 502 || status === 408) return true;
  const msg = (errorMessage || '').toLowerCase();
  return (
    msg.includes('function_invocation_timeout') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('abort')
  );
}

/**
 * Reads an HTTP fetch Response safely even when Vercel/CDN returns non-JSON text/HTML (like HTTP 413/502/504).
 */
export async function safeParseJsonResponse<T = Record<string, unknown>>(
  res: Response
): Promise<{ ok: boolean; status: number; data: T | null; errorMessage?: string }> {
  const rawText = await res.text();
  let parsed: T | null = null;

  if (rawText.trim()) {
    try {
      parsed = JSON.parse(rawText) as T;
    } catch {
      parsed = null;
    }
  }

  if (res.ok && parsed !== null) {
    return { ok: true, status: res.status, data: parsed };
  }

  if (res.status === 413 || rawText.includes('Request Entity Too Large')) {
    return {
      ok: false,
      status: 413,
      data: parsed,
      errorMessage:
        'HTTP 413: Upload chunk exceeded server 4.5 MB limit. Try fewer pages per chunk or compress scanned PDF images.',
    };
  }

  const parsedError =
    parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string'
      ? (parsed as { error: string }).error
      : undefined;

  const snippet = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  return {
    ok: false,
    status: res.status,
    data: parsed,
    errorMessage: parsedError || (snippet ? `HTTP ${res.status}: ${snippet}` : `HTTP ${res.status} request failed`),
  };
}

/**
 * Computes exact pipeline outcome and accurate step completion states so UI never shows "Done" or "100%" on failures.
 */
export function resolvePipelineSummary(stats: {
  totalPlannedChunks: number;
  succeededChunks: number;
  failedChunks: number;
  extractedCount: number;
  hadIngestError: boolean;
  hadSliceError: boolean;
  extractionScope: 'all_sorted' | 'beginner_only';
}): {
  outcome: PipelineOutcome;
  progressPercent: number;
  statusMessage: string;
  steps: Record<1 | 2 | 3 | 4 | 5 | 6, StepStatus>;
} {
  if (stats.hadIngestError) {
    return {
      outcome: 'failed',
      progressPercent: 0,
      statusMessage: 'Failed to read PDF file. Check that the file is a valid PDF.',
      steps: { 1: 'failed', 2: 'waiting', 3: 'waiting', 4: 'waiting', 5: 'waiting', 6: 'waiting' },
    };
  }

  if (stats.hadSliceError && stats.totalPlannedChunks === 0) {
    return {
      outcome: 'failed',
      progressPercent: 15,
      statusMessage: 'PDF page(s) exceed Vercel 4.5 MB limit even at 1 page/chunk. Please compress the scanned PDF.',
      steps: { 1: 'done', 2: 'failed', 3: 'waiting', 4: 'waiting', 5: 'waiting', 6: 'waiting' },
    };
  }

  if (stats.succeededChunks === 0 || (stats.extractedCount === 0 && stats.failedChunks > 0)) {
    return {
      outcome: 'failed',
      progressPercent: stats.totalPlannedChunks > 0
        ? Math.min(40, Math.round((stats.succeededChunks / stats.totalPlannedChunks) * 100))
        : 20,
      statusMessage: `Extraction failed (${stats.failedChunks} chunk(s) failed, 0 questions extracted). See pipeline.log below.`,
      steps: { 1: 'done', 2: stats.hadSliceError ? 'partial' : 'done', 3: 'failed', 4: 'waiting', 5: 'waiting', 6: 'waiting' },
    };
  }

  if (stats.extractedCount === 0) {
    const isBeginnerEmpty = stats.extractionScope === 'beginner_only';
    return {
      outcome: isBeginnerEmpty ? 'partial' : 'failed',
      progressPercent: isBeginnerEmpty ? 100 : 50,
      statusMessage: isBeginnerEmpty
        ? 'Completed scan with 0 Easy (L1–L2) questions matching filter. Switch to "All Qs → Sort L1–L5" or generate warmups.'
        : 'AI found 0 multiple-choice questions in the uploaded pages.',
      steps: {
        1: 'done',
        2: 'done',
        3: isBeginnerEmpty ? 'partial' : 'failed',
        4: 'waiting',
        5: 'waiting',
        6: 'waiting',
      },
    };
  }

  if (stats.failedChunks > 0 || stats.hadSliceError) {
    const pct =
      stats.totalPlannedChunks > 0
        ? Math.max(10, Math.min(95, Math.round((stats.succeededChunks / stats.totalPlannedChunks) * 100)))
        : 50;
    return {
      outcome: 'partial',
      progressPercent: pct,
      statusMessage: `Incomplete: Extracted ${stats.extractedCount} questions (${stats.failedChunks} chunk(s) failed — review log).`,
      steps: {
        1: 'done',
        2: stats.hadSliceError ? 'partial' : 'done',
        3: 'partial',
        4: 'done',
        5: 'done',
        6: 'partial',
      },
    };
  }

  return {
    outcome: 'success',
    progressPercent: 100,
    statusMessage: `Completed! ${stats.extractedCount} questions classified & sorted Easy → Hard.`,
    steps: { 1: 'done', 2: 'done', 3: 'done', 4: 'done', 5: 'done', 6: 'done' },
  };
}
