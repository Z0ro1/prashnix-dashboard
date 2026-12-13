import { supabase } from './supabase';
import { isValid6DigitId } from './idUtils';

/**
 * Fetches all valid 6-digit display_ids from `public.questions` using range pagination
 * to avoid PostgREST's default 1,000-row cap.
 */
export async function fetchExistingQuestionDisplayIds(): Promise<Set<string>> {
  const existing = new Set<string>();
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from('questions')
      .select('display_id')
      .range(offset, offset + pageSize - 1);

    if (error || !data || data.length === 0) {
      break;
    }

    for (const row of data) {
      const code = row.display_id ? String(row.display_id).trim() : '';
      if (isValid6DigitId(code)) {
        existing.add(code);
      }
    }

    if (data.length < pageSize) {
      break;
    }
    offset += pageSize;
  }

  return existing;
}
