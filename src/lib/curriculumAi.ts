export type SubjectKey = 'marathi' | 'gk' | 'maths' | 'reasoning';
export type DifficultyLevel = 1 | 2 | 3 | 4 | 5;
export type ExtractionScope = 'all_sorted' | 'beginner_only';
export type RoutingStrategy = 'smart_difficulty' | 'single_unit' | 'filtered_only' | 'weekly_test';

export interface SubjectMeta {
  key: SubjectKey;
  englishLabel: string;
  marathiLabel: string;
  shortLabel: string;
  themeColor: string;
}

export const SUBJECT_ORDER: SubjectKey[] = ['marathi', 'gk', 'maths', 'reasoning'];

export const SUBJECT_CATALOG: Record<SubjectKey, SubjectMeta> = {
  marathi: {
    key: 'marathi',
    englishLabel: 'Marathi Grammar',
    marathiLabel: 'मराठी व्याकरण',
    shortLabel: 'मराठी',
    themeColor: '#58CC02',
  },
  gk: {
    key: 'gk',
    englishLabel: 'General Knowledge',
    marathiLabel: 'सामान्य ज्ञान व राज्यशास्त्र',
    shortLabel: 'सामान्य ज्ञान',
    themeColor: '#1CB0F6',
  },
  maths: {
    key: 'maths',
    englishLabel: 'Ankganit (Maths)',
    marathiLabel: 'अंकगणित',
    shortLabel: 'अंकगणित',
    themeColor: '#FF9600',
  },
  reasoning: {
    key: 'reasoning',
    englishLabel: 'Buddhimatta (Reasoning)',
    marathiLabel: 'बुद्धिमत्ता चाचणी',
    shortLabel: 'बुद्धिमत्ता',
    themeColor: '#FFC800',
  },
};

export interface DifficultyMeta {
  level: DifficultyLevel;
  code: string;
  label: string;
  marathiLabel: string;
  tierBucket: 'easy' | 'medium' | 'hard';
  unitTitle: string;
  unitNumber: number;
}

export const DIFFICULTY_RUBRIC: Record<DifficultyLevel, DifficultyMeta> = {
  1: {
    level: 1,
    code: 'L1',
    label: 'Very Easy',
    marathiLabel: 'पायाभूत (खूप सोपे)',
    tierBucket: 'easy',
    unitTitle: 'Unit 1 • Foundation (Beginner)',
    unitNumber: 1,
  },
  2: {
    level: 2,
    code: 'L2',
    label: 'Easy',
    marathiLabel: 'सोपे',
    tierBucket: 'easy',
    unitTitle: 'Unit 1 • Foundation (Beginner)',
    unitNumber: 1,
  },
  3: {
    level: 3,
    code: 'L3',
    label: 'Medium',
    marathiLabel: 'मध्यम',
    tierBucket: 'medium',
    unitTitle: 'Unit 2 • Standard Practice',
    unitNumber: 2,
  },
  4: {
    level: 4,
    code: 'L4',
    label: 'Hard',
    marathiLabel: 'कठीण PYQ',
    tierBucket: 'hard',
    unitTitle: 'Unit 3 • Exam Mastery',
    unitNumber: 3,
  },
  5: {
    level: 5,
    code: 'L5',
    label: 'Boss',
    marathiLabel: 'महासराव Boss',
    tierBucket: 'hard',
    unitTitle: 'Unit 3 • Exam Mastery',
    unitNumber: 3,
  },
};

export type LessonSlotSubject = SubjectKey | 'mixed';

export interface MultiSubjectLessonSlotDef {
  orderIndex: 1 | 2 | 3 | 4 | 5;
  slotType: LessonSlotSubject;
  title: string;
  englishTitle: string;
  shortTag: string;
}

