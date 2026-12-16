import { supabase } from './supabase';
import { generateUnique6DigitIds, isValid6DigitId } from './idUtils';
import { fetchExistingQuestionDisplayIds } from './supabaseDisplayIds';
import { fetchAllQuestionsPaginated } from './curriculumDbExecutor';
import {
  DbLessonRecord,
  DbNodeRecord,
  DbUnitRecord,
} from './curriculumAutoFit';
import {
  DifficultyLevel,
  SUBJECT_CATALOG,
  SUBJECT_ORDER,
  SubjectKey,
  normalizeDifficulty,
  normalizeSubject,
} from './curriculumAi';

export interface WeeklyTestQuestion {
  id: string;
  displayId?: string;
  questionNumber: number;
  questionText: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctOption: string; // 'A' | 'B' | 'C' | 'D'
  correctAnswer: string;
  explanation: string;
  subjectTag?: string; // canonical SubjectKey or display label
  difficultyLevel?: DifficultyLevel;
  lessonId?: string | null;
  unitId?: string | null;
  nodeId?: string | null;
  unitTitle?: string;
  nodeTitle?: string;
  lessonTitle?: string;
  pyqYear?: number | null;
  districtTag?: string | null;
}

export interface WeeklyTest {
  id: string;
  title: string;
  description?: string;
  exam_type: string;
  scheduled_date: string; // 'YYYY-MM-DD'
  start_time?: string; // ISO string or 'HH:mm'
  end_time?: string;
  duration_minutes: number;
  total_marks: number;
  total_questions: number;
  questions: WeeklyTestQuestion[];
  is_active: boolean;
  created_at?: string;
  source?: 'table' | 'nodes';
}

export interface CurriculumCatalogData {
  units: DbUnitRecord[];
  nodes: DbNodeRecord[];
  lessons: DbLessonRecord[];
  questions: WeeklyTestQuestion[];
  subjectCounts: Record<SubjectKey, number>;
}

const WEEKLY_TESTS_UNIT_TITLE = 'साप्ताहिक महासराव परीक्षा';

/**
 * Formats a calendar date ('YYYY-MM-DD') and wall-clock time ('HH:mm') in IST (+05:30).
 */
export function buildIstTimestamp(scheduledDate: string, timeHHmm = '12:00'): string {
  const safeDate = (scheduledDate || '').trim() || getTodayIstDate();
  const cleanTime = (timeHHmm || '12:00').trim().slice(0, 5);
  const validTime = /^\d{2}:\d{2}$/.test(cleanTime) ? cleanTime : '12:00';
  return `${safeDate}T${validTime}:00+05:30`;
}

/**
 * Extracts IST 'YYYY-MM-DD' and 'HH:mm' from an ISO timestamp or time string.
 */
export function parseIstDateTimeParts(
  startTime?: string | null,
  fallbackDate?: string | null
): { date: string; time: string } {
  const safeDate = (fallbackDate || getTodayIstDate()).split('T')[0];
  if (!startTime) return { date: safeDate, time: '12:00' };

  const trimmed = startTime.trim();
  if (/^\d{2}:\d{2}/.test(trimmed)) {
    return { date: safeDate, time: trimmed.slice(0, 5) };
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(
      formatter.formatToParts(parsed).map((p) => [p.type, p.value])
    );
    const hh = parts.hour === '24' ? '00' : parts.hour || '12';
    const mm = parts.minute || '00';
    const date = `${parts.year}-${parts.month}-${parts.day}`;
    return { date, time: `${hh}:${mm}` };
  }

  const match = trimmed.match(/T(\d{2}:\d{2})/);
  return { date: safeDate, time: match ? match[1] : '12:00' };
}

export function getTodayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getNextSundayIstDate(weeksAhead = 0): string {
  const todayStr = getTodayIstDate();
  const [y, m, d] = todayStr.split('-').map(Number);
  const base = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
  const day = base.getUTCDay(); // 0 = Sunday
  const diffToSunday = (7 - day) % 7 || 7;
  base.setUTCDate(base.getUTCDate() + diffToSunday + weeksAhead * 7);
  return base.toISOString().split('T')[0];
}

