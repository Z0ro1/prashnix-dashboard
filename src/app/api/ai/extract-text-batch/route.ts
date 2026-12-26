import { NextRequest, NextResponse } from 'next/server';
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
export const maxDuration = 120;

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
    const body = (await req.json()) as {
      textBatch?: string;
      model?: string;
      extractionScope?: ExtractionScope;
      customPrompt?: string;
      excludeDisplayIds?: string[];
      apiKey?: string;
      batchLabel?: string;
    };

    const textBatch = (body.textBatch || '').trim();
    if (!textBatch) {
      return NextResponse.json({ error: 'Empty text batch provided.' }, { status: 400 });
    }

    const apiKey = body.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY is missing. Add it in environment variables or AI configuration.' },
        { status: 400 }
      );
    }

    const requestedModel = body.model?.trim() || 'gemini-flash-latest';
    const extractionScope: ExtractionScope =
      body.extractionScope === 'beginner_only' ? 'beginner_only' : 'all_sorted';
    const excludeDisplayIds = new Set<string>(Array.isArray(body.excludeDisplayIds) ? body.excludeDisplayIds : []);

    const basePrompt = buildExtractionPrompt({
      customInstructions: body.customPrompt || '',
      extractionScope,
      chunkLabel: body.batchLabel || undefined,
    });

    const promptText = `${basePrompt}

IMPORTANT: The MCQs below were already extracted as raw text from the PDF. Parse every complete MCQ accurately, infer the correct option if marked or clear from exam knowledge, categorize subject & difficultyLevel (1-5), and write a natural 5-50 word Marathi explanation.

RAW PDF TEXT BATCH:
"""
${textBatch}
"""`;

    const genRes = await callGeminiGenerate({
      apiKey,
      requestedModel,
      promptText,
      responseSchema: EXTRACTION_SCHEMA,
      perAttemptTimeoutMs: 35_000,
      totalBudgetMs: 90_000,
    });

    const parsedPayload = (parseAiJson(genRes.text) || {}) as Record<string, unknown>;
    const rawQuestions = locateQuestionsList(parsedPayload);

    if (rawQuestions.length === 0 && extractionScope !== 'beginner_only') {
      return NextResponse.json(
        { error: 'No structured questions found in this text batch.' },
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
          pyqYear: typeof parsedPayload.detectedYear === 'number' ? parsedPayload.detectedYear : null,
          districtTag:
            typeof parsedPayload.detectedDistrict === 'string' && parsedPayload.detectedDistrict.trim()
              ? parsedPayload.detectedDistrict.trim()
              : null,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    const sorted = sortQuestionsEasyToHard(mapped);
    const uniqueIds = generateUnique6DigitIds(sorted.length, excludeDisplayIds);

    const formattedQuestions = sorted.map((q, idx) => ({
      ...q,
      id: `fast_${Date.now()}_${idx}_${uniqueIds[idx]}`,
      displayId: uniqueIds[idx],
      rowIndex: idx + 1,
    }));

    return NextResponse.json({
      success: true,
      examTitle: parsedPayload.examTitle || null,
      modelUsed: genRes.modelUsed,
      usage: genRes.usage,
      rateLimited: genRes.rateLimited,
      retryAfterSeconds: genRes.retryAfterSeconds,
      questions: formattedQuestions,
    });
  } catch (err: unknown) {
    const e = err as Error & { statusCode?: number; retryAfterSeconds?: number };
    console.error('Fast Text Extraction Error:', e);
    const status = e.statusCode === 429 ? 429 : e.statusCode === 503 ? 503 : e.statusCode === 504 ? 504 : 500;
    return NextResponse.json(
      {
        error: e.message || 'Internal server error while formatting text batch.',
        retryAfterSeconds: e.retryAfterSeconds,
      },
      { status }
    );
  }
}
