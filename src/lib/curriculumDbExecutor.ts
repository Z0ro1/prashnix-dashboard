import { supabase } from './supabase';
import {
  DbLessonRecord,
  DbNodeRecord,
  DbQuestionRecord,
  DbUnitRecord,
  IncrementalFitPlan,
  LiveCurriculumSnapshot,
  RepairCurriculumPlan,
} from './curriculumAutoFit';
import { SUBJECT_CATALOG, normalizeDifficulty, normalizeSubject } from './curriculumAi';
import { generateUnique6DigitId, isValid6DigitId } from './idUtils';
import { fetchExistingQuestionDisplayIds } from './supabaseDisplayIds';

export interface StagedRowForCommit {
  id: string;
  displayId?: string;
  questionText: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  pyqYear: number | null;
  districtTag: string | null;
  subject?: string;
  topic?: string;
  difficultyLevel?: number;
  editedText: string;
  editedOptions: string[];
  editedCorrectAnswer: string;
  editedExplanation: string;
}

/**
 * Loads ALL units, nodes, lessons, and questions from Supabase using range pagination
 * so datasets over 1,000 rows are never silently truncated.
 */
export async function fetchAllQuestionsPaginated<T = DbQuestionRecord>(): Promise<T[]> {
  const allRows: T[] = [];
  const seenIds = new Set<string>();
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    // Secondary `.order('id')` tie-breaker prevents duplicate/skipped rows across 1,000-row
    // PostgREST boundaries when bulk inserts share the exact same `created_at` timestamp.
    const { data, error } = await supabase
      .from('questions')
      .select('*')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;

    for (const row of data) {
      const rid = (row as { id?: string }).id;
      if (rid) {
        if (seenIds.has(rid)) continue;
        seenIds.add(rid);
      }
      allRows.push(row as T);
    }
    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return allRows;
}

export async function fetchFullCurriculumSnapshot(): Promise<LiveCurriculumSnapshot> {
  const [unitsRes, nodesRes, lessonsRes, questions] = await Promise.all([
    supabase.from('units').select('*').order('order_index', { ascending: true }),
    supabase.from('nodes').select('*').order('order_index', { ascending: true }),
    supabase.from('lessons').select('*').order('order_index', { ascending: true }),
    fetchAllQuestionsPaginated<DbQuestionRecord>(),
  ]);

  if (unitsRes.error) throw unitsRes.error;
  if (nodesRes.error) throw nodesRes.error;
  if (lessonsRes.error) throw lessonsRes.error;

  return {
    units: (unitsRes.data || []) as DbUnitRecord[],
    nodes: (nodesRes.data || []) as DbNodeRecord[],
    lessons: (lessonsRes.data || []) as DbLessonRecord[],
    questions,
  };
}

/**
 * Executes a deterministic IncrementalFitPlan against Supabase cleanly in dependency order.
 */