function resolveOptionLetter(rawAnswer: unknown, opts: string[]): string {
  const ans = String(rawAnswer ?? '').trim();
  const upper = ans.toUpperCase();
  if (upper === 'A' || upper === 'B' || upper === 'C' || upper === 'D') {
    return upper;
  }
  const letters = ['A', 'B', 'C', 'D'];
  for (let i = 0; i < Math.min(4, opts.length); i++) {
    if (opts[i] && opts[i].trim() === ans) {
      return letters[i];
    }
  }
  return 'A';
}

export function computeSubjectBreakdown(
  questions: WeeklyTestQuestion[]
): Record<SubjectKey, number> {
  const counts: Record<SubjectKey, number> = {
    marathi: 0,
    gk: 0,
    maths: 0,
    reasoning: 0,
  };
  for (const q of questions) {
    const subj = normalizeSubject(q.subjectTag, q.questionText);
    counts[subj] = (counts[subj] || 0) + 1;
  }
  return counts;
}

/**
 * Picks a balanced set of questions across Marathi, GK, Maths, and Reasoning,
 * avoiding questions already in `excludeIds`.
 */
export function buildBalancedWeeklyPaper(
  pool: WeeklyTestQuestion[],
  options: {
    targetCount: number;
    excludeIds?: Set<string>;
    unitId?: string;
    nodeId?: string;
    lessonId?: string;
    minDifficulty?: number;
    maxDifficulty?: number;
    shuffle?: boolean;
  }
): WeeklyTestQuestion[] {
  const exclude = new Set(options.excludeIds ?? []);
  const target = Math.max(1, options.targetCount);

  let candidates = pool.filter((q) => {
    if (exclude.has(q.id)) return false;
    if (options.unitId && q.unitId !== options.unitId) return false;
    if (options.nodeId && q.nodeId !== options.nodeId) return false;
    if (options.lessonId && q.lessonId !== options.lessonId) return false;
    const diff = normalizeDifficulty(q.difficultyLevel, 3);
    if (options.minDifficulty && diff < options.minDifficulty) return false;
    if (options.maxDifficulty && diff > options.maxDifficulty) return false;
    return true;
  });

  if (options.shuffle !== false) {
    candidates = [...candidates].sort(() => Math.random() - 0.5);
  }

  const bySubject: Record<SubjectKey, WeeklyTestQuestion[]> = {
    marathi: [],
    gk: [],
    maths: [],
    reasoning: [],
  };

  for (const q of candidates) {
    const key = normalizeSubject(q.subjectTag, q.questionText);
    bySubject[key].push(q);
  }

  const picked: WeeklyTestQuestion[] = [];
  const pickedIds = new Set<string>(exclude);

  // Evenly allocate target across all 4 subjects
  const baseQuota = Math.floor(target / SUBJECT_ORDER.length);
  let remainder = target % SUBJECT_ORDER.length;

  for (const subj of SUBJECT_ORDER) {
    const quota = baseQuota + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    const bucket = bySubject[subj];
    for (const q of bucket) {
      if (picked.length >= target) break;
      if (pickedIds.has(q.id)) continue;
      if (picked.filter((item) => normalizeSubject(item.subjectTag, item.questionText) === subj).length >= quota) {
        break;
      }
      picked.push(q);
      pickedIds.add(q.id);
    }
  }

  // Top up any shortfall from remaining candidates cleanly
  if (picked.length < target) {
    for (const q of candidates) {
      if (picked.length >= target) break;
      if (pickedIds.has(q.id)) continue;
      picked.push(q);
      pickedIds.add(q.id);
    }
  }

  // Group nicely by exam subject order so learners see organized sections
  const orderWeight: Record<SubjectKey, number> = {
    marathi: 0,
    gk: 1,
    maths: 2,
    reasoning: 3,
  };

  return [...picked]
    .sort((a, b) => {
      const sa = orderWeight[normalizeSubject(a.subjectTag, a.questionText)];
      const sb = orderWeight[normalizeSubject(b.subjectTag, b.questionText)];
      if (sa !== sb) return sa - sb;
      return (a.difficultyLevel ?? 3) - (b.difficultyLevel ?? 3);
    })
    .map((q, idx) => ({
      ...q,
      questionNumber: idx + 1,
      subjectTag: normalizeSubject(q.subjectTag, q.questionText),
    }));
}

