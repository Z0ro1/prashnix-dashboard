import { NextRequest, NextResponse } from 'next/server';
import { PDFDocument } from 'pdf-lib';
import {
  buildExtractionPrompt,
  DifficultyLevel,
  ExtractionScope,
  normalizeDifficulty,
  normalizeSubject,
  resolveCleanOption,
  sanitizeMarathiExplanation,
  sortQuestionsEasyToHard,
  stripOptionPrefix,
  SUBJECT_CATALOG,
} from '@/lib/curriculumAi';
import { callGeminiGenerate, locateQuestionsList, parseAiJson } from '@/lib/geminiServer';
import { generateUnique6DigitIds } from '@/lib/idUtils';
import { requireAdminApiAuth } from '@/lib/adminAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const EXTRACTION_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    examTitle: { type: 'STRING' },
    detectedYear: { type: 'INTEGER' },
    detectedDistrict: { type: 'STRING' },
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          questionNumber: { type: 'INTEGER' },
          subject: { type: 'STRING', enum: ['marathi', 'gk', 'maths', 'reasoning'] },
          topic: { type: 'STRING' },
          difficultyLevel: { type: 'INTEGER' },
          questionText: { type: 'STRING' },
          optionA: { type: 'STRING' },
          optionB: { type: 'STRING' },
          optionC: { type: 'STRING' },
          optionD: { type: 'STRING' },
          correctOption: { type: 'STRING', enum: ['A', 'B', 'C', 'D'] },
          explanation: { type: 'STRING' },
        },
        required: [
          'subject',
          'difficultyLevel',
          'questionText',
          'optionA',
          'optionB',
          'optionC',
          'optionD',
          'correctOption',
          'explanation',
        ],
      },
    },
  },
  required: ['questions'],
};