export async function executeIncrementalFitPlan(
  plan: IncrementalFitPlan,
  stagedByTempId: Map<string, StagedRowForCommit>,
  existingSnapshotQuestions: Map<string, DbQuestionRecord>,
  onProgress?: (message: string) => void
): Promise<{
  insertedCount: number;
  reclaimedWaitingCount: number;
  waitingHeldCount: number;
  promotedNodesCount: number;
  firstCreatedOrUpdatedLessonId: string | null;
}> {
  const unitIdMap = new Map<string, string>();
  const nodeIdMap = new Map<string, string>();
  const lessonIdMap = new Map<string, string>();

  const existingDisplayIds = await fetchExistingQuestionDisplayIds();

  if (plan.unitsToShift.length > 0) {
    onProgress?.(`Adjusting ${plan.unitsToShift.length} unit order positions...`);
    for (const shift of [...plan.unitsToShift].sort((a, b) => b.newOrderIndex - a.newOrderIndex)) {
      const { error } = await supabase
        .from('units')
        .update({ order_index: shift.newOrderIndex })
        .eq('id', shift.id);
      if (error) throw error;
    }
  }

  if (plan.unitsToCreate.length > 0) {
    onProgress?.(`Creating ${plan.unitsToCreate.length} new Unit(s)...`);
    for (const u of plan.unitsToCreate) {
      const { data, error } = await supabase
        .from('units')
        .insert({
          title: u.title,
          display_id: u.displayId,
          theme_color: u.themeColor,
          order_index: u.orderIndex,
        })
        .select()
        .single();
      if (error) throw error;
      unitIdMap.set(u.tempUnitId, data.id);
    }
  }

  if (plan.nodesToCreate.length > 0) {
    onProgress?.(`Creating ${plan.nodesToCreate.length} Subject Node(s)...`);
    for (const n of plan.nodesToCreate) {
      const realUnitId = n.isNewUnit ? unitIdMap.get(n.unitId) || n.unitId : n.unitId;
      const { data, error } = await supabase
        .from('nodes')
        .insert({
          unit_id: realUnitId,
          title: n.title,
          display_id: n.displayId,
          node_type: n.nodeType,
          icon_name: n.iconName,
          animation_preset: n.animationPreset,
          info_note: '',
          order_index: n.orderIndex,
        })
        .select()
        .single();
      if (error) throw error;
      nodeIdMap.set(n.tempNodeId, data.id);
    }
  }

  if (plan.lessonsToUpdate.length > 0) {
    onProgress?.(`Updating ${plan.lessonsToUpdate.length} existing Lesson slot(s)...`);
    for (const l of plan.lessonsToUpdate) {
      const realNodeId = nodeIdMap.get(l.nodeId) || l.nodeId;
      const { error } = await supabase
        .from('lessons')
        .update({
          title: l.title,
          order_index: l.orderIndex,
          node_id: realNodeId,
        })
        .eq('id', l.id);
      if (error) throw error;
    }
  }

  let firstLessonId: string | null = null;

  if (plan.lessonsToCreate.length > 0) {
    onProgress?.(`Creating ${plan.lessonsToCreate.length} Lesson(s)...`);
    for (const l of plan.lessonsToCreate) {
      const realNodeId = l.isNewNode ? nodeIdMap.get(l.nodeId) || l.nodeId : l.nodeId;
      const { data, error } = await supabase
        .from('lessons')
        .insert({
          node_id: realNodeId,
          title: l.title,
          display_id: l.displayId,
          order_index: l.orderIndex,
        })
        .select()
        .single();
      if (error) throw error;
      lessonIdMap.set(l.tempLessonId, data.id);
      if (!firstLessonId) firstLessonId = data.id;
    }
  }

  const newQuestionPayloads: Record<string, unknown>[] = [];
  let reclaimedWaitingCount = 0;

  onProgress?.(`Assigning ${plan.assignments.length} sorted questions into lessons...`);
  for (const a of plan.assignments) {
    const realLessonId = a.isNewLesson ? lessonIdMap.get(a.lessonId) || a.lessonId : a.lessonId;
    if (!firstLessonId) firstLessonId = realLessonId;

    if (a.existingQuestionId) {
      // Reclaim question from Waiting Pool into active curriculum lesson
      const existingRec = existingSnapshotQuestions.get(a.existingQuestionId);
      const nextContent = { ...(existingRec?.content || {}) };
      delete nextContent.waiting_pool;
      delete nextContent.waiting_tier;
      delete nextContent.waiting_subject;
      const { error } = await supabase
        .from('questions')
        .update({
          lesson_id: realLessonId,
          is_global_pool: false,
          content: nextContent,
        })
        .eq('id', a.existingQuestionId);
      if (error) throw error;
      reclaimedWaitingCount++;
      continue;
    }

    const row = stagedByTempId.get(a.questionTempId);
    if (!row) continue;

    const qText = row.editedText || row.questionText;
    const qOptions = (
      row.editedOptions && row.editedOptions.length > 0 ? row.editedOptions : row.options
    ).filter(Boolean);
    const qAns = (row.editedCorrectAnswer || row.correctAnswer || qOptions[0] || 'A').trim();
    const qExp = row.editedExplanation || row.explanation || '';
    const chosenDisplayId =
      row.displayId && isValid6DigitId(row.displayId) && !existingDisplayIds.has(row.displayId)
        ? (existingDisplayIds.add(row.displayId), row.displayId)
        : generateUnique6DigitId(existingDisplayIds);

    const subj = normalizeSubject(row.subject || a.subject, qText);
    const diff = normalizeDifficulty(row.difficultyLevel ?? a.difficultyLevel, 3);

    newQuestionPayloads.push({
      lesson_id: realLessonId,
      display_id: chosenDisplayId,
      is_global_pool: false,
      question_type: 'multiple_choice',
      content: {
        text: qText,
        options: qOptions,
        explanation: qExp,
        pyq_year: row.pyqYear || new Date().getFullYear(),
        district_tag: row.districtTag || '',
        subject_tag: SUBJECT_CATALOG[subj].marathiLabel,
        topic: row.topic || null,
        difficulty_level: diff,
      },
      correct_answer: qAns,
    });
  }

  let waitingHeldCount = 0;
  for (const w of plan.waitingPoolRows) {
    if (w.existingQuestionId) continue; // Already stored in Supabase waiting pool
    const row = stagedByTempId.get(w.questionTempId);
    if (!row) continue;

    const qText = row.editedText || row.questionText;
    const qOptions = (
      row.editedOptions && row.editedOptions.length > 0 ? row.editedOptions : row.options
    ).filter(Boolean);
    const qAns = (row.editedCorrectAnswer || row.correctAnswer || qOptions[0] || 'A').trim();
    const qExp = row.editedExplanation || row.explanation || '';
    const chosenDisplayId =
      row.displayId && isValid6DigitId(row.displayId) && !existingDisplayIds.has(row.displayId)
        ? (existingDisplayIds.add(row.displayId), row.displayId)
        : generateUnique6DigitId(existingDisplayIds);

    newQuestionPayloads.push({
      lesson_id: null,
      display_id: chosenDisplayId,
      is_global_pool: true,
      question_type: 'multiple_choice',
      content: {
        text: qText,
        options: qOptions,
        explanation: qExp,
        pyq_year: row.pyqYear || new Date().getFullYear(),
        district_tag: row.districtTag || '',
        subject_tag: SUBJECT_CATALOG[w.subject].marathiLabel,
        topic: row.topic || null,
        difficulty_level: w.difficultyLevel,
        waiting_pool: true,
        waiting_tier: w.tier,
        waiting_subject: w.subject,
      },
      correct_answer: qAns,
    });
    waitingHeldCount++;
  }

  const CHUNK_SIZE = 50;
  for (let i = 0; i < newQuestionPayloads.length; i += CHUNK_SIZE) {
    onProgress?.(
      `Saving questions ${i + 1}–${Math.min(i + CHUNK_SIZE, newQuestionPayloads.length)} of ${newQuestionPayloads.length}...`
    );
    const { error } = await supabase
      .from('questions')
      .insert(newQuestionPayloads.slice(i, i + CHUNK_SIZE));
    if (error) throw error;
  }

  if (plan.nodesToUpdate.length > 0) {
    onProgress?.(`Syncing ${plan.nodesToUpdate.length} Node completion state(s)...`);
    for (const n of plan.nodesToUpdate) {
      const patch: Record<string, unknown> = {};
      if (n.nodeType !== undefined) {
        patch.node_type = n.nodeType;
        if (n.nodeType === 'complete') patch.icon_name = 'star';
        else if (n.nodeType === 'incomplete') patch.icon_name = 'clock';
      }
      if (n.orderIndex !== undefined) patch.order_index = n.orderIndex;
      if (n.title !== undefined) patch.title = n.title;
      if (n.unitId !== undefined) {
        const targetUnitId = n.unitId;
        patch.unit_id = unitIdMap.get(targetUnitId) || targetUnitId;
      }
      if (Object.keys(patch).length === 0) continue;
      const { error } = await supabase.from('nodes').update(patch).eq('id', n.id);
      if (error) throw error;
    }
  }

  return {
    insertedCount: newQuestionPayloads.length - waitingHeldCount,
    reclaimedWaitingCount,
    waitingHeldCount,
    promotedNodesCount: plan.promotedNodeIds.length,
    firstCreatedOrUpdatedLessonId: firstLessonId,
  };
}

