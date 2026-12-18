export interface ExtractedPageText {
  pageNumber: number;
  text: string;
  charCount: number;
  marathiCharCount: number;
  isLikelyScannedOrLegacy: boolean;
}

export interface TextQuestionBatch {
  batchIndex: number;
  startPage: number;
  endPage: number;
  text: string;
  estimatedQuestions: number;
}

export interface LocalPdfTextScanResult {
  totalPages: number;
  scannedPagesCount: number;
  readablePagesCount: number;
  scannedOrLegacyPageNumbers: number[];
  pages: ExtractedPageText[];
  batches: TextQuestionBatch[];
  totalMarathiChars: number;
  totalChars: number;
}

interface PdfTextItemLike {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

function reconstructLinesFromItems(items: PdfTextItemLike[]): string {
  const positioned = items
    .filter((item) => typeof item.str === 'string' && item.str.trim().length > 0)
    .map((item) => {
      const tr = item.transform || [1, 0, 0, 1, 0, 0];
      return {
        text: item.str as string,
        x: tr[4] ?? 0,
        y: tr[5] ?? 0,
        hasEOL: Boolean(item.hasEOL),
      };
    });

  if (positioned.length === 0) return '';

  // Sort top-to-bottom (y descending), then left-to-right (x ascending)
  positioned.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 4) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const lines: string[] = [];
  let currentLine: string[] = [];
  let currentY = positioned[0].y;

  for (const item of positioned) {
    if (Math.abs(item.y - currentY) > 4.5) {
      if (currentLine.length > 0) {
        lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
      }
      currentLine = [item.text.trim()];
      currentY = item.y;
    } else {
      currentLine.push(item.text.trim());
    }
  }
  if (currentLine.length > 0) {
    lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
  }

  return lines.filter(Boolean).join('\n');
}

function countMarathiChars(text: string): number {
  const matches = text.match(/[\u0900-\u097F]/g);
  return matches ? matches.length : 0;
}

const QUESTION_START_REGEX = /^\s*(?:प्र\.?\s*|Q\.?\s*)?(?:\d{1,3}|[०-९]{1,3})\s*[\.\)\:\-]\s+/;

export function splitPagesIntoTextBatches(
  pages: ExtractedPageText[],
  maxCharsPerBatch = 3800,
  maxQuestionsPerBatch = 15
): TextQuestionBatch[] {
  const readable = pages.filter((p) => !p.isLikelyScannedOrLegacy && p.text.trim().length > 0);
  if (readable.length === 0) return [];

  // Flatten into tagged lines so each batch knows its exact startPage..endPage
  const taggedLines: { page: number; line: string; isQuestionStart: boolean }[] = [];
  for (const p of readable) {
    const lines = p.text.split('\n');
    for (const line of lines) {
      taggedLines.push({
        page: p.pageNumber,
        line,
        isQuestionStart: QUESTION_START_REGEX.test(line),
      });
    }
  }

  const batches: TextQuestionBatch[] = [];
  let bufLines: string[] = [];
  let bufChars = 0;
  let bufQuestions = 0;
  let startPage = taggedLines[0]?.page ?? 1;
  let endPage = startPage;

  const flush = () => {
    const text = bufLines.join('\n').trim();
    if (!text) return;
    batches.push({
      batchIndex: batches.length + 1,
      startPage,
      endPage,
      text,
      estimatedQuestions: Math.max(1, bufQuestions),
    });
    bufLines = [];
    bufChars = 0;
    bufQuestions = 0;
  };

  for (const entry of taggedLines) {
    // Only split right BEFORE a new question start so we never cut a question in half
    if (
      bufLines.length > 0 &&
      entry.isQuestionStart &&
      (bufQuestions >= maxQuestionsPerBatch || bufChars >= maxCharsPerBatch)
    ) {
      flush();
      startPage = entry.page;
    } else if (bufLines.length > 0 && bufChars >= maxCharsPerBatch * 1.6) {
      // Fallback hard cap if no question markers were detected on the page
      flush();
      startPage = entry.page;
    }

    if (bufLines.length === 0) {
      startPage = entry.page;
    }
    endPage = entry.page;
    bufLines.push(entry.line);
    bufChars += entry.line.length + 1;
    if (entry.isQuestionStart) {
      bufQuestions += 1;
    }
  }

  flush();
  return batches;
}

export async function extractPdfTextLocally(
  fileBytes: ArrayBuffer,
  options?: {
    startPage?: number;
    endPage?: number;
    onPageProgress?: (current: number, total: number) => void;
  }
): Promise<LocalPdfTextScanResult> {
  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(fileBytes) });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;

  const fromPage = Math.max(1, Math.min(totalPages, options?.startPage || 1));
  const toPage = Math.max(fromPage, Math.min(totalPages, options?.endPage || totalPages));

  const pages: ExtractedPageText[] = [];
  const scannedOrLegacyPageNumbers: number[] = [];
  let totalMarathiChars = 0;
  let totalChars = 0;

  for (let pageNum = fromPage; pageNum <= toPage; pageNum++) {
    options?.onPageProgress?.(pageNum - fromPage + 1, toPage - fromPage + 1);
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const text = reconstructLinesFromItems(content.items as PdfTextItemLike[]);
    const charCount = text.length;
    const marathiCharCount = countMarathiChars(text);

    // If a page has very little text or almost no Devanagari when text exists, flag it
    const isLikelyScannedOrLegacy = charCount < 60 || (charCount > 120 && marathiCharCount < 10);
    if (isLikelyScannedOrLegacy) {
      scannedOrLegacyPageNumbers.push(pageNum);
    }

    totalChars += charCount;
    totalMarathiChars += marathiCharCount;

    pages.push({
      pageNumber: pageNum,
      text,
      charCount,
      marathiCharCount,
      isLikelyScannedOrLegacy,
    });
  }

  const batches = splitPagesIntoTextBatches(pages);

  return {
    totalPages,
    scannedPagesCount: pages.length,
    readablePagesCount: pages.length - scannedOrLegacyPageNumbers.length,
    scannedOrLegacyPageNumbers,
    pages,
    batches,
    totalMarathiChars,
    totalChars,
  };
}
