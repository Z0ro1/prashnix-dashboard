import { NextRequest, NextResponse } from 'next/server';
import {
  buildWarmupGenerationPrompt,
  normalizeDifficulty,
  normalizeSubject,
  resolveCleanOption,
  sanitizeMarathiExplanation,
  stripOptionPrefix,
  SubjectKey,
} from '@/lib/curriculumAi';
import { callGeminiGenerate, locateQuestionsList, parseAiJson } from '@/lib/geminiServer';
import { generateUnique6DigitIds } from '@/lib/idUtils';
import { requireAdminApiAuth } from '@/lib/adminAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const WARMUP_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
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
      apiKey?: string;
      model?: string;
      subject?: string;
      topicHints?: string[];
      count?: number;
      customPrompt?: string;
      excludeDisplayIds?: string[];
    };

    const apiKey = body.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Gemini API key is required in UI settings or .env.local.' },
        { status: 400 }
      );
    }

    const subject: SubjectKey = normalizeSubject(body.subject);
    const count = Math.min(25, Math.max(1, Math.round(body.count ?? 10)));
    const topicHints = Array.isArray(body.topicHints) ? body.topicHints : [];

    const promptText = buildWarmupGenerationPrompt({
      subject,
      topicHints,
      count,
      customInstructions: body.customPrompt,
    });

    const result = await callGeminiGenerate({
      apiKey,
      requestedModel: body.model,
      promptText,
      responseSchema: WARMUP_SCHEMA,
      temperature: 0.35,
    });

    const parsed = parseAiJson(result.text);
    const rawList = locateQuestionsList(parsed);
    if (rawList.length === 0) {
      return NextResponse.json(
        { error: 'AI returned no warmup questions. Try adjusting the prompt or model.' },
        { status: 422 }
      );
    }

    const uniqueIds = generateUnique6DigitIds(rawList.length, body.excludeDisplayIds || []);

    const questions = rawList
      .map((q, idx) => {
        const questionText = String(q.questionText || q.question || q.text || '').trim();
        const optA = stripOptionPrefix(String(q.optionA || ''));
        const optB = stripOptionPrefix(String(q.optionB || ''));
        const optC = stripOptionPrefix(String(q.optionC || ''));
        const optD = stripOptionPrefix(String(q.optionD || ''));

        if (!questionText || !optA || !optB || !optC || !optD) return null;

        const cleanOpt = resolveCleanOption(q.correctOption || q.correctAnswer, optA, optB, optC, optD);
        const options = [optA, optB, optC, optD];
        const correctAnswer = options[['A', 'B', 'C', 'D'].indexOf(cleanOpt)] || optA;
        const diffRaw = normalizeDifficulty(q.difficultyLevel, 1);
        const difficultyLevel = diffRaw > 2 ? 1 : diffRaw; // Strictly Easy / Warmup (L1-L2)

        return {
          id: `warmup_${Date.now()}_${idx}_${uniqueIds[idx]}`,
          displayId: uniqueIds[idx],
          rowIndex: idx + 1,
          subject,
          topic: String(q.topic || 'पायाभूत सराव').trim(),
          difficultyLevel,
          questionText,
          options,
          optionA: optA,
          optionB: optB,
          optionC: optC,
          optionD: optD,
          correctOption: cleanOpt,
          correctAnswer,
          explanation: sanitizeMarathiExplanation(String(q.explanation || ''), correctAnswer),
          pyqYear: null,
          districtTag: 'Beginner Warmup',
          isGeneratedWarmup: true,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    return NextResponse.json({
      success: true,
      modelUsed: result.modelUsed,
      usage: result.usage,
      rateLimited: result.rateLimited,
      questions,
    });
  } catch (err: unknown) {
    const e = err as Error & { statusCode?: number; retryAfterSeconds?: number };
    const status = e.statusCode === 429 ? 429 : 500;
    return NextResponse.json(
      {
        error: e.message || 'Failed to generate beginner warmup questions.',
        retryAfterSeconds: e.retryAfterSeconds,
      },
      { status }
    );
  }
}