/**
 * Executes a deterministic RepairCurriculumPlan (Audit & Auto-Pack) safely against Supabase.
 * Moves ALL questions out of candidate lessons BEFORE deleting empty leftover lessons.
 */
export async function executeRepairCurriculumPlan(
  plan: RepairCurriculumPlan,
  onProgress?: (message: string) => void
): Promise<void> {
  const unitIdMap = new Map<string, string>();
  const nodeIdMap = new Map<string, string>();
  const lessonIdMap = new Map<string, string>();

  if (plan.unitsToShift.length > 0) {
    onProgress?.(`Adjusting ${plan.unitsToShift.length} unit positions...`);
    for (const shift of [...plan.unitsToShift].sort((a, b) => b.newOrderIndex - a.newOrderIndex)) {
      const { error } = await supabase
        .from('units')
        .update({ order_index: shift.newOrderIndex })
        .eq('id', shift.id);
      if (error) throw error;
    }
  }

  if (plan.unitsToCreate.length > 0) {
    onProgress?.(`Creating ${plan.unitsToCreate.length} overflow Unit(s)...`);
    for (const u of plan.unitsToCreate) {
      const { data, error } = await supabase
        .from('units')
        .insert({
          title: u.title,
          display_id: u.displayId,
          theme_color: u.themeColor,
          order_index: u.orderIndex,
        })
        .select()
        .single();
      if (error) throw error;
      unitIdMap.set(u.tempUnitId, data.id);
    }
  }

  if (plan.nodesToCreate.length > 0) {
    onProgress?.(`Creating ${plan.nodesToCreate.length} structured Node(s)...`);
    for (const n of plan.nodesToCreate) {
      const realUnitId = n.isNewUnit ? unitIdMap.get(n.unitId) || n.unitId : n.unitId;
      const { data, error } = await supabase
        .from('nodes')
        .insert({
          unit_id: realUnitId,
          title: n.title,
          display_id: n.displayId,
          node_type: n.nodeType,
          icon_name: n.iconName,
          animation_preset: n.animationPreset,
          info_note: '',
          order_index: n.orderIndex,
        })
        .select()
        .single();
      if (error) throw error;
      nodeIdMap.set(n.tempNodeId, data.id);
    }
  }

  if (plan.nodesToUpdate.length > 0) {
    onProgress?.(`Syncing ${plan.nodesToUpdate.length} Node title(s), type(s), & order...`);
    for (const n of plan.nodesToUpdate) {
      const resolvedUnitId = unitIdMap.get(n.unitId) || n.unitId;
      const patch: Record<string, unknown> = {
        unit_id: resolvedUnitId,
        title: n.title,
        node_type: n.nodeType,
        order_index: n.orderIndex,
      };
      if (n.nodeType === 'complete') patch.icon_name = 'star';
      else if (n.nodeType === 'incomplete') patch.icon_name = 'clock';
      const { error } = await supabase.from('nodes').update(patch).eq('id', n.id);
      if (error) throw error;
    }
  }

  if (plan.lessonsToUpdate.length > 0) {
    onProgress?.(`Updating ${plan.lessonsToUpdate.length} Lesson(s)...`);
    for (const l of plan.lessonsToUpdate) {
      const realNodeId = nodeIdMap.get(l.nodeId) || l.nodeId;
      const { error } = await supabase
        .from('lessons')
        .update({
          title: l.title,
          order_index: l.orderIndex,
          node_id: realNodeId,
        })
        .eq('id', l.id);
      if (error) throw error;
    }
  }

  if (plan.lessonsToCreate.length > 0) {
    onProgress?.(`Creating ${plan.lessonsToCreate.length} Lesson(s)...`);
    for (const l of plan.lessonsToCreate) {
      const realNodeId = l.isNewNode ? nodeIdMap.get(l.nodeId) || l.nodeId : l.nodeId;
      const { data, error } = await supabase
        .from('lessons')
        .insert({
          node_id: realNodeId,
          title: l.title,
          display_id: l.displayId,
          order_index: l.orderIndex,
        })
        .select()
        .single();
      if (error) throw error;
      lessonIdMap.set(l.tempLessonId, data.id);
    }
  }

  // Group question moves by resolved destination lesson_id for fast batched Supabase updates
  const groupedMoves = new Map<string, string[]>();
  for (const move of plan.questionMoves) {
    const resolvedTargetLessonId = lessonIdMap.get(move.toLessonId) || move.toLessonId;
    const ids = groupedMoves.get(resolvedTargetLessonId) || [];
    ids.push(move.questionId);
    groupedMoves.set(resolvedTargetLessonId, ids);
  }

  let movedSoFar = 0;
  for (const [targetLessonId, qIds] of groupedMoves.entries()) {
    for (let i = 0; i < qIds.length; i += 50) {
      const batch = qIds.slice(i, i + 50);
      movedSoFar += batch.length;
      onProgress?.(`Re-packing questions (${movedSoFar}/${plan.questionMoves.length})...`);
      const { error } = await supabase
        .from('questions')
        .update({ lesson_id: targetLessonId })
        .in('id', batch);
      if (error) throw error;
    }
  }

  // Only AFTER every question is moved safely, delete empty leftover lessons and nodes
  if (plan.lessonIdsToDelete.length > 0) {
    onProgress?.(`Cleaning ${plan.lessonIdsToDelete.length} empty lesson slot(s)...`);
    for (let i = 0; i < plan.lessonIdsToDelete.length; i += 50) {
      const batch = plan.lessonIdsToDelete.slice(i, i + 50);
      const { error } = await supabase.from('lessons').delete().in('id', batch);
      if (error) throw error;
    }
  }

  if (plan.nodeIdsToDelete.length > 0) {
    onProgress?.(`Removing ${plan.nodeIdsToDelete.length} empty node(s)...`);
    for (let i = 0; i < plan.nodeIdsToDelete.length; i += 50) {
      const batch = plan.nodeIdsToDelete.slice(i, i + 50);
      const { error } = await supabase.from('nodes').delete().in('id', batch);
      if (error) throw error;
    }
  }

  if (plan.unitIdsToDelete.length > 0) {
    onProgress?.(`Removing ${plan.unitIdsToDelete.length} empty overflow unit(s)...`);
    for (let i = 0; i < plan.unitIdsToDelete.length; i += 50) {
      const batch = plan.unitIdsToDelete.slice(i, i + 50);
      const { error } = await supabase.from('units').delete().in('id', batch);
      if (error) throw error;
    }
  }
}