/**
 * Loads the complete curriculum hierarchy + all paginated questions from Supabase
 * so the Weekly Test Builder can filter & pick questions from Units, Nodes, and Lessons.
 */
export async function fetchCurriculumQuestionCatalog(): Promise<CurriculumCatalogData> {
  const [unitsRes, nodesRes, lessonsRes, rawQuestions] = await Promise.all([
    supabase.from('units').select('*').order('order_index', { ascending: true }),
    supabase.from('nodes').select('*').order('order_index', { ascending: true }),
    supabase.from('lessons').select('*').order('order_index', { ascending: true }),
    fetchAllQuestionsPaginated<any>(),
  ]);

  if (unitsRes.error) throw unitsRes.error;
  if (nodesRes.error) throw nodesRes.error;
  if (lessonsRes.error) throw lessonsRes.error;

  const units = (unitsRes.data || []) as DbUnitRecord[];
  const nodes = ((nodesRes.data || []) as DbNodeRecord[]).filter(
    (n) => n.node_type !== 'weekly_test'
  );
  const unitMap = new Map(units.map((u) => [u.id, u]));
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const lessons = ((lessonsRes.data || []) as DbLessonRecord[]).filter((l) =>
    nodeMap.has(l.node_id)
  );
  const lessonMap = new Map(lessons.map((l) => [l.id, l]));

  const questions: WeeklyTestQuestion[] = [];
  const subjectCounts: Record<SubjectKey, number> = {
    marathi: 0,
    gk: 0,
    maths: 0,
    reasoning: 0,
  };

  for (let i = 0; i < rawQuestions.length; i++) {
    const q = rawQuestions[i];
    const content = (q.content || {}) as Record<string, any>;
    const opts = Array.isArray(content.options) ? content.options.map(String) : [];
    const lesson = q.lesson_id ? lessonMap.get(q.lesson_id) : undefined;
    const node = lesson ? nodeMap.get(lesson.node_id) : undefined;
    const unit = node ? unitMap.get(node.unit_id) : undefined;

    // Exclude questions belonging exclusively to archived weekly_test nodes
    if (q.lesson_id && !lesson) continue;

    const rawText = String(content.text || q.question_text || '').trim();
    if (!rawText) continue;

    const optA = String(opts[0] || q.option_a || '');
    const optB = String(opts[1] || q.option_b || '');
    const optC = String(opts[2] || q.option_c || '');
    const optD = String(opts[3] || q.option_d || '');
    const letter = resolveOptionLetter(q.correct_answer ?? q.correct_option, [
      optA,
      optB,
      optC,
      optD,
    ]);
    const letterIdx = ['A', 'B', 'C', 'D'].indexOf(letter);
    const answerText = [optA, optB, optC, optD][letterIdx] || String(q.correct_answer || optA);

    const subjHint = String(
      content.subject_tag || content.waiting_subject || node?.title || ''
    );
    const subjectKey = normalizeSubject(subjHint, rawText);
    const diffLevel = normalizeDifficulty(content.difficulty_level, 3);
    subjectCounts[subjectKey]++;

    const displayId = isValid6DigitId(String(q.display_id || ''))
      ? String(q.display_id)
      : undefined;

    questions.push({
      id: String(q.id || `q_${i}`),
      displayId,
      questionNumber: questions.length + 1,
      questionText: rawText,
      optionA: optA,
      optionB: optB,
      optionC: optC,
      optionD: optD,
      correctOption: letter,
      correctAnswer: answerText,
      explanation: String(content.explanation || q.explanation || ''),
      subjectTag: subjectKey,
      difficultyLevel: diffLevel,
      lessonId: lesson?.id ?? q.lesson_id ?? null,
      nodeId: node?.id ?? null,
      unitId: unit?.id ?? null,
      unitTitle: unit?.title ?? 'Global Question Bank',
      nodeTitle: node?.title ?? SUBJECT_CATALOG[subjectKey].marathiLabel,
      lessonTitle: lesson?.title ?? 'Direct Pool',
      pyqYear: typeof content.pyq_year === 'number' ? content.pyq_year : null,
      districtTag: content.district_tag ? String(content.district_tag) : null,
    });
  }

  return { units, nodes, lessons, questions, subjectCounts };
}