export const MULTI_SUBJECT_LESSON_SLOTS: readonly MultiSubjectLessonSlotDef[] = [
  {
    orderIndex: 1,
    slotType: 'marathi',
    title: 'Lesson 1: मराठी व्याकरण',
    englishTitle: 'Lesson 1: Marathi Grammar',
    shortTag: 'मराठी',
  },
  {
    orderIndex: 2,
    slotType: 'gk',
    title: 'Lesson 2: सामान्य ज्ञान व राज्यशास्त्र',
    englishTitle: 'Lesson 2: GK & Indian Polity',
    shortTag: 'GK',
  },
  {
    orderIndex: 3,
    slotType: 'maths',
    title: 'Lesson 3: अंकगणित',
    englishTitle: 'Lesson 3: Arithmetic',
    shortTag: 'गणित',
  },
  {
    orderIndex: 4,
    slotType: 'reasoning',
    title: 'Lesson 4: बुद्धिमत्ता चाचणी',
    englishTitle: 'Lesson 4: Reasoning Ability',
    shortTag: 'बुद्धिमत्ता',
  },
  {
    orderIndex: 5,
    slotType: 'mixed',
    title: 'Lesson 5: संमिश्र महासराव (Boss)',
    englishTitle: 'Lesson 5: Mixed 4-Subject Boss',
    shortTag: 'Boss (4 Subj)',
  },
] as const;

export const LESSON_TIER_TITLES = [
  'मराठी व्याकरण',
  'सामान्य ज्ञान व राज्यशास्त्र',
  'अंकगणित',
  'बुद्धिमत्ता चाचणी',
  'संमिश्र महासराव (Boss)',
];

/**
 * Returns the canonical Lesson slot definition (1..5) for Multi-Subject Nodes.
 */
export function getLessonSlotDefinition(orderIndex1Based: number): MultiSubjectLessonSlotDef {
  return (
    MULTI_SUBJECT_LESSON_SLOTS.find((s) => s.orderIndex === orderIndex1Based) ||
    MULTI_SUBJECT_LESSON_SLOTS[4]
  );
}

/**
 * Returns the canonical Lesson slot order (1..4) for a dedicated single Subject.
 */
export function getSlotOrderForSubject(subject: SubjectKey): 1 | 2 | 3 | 4 {
  if (subject === 'marathi') return 1;
  if (subject === 'gk') return 2;
  if (subject === 'maths') return 3;
  return 4;
}

/**
 * Computes balanced per-subject quotas inside Lesson 5 (Mixed 4-Subject Boss).
 * Default 25 Qs => { marathi: 6, gk: 6, maths: 7, reasoning: 6 }.
 */
export function getMixedSlotSubjectQuotas(questionsPerLesson = 25): Record<SubjectKey, number> {
  const target = Math.max(1, Math.round(questionsPerLesson));
  if (target === 25) {
    return { marathi: 6, gk: 6, maths: 7, reasoning: 6 };
  }
  const base = Math.floor(target / 4);
  const rem = target % 4;
  const quotas: Record<SubjectKey, number> = {
    marathi: base,
    gk: base,
    maths: base,
    reasoning: base,
  };
  const priorityOrder: SubjectKey[] = ['maths', 'marathi', 'gk', 'reasoning'];
  for (let i = 0; i < rem; i++) {
    quotas[priorityOrder[i]] += 1;
  }
  return quotas;
}

/**
 * Normalizes question text across scripts (Devanagari digits -> ASCII digits, whitespace,
 * zero-width joiners, and trailing punctuation) for reliable duplicate detection.
 */
export function normalizeQuestionTextForDedup(text: string): string {
  const devanagariDigits = '०१२३४५६७८९';
  const asciiConverted = (text || '').replace(/[०-९]/g, (ch) => {
    const idx = devanagariDigits.indexOf(ch);
    return idx >= 0 ? String(idx) : ch;
  });

  return asciiConverted
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([?!.,:;।॥\-–/()])\s*/g, '$1')
    .replace(/[?!.,:;।॥\-–]+$/g, '')
    .trim();
}

/**
 * Infers whether an existing lesson is dedicated to a single subject or is a Mixed 4-Subject Boss.
 * Preserves legacy single-subject Boss lessons when all/most questions belong to 1 subject.
 */
