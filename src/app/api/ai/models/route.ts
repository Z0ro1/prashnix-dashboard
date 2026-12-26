import { NextRequest, NextResponse } from 'next/server';
import { DEFAULT_GEMINI_MODELS } from '@/lib/geminiServer';
import { requireAdminApiAuth } from '@/lib/adminAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface GeminiModelListItem {
  name?: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

export interface AvailableModelOption {
  id: string;
  label: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

const FALLBACK_OPTIONS: AvailableModelOption[] = [
  { id: 'gemini-flash-latest', label: 'Gemini Flash Latest (Stable quota)' },
  { id: 'gemini-flash-lite-latest', label: 'Gemini Flash Lite Latest (High RPM)' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview (OCR)' },
];

async function fetchModelsWithKey(apiKey?: string) {
  const hasEnvKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const effectiveKey = apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();

  if (!effectiveKey) {
    return NextResponse.json({
      success: true,
      hasEnvKey,
      source: 'fallback',
      models: FALLBACK_OPTIONS,
    });
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(effectiveKey)}`,
      { method: 'GET', cache: 'no-store' }
    );

    if (!res.ok) {
      return NextResponse.json({
        success: true,
        hasEnvKey,
        source: 'fallback',
        warning: `Google API returned ${res.status}`,
        models: FALLBACK_OPTIONS,
      });
    }

    const payload = (await res.json()) as { models?: GeminiModelListItem[] };
    const filtered = (payload.models || [])
      .filter((m) => {
        const name = (m.name || '').replace(/^models\//, '');
        const methods = m.supportedGenerationMethods || [];
        return (
          methods.includes('generateContent') &&
          name.startsWith('gemini') &&
          !name.includes('embedding') &&
          !name.includes('aqa') &&
          !name.includes('tts') &&
          !name.includes('image') &&
          !name.includes('nano-banana') &&
          !name.includes('transcribe') &&
          !name.includes('robotics') &&
          !name.includes('computer-use') &&
          !name.includes('customtools')
        );
      })
      .map((m): AvailableModelOption => {
        const id = (m.name || '').replace(/^models\//, '');
        return {
          id,
          label: m.displayName ? `${m.displayName} (${id})` : id,
          inputTokenLimit: m.inputTokenLimit,
          outputTokenLimit: m.outputTokenLimit,
        };
      });

    // Put preferred defaults near the top if present
    filtered.sort((a, b) => {
      const idxA = DEFAULT_GEMINI_MODELS.indexOf(a.id);
      const idxB = DEFAULT_GEMINI_MODELS.indexOf(b.id);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return b.id.localeCompare(a.id);
    });

    return NextResponse.json({
      success: true,
      hasEnvKey,
      source: 'live',
      models: filtered.length > 0 ? filtered : FALLBACK_OPTIONS,
    });
  } catch {
    return NextResponse.json({
      success: true,
      hasEnvKey,
      source: 'fallback',
      models: FALLBACK_OPTIONS,
    });
  }
}

export async function GET(req: NextRequest) {
  const unauthorized = await requireAdminApiAuth(req);
  if (unauthorized) return unauthorized;
  return fetchModelsWithKey();
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireAdminApiAuth(req);
  if (unauthorized) return unauthorized;
  try {
    const body = (await req.json().catch(() => ({}))) as { apiKey?: string };
    return fetchModelsWithKey(body.apiKey);
  } catch {
    return fetchModelsWithKey();
  }
}