/**
 * Checks if the public.weekly_tests table exists and is accessible.
 */
export async function checkWeeklyTestsTableExists(): Promise<boolean> {
  try {
    const { error } = await supabase.from('weekly_tests').select('id').limit(1);
    if (!error) return true;
    if (error.code === 'PGRST205' || error.message?.includes('not find the table')) {
      return false;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Fetches all scheduled weekly tests from Supabase.
 * Checks the dedicated weekly_tests table first; if not present, falls back to nodes.
 */
export async function fetchWeeklyTests(): Promise<WeeklyTest[]> {
  const tableExists = await checkWeeklyTestsTableExists();

  if (tableExists) {
    try {
      const { data, error } = await supabase
        .from('weekly_tests')
        .select('*')
        .order('scheduled_date', { ascending: false });

      if (!error && data) {
        return data.map((item) => {
          const qs: WeeklyTestQuestion[] = Array.isArray(item.questions)
            ? item.questions.map((q: any, idx: number) => ({
                ...q,
                id: String(q.id || `q_${idx}`),
                questionNumber: Number(q.questionNumber || idx + 1),
                subjectTag: normalizeSubject(q.subjectTag || q.subject_tag, q.questionText),
                difficultyLevel: normalizeDifficulty(q.difficultyLevel ?? q.difficulty_level, 3),
              }))
            : [];

          return {
            ...item,
            questions: qs,
            total_questions: item.total_questions || qs.length || 100,
            total_marks: item.total_marks || qs.length || 100,
            source: 'table' as const,
          };
        });
      }
    } catch (err) {
      console.warn('Failed to fetch from weekly_tests table, falling back to nodes:', err);
    }
  }

  // Fallback: Query nodes with node_type = 'weekly_test'
  try {
    const { data: nodesData, error: nodesError } = await supabase
      .from('nodes')
      .select('*, lessons(*, questions(*))')
      .eq('node_type', 'weekly_test')
      .order('created_at', { ascending: false });

    if (nodesError || !nodesData) return [];

    return nodesData.map((node) => {
      let meta: any = {};
      try {
        if (node.info_note && node.info_note.startsWith('{')) {
          meta = JSON.parse(node.info_note);
        }
      } catch {}

      const nodeQuestions: WeeklyTestQuestion[] = [];
      const lessons = node.lessons || [];
      lessons.forEach((l: any) => {
        const qList = l.questions || [];
        qList.forEach((q: any, qIdx: number) => {
          const content = q.content || {};
          const opts = content.options || [];
          const letter = resolveOptionLetter(q.correct_answer ?? q.correct_option, opts);
          nodeQuestions.push({
            id: q.id || `q_${qIdx}`,
            displayId: isValid6DigitId(String(q.display_id || '')) ? String(q.display_id) : undefined,
            questionNumber: nodeQuestions.length + 1,
            questionText: content.text || '',
            optionA: opts[0] || '',
            optionB: opts[1] || '',
            optionC: opts[2] || '',
            optionD: opts[3] || '',
            correctOption: letter,
            correctAnswer: q.correct_answer || opts[0] || '',
            explanation: content.explanation || '',
            subjectTag: normalizeSubject(content.subject_tag, content.text),
            difficultyLevel: normalizeDifficulty(content.difficulty_level, 3),
          });
        });
      });

      const resolvedQuestions: WeeklyTestQuestion[] =
        nodeQuestions.length > 0 ? nodeQuestions : meta.questions || [];

      return {
        id: node.id,
        title: node.title,
        description: meta.description || '',
        exam_type: meta.exam_type || 'Police Bharti',
        scheduled_date: meta.scheduled_date || getTodayIstDate(),
        start_time: meta.start_time,
        end_time: meta.end_time,
        duration_minutes: meta.duration_minutes || 90,
        total_marks: meta.total_marks || resolvedQuestions.length || 100,
        total_questions: resolvedQuestions.length || meta.total_questions || 100,
        questions: resolvedQuestions,
        is_active: meta.is_active !== undefined ? meta.is_active : true,
        created_at: node.created_at,
        source: 'nodes' as const,
      };
    });
  } catch (err) {
    console.error('Error fetching weekly tests fallback:', err);
    return [];
  }
}

/**
 * Creates or updates a Weekly Test in Supabase (table first, nodes fallback).
 */
export async function saveWeeklyTest(test: {
  id?: string;
  source?: 'table' | 'nodes';
  title: string;
  description?: string;
  exam_type: string;
  scheduled_date: string;
  start_time?: string;
  end_time?: string | null;
  duration_minutes?: number;
  total_marks?: number;
  questions: WeeklyTestQuestion[];
  is_active?: boolean;
}): Promise<{ success: boolean; id: string; error?: string; source: 'table' | 'nodes' }> {
  if (!test.questions || test.questions.length < 1 || test.questions.length > 200) {
    return {
      success: false,
      id: '',
      error: `Weekly Test must include between 1 and 200 questions (Provided: ${test.questions?.length ?? 0}).`,
      source: 'table',
    };
  }

  const normalizedQuestions: WeeklyTestQuestion[] = test.questions.map((q, idx) => ({
    id: String(q.id || `q_${idx}`),
    displayId: q.displayId,
    questionNumber: idx + 1,
    questionText: q.questionText,
    optionA: q.optionA,
    optionB: q.optionB,
    optionC: q.optionC,
    optionD: q.optionD,
    correctOption: q.correctOption || 'A',
    correctAnswer: q.correctAnswer || q.optionA,
    explanation: q.explanation || '',
    subjectTag: normalizeSubject(q.subjectTag, q.questionText),
    difficultyLevel: normalizeDifficulty(q.difficultyLevel, 3),
    pyqYear: q.pyqYear ?? null,
    districtTag: q.districtTag ?? null,
  }));

  const questionCount = normalizedQuestions.length;
  const resolvedStart = test.start_time || buildIstTimestamp(test.scheduled_date, '12:00');
  const tableExists = await checkWeeklyTestsTableExists();

  const payload = {
    title: test.title.trim(),
    description: test.description?.trim() || '',
    exam_type: test.exam_type,
    scheduled_date: test.scheduled_date,
    start_time: resolvedStart,
    end_time: test.end_time ?? null,
    duration_minutes: test.duration_minutes || 90,
    total_marks: test.total_marks || questionCount,
    total_questions: questionCount,
    questions: normalizedQuestions,
    is_active: test.is_active !== undefined ? test.is_active : true,
    updated_at: new Date().toISOString(),
  };

  if (tableExists && test.source !== 'nodes') {
    if (test.id) {
      const { error } = await supabase.from('weekly_tests').update(payload).eq('id', test.id);
      if (error) throw error;
      return { success: true, id: test.id, source: 'table' };
    } else {
      const { data, error } = await supabase.from('weekly_tests').insert(payload).select('id').single();
      if (error) throw error;
      return { success: true, id: data.id, source: 'table' };
    }
  }

  // Fallback: Save or update inside nodes/lessons/questions
  const metaNote = JSON.stringify({
    exam_type: test.exam_type,
    scheduled_date: test.scheduled_date,
    start_time: resolvedStart,
    end_time: test.end_time ?? null,
    duration_minutes: test.duration_minutes || 90,
    total_marks: test.total_marks || questionCount,
    total_questions: questionCount,
    is_active: test.is_active !== undefined ? test.is_active : true,
    questions_count: questionCount,
    description: test.description || '',
  });

  let nodeId = test.id || '';
  let lessonId = '';

  if (nodeId && test.source === 'nodes') {
    const { error: updErr } = await supabase
      .from('nodes')
      .update({
        title: test.title.trim(),
        info_note: metaNote,
      })
      .eq('id', nodeId);
    if (updErr) throw updErr;

    const { data: existingLessons } = await supabase
      .from('lessons')
      .select('id')
      .eq('node_id', nodeId)
      .limit(1);

    if (existingLessons && existingLessons.length > 0) {
      lessonId = existingLessons[0].id;
      await supabase.from('questions').delete().eq('lesson_id', lessonId);
    }
  } else {
    let unitId = '';
    const { data: existingUnit } = await supabase
      .from('units')
      .select('id')
      .eq('title', WEEKLY_TESTS_UNIT_TITLE)
      .limit(1);

    if (existingUnit && existingUnit.length > 0) {
      unitId = existingUnit[0].id;
    } else {
      const { data: newUnit, error: unitErr } = await supabase
        .from('units')
        .insert({
          display_id: 'unit_weekly_tests',
          title: WEEKLY_TESTS_UNIT_TITLE,
          theme_color: '#f59e0b',
          order_index: 999,
        })
        .select('id')
        .single();

      if (unitErr || !newUnit) throw unitErr || new Error('Failed to create Weekly Tests unit');
      unitId = newUnit.id;
    }

    const nodeDisplayId = `node_wt_${Date.now()}`;
    const { data: newNode, error: nodeErr } = await supabase
      .from('nodes')
      .insert({
        unit_id: unitId,
        display_id: nodeDisplayId,
        title: test.title.trim(),
        node_type: 'weekly_test',
        icon_name: 'trophy',
        animation_preset: 'bounce',
        info_note: metaNote,
        order_index: 0,
      })
      .select('id')
      .single();

    if (nodeErr || !newNode) throw nodeErr || new Error('Failed to create weekly test node');
    nodeId = newNode.id;

    const lessonDisplayId = `${nodeDisplayId}.l1`;
    const { data: newLesson, error: lessonErr } = await supabase
      .from('lessons')
      .insert({
        node_id: nodeId,
        display_id: lessonDisplayId,
        title: `साप्ताहिक महासराव ${questionCount} प्रश्न चाचणी`,
        order_index: 0,
      })
      .select('id')
      .single();

    if (lessonErr || !newLesson) throw lessonErr || new Error('Failed to create weekly test lesson');
    lessonId = newLesson.id;
  }

  const existingDisplayIds = await fetchExistingQuestionDisplayIds();
  const uniqueDisplayIds = generateUnique6DigitIds(normalizedQuestions.length, existingDisplayIds);

  const questionPayloads = normalizedQuestions.map((q, idx) => ({
    lesson_id: lessonId,
    display_id: q.displayId && isValid6DigitId(q.displayId) ? q.displayId : uniqueDisplayIds[idx],
    is_global_pool: false,
    question_type: 'multiple_choice',
    content: {
      text: q.questionText,
      options: [q.optionA, q.optionB, q.optionC, q.optionD],
      explanation: q.explanation,
      pyq_year: q.pyqYear ?? 2026,
      district_tag: q.districtTag ?? test.exam_type,
      subject_tag: q.subjectTag || null,
      difficulty_level: q.difficultyLevel ?? 3,
    },
    correct_answer: q.correctAnswer || q.correctOption,
  }));

  const CHUNK_SIZE = 50;
  for (let i = 0; i < questionPayloads.length; i += CHUNK_SIZE) {
    const chunk = questionPayloads.slice(i, i + CHUNK_SIZE);
    const { error: qErr } = await supabase.from('questions').insert(chunk);
    if (qErr) throw qErr;
  }

  return { success: true, id: nodeId, source: 'nodes' };
}

/**
 * Deletes a weekly test by ID (from either table or nodes).
 */
export async function deleteWeeklyTest(id: string, source: 'table' | 'nodes' = 'table'): Promise<void> {
  if (source === 'table') {
    const { error } = await supabase.from('weekly_tests').delete().eq('id', id);
    if (!error) return;
  }
  await supabase.from('nodes').delete().eq('id', id);
}

/**
 * Toggles active state of a weekly test.
 */
export async function toggleWeeklyTestActive(
  id: string,
  isActive: boolean,
  source: 'table' | 'nodes' = 'table'
): Promise<void> {
  if (source === 'table') {
    const { error } = await supabase
      .from('weekly_tests')
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (!error) return;
  }

  const { data } = await supabase.from('nodes').select('info_note').eq('id', id).single();
  if (data?.info_note) {
    try {
      const meta = JSON.parse(data.info_note);
      meta.is_active = isActive;
      await supabase.from('nodes').update({ info_note: JSON.stringify(meta) }).eq('id', id);
    } catch {}
  }
}