export function inferLessonSlotFromTitleAndQuestions(
  orderIndex: number,
  title: string,
  questions: Array<{ subject?: string | null; content?: { subject_tag?: string | null; text?: string } | null }>,
  nodeIsMultiSubject = true
): LessonSlotSubject {
  const counts: Record<SubjectKey, number> = { marathi: 0, gk: 0, maths: 0, reasoning: 0 };
  for (const q of questions) {
    const subj = normalizeSubject(q.content?.subject_tag || q.subject || title, q.content?.text);
    counts[subj] += 1;
  }

  const activeSubjects = SUBJECT_ORDER.filter((s) => counts[s] > 0);
  const totalQs = activeSubjects.reduce((acc, s) => acc + counts[s], 0);
  const t = (title || '').trim().toLowerCase();
  const explicitlyMixedTitle =
    t.includes('संमिश्र') || t.includes('mixed') || t.includes('4-subject') || t.includes('boss');

  if (totalQs > 0) {
    if (activeSubjects.length >= 2) {
      const sorted = [...activeSubjects].sort((a, b) => counts[b] - counts[a]);
      const dominantShare = counts[sorted[0]] / totalQs;
      if (orderIndex === 5 || explicitlyMixedTitle || dominantShare < 0.8) {
        return 'mixed';
      }
      return sorted[0];
    }
    if (explicitlyMixedTitle && (t.includes('संमिश्र') || t.includes('mixed') || t.includes('4-subject'))) {
      return 'mixed';
    }
    return activeSubjects[0];
  }

  if (t.includes('मराठी') || t.includes('marathi')) return 'marathi';
  if (t.includes('सामान्य ज्ञान') || t.includes('राज्यशास्त्र') || t.includes('gk')) return 'gk';
  if (t.includes('अंकगणित') || t.includes('गणित') || t.includes('maths') || t.includes('arithmetic')) return 'maths';
  if (t.includes('बुद्धिमत्ता') || t.includes('reasoning')) return 'reasoning';
  if (explicitlyMixedTitle || (nodeIsMultiSubject && orderIndex === 5)) return 'mixed';

  if (nodeIsMultiSubject && orderIndex >= 1 && orderIndex <= 4) {
    return SUBJECT_ORDER[orderIndex - 1];
  }
  return 'gk';
}

export function buildMultiSubjectNodeTitle(
  tier: 'beginner' | 'standard' | 'mastery' | 'custom',
  checkpointNumber: number,
  customUnitTitle?: string
): string {
  if (tier === 'beginner') return `पायाभूत संच ${checkpointNumber}`;
  if (tier === 'standard') return `मध्यम सराव संच ${checkpointNumber}`;
  if (tier === 'mastery') return `महासराव संच ${checkpointNumber}`;
  const cleanCustom = (customUnitTitle || 'सराव').trim();
  return `${cleanCustom} • संच ${checkpointNumber}`;
}

export const DEFAULT_EXTRACTION_PROMPT = `You are an experienced Maharashtra Police Bharti teacher preparing beginner-friendly practice sets.
CRITICAL RULES:
1. Extract 100% of Multiple Choice Questions (MCQs) in this document slice cleanly without skipping or summarizing.
2. Clean Marathi Devanagari text and strip option prefix labels like "(A)", "A)", "1)", "१)", "A." from option strings.
3. Classify each question STRICTLY into one of these 4 subjects ("subject"):
   - "marathi" (Marathi grammar, vocabulary, proverbs, Sandhi, Samas, Prayog)
   - "gk" (Maharashtra GK, Geography, History, Indian Polity, Science, Current Affairs, Police Admin)
   - "maths" (Ankganit, percentages, profit/loss, average, LCM/HCF, ratio, time-speed-distance, geometry)
   - "reasoning" (Buddhimatta, number/letter series, coding-decoding, direction, blood relation, clock, calendar, puzzles)
4. Rate "difficultyLevel" cleanly from 1 to 5:
   - 1 (Very Easy): Direct 1-line recall, common words, 1-step arithmetic — suited for absolute beginners.
   - 2 (Easy): Simple grammar rule, direct state fact, straightforward percentage or basic series.
   - 3 (Medium): Standard Police Bharti level requiring 2 steps or careful comparison.
   - 4 (Hard): Multi-step word problem, close options, constitutional articles/exceptions.
   - 5 (Boss): Toughest time-consuming puzzle, negative matching ("चुकीची जोडी"), or trap PYQ.
5. Write "explanation" ('स्पष्टीकरण') in natural, friendly, easy Marathi like a real teacher talking to a student:
   - Recommended length: 20 to 30 words (minimum 5 words, strict maximum 50 words).
   - Give the actual logic, shortcut, or historical/grammar fact directly.
   - NEVER use robotic AI phrases like "वरील प्रश्नाचे अचूक उत्तर पर्याय..." or "दिलेल्या पर्यायांपैकी...".`;