export async function POST(req: NextRequest) {
  const unauthorized = await requireAdminApiAuth(req);
  if (unauthorized) return unauthorized;
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const userApiKey = (formData.get('apiKey') as string | null)?.trim();
    const apiKey = userApiKey || process.env.GEMINI_API_KEY?.trim();

    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            'Gemini API key is required. Enter it in the API settings bar or set GEMINI_API_KEY in .env.local.',
        },
        { status: 400 }
      );
    }

    if (!file) {
      return NextResponse.json({ error: 'Please upload a PDF file.' }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    if (arrayBuffer.byteLength > 25 * 1024 * 1024) {
      return NextResponse.json(
        { error: 'File size exceeds maximum limit of 25MB.' },
        { status: 413 }
      );
    }

    let pdfDoc: PDFDocument | null = null;
    let totalPages = 1;
    try {
      pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
      totalPages = pdfDoc.getPageCount();
    } catch (e: unknown) {
      console.warn('Could not parse PDF pages via pdf-lib:', e instanceof Error ? e.message : e);
    }

    const action = formData.get('action') as string | null;
    if (action === 'get_info') {
      return NextResponse.json({
        success: true,
        totalPages,
        fileSize: arrayBuffer.byteLength,
        fileName: file.name,
      });
    }

    const requestedModel = (formData.get('model') as string) || 'gemini-3-flash-preview';
    const customPrompt = (formData.get('customPrompt') as string | null) || undefined;
    const extractionScope: ExtractionScope =
      formData.get('extractionScope') === 'beginner_only' ? 'beginner_only' : 'all_sorted';
    const extractionDepth = (formData.get('extractionDepth') as string) || 'bulk_unlimited';
    const districtTag = (formData.get('district') as string)?.trim() || null;
    const pyqYearRaw = formData.get('pyqYear') as string | null;
    const pyqYear = pyqYearRaw ? parseInt(pyqYearRaw, 10) : null;
    const excludeDisplayIdsRaw = (formData.get('excludeDisplayIds') as string | null) || '';
    const excludeDisplayIds = excludeDisplayIdsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const startPageStr = formData.get('startPage') as string | null;
    const endPageStr = formData.get('endPage') as string | null;

    let base64Data = '';
    let isChunk = false;
    let chunkLabel = '';

    if (startPageStr && endPageStr && pdfDoc) {
      isChunk = true;
      const sPage = Math.max(1, parseInt(startPageStr, 10));
      const ePage = Math.min(totalPages, parseInt(endPageStr, 10));
      chunkLabel = `Pages ${sPage} to ${ePage} of ${totalPages}`;

      const chunkDoc = await PDFDocument.create();
      const pageIndices: number[] = [];
      for (let p = sPage - 1; p < ePage; p++) {
        pageIndices.push(p);
      }
      const copied = await chunkDoc.copyPages(pdfDoc, pageIndices);
      copied.forEach((p) => chunkDoc.addPage(p));
      const chunkBytes = await chunkDoc.save();
      base64Data = Buffer.from(chunkBytes).toString('base64');
    } else {
      base64Data = Buffer.from(arrayBuffer).toString('base64');
    }

    let rawQuestions: Record<string, unknown>[] = [];
    let parsedPayload: Record<string, unknown> = {};
    let modelUsed = requestedModel;
    let totalUsage = { promptTokenCount: 0, candidatesTokenCount: 0, totalTokenCount: 0 };
    let rateLimited = false;
    let retryAfterSeconds: number | undefined;

    if (!isChunk && extractionDepth === 'weekly_test_100') {
      const promptBatch1 = `${buildExtractionPrompt({
        customInstructions: customPrompt,
        extractionScope,
        chunkLabel: 'Questions 1 to 50 only',
      })}`;
      const promptBatch2 = `${buildExtractionPrompt({
        customInstructions: customPrompt,
        extractionScope,
        chunkLabel: 'Questions 51 to 100 (to end of paper)',
      })}`;

      const [res1, res2] = await Promise.all([
        callGeminiGenerate({
          apiKey,
          requestedModel,
          promptText: promptBatch1,
          pdfBase64: base64Data,
          responseSchema: EXTRACTION_SCHEMA,
        }),
        callGeminiGenerate({
          apiKey,
          requestedModel,
          promptText: promptBatch2,
          pdfBase64: base64Data,
          responseSchema: EXTRACTION_SCHEMA,
        }),
      ]);

      const parsed1 = parseAiJson(res1.text) as Record<string, unknown>;
      const parsed2 = parseAiJson(res2.text) as Record<string, unknown>;
      parsedPayload = {
        examTitle: parsed1?.examTitle || parsed2?.examTitle,
        detectedYear: parsed1?.detectedYear || parsed2?.detectedYear,
        detectedDistrict: parsed1?.detectedDistrict || parsed2?.detectedDistrict,
      };
      modelUsed = res1.modelUsed;
      totalUsage = {
        promptTokenCount: res1.usage.promptTokenCount + res2.usage.promptTokenCount,
        candidatesTokenCount: res1.usage.candidatesTokenCount + res2.usage.candidatesTokenCount,
        totalTokenCount: res1.usage.totalTokenCount + res2.usage.totalTokenCount,
      };
      rateLimited = res1.rateLimited || res2.rateLimited;

      const combined = [...locateQuestionsList(parsed1), ...locateQuestionsList(parsed2)];
      const seen = new Set<string>();
      for (const q of combined) {
        const textKey = String(q.questionText || q.question || '').trim();
        const numKey = q.questionNumber ? `num_${q.questionNumber}` : textKey;
        if (numKey && !seen.has(numKey)) {
          seen.add(numKey);
          rawQuestions.push(q);
        }
      }
    } else {
      const promptText = buildExtractionPrompt({
        customInstructions: customPrompt,
        extractionScope,
        chunkLabel: chunkLabel || undefined,
      });

      const genRes = await callGeminiGenerate({
        apiKey,
        requestedModel,
        promptText,
        pdfBase64: base64Data,
        responseSchema: EXTRACTION_SCHEMA,
      });

      parsedPayload = (parseAiJson(genRes.text) || {}) as Record<string, unknown>;
      rawQuestions = locateQuestionsList(parsedPayload);
      modelUsed = genRes.modelUsed;
      totalUsage = genRes.usage;
      rateLimited = genRes.rateLimited;
      retryAfterSeconds = genRes.retryAfterSeconds;
    }

    if (rawQuestions.length === 0 && extractionScope !== 'beginner_only') {
      return NextResponse.json(
        { error: 'No structured questions found in AI output. Please check the PDF content.' },
        { status: 422 }
      );
    }

    const mapped = rawQuestions
      .map((q, idx) => {
        const questionText = String(q.questionText || q.question || q.text || q.prompt || '').trim();

        let optA = '';
        let optB = '';
        let optC = '';
        let optD = '';

        if (Array.isArray(q.options) && q.options.length > 0) {
          optA = String(q.options[0] ?? '').trim();
          optB = String(q.options[1] ?? '').trim();
          optC = String(q.options[2] ?? '').trim();
          optD = String(q.options[3] ?? '').trim();
        } else {
          const optsObj = (q.options && typeof q.options === 'object' ? q.options : {}) as Record<string, unknown>;
          optA = String(q.optionA ?? q.a ?? q.A ?? optsObj.A ?? '').trim();
          optB = String(q.optionB ?? q.b ?? q.B ?? optsObj.B ?? '').trim();
          optC = String(q.optionC ?? q.c ?? q.C ?? optsObj.C ?? '').trim();
          optD = String(q.optionD ?? q.d ?? q.D ?? optsObj.D ?? '').trim();
        }

        optA = stripOptionPrefix(optA);
        optB = stripOptionPrefix(optB);
        optC = stripOptionPrefix(optC);
        optD = stripOptionPrefix(optD);

        if (!questionText || !optA || !optB || !optC || !optD) {
          return null;
        }

        const rawAns = q.correctOption ?? q.correct_option ?? q.answer ?? q.ans ?? q.correctAnswer ?? q.key ?? 'A';
        const cleanOpt = resolveCleanOption(rawAns, optA, optB, optC, optD);
        const options = [optA, optB, optC, optD];
        const correctText = options[['A', 'B', 'C', 'D'].indexOf(cleanOpt)] || optA;

        const subject = normalizeSubject(
          typeof q.subject === 'string' ? q.subject : undefined,
          questionText
        );
        const difficultyLevel: DifficultyLevel = normalizeDifficulty(q.difficultyLevel, 3);

        // Enforce strict beginner filter on backend when requested
        if (extractionScope === 'beginner_only' && difficultyLevel > 2) {
          return null;
        }

        const explanation = sanitizeMarathiExplanation(
          String(q.explanation || q.spashtikaran || q.reason || q.solution || ''),
          correctText
        );
        const meta = SUBJECT_CATALOG[subject];

        return {
          questionNumber: typeof q.questionNumber === 'number' ? q.questionNumber : idx + 1,
          subject,
          topic: String(q.topic || meta.marathiLabel).trim(),
          difficultyLevel,
          unitTitle: meta.marathiLabel,
          nodeTitle: meta.marathiLabel,
          nodeType: 'learning',
          lessonTitle: 'Lesson 1',
          questionText,
          options,
          optionA: optA,
          optionB: optB,
          optionC: optC,
          optionD: optD,
          correctOption: cleanOpt,
          correctAnswer: correctText,
          explanation,
          pyqYear:
            pyqYear ??
            (typeof parsedPayload.detectedYear === 'number' ? parsedPayload.detectedYear : null),
          districtTag:
            districtTag ??
            (typeof parsedPayload.detectedDistrict === 'string' && parsedPayload.detectedDistrict.trim()
              ? parsedPayload.detectedDistrict.trim()
              : null),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    const sorted = sortQuestionsEasyToHard(mapped);
    const uniqueIds = generateUnique6DigitIds(sorted.length, excludeDisplayIds);

    const formattedQuestions = sorted.map((q, idx) => ({
      ...q,
      id: `extracted_${Date.now()}_${idx}_${uniqueIds[idx]}`,
      displayId: uniqueIds[idx],
      rowIndex: idx + 1,
    }));

    return NextResponse.json({
      success: true,
      examTitle:
        (typeof parsedPayload.examTitle === 'string' && parsedPayload.examTitle.trim()) ||
        file.name.replace(/\.[^/.]+$/, ''),
      detectedYear: parsedPayload.detectedYear ?? null,
      detectedDistrict: parsedPayload.detectedDistrict ?? null,
      totalCount: formattedQuestions.length,
      modelUsed,
      usage: totalUsage,
      rateLimited,
      retryAfterSeconds,
      questions: formattedQuestions,
    });
  } catch (err: unknown) {
    const e = err as Error & { statusCode?: number; retryAfterSeconds?: number };
    console.error('PDF Extraction Error:', e);
    const status = e.statusCode === 429 ? 429 : e.statusCode === 503 ? 503 : e.statusCode === 504 ? 504 : 500;
    return NextResponse.json(
      {
        error: e.message || 'Internal server error while extracting PDF.',
        retryAfterSeconds: e.retryAfterSeconds,
      },
      { status }
    );
  }
}
