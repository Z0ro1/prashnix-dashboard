export const SIX_DIGIT_ID_REGEX = /^\d{6}$/;

/** Checks whether a display_id is a strict 6-digit numeric string (100000–999999). */
export function isValid6DigitId(id: string | null | undefined): boolean {
  if (!id) return false;
  return SIX_DIGIT_ID_REGEX.test(id.trim());
}

/**
 * Generates a single unique 6-digit numeric ID avoiding any values present in `existingIds`.
 * Registers the generated ID into `existingIds` when provided so subsequent calls stay collision-free.
 */
export function generateUnique6DigitId(existingIds?: Set<string>): string {
  const maxAttempts = 200;
  for (let i = 0; i < maxAttempts; i++) {
    const candidate = Math.floor(100000 + Math.random() * 900000).toString();
    if (!existingIds || !existingIds.has(candidate)) {
      existingIds?.add(candidate);
      return candidate;
    }
  }

  // Fallback linear probe within 6-digit space if random space is nearly exhausted
  for (let n = 100000; n <= 999999; n++) {
    const candidate = n.toString();
    if (!existingIds || !existingIds.has(candidate)) {
      existingIds?.add(candidate);
      return candidate;
    }
  }

  throw new Error('Exhausted 6-digit display_id range.');
}

/**
 * Generates `count` collision-free 6-digit numeric IDs against an optional pre-populated DB set.
 */
export function generateUnique6DigitIds(count: number, existingIds?: Iterable<string>): string[] {
  const used = new Set<string>(existingIds ? Array.from(existingIds) : []);
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    result.push(generateUnique6DigitId(used));
  }
  return result;
}

/** Backward-compatible single random 6-digit ID generator. */
export function generateRandom6DigitId(): string {
  return generateUnique6DigitId();
}