export function countWords(text: string | null | undefined): number {
  if (!text) return 0;
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function normalizeSubject(rawSubject?: string | null, questionText?: string): SubjectKey {
  const s = (rawSubject || '').trim().toLowerCase();
  if (s === 'marathi' || s.includes('marathi') || s.includes('मराठी') || s.includes('vyakaran') || s.includes('व्याकरण')) {
    return 'marathi';
  }
  if (s === 'maths' || s === 'math' || s.includes('math') || s.includes('ankganit') || s.includes('अंकगणित') || s.includes('गणित')) {
    return 'maths';
  }
  if (s === 'reasoning' || s.includes('reason') || s.includes('buddhi') || s.includes('बुद्धिमत्ता') || s.includes('तर्क')) {
    return 'reasoning';
  }
  if (s === 'gk' || s.includes('general') || s.includes('polity') || s.includes('history') || s.includes('geography') || s.includes('सामान्य ज्ञान') || s.includes('चालू')) {
    return 'gk';
  }

  // Keyword heuristic fallback from question text
  const q = (questionText || '').toLowerCase();
  if (
    q.includes('समानार्थी') ||
    q.includes('विरुद्धार्थी') ||
    q.includes('प्रयोग') ||
    q.includes('समास') ||
    q.includes('संधी') ||
    q.includes('विभक्ती') ||
    q.includes('अलंकार') ||
    q.includes('वाक्प्रचार') ||
    q.includes('म्हण') ||
    q.includes('वर्णमालेत')
  ) {
    return 'marathi';
  }
  if (
    q.includes('शेकडा') ||
    q.includes('नफा') ||
    q.includes('सरळव्याज') ||
    q.includes('लसावी') ||
    q.includes('सरासरी') ||
    q.includes('मुद्दल') ||
    q.includes('क्षेत्रफळ') ||
    q.includes('ताशी') ||
    q.includes('समीकरण') ||
    /₹\s*[\d०-९]/.test(q)
  ) {
    return 'maths';
  }
  if (
    q.includes('मालिकेतील') ||
    q.includes('विसंगत') ||
    q.includes('दिशेला') ||
    q.includes('सांकेतिक') ||
    q.includes('घड्याळात') ||
    q.includes('नाते') ||
    q.includes('रांगेत')
  ) {
    return 'reasoning';
  }

  return 'gk';
}

export function normalizeDifficulty(rawLevel: unknown, fallback: DifficultyLevel = 3): DifficultyLevel {
  if (typeof rawLevel === 'number' && Number.isFinite(rawLevel)) {
    const rounded = Math.round(rawLevel);
    if (rounded <= 1) return 1;
    if (rounded >= 5) return 5;
    return rounded as DifficultyLevel;
  }
  if (typeof rawLevel === 'string') {
    const t = rawLevel.trim().toLowerCase();
    const numeric = parseInt(t, 10);
    if (!Number.isNaN(numeric)) {
      return normalizeDifficulty(numeric, fallback);
    }
    if (t.includes('very') || t.includes('warmup') || t.includes('beginner') || t === 'l1') return 1;
    if (t.includes('easy') || t.includes('सोप') || t === 'l2') return 2;
    if (t.includes('med') || t.includes('मध्यम') || t === 'l3') return 3;
    if (t.includes('boss') || t === 'l5') return 5;
    if (t.includes('hard') || t.includes('कठीण') || t === 'l4') return 4;
  }
  return fallback;
}

/**
 * Strips leading prefix markers like "(A)", "A)", "१)", "1." cleanly without truncating option content.
 */
export function stripOptionPrefix(optionText: string): string {
  return (optionText || '')
    .replace(/^\s*(?:\([A-Da-d1-4१-४]\)|[A-Da-d1-4१-४][)\].:]\s*|[अ-ड][)\].:]\s*)/u, '')
    .trim();
}

