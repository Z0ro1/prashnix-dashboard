export interface GeminiUsageStats {
  promptTokenCount: number;
  candidatesTokenCount: number;
  totalTokenCount: number;
}

export interface GeminiExecutionResult {
  text: string;
  modelUsed: string;
  usage: GeminiUsageStats;
  rateLimited: boolean;
  retryAfterSeconds?: number;
}

/** Canonical ordered candidate list of valid Gemini API model IDs (no deprecated/fictional IDs). */
export const DEFAULT_GEMINI_MODELS = [
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-3-flash-preview',
  'gemini-2.5-pro',
];

export function buildThinkingConfigForModel(
  modelName: string
): Record<string, unknown> | undefined {
  const m = (modelName || '').trim().toLowerCase();
  if (m.includes('gemini-3')) {
    return { thinkingLevel: 'MINIMAL' };
  }
  if (m.includes('2.5-pro')) {
    return { thinkingBudget: 512 };
  }
  if (m.includes('2.5-flash') && !m.includes('lite')) {
    return { thinkingBudget: 0 };
  }
  if (m === 'gemini-flash-latest') {
    return { thinkingBudget: 0 };
  }
  return undefined;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseAiJson(text: string): unknown {
  let cleaned = (text || '').trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  try {
    return JSON.parse(cleaned);
  } catch {}

  const firstBrace = cleaned.indexOf('{');
  const firstBracket = cleaned.indexOf('[');
  let startIdx = -1;
  let isArray = false;

  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    startIdx = firstBrace;
    isArray = false;
  } else if (firstBracket !== -1) {
    startIdx = firstBracket;
    isArray = true;
  }

  if (startIdx !== -1) {
    const lastClose = isArray ? cleaned.lastIndexOf(']') : cleaned.lastIndexOf('}');
    if (lastClose > startIdx) {
      const candidate = cleaned.substring(startIdx, lastClose + 1);
      try {
        return JSON.parse(candidate);
      } catch {}
    }

    // Truncation repair: backtrack to last complete object inside array/object
    const sub = cleaned.substring(startIdx);
    let searchPos = sub.length;
    while (searchPos > 0) {
      const lastObjEnd = sub.lastIndexOf('}', searchPos - 1);
      if (lastObjEnd === -1) break;

      const closingSuffix = isArray ? ']' : ']}';
      const testStr = sub.substring(0, lastObjEnd + 1) + closingSuffix;
      try {
        return JSON.parse(testStr);
      } catch {
        searchPos = lastObjEnd;
      }
    }
  }

  throw new Error('Unable to parse valid JSON from AI output.');
}

export function locateQuestionsList(payload: unknown): Record<string, unknown>[] {
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload)) {
    return payload.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  }

  const obj = payload as Record<string, unknown>;
  const candidateKeys = [
    'questions',
    'Questions',
    'mcqs',
    'MCQs',
    'data',
    'items',
    'results',
    'questionList',
    'question_list',
    'examQuestions',
  ];

  for (const k of candidateKeys) {
    const val = obj[k];
    if (Array.isArray(val)) {
      return val.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
    }
  }

  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (Array.isArray(val) && val.length > 0) {
      const first = val[0];
      if (
        first &&
        typeof first === 'object' &&
        ('questionText' in first || 'question' in first || 'text' in first || 'optionA' in first || 'options' in first)
      ) {
        return val.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
      }
    }
  }

  if (obj.questions && typeof obj.questions === 'object') {
    return Object.values(obj.questions).filter(
      (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
    );
  }

  return [];
}