/**
 * Resolves raw answer indicator (letter, number, Marathi index, or full option text)
 * strictly to 'A' | 'B' | 'C' | 'D' without false substring collisions.
 */
export function resolveCleanOption(
  rawAnswer: unknown,
  optA: string,
  optB: string,
  optC: string,
  optD: string
): 'A' | 'B' | 'C' | 'D' {
  const ans = String(rawAnswer ?? '').trim();
  const options = [optA.trim(), optB.trim(), optC.trim(), optD.trim()];
  const letters: ('A' | 'B' | 'C' | 'D')[] = ['A', 'B', 'C', 'D'];

  if (ans) {
    // 1. Exact option text match (highest precedence so answers like "B" or numbers stay accurate)
    const exactIdx = options.findIndex((o) => o.length > 0 && o === ans);
    if (exactIdx !== -1) return letters[exactIdx];

    const lowerAns = ans.toLowerCase();
    const ciIdx = options.findIndex((o) => o.length > 0 && o.toLowerCase() === lowerAns);
    if (ciIdx !== -1) return letters[ciIdx];

    // 2. Normalized option token (A / B / C / D / Option A / 1-4 / १-४ / अ-ड)
    const stripped = ans
      .replace(/^\s*option\s+/i, '')
      .replace(/^\s*पर्याय\s+/u, '')
      .replace(/^[(\[{]+|[)\]}.,:\s]+$/g, '')
      .trim()
      .toUpperCase();

    if (stripped === 'A' || stripped === '1' || stripped === '१' || stripped === 'अ') return 'A';
    if (stripped === 'B' || stripped === '2' || stripped === '२' || stripped === 'ब') return 'B';
    if (stripped === 'C' || stripped === '3' || stripped === '३' || stripped === 'क') return 'C';
    if (stripped === 'D' || stripped === '4' || stripped === '४' || stripped === 'ड') return 'D';
  }

  return 'A';
}

/**
 * Cleans up robotic Marathi explanation openers and clamps excessive length cleanly at sentence/word boundary.
 */
export function sanitizeMarathiExplanation(raw: string | null | undefined, correctAnswerText?: string): string {
  let cleaned = (raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:स्पष्टीकरण\s*[:\-–]\s*|Explanation\s*[:\-–]\s*)/i, '')
    .replace(/^(?:वरील प्रश्नाचे अचूक उत्तर पर्याय\s*\(?[A-Da-d1-4१-४]\)?\s*(?:हे आहे)?\s*(?:कारण|,)?\s*)/u, '')
    .trim();

  if (!cleaned && correctAnswerText) {
    cleaned = `या प्रश्नाचे योग्य उत्तर '${correctAnswerText}' हे आहे.`;
  }

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > 50) {
    const truncated = words.slice(0, 48).join(' ');
    return truncated.endsWith('।') || truncated.endsWith('.') ? truncated : `${truncated}.`;
  }

  return cleaned;
}

export interface CategorizedQuestionLike {
  subject?: SubjectKey | string;
  topic?: string;
  difficultyLevel?: number;
  questionNumber?: number;
  questionText: string;
  options?: string[];
  optionA?: string;
  optionB?: string;
  optionC?: string;
  optionD?: string;
  correctOption?: string;
  correctAnswer?: string;
  explanation?: string;
  pyqYear?: number | null;
  districtTag?: string | null;
}

/**
 * Sorts questions strictly Easiest -> Hardest (L1 -> L5), preserving relative order on ties.
 */
export function sortQuestionsEasyToHard<T extends { difficultyLevel?: number; questionNumber?: number }>(
  questions: T[]
): T[] {
  return questions
    .map((q, index) => ({ q, index }))
    .sort((a, b) => {
      const diffA = normalizeDifficulty(a.q.difficultyLevel, 3);
      const diffB = normalizeDifficulty(b.q.difficultyLevel, 3);
      if (diffA !== diffB) return diffA - diffB;
      const numA = typeof a.q.questionNumber === 'number' ? a.q.questionNumber : a.index;
      const numB = typeof b.q.questionNumber === 'number' ? b.q.questionNumber : b.index;
      return numA - numB;
    })
    .map((entry) => entry.q);
}

export function buildExtractionPrompt({
  customInstructions,
  extractionScope,
  chunkLabel,
}: {
  customInstructions?: string;
  extractionScope: ExtractionScope;
  chunkLabel?: string;
}): string {
  const basePrompt = (customInstructions || '').trim() || DEFAULT_EXTRACTION_PROMPT;
  const scopeDirective =
    extractionScope === 'beginner_only'
      ? `TARGET DIFFICULTY FILTER: Extract ONLY Beginner questions (difficultyLevel 1 or 2).
Skip multi-step tricky calculations, deep constitutional exceptions, and complex Level 3-5 puzzles.
Every question returned MUST have difficultyLevel set to 1 or 2.`
      : `TARGET DIFFICULTY COVERAGE: Extract EVERY question present (100% of questions in this slice) and tag each accurately with difficultyLevel 1, 2, 3, 4, or 5.`;

  return `${basePrompt}

${chunkLabel ? `DOCUMENT SLICE: ${chunkLabel}.` : 'DOCUMENT: Exam paper / study bank.'}
${scopeDirective}

Return valid JSON strictly matching this schema:
{
  "examTitle": "Detected paper or topic title",
  "detectedYear": 2025,
  "detectedDistrict": "District name if visible or empty string",
  "questions": [
    {
      "questionNumber": 1,
      "subject": "marathi | gk | maths | reasoning",
      "topic": "Specific short topic name in Marathi or English",
      "difficultyLevel": 1,
      "questionText": "Clean Marathi question text",
      "optionA": "Clean option A",
      "optionB": "Clean option B",
      "optionC": "Clean option C",
      "optionD": "Clean option D",
      "correctOption": "A",
      "explanation": "20-30 words natural Marathi explanation (min 5, max 50 words)"
    }
  ]
}`;
}

export function buildWarmupGenerationPrompt({
  subject,
  topicHints,
  count,
  customInstructions,
}: {
  subject: SubjectKey;
  topicHints: string[];
  count: number;
  customInstructions?: string;
}): string {
  const meta = SUBJECT_CATALOG[subject];
  const hintsText = topicHints.length > 0 ? topicHints.slice(0, 8).join(', ') : meta.marathiLabel;

  return `You are a helpful Maharashtra Police Bharti teacher creating beginner warmup questions.
TASK: Create ${count} brand-new Level 1 (Very Easy) / Level 2 (Easy) Multiple Choice Questions for beginners in the subject "${meta.marathiLabel}" (${meta.englishLabel}).
TOPICS TO COVER: ${hintsText}

STRICT QUALITY RULES:
1. Keep questions clear, short, and confidence-building for someone starting from scratch in Marathi.
2. Provide 4 plausible, clean Devanagari options (optionA, optionB, optionC, optionD) without "(A)" or "१)" prefixes.
3. Set "subject" strictly to "${subject}", "difficultyLevel" strictly to 1 (preferred) or 2.
4. Set "correctOption" strictly to "A", "B", "C", or "D".
5. Write "explanation" ('स्पष्टीकरण') in warm, natural human Marathi: 20 to 30 words recommended (min 5 words, strict max 50 words). Explain simply why the answer is right.
${customInstructions?.trim() ? `\nEXTRA USER STYLE INSTRUCTIONS:\n${customInstructions.trim()}` : ''}

Return valid JSON:
{
  "questions": [
    {
      "questionNumber": 1,
      "subject": "${subject}",
      "topic": "Topic name",
      "difficultyLevel": 1,
      "questionText": "Marathi question text",
      "optionA": "...",
      "optionB": "...",
      "optionC": "...",
      "optionD": "...",
      "correctOption": "A",
      "explanation": "20-30 word natural Marathi explanation"
    }
  ]
}`;
}