export async function callGeminiGenerate({
  apiKey,
  requestedModel,
  promptText,
  pdfBase64,
  responseSchema,
  temperature = 0.1,
  perAttemptTimeoutMs = 45_000,
  totalBudgetMs = 135_000,
}: {
  apiKey: string;
  requestedModel?: string;
  promptText: string;
  pdfBase64?: string;
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  perAttemptTimeoutMs?: number;
  totalBudgetMs?: number;
}): Promise<GeminiExecutionResult> {
  const models = Array.from(
    new Set([requestedModel?.trim() || 'gemini-3-flash-preview', ...DEFAULT_GEMINI_MODELS].filter(Boolean))
  );

  const parts: Record<string, unknown>[] = [];
  if (pdfBase64) {
    parts.push({
      inline_data: {
        mime_type: 'application/pdf',
        data: pdfBase64,
      },
    });
  }
  parts.push({ text: promptText });

  const deadlineAt = Date.now() + totalBudgetMs;
  let lastErr = '';
  let hitRateLimit = false;
  let timedOut = false;
  let retryAfterSeconds: number | undefined;

  for (const modelName of models) {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs < 10_000) {
      timedOut = true;
      break;
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const attemptRequest = async (useSchema: boolean, useThinking: boolean): Promise<Response> => {
      const generationConfig: Record<string, unknown> = {
        response_mime_type: 'application/json',
        temperature,
        maxOutputTokens: 65536,
      };
      if (useSchema && responseSchema) {
        generationConfig.response_schema = responseSchema;
      }
      if (useThinking) {
        const tc = buildThinkingConfigForModel(modelName);
        if (tc) generationConfig.thinkingConfig = tc;
      }

      const timeoutMs = Math.max(8_000, Math.min(perAttemptTimeoutMs, deadlineAt - Date.now()));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig,
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      let useSchema = Boolean(responseSchema);
      let useThinking = Boolean(buildThinkingConfigForModel(modelName));
      let res = await attemptRequest(useSchema, useThinking);

      // Retry with backoff on 429 rate-limit or 502/503 high-demand spikes
      let transientAttempt = 0;
      while ((res.status === 429 || res.status === 502 || res.status === 503) && transientAttempt < 2) {
        transientAttempt += 1;
        if (res.status === 429) {
          hitRateLimit = true;
        }
        const retryHeader = res.headers.get('retry-after');
        const baseWait = retryHeader ? Math.min(10, Math.max(2, parseInt(retryHeader, 10) || 3)) : 2.5 * transientAttempt;
        retryAfterSeconds = Math.ceil(baseWait);
        if (deadlineAt - Date.now() <= baseWait * 1000 + 15_000) {
          break;
        }
        await sleep(baseWait * 1000);
        res = await attemptRequest(useSchema, useThinking);
      }

      if (res.status === 400 && (useThinking || useSchema)) {
        if (useThinking) {
          useThinking = false;
          res = await attemptRequest(useSchema, false);
        }
        if (res.status === 400 && useSchema) {
          useSchema = false;
          res = await attemptRequest(false, false);
        }
      }

      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          usageMetadata?: Partial<GeminiUsageStats>;
        };
        const responseParts = json?.candidates?.[0]?.content?.parts || [];
        const text = responseParts.map((p) => p.text || '').join('').trim();
        const usage: GeminiUsageStats = {
          promptTokenCount: json?.usageMetadata?.promptTokenCount ?? 0,
          candidatesTokenCount: json?.usageMetadata?.candidatesTokenCount ?? 0,
          totalTokenCount: json?.usageMetadata?.totalTokenCount ?? 0,
        };
        return {
          text,
          modelUsed: modelName,
          usage,
          rateLimited: hitRateLimit,
          retryAfterSeconds,
        };
      }

      const errText = await res.text();
      try {
        const parsedErr = JSON.parse(errText) as { error?: { message?: string } };
        lastErr = parsedErr?.error?.message || errText;
      } catch {
        lastErr = errText;
      }
    } catch (err: unknown) {
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
      if (isAbort) {
        timedOut = true;
        lastErr = `Model "${modelName}" timed out on dense PDF slice.`;
        // Try next faster fallback model if enough budget remains
        if (deadlineAt - Date.now() < 20_000) {
          break;
        }
        continue;
      }
      lastErr = err instanceof Error ? err.message : 'Network error calling Gemini API';
    }
  }

  const err = new Error(lastErr || 'All candidate Gemini models failed to process the request.') as Error & {
    statusCode?: number;
    retryAfterSeconds?: number;
  };
  if (timedOut) {
    err.statusCode = 504;
  } else if (hitRateLimit) {
    err.statusCode = 429;
    err.retryAfterSeconds = retryAfterSeconds;
  } else if (/high demand|overloaded|unavailable/i.test(lastErr)) {
    err.statusCode = 503;
  }
  throw err;
}