export interface StructuredCurriculumUnitAssignment {
  unitTitle: string;
  unitColor: string;
  nodeTitle: string;
  nodeType: 'complete' | 'incomplete';
  lessonTitle: string;
  subject: SubjectKey;
  difficultyLevel: DifficultyLevel;
}

/**
 * Assigns each question to a Multi-Subject-per-Node hierarchy (max 8 Nodes/Unit,
 * 5 Lessons/Node: L1 Marathi, L2 GK, L3 Maths, L4 Reasoning, L5 Mixed Boss 6+6+7+6),
 * ordered strictly Easy -> Hard within every tier and subject.
 * Also differentiates 'complete' (5x25 = 125 Qs, all 4 subjects + Boss Mix) vs 'incomplete' nodes,
 * placing Complete nodes before Incomplete nodes within each Unit tier.
 */
export function buildCurriculumHierarchyAssignments<T extends CategorizedQuestionLike & { id: string }>(
  questions: T[],
  options: {
    routingStrategy: RoutingStrategy;
    manualUnitTitle?: string;
    questionsPerLesson?: number;
    lessonsPerNode?: number;
    nodesPerUnit?: number;
  }
): Array<T & StructuredCurriculumUnitAssignment> {
  const qPerLesson = Math.max(1, options.questionsPerLesson ?? 25);
  const lessonsPerNode = Math.max(1, options.lessonsPerNode ?? 5);
  const nodesPerUnit = Math.max(1, options.nodesPerUnit ?? 8);
  const mixedQuotas = getMixedSlotSubjectQuotas(qPerLesson);

  type TierKey = 'beginner' | 'standard' | 'mastery' | 'custom';
  const tierBuckets = new Map<
    string,
    { baseUnitTitle: string; tier: TierKey; bySubject: Record<SubjectKey, T[]> }
  >();

  for (const q of questions) {
    const subj = normalizeSubject(q.subject, q.questionText);
    const diff = normalizeDifficulty(q.difficultyLevel, 3);
    const isCustom = options.routingStrategy === 'single_unit' && Boolean(options.manualUnitTitle?.trim());
    const tier: TierKey = isCustom
      ? 'custom'
      : diff <= 2
      ? 'beginner'
      : diff === 3
      ? 'standard'
      : 'mastery';
    const baseUnitTitle = isCustom ? options.manualUnitTitle!.trim() : DIFFICULTY_RUBRIC[diff].unitTitle;
    const bucketKey = isCustom ? `custom:${baseUnitTitle}` : tier;

    if (!tierBuckets.has(bucketKey)) {
      tierBuckets.set(bucketKey, {
        baseUnitTitle,
        tier,
        bySubject: { marathi: [], gk: [], maths: [], reasoning: [] },
      });
    }
    tierBuckets.get(bucketKey)!.bySubject[subj].push(q);
  }

  const orderedTiers: TierKey[] = ['beginner', 'standard', 'mastery', 'custom'];
  const sortedBuckets = Array.from(tierBuckets.values()).sort(
    (a, b) => orderedTiers.indexOf(a.tier) - orderedTiers.indexOf(b.tier)
  );

  const assigned: Array<T & StructuredCurriculumUnitAssignment> = [];

  for (const bucket of sortedBuckets) {
    const sortedBySubject: Record<SubjectKey, T[]> = {
      marathi: sortQuestionsEasyToHard(bucket.bySubject.marathi),
      gk: sortQuestionsEasyToHard(bucket.bySubject.gk),
      maths: sortQuestionsEasyToHard(bucket.bySubject.maths),
      reasoning: sortQuestionsEasyToHard(bucket.bySubject.reasoning),
    };
    const cursors: Record<SubjectKey, number> = { marathi: 0, gk: 0, maths: 0, reasoning: 0 };
    const hasRemaining = () => SUBJECT_ORDER.some((s) => cursors[s] < sortedBySubject[s].length);
    const canBuildCompleteNode = () =>
      lessonsPerNode >= 5 &&
      SUBJECT_ORDER.every(
        (s) => sortedBySubject[s].length - cursors[s] >= qPerLesson + mixedQuotas[s]
      );

    interface BuiltNodeTemp {
      nodeType: 'complete' | 'incomplete';
      slices: Array<{ subj: SubjectKey; lessonTitle: string; take: T[] }>;
    }
    const builtNodes: BuiltNodeTemp[] = [];

    // Pass 1: Build Complete Nodes first while all 4 subjects cover L1..L4 + L5 Boss Mix
    while (canBuildCompleteNode()) {
      const slices: BuiltNodeTemp['slices'] = [];
      for (let slotIdx = 0; slotIdx < 4; slotIdx++) {
        const subj = SUBJECT_ORDER[slotIdx];
        const take = sortedBySubject[subj].slice(cursors[subj], cursors[subj] + qPerLesson);
        cursors[subj] += take.length;
        slices.push({ subj, lessonTitle: getLessonSlotDefinition(slotIdx + 1).title, take });
      }
      const bossSlot = getLessonSlotDefinition(5);
      for (const subj of SUBJECT_ORDER) {
        const take = sortedBySubject[subj].slice(cursors[subj], cursors[subj] + mixedQuotas[subj]);
        cursors[subj] += take.length;
        slices.push({ subj, lessonTitle: bossSlot.title, take });
      }
      builtNodes.push({ nodeType: 'complete', slices });
    }

    // Pass 2: Route remaining uneven surplus cleanly into Incomplete Nodes
    while (hasRemaining()) {
      const slices: BuiltNodeTemp['slices'] = [];
      let totalTaken = 0;
      const dedicatedSlotsCount = Math.min(4, lessonsPerNode);
      for (let slotIdx = 0; slotIdx < dedicatedSlotsCount; slotIdx++) {
        const subj = SUBJECT_ORDER[slotIdx];
        const start = cursors[subj];
        if (start >= sortedBySubject[subj].length) continue;
        const take = sortedBySubject[subj].slice(start, start + qPerLesson);
        cursors[subj] += take.length;
        totalTaken += take.length;
        slices.push({ subj, lessonTitle: getLessonSlotDefinition(slotIdx + 1).title, take });
      }

      if (lessonsPerNode >= 5) {
        const remainingSubjects = SUBJECT_ORDER.filter(
          (s) => cursors[s] < sortedBySubject[s].length
        );
        if (remainingSubjects.length >= 2) {
          const bossSlot = getLessonSlotDefinition(5);
          for (const subj of SUBJECT_ORDER) {
            const start = cursors[subj];
            if (start >= sortedBySubject[subj].length) continue;
            const take = sortedBySubject[subj].slice(start, start + mixedQuotas[subj]);
            cursors[subj] += take.length;
            totalTaken += take.length;
            slices.push({ subj, lessonTitle: bossSlot.title, take });
          }
        }
      }

      const isFullComplete =
        lessonsPerNode === 5 &&
        totalTaken === lessonsPerNode * qPerLesson &&
        slices.some((s) => s.lessonTitle === getLessonSlotDefinition(5).title);
      builtNodes.push({
        nodeType: isFullComplete ? 'complete' : 'incomplete',
        slices,
      });
    }

    let checkpointIdx = 0;
    for (const built of builtNodes) {
      checkpointIdx += 1;
      const unitPart = Math.floor((checkpointIdx - 1) / nodesPerUnit) + 1;
      const unitTitle =
        unitPart === 1 ? bucket.baseUnitTitle : `${bucket.baseUnitTitle} • भाग ${unitPart}`;
      const nodeTitle = buildMultiSubjectNodeTitle(bucket.tier, checkpointIdx, bucket.baseUnitTitle);

      for (const slice of built.slices) {
        const meta = SUBJECT_CATALOG[slice.subj];
        for (const q of slice.take) {
          assigned.push({
            ...q,
            subject: slice.subj,
            difficultyLevel: normalizeDifficulty(q.difficultyLevel, 3),
            unitTitle,
            unitColor: meta.themeColor,
            nodeTitle,
            nodeType: built.nodeType,
            lessonTitle: slice.lessonTitle,
          });
        }
      }
    }
  }

  return assigned;
}
