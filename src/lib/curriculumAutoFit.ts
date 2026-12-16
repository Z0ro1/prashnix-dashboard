import {
  buildMultiSubjectNodeTitle,
  DIFFICULTY_RUBRIC,
  DifficultyLevel,
  getLessonSlotDefinition,
  getMixedSlotSubjectQuotas,
  inferLessonSlotFromTitleAndQuestions,
  LessonSlotSubject,
  MULTI_SUBJECT_LESSON_SLOTS,
  normalizeDifficulty,
  normalizeQuestionTextForDedup,
  normalizeSubject,
  RoutingStrategy,
  sortQuestionsEasyToHard,
  SUBJECT_CATALOG,
  SUBJECT_ORDER,
  SubjectKey,
} from './curriculumAi';

export const STRICT_QUESTIONS_PER_LESSON = 25;
export const STRICT_LESSONS_PER_NODE = 5;
export const STRICT_NODES_PER_UNIT = 8;

export type CurriculumTier = 'beginner' | 'standard' | 'mastery' | 'custom';
export type NodeCompletionStatus = 'complete' | 'incomplete' | 'special';

export interface DbUnitRecord {
  id: string;
  display_id: string;
  title: string;
  theme_color: string;
  order_index: number;
  is_locked?: boolean | null;
}

export interface DbNodeRecord {
  id: string;
  unit_id: string;
  display_id: string;
  title: string;
  node_type?: string | null;
  icon_name?: string | null;
  animation_preset?: string | null;
  info_note?: string | null;
  order_index: number;
  is_locked?: boolean | null;
}

export interface DbLessonRecord {
  id: string;
  node_id: string;
  display_id: string;
  title: string;
  order_index: number;
}

export interface DbQuestionRecord {
  id: string;
  lesson_id: string | null;
  display_id?: string | null;
  is_global_pool?: boolean | null;
  created_at?: string | null;
  correct_answer?: string | null;
  content?: {
    text?: string;
    options?: string[] | null;
    subject_tag?: string | null;
    difficulty_level?: number | null;
    topic?: string | null;
    waiting_pool?: boolean | null;
    waiting_tier?: string | null;
    waiting_subject?: string | null;
    [key: string]: unknown;
  } | null;
}

export interface LiveCurriculumSnapshot {
  units: DbUnitRecord[];
  nodes: DbNodeRecord[];
  lessons: DbLessonRecord[];
  questions: DbQuestionRecord[];
}

export interface IncomingCurriculumQuestion {
  tempId: string;
  questionText: string;
  subject?: string | null;
  topic?: string | null;
  difficultyLevel?: number | null;
  unitTitle?: string | null;
  unitColor?: string | null;
  existingQuestionId?: string;
}

export interface FitPlanUnitCreate {
  tempUnitId: string;
  title: string;
  displayId: string;
  themeColor: string;
  orderIndex: number;
  tier: CurriculumTier;
}

export interface FitPlanNodeCreate {
  tempNodeId: string;
  unitId: string;
  isNewUnit: boolean;
  title: string;
  displayId: string;
  nodeType: string;
  iconName: string;
  animationPreset: string;
  orderIndex: number;
  subject: SubjectKey;
  tier: CurriculumTier;
}

export interface FitPlanNodeUpdate {
  id: string;
  unitId?: string;
  title?: string;
  nodeType?: string;
  orderIndex?: number;
}

export interface FitPlanLessonCreate {
  tempLessonId: string;
  nodeId: string;
  isNewNode: boolean;
  unitId: string;
  unitTitle: string;
  nodeTitle: string;
  title: string;
  displayId: string;
  orderIndex: number;
  subject: LessonSlotSubject;
  tier: CurriculumTier;
}

export interface FitPlanLessonUpdate {
  id: string;
  title: string;
  orderIndex: number;
  nodeId: string;
}

export interface FitPlanQuestionAssignment {
  questionTempId: string;
  existingQuestionId?: string;
  unitId: string;
  unitTitle: string;
  nodeId: string;
  nodeTitle: string;
  lessonId: string;
  lessonTitle: string;
  isTopUp: boolean;
  isNewLesson: boolean;
  isNewNode: boolean;
  isNewUnit: boolean;
  slotBefore: number;
  slotAfter: number;
  subject: SubjectKey;
  difficultyLevel: DifficultyLevel;
  tier: CurriculumTier;
}

export interface FitPlanOperationSummary {
  kind: 'topup_lesson' | 'new_lesson' | 'new_node' | 'new_unit' | 'waiting_pool' | 'promote_node';
  unitTitle: string;
  nodeTitle: string;
  lessonTitle?: string;
  subject: LessonSlotSubject;
  tier: CurriculumTier;
  beforeCount: number;
  addedCount: number;
  afterCount: number;
  targetCapacity: number;
}

export interface IncrementalFitPlan {
  unitsToShift: { id: string; newOrderIndex: number }[];
  unitsToCreate: FitPlanUnitCreate[];
  nodesToCreate: FitPlanNodeCreate[];
  nodesToUpdate: FitPlanNodeUpdate[];
  lessonsToCreate: FitPlanLessonCreate[];
  lessonsToUpdate: FitPlanLessonUpdate[];
  assignments: FitPlanQuestionAssignment[];
  promotedNodeIds: string[];
  promotedNodeTitles: string[];
  waitingPoolRows: {
    questionTempId: string;
    existingQuestionId?: string;
    subject: SubjectKey;
    tier: CurriculumTier;
    difficultyLevel: DifficultyLevel;
  }[];
  operations: FitPlanOperationSummary[];
  stats: {
    totalIncoming: number;
    reclaimedWaitingPool: number;
    assignedCount: number;
    waitingPoolCount: number;
    toppedUpLessonsCount: number;
    createdLessonsCount: number;
    createdNodesCount: number;
    createdUnitsCount: number;
    promotedNodesCount: number;
  };
}

export interface SlotStatusDetail {
  orderIndex: 1 | 2 | 3 | 4 | 5;
  slot: LessonSlotSubject;
  title: string;
  shortTag: string;
  lessonId: string | null;
  count: number;
  matchingSubjectCount: number;
  foreignSubjectCount: number;
  invalidQuestionCount: number;
  target: number;
  missing: number;
  isFull: boolean;
}

export interface NodeCompletionSummary {
  nodeId: string;
  status: NodeCompletionStatus;
  targetDbNodeType: string;
  needsStatusSync: boolean;
  totalQuestions: number;
  validQuestions: number;
  targetQuestions: number;
  totalMissing: number;
  presentSlotsCount: number;
  fullSlotsCount: number;
  hasSlotCollision: boolean;
  slots: SlotStatusDetail[];
  bossSubjectCounts: Record<SubjectKey, number>;
  missingBossSubjects: SubjectKey[];
}

export interface CurriculumHealthAudit {
  totalUnits: number;
  totalNodes: number;
  totalLessons: number;
  totalAssignedQuestions: number;
  waitingPoolQuestions: number;
  completeNodesCount: number;
  incompleteNodesCount: number;
  nodesNeedingStatusSync: number;
  misorderedNodesCount: number;
  mixedSubjectLegacyLessons: number;
  packableCompleteNodesCount: number;
  emptyOverflowUnitsCount: number;
  overNodeUnits: { unitId: string; title: string; nodeCount: number }[];
  overLessonNodes: { nodeId: string; title: string; lessonCount: number }[];
  underfilledLessons: {
    lessonId: string;
    nodeId: string;
    unitId: string;
    title: string;
    nodeTitle: string;
    unitTitle: string;
    count: number;
    missing: number;
    subject: LessonSlotSubject;
    tier: CurriculumTier;
  }[];
  emptyLessonsCount: number;
  overfilledLessons: {
    lessonId: string;
    title: string;
    count: number;
    excess: number;
  }[];
  fragmentedSubjectNodes: number;
  lockedUnitsCount: number;
  lockedNodesCount: number;
  nodeAudits: Record<string, NodeCompletionSummary>;
  isHealthy: boolean;
}

export interface RepairMoveQuestion {
  questionId: string;
  fromLessonId: string | null;
  toLessonId: string;
}

export interface RepairCurriculumPlan {
  unitsToShift: { id: string; newOrderIndex: number }[];
  unitsToCreate: FitPlanUnitCreate[];
  unitIdsToDelete: string[];
  nodesToCreate: FitPlanNodeCreate[];
  nodesToUpdate: {
    id: string;
    unitId: string;
    title: string;
    nodeType: string;
    orderIndex: number;
  }[];
  lessonsToCreate: FitPlanLessonCreate[];
  lessonsToUpdate: FitPlanLessonUpdate[];
  lessonIdsToDelete: string[];
  nodeIdsToDelete: string[];
  questionMoves: RepairMoveQuestion[];
  summary: {
    totalQuestionsRepacked: number;
    movedQuestionsCount: number;
    createdUnits: number;
    deletedEmptyUnits: number;
    createdNodes: number;
    updatedNodes: number;
    createdLessons: number;
    updatedLessons: number;
    deletedEmptyLessons: number;
    deletedEmptyNodes: number;
    full25LessonsAfter: number;
    partialLessonsAfter: number;
    completeNodesAfter: number;
    incompleteNodesAfter: number;
    promotedNodesCount: number;
    preservedLockedOrCompleteNodesCount: number;
    blockedByLock?: boolean;
  };
}

export function isRecordLocked(flag?: boolean | null): boolean {
  return Boolean(flag);
}

export function isSpecialCurriculumNode(nodeType?: string | null): boolean {
  const t = (nodeType || '').trim().toLowerCase();
  return t === 'milestone' || t === 'reward' || t === 'weekly_test';
}

export function resolveDifficultyTier(level?: number | null): Exclude<CurriculumTier, 'custom'> {
  const diff = normalizeDifficulty(level, 3);
  if (diff <= 2) return 'beginner';
  if (diff === 3) return 'standard';
  return 'mastery';
}

export function resolveUnitTier(unitTitle: string): CurriculumTier {
  const t = (unitTitle || '').trim().toLowerCase();
  if (t.includes('unit 1') || t.includes('foundation') || t.includes('beginner') || t.includes('पायाभूत')) {
    return 'beginner';
  }
  if (t.includes('unit 2') || t.includes('standard') || t.includes('medium') || t.includes('मध्यम')) {
    return 'standard';
  }
  if (t.includes('unit 3') || t.includes('mastery') || t.includes('hard') || t.includes('boss') || t.includes('महासराव')) {
    return 'mastery';
  }
  return 'custom';
}

export function getTierBaseUnitTitle(tier: Exclude<CurriculumTier, 'custom'>): string {
  if (tier === 'beginner') return DIFFICULTY_RUBRIC[1].unitTitle;
  if (tier === 'standard') return DIFFICULTY_RUBRIC[3].unitTitle;
  return DIFFICULTY_RUBRIC[4].unitTitle;
}

export function getTierPriority(tier: CurriculumTier): number {
  if (tier === 'beginner') return 1;
  if (tier === 'standard') return 2;
  if (tier === 'mastery') return 3;
  return 4;
}

export function inferNodeSubject(node: DbNodeRecord, nodeQuestions: DbQuestionRecord[]): SubjectKey {
  if (nodeQuestions.length > 0) {
    const counts = new Map<SubjectKey, number>();
    for (const q of nodeQuestions) {
      const s = normalizeSubject(q.content?.subject_tag || node.title, q.content?.text);
      counts.set(s, (counts.get(s) || 0) + 1);
    }
    let best: SubjectKey = normalizeSubject(node.title, '');
    let bestCount = -1;
    for (const s of SUBJECT_ORDER) {
      const c = counts.get(s) || 0;
      if (c > bestCount) {
        best = s;
        bestCount = c;
      }
    }
    return best;
  }
  return normalizeSubject(node.title, '');
}

export function inferUnitTier(unit: DbUnitRecord, unitQuestions: DbQuestionRecord[]): CurriculumTier {
  const fromTitle = resolveUnitTier(unit.title);
  if (fromTitle !== 'custom') return fromTitle;
  if (unitQuestions.length === 0) return 'custom';

  const tierCounts: Record<Exclude<CurriculumTier, 'custom'>, number> = {
    beginner: 0,
    standard: 0,
    mastery: 0,
  };
  for (const q of unitQuestions) {
    const t = resolveDifficultyTier(q.content?.difficulty_level);
    tierCounts[t]++;
  }
  let best: Exclude<CurriculumTier, 'custom'> = 'beginner';
  if (tierCounts.standard > tierCounts[best]) best = 'standard';
  if (tierCounts.mastery > tierCounts[best]) best = 'mastery';
  return best;
}

export function allocateUniqueUnitDisplayId(used: Set<string>, startNum: number): string {
  let candidateNum = Math.max(1, startNum);
  let candidate = candidateNum.toString().padStart(2, '0');
  while (used.has(candidate)) {
    candidateNum += 1;
    candidate = candidateNum.toString().padStart(2, '0');
  }
  used.add(candidate);
  return candidate;
}

export function allocateUniqueChildDisplayId(
  parentDisplayId: string,
  used: Set<string>,
  startIndex: number
): string {
  let idx = Math.max(1, startIndex);
  let candidate = `${parentDisplayId}.${idx}`;
  while (used.has(candidate)) {
    idx += 1;
    candidate = `${parentDisplayId}.${idx}`;
  }
  used.add(candidate);
  return candidate;
}

function isValidCurriculumQuestionRecord(q: DbQuestionRecord): boolean {
  const text = (q.content?.text || '').trim();
  const options = Array.isArray(q.content?.options) ? q.content.options : [];
  const cleanOptions = options.filter((opt) => typeof opt === 'string' && opt.trim().length > 0);
  if (text.length < 3 || cleanOptions.length < 4) return false;
  if (q.correct_answer !== undefined && q.correct_answer !== null && q.correct_answer.trim().length === 0) {
    return false;
  }
  return true;
}

/**
 * Evaluates whether a learning Node satisfies the strict 5-Lesson Multi-Subject contract:
 *  - Lesson 1: मराठी व्याकरण (25 valid Marathi Qs)
 *  - Lesson 2: सामान्य ज्ञान व राज्यशास्त्र (25 valid GK Qs)
 *  - Lesson 3: अंकगणित (25 valid Maths Qs)
 *  - Lesson 4: बुद्धिमत्ता चाचणी (25 valid Reasoning Qs)
 *  - Lesson 5: संमिश्र महासराव (Boss) (25 valid Qs covering all 4 subjects)
 */
export function classifyNodeCompletion(
  node: Pick<DbNodeRecord, 'id' | 'title' | 'node_type'>,
  nodeLessons: DbLessonRecord[],
  questionsByLesson: Map<string, DbQuestionRecord[]>,
  qPerLesson: number = STRICT_QUESTIONS_PER_LESSON
): NodeCompletionSummary {
  const mixedQuotas = getMixedSlotSubjectQuotas(qPerLesson);
  const currentDbType = (node.node_type || '').trim().toLowerCase();

  if (isSpecialCurriculumNode(currentDbType)) {
    const totalQs = nodeLessons.reduce(
      (sum, l) => sum + (questionsByLesson.get(l.id) || []).length,
      0
    );
    return {
      nodeId: node.id,
      status: 'special',
      targetDbNodeType: currentDbType,
      needsStatusSync: false,
      totalQuestions: totalQs,
      validQuestions: totalQs,
      targetQuestions: totalQs,
      totalMissing: 0,
      presentSlotsCount: nodeLessons.length,
      fullSlotsCount: nodeLessons.length,
      hasSlotCollision: false,
      slots: [],
      bossSubjectCounts: { marathi: 0, gk: 0, maths: 0, reasoning: 0 },
      missingBossSubjects: [],
    };
  }

  const slotToLessons = new Map<LessonSlotSubject, DbLessonRecord[]>();
  for (const def of MULTI_SUBJECT_LESSON_SLOTS) {
    slotToLessons.set(def.slotType, []);
  }

  const nodeTitleLower = (node.title || '').trim().toLowerCase();
  const isLikelyMultiSubjectNode =
    nodeTitleLower.includes('संच') ||
    nodeTitleLower.includes('set') ||
    currentDbType === 'complete' ||
    currentDbType === 'incomplete' ||
    nodeLessons.length === 5;

  let hasSlotCollision = nodeLessons.length > MULTI_SUBJECT_LESSON_SLOTS.length;

  for (const l of [...nodeLessons].sort((a, b) => (a.order_index || 0) - (b.order_index || 0))) {
    const lQs = questionsByLesson.get(l.id) || [];
    const inferredSlot = inferLessonSlotFromTitleAndQuestions(
      l.order_index || 1,
      l.title || '',
      lQs,
      isLikelyMultiSubjectNode
    );
    const list = slotToLessons.get(inferredSlot) || [];
    list.push(l);
    if (list.length > 1) hasSlotCollision = true;
    slotToLessons.set(inferredSlot, list);
  }

  const slots: SlotStatusDetail[] = [];
  const bossSubjectCounts: Record<SubjectKey, number> = {
    marathi: 0,
    gk: 0,
    maths: 0,
    reasoning: 0,
  };

  let totalQuestions = 0;
  let validQuestions = 0;
  let presentSlotsCount = 0;
  let fullSlotsCount = 0;
  const seenNormalizedTexts = new Set<string>();
  let hasDuplicatesInsideNode = false;

  for (const def of MULTI_SUBJECT_LESSON_SLOTS) {
    const matchedLessons = slotToLessons.get(def.slotType) || [];
    const primaryLesson = matchedLessons[0] || null;
    const allSlotQs = matchedLessons.flatMap((l) => questionsByLesson.get(l.id) || []);

    let slotValidCount = 0;
    let matchingSubjectCount = 0;
    let foreignSubjectCount = 0;
    let invalidQuestionCount = 0;

    for (const q of allSlotQs) {
      totalQuestions += 1;
      const valid = isValidCurriculumQuestionRecord(q);
      if (!valid) {
        invalidQuestionCount += 1;
        continue;
      }
      const dedupKey = normalizeQuestionTextForDedup(q.content?.text || '');
      if (dedupKey.length > 0) {
        if (seenNormalizedTexts.has(dedupKey)) {
          hasDuplicatesInsideNode = true;
        }
        seenNormalizedTexts.add(dedupKey);
      }

      slotValidCount += 1;
      validQuestions += 1;
      const subj = normalizeSubject(q.content?.subject_tag || primaryLesson?.title, q.content?.text);
      if (def.slotType === 'mixed') {
        bossSubjectCounts[subj] += 1;
        matchingSubjectCount += 1;
      } else if (subj === def.slotType) {
        matchingSubjectCount += 1;
      } else {
        foreignSubjectCount += 1;
      }
    }

    if (matchedLessons.length > 0 && allSlotQs.length > 0) {
      presentSlotsCount += 1;
    }

    const slotBossBalanced =
      def.slotType !== 'mixed' ||
      SUBJECT_ORDER.every((s) =>
        mixedQuotas[s] > 0 ? bossSubjectCounts[s] >= 1 : true
      );

    const isSlotFull =
      matchedLessons.length === 1 &&
      allSlotQs.length === qPerLesson &&
      slotValidCount === qPerLesson &&
      foreignSubjectCount === 0 &&
      slotBossBalanced;

    if (isSlotFull) fullSlotsCount += 1;

    slots.push({
      orderIndex: def.orderIndex,
      slot: def.slotType,
      title: def.title,
      shortTag: def.shortTag,
      lessonId: primaryLesson?.id || null,
      count: allSlotQs.length,
      matchingSubjectCount,
      foreignSubjectCount,
      invalidQuestionCount,
      target: qPerLesson,
      missing: Math.max(0, qPerLesson - matchingSubjectCount),
      isFull: isSlotFull,
    });
  }

  const missingBossSubjects = SUBJECT_ORDER.filter(
    (s) => mixedQuotas[s] > 0 && bossSubjectCounts[s] < 1
  );

  const isComplete =
    !hasSlotCollision &&
    !hasDuplicatesInsideNode &&
    nodeLessons.length === STRICT_LESSONS_PER_NODE &&
    fullSlotsCount === STRICT_LESSONS_PER_NODE &&
    validQuestions === STRICT_LESSONS_PER_NODE * qPerLesson;

  const targetDbNodeType = isComplete ? 'complete' : 'incomplete';
  const targetQuestions = STRICT_LESSONS_PER_NODE * qPerLesson;
  const totalMissing = Math.max(0, targetQuestions - validQuestions);

  return {
    nodeId: node.id,
    status: isComplete ? 'complete' : 'incomplete',
    targetDbNodeType,
    needsStatusSync: currentDbType !== targetDbNodeType,
    totalQuestions,
    validQuestions,
    targetQuestions,
    totalMissing,
    presentSlotsCount,
    fullSlotsCount,
    hasSlotCollision,
    slots,
    bossSubjectCounts,
    missingBossSubjects,
  };
}

/**
 * Computes real-time Multi-Subject Complete vs Incomplete curriculum health without mutating anything.
 */
export function auditCurriculumHealth(
  snapshot: LiveCurriculumSnapshot,
  criteria?: {
    questionsPerLesson?: number;
    lessonsPerNode?: number;
    nodesPerUnit?: number;
  }
): CurriculumHealthAudit {
  const qTarget = criteria?.questionsPerLesson ?? STRICT_QUESTIONS_PER_LESSON;
  const lTarget = criteria?.lessonsPerNode ?? STRICT_LESSONS_PER_NODE;
  const nTarget = criteria?.nodesPerUnit ?? STRICT_NODES_PER_UNIT;
  const mixedQuotas = getMixedSlotSubjectQuotas(qTarget);

  const questionsByLesson = new Map<string, DbQuestionRecord[]>();
  let waitingPoolQuestions = 0;

  for (const q of snapshot.questions) {
    if (!q.lesson_id) {
      if (q.content?.waiting_pool || q.is_global_pool) {
        waitingPoolQuestions++;
      }
      continue;
    }
    const list = questionsByLesson.get(q.lesson_id) || [];
    list.push(q);
    questionsByLesson.set(q.lesson_id, list);
  }

  const unitMap = new Map(snapshot.units.map((u) => [u.id, u]));
  const nodeMap = new Map(snapshot.nodes.map((n) => [n.id, n]));

  const overNodeUnits: CurriculumHealthAudit['overNodeUnits'] = [];
  const overLessonNodes: CurriculumHealthAudit['overLessonNodes'] = [];
  const underfilledLessons: CurriculumHealthAudit['underfilledLessons'] = [];
  const overfilledLessons: CurriculumHealthAudit['overfilledLessons'] = [];
  const nodeAudits: Record<string, NodeCompletionSummary> = {};

  let emptyLessonsCount = 0;
  let totalAssignedQuestions = 0;
  let completeNodesCount = 0;
  let incompleteNodesCount = 0;
  let nodesNeedingStatusSync = 0;
  let misorderedNodesCount = 0;
  let mixedSubjectLegacyLessons = 0;
  let fragmentedSubjectNodes = 0;
  let packableCompleteNodesCount = 0;
  let emptyOverflowUnitsCount = 0;
  let lockedUnitsCount = 0;
  let lockedNodesCount = 0;

  const sortedUnits = [...snapshot.units].sort(
    (a, b) => (a.order_index || 0) - (b.order_index || 0)
  );
  const unitTierMap = new Map<string, CurriculumTier>();
  const tierIncompleteNodesMap = new Map<
    string,
    { node: DbNodeRecord; summary: NodeCompletionSummary; unit: DbUnitRecord }[]
  >();
  const tierUnitsMetaMap = new Map<
    string,
    { unit: DbUnitRecord; nodeCount: number }[]
  >();

  for (const u of sortedUnits) {
    const unitLocked = isRecordLocked(u.is_locked);
    if (unitLocked) lockedUnitsCount += 1;

    const unitNodes = snapshot.nodes
      .filter((n) => n.unit_id === u.id)
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
    if (!unitLocked && unitNodes.length > nTarget) {
      overNodeUnits.push({ unitId: u.id, title: u.title, nodeCount: unitNodes.length });
    }
    const unitQs: DbQuestionRecord[] = [];
    let seenUnlockedIncompleteInUnit = false;
    const unlockedIncompleteInUnit: { node: DbNodeRecord; summary: NodeCompletionSummary }[] = [];

    for (const n of unitNodes) {
      const explicitNodeLocked = isRecordLocked(n.is_locked);
      if (explicitNodeLocked) lockedNodesCount += 1;
      const nodeLocked = unitLocked || explicitNodeLocked;

      const nodeLessons = snapshot.lessons
        .filter((l) => l.node_id === n.id)
        .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
      if (!nodeLocked && nodeLessons.length > lTarget) {
        overLessonNodes.push({ nodeId: n.id, title: n.title, lessonCount: nodeLessons.length });
      }
      const nodeQs = nodeLessons.flatMap((l) => questionsByLesson.get(l.id) || []);
      unitQs.push(...nodeQs);

      const summary = classifyNodeCompletion(n, nodeLessons, questionsByLesson, qTarget);
      nodeAudits[n.id] = summary;

      if (summary.status === 'complete') {
        completeNodesCount += 1;
        if (!nodeLocked && seenUnlockedIncompleteInUnit) {
          misorderedNodesCount += 1;
        }
      } else if (summary.status === 'incomplete') {
        incompleteNodesCount += 1;
        if (!nodeLocked) {
          seenUnlockedIncompleteInUnit = true;
          unlockedIncompleteInUnit.push({ node: n, summary });
        }
      }

      if (!nodeLocked && summary.needsStatusSync) {
        nodesNeedingStatusSync += 1;
      }
      if (
        !nodeLocked &&
        summary.status !== 'complete' &&
        (summary.hasSlotCollision || summary.slots.some((s) => s.foreignSubjectCount > 0))
      ) {
        mixedSubjectLegacyLessons += 1;
      }
    }

    const inferredTier = inferUnitTier(u, unitQs);
    unitTierMap.set(u.id, inferredTier);
    const tierKey = inferredTier === 'custom' ? `custom:${u.id}` : inferredTier;

    if (!unitLocked) {
      const unitMetaArr = tierUnitsMetaMap.get(tierKey) || [];
      unitMetaArr.push({ unit: u, nodeCount: unitNodes.length });
      tierUnitsMetaMap.set(tierKey, unitMetaArr);

      const incArr = tierIncompleteNodesMap.get(tierKey) || [];
      for (const item of unlockedIncompleteInUnit) {
        incArr.push({ ...item, unit: u });
      }
      tierIncompleteNodesMap.set(tierKey, incArr);
    }
  }

  // Detect real consolidatable subject gaps or unpackable Complete nodes per Tier
  for (const [, metaUnits] of tierUnitsMetaMap.entries()) {
    for (let uIdx = 0; uIdx < metaUnits.length; uIdx++) {
      const curr = metaUnits[uIdx];
      const isOverflowUnit = curr.unit.title.includes('• भाग') || curr.unit.title.includes('(Part ');
      if (isOverflowUnit && curr.nodeCount === 0) {
        emptyOverflowUnitsCount += 1;
      } else if (uIdx > 0 && curr.nodeCount > 0) {
        const earlierHasSpace = metaUnits.slice(0, uIdx).some((prev) => prev.nodeCount < nTarget);
        if (earlierHasSpace) {
          fragmentedSubjectNodes += 1;
        }
      }
    }
  }

  for (const [, tierInc] of tierIncompleteNodesMap.entries()) {
    if (tierInc.length === 0) continue;

    // Count valid questions per subject across all Incomplete nodes in this Tier
    const tierSubjectPool: Record<SubjectKey, number> = {
      marathi: 0,
      gk: 0,
      maths: 0,
      reasoning: 0,
    };
    for (const { summary } of tierInc) {
      for (let slotIdx = 0; slotIdx < 4; slotIdx++) {
        const subj = SUBJECT_ORDER[slotIdx];
        tierSubjectPool[subj] += summary.slots[slotIdx]?.matchingSubjectCount || 0;
      }
      for (const subj of SUBJECT_ORDER) {
        tierSubjectPool[subj] += summary.bossSubjectCounts[subj] || 0;
      }
    }

    if (
      lTarget >= 5 &&
      SUBJECT_ORDER.every((s) => tierSubjectPool[s] >= qTarget + mixedQuotas[s])
    ) {
      packableCompleteNodesCount += 1;
      fragmentedSubjectNodes += 1;
    }

    // Check if an earlier Incomplete node has an underfilled slot (< qTarget) while a later
    // Incomplete node in the SAME Tier holds surplus questions in that same subject slot
    if (tierInc.length > 1) {
      let tierHasConsolidatableGap = false;
      for (let i = 0; i < tierInc.length - 1 && !tierHasConsolidatableGap; i++) {
        const earlier = tierInc[i].summary;
        for (let slotIdx = 0; slotIdx < 4; slotIdx++) {
          const earlierCount = earlier.slots[slotIdx]?.matchingSubjectCount || 0;
          if (earlierCount < qTarget) {
            const laterHasSameSubj = tierInc
              .slice(i + 1)
              .some((later) => (later.summary.slots[slotIdx]?.matchingSubjectCount || 0) > 0);
            if (laterHasSameSubj) {
              tierHasConsolidatableGap = true;
              break;
            }
          }
        }
      }
      if (tierHasConsolidatableGap) {
        fragmentedSubjectNodes += 1;
      }
    }
  }

  for (const lesson of snapshot.lessons) {
    const node = nodeMap.get(lesson.node_id);
    const unit = node ? unitMap.get(node.unit_id) : undefined;
    const isLockedScope = isRecordLocked(unit?.is_locked) || isRecordLocked(node?.is_locked);
    const lQs = questionsByLesson.get(lesson.id) || [];
    const count = lQs.length;
    totalAssignedQuestions += count;

    if (isLockedScope) {
      continue;
    }

    if (count === 0) {
      emptyLessonsCount++;
    } else if (count < qTarget) {
      const slot = inferLessonSlotFromTitleAndQuestions(
        lesson.order_index || 1,
        lesson.title || '',
        lQs,
        true
      );
      const tier = unit ? unitTierMap.get(unit.id) || 'beginner' : 'beginner';
      underfilledLessons.push({
        lessonId: lesson.id,
        nodeId: lesson.node_id,
        unitId: unit?.id || '',
        title: lesson.title,
        nodeTitle: node?.title || 'Unknown Node',
        unitTitle: unit?.title || 'Unknown Unit',
        count,
        missing: qTarget - count,
        subject: slot,
        tier,
      });
    } else if (count > qTarget) {
      overfilledLessons.push({
        lessonId: lesson.id,
        title: lesson.title,
        count,
        excess: count - qTarget,
      });
    }
  }

  const isHealthy =
    overNodeUnits.length === 0 &&
    overLessonNodes.length === 0 &&
    emptyLessonsCount === 0 &&
    overfilledLessons.length === 0 &&
    nodesNeedingStatusSync === 0 &&
    misorderedNodesCount === 0 &&
    mixedSubjectLegacyLessons === 0 &&
    emptyOverflowUnitsCount === 0 &&
    fragmentedSubjectNodes === 0;

  return {
    totalUnits: snapshot.units.length,
    totalNodes: snapshot.nodes.length,
    totalLessons: snapshot.lessons.length,
    totalAssignedQuestions,
    waitingPoolQuestions,
    completeNodesCount,
    incompleteNodesCount,
    nodesNeedingStatusSync,
    misorderedNodesCount,
    mixedSubjectLegacyLessons,
    packableCompleteNodesCount,
    emptyOverflowUnitsCount,
    overNodeUnits,
    overLessonNodes,
    underfilledLessons,
    emptyLessonsCount,
    overfilledLessons,
    fragmentedSubjectNodes,
    lockedUnitsCount,
    lockedNodesCount,
    nodeAudits,
    isHealthy,
  };
}

/**
 * Pure deterministic incremental Multi-Subject slot-fitting planner:
 *  1. Combines incoming questions + waiting-pool questions matching incoming Tier buckets.
 *  2. Groups by Tier (`beginner` | `standard` | `mastery` | `custom`), sorted Easy -> Hard per Subject.
 *  3. Fills & PROMOTES existing `incomplete` nodes FIRST (prioritizing nodes closest to 5x25 completion):
 *     - Dedicated slots 1..4 (Marathi, GK, Maths, Reasoning)
 *     - Slot 5 Mixed Boss (respecting 6/6/7/6 caps so all 4 subjects balance cleanly)
 *     - Automatically promotes any node reaching 5/5 full 25-Q slots -> `'complete'`
 *  4. Creates new Complete Nodes first (while all 4 subjects sustain 25 + Boss quota),
 *     then Incomplete Nodes for remaining uneven supplies (or holds small tails in Waiting Pool).
 *  5. Keeps `'complete'` nodes ordered before `'incomplete'` nodes inside every modified Unit.
 */
export function planIncrementalCurriculumFit(
  snapshot: LiveCurriculumSnapshot,
  incomingQuestions: IncomingCurriculumQuestion[],
  options?: {
    routingStrategy?: RoutingStrategy;
    manualUnitTitle?: string;
    questionsPerLesson?: number;
    lessonsPerNode?: number;
    nodesPerUnit?: number;
    holdIncompleteTail?: boolean;
    includeWaitingPool?: boolean;
  }
): IncrementalFitPlan {
  const qPerLesson = Math.max(1, options?.questionsPerLesson ?? STRICT_QUESTIONS_PER_LESSON);
  const lessonsPerNode = Math.max(1, options?.lessonsPerNode ?? STRICT_LESSONS_PER_NODE);
  const nodesPerUnit = Math.max(1, options?.nodesPerUnit ?? STRICT_NODES_PER_UNIT);
  const mixedQuotas = getMixedSlotSubjectQuotas(qPerLesson);
  const routingStrategy =
    options?.routingStrategy === 'weekly_test'
      ? 'smart_difficulty'
      : options?.routingStrategy ?? 'smart_difficulty';
  const holdIncompleteTail = Boolean(options?.holdIncompleteTail);
  const includeWaitingPool = options?.includeWaitingPool ?? true;

  const usedUnitDisplayIds = new Set(snapshot.units.map((u) => u.display_id));
  const usedNodeDisplayIds = new Set(snapshot.nodes.map((n) => n.display_id));
  const usedLessonDisplayIds = new Set(snapshot.lessons.map((l) => l.display_id));

  const questionsByLesson = new Map<string, DbQuestionRecord[]>();
  const waitingPoolRecords: DbQuestionRecord[] = [];

  for (const q of snapshot.questions) {
    if (!q.lesson_id) {
      if (includeWaitingPool && (q.content?.waiting_pool || q.is_global_pool)) {
        waitingPoolRecords.push(q);
      }
      continue;
    }
    const list = questionsByLesson.get(q.lesson_id) || [];
    list.push(q);
    questionsByLesson.set(q.lesson_id, list);
  }

  interface SimLesson {
    id: string;
    nodeId: string;
    title: string;
    displayId: string;
    orderIndex: number;
    slot: LessonSlotSubject;
    initialCount: number;
    currentCount: number;
    subjectCounts: Record<SubjectKey, number>;
    hasSlotCollision: boolean;
    isNew: boolean;
  }

  interface SimNode {
    id: string;
    unitId: string;
    title: string;
    displayId: string;
    nodeType: string;
    initialNodeType: string;
    orderIndex: number;
    initialOrderIndex: number;
    isSpecial: boolean;
    isLocked: boolean;
    initialComplete: boolean;
    lessons: SimLesson[];
    isNew: boolean;
    wasTouched: boolean;
  }

  interface SimUnit {
    id: string;
    title: string;
    displayId: string;
    themeColor: string;
    orderIndex: number;
    tier: CurriculumTier;
    isLocked: boolean;
    nodes: SimNode[];
    isNew: boolean;
  }

  const simUnits: SimUnit[] = [...snapshot.units]
    .sort((a, b) => (a.order_index || 0) - (b.order_index || 0))
    .map((u) => {
      const unitNodes = snapshot.nodes
        .filter((n) => n.unit_id === u.id)
        .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

      const unitAllQs: DbQuestionRecord[] = [];
      const builtNodes: SimNode[] = unitNodes.map((n) => {
        const nodeLessons = snapshot.lessons
          .filter((l) => l.node_id === n.id)
          .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
        const nodeQs = nodeLessons.flatMap((l) => questionsByLesson.get(l.id) || []);
        unitAllQs.push(...nodeQs);
        const completion = classifyNodeCompletion(n, nodeLessons, questionsByLesson, qPerLesson);
        const isSpecial = completion.status === 'special';

        const simLessons: SimLesson[] = nodeLessons.map((l) => {
          const lQs = questionsByLesson.get(l.id) || [];
          const subjCounts: Record<SubjectKey, number> = {
            marathi: 0,
            gk: 0,
            maths: 0,
            reasoning: 0,
          };
          for (const q of lQs) {
            const s = normalizeSubject(q.content?.subject_tag || l.title, q.content?.text);
            subjCounts[s] += 1;
          }
          const slot = inferLessonSlotFromTitleAndQuestions(
            l.order_index || 1,
            l.title || '',
            lQs,
            true
          );
          return {
            id: l.id,
            nodeId: n.id,
            title: l.title,
            displayId: l.display_id,
            orderIndex: l.order_index || 1,
            slot,
            initialCount: lQs.length,
            currentCount: lQs.length,
            subjectCounts: subjCounts,
            hasSlotCollision: completion.hasSlotCollision,
            isNew: false,
          };
        });

        return {
          id: n.id,
          unitId: u.id,
          title: n.title,
          displayId: n.display_id,
          nodeType: completion.status === 'special' ? (n.node_type || 'milestone') : completion.targetDbNodeType,
          initialNodeType: (n.node_type || '').trim(),
          orderIndex: n.order_index || 1,
          initialOrderIndex: n.order_index || 1,
          isSpecial,
          isLocked: isRecordLocked(u.is_locked) || isRecordLocked(n.is_locked),
          initialComplete: completion.status === 'complete',
          lessons: simLessons,
          isNew: false,
          wasTouched: false,
        };
      });

      return {
        id: u.id,
        title: u.title,
        displayId: u.display_id,
        themeColor: u.theme_color,
        orderIndex: u.order_index || 1,
        tier: inferUnitTier(u, unitAllQs),
        isLocked: isRecordLocked(u.is_locked),
        nodes: builtNodes,
        isNew: false,
      };
    });

  // Prepare incoming queue + matching waiting pool items
  type EnrichedQueueItem = IncomingCurriculumQuestion & {
    resolvedSubject: SubjectKey;
    resolvedDifficulty: DifficultyLevel;
    resolvedTier: CurriculumTier;
    targetUnitKey: string;
  };
  const combinedQueue: EnrichedQueueItem[] = [];

  for (const item of incomingQuestions) {
    const subj = normalizeSubject(item.subject, item.questionText);
    const diff = normalizeDifficulty(item.difficultyLevel, 3);
    const tier: CurriculumTier =
      routingStrategy === 'single_unit' ? 'custom' : resolveDifficultyTier(diff);
    const targetUnitKey =
      routingStrategy === 'single_unit'
        ? options?.manualUnitTitle?.trim() || item.unitTitle?.trim() || 'Custom Unit'
        : tier;

    combinedQueue.push({
      ...item,
      resolvedSubject: subj,
      resolvedDifficulty: diff,
      resolvedTier: tier,
      targetUnitKey,
    });
  }

  let reclaimedWaitingPool = 0;
  if (waitingPoolRecords.length > 0 && combinedQueue.length > 0) {
    const activeUnitKeys = new Set(combinedQueue.map((q) => q.targetUnitKey));
    for (const wq of waitingPoolRecords) {
      const subj = normalizeSubject(
        wq.content?.waiting_subject || wq.content?.subject_tag || '',
        wq.content?.text || ''
      );
      const diff = normalizeDifficulty(wq.content?.difficulty_level, 3);
      const tier: CurriculumTier =
        routingStrategy === 'single_unit' ? 'custom' : resolveDifficultyTier(diff);
      const targetUnitKey =
        routingStrategy === 'single_unit'
          ? options?.manualUnitTitle?.trim() || 'Custom Unit'
          : tier;

      if (activeUnitKeys.has(targetUnitKey)) {
        reclaimedWaitingPool += 1;
        combinedQueue.push({
          tempId: `waiting_${wq.id}`,
          existingQuestionId: wq.id,
          questionText: wq.content?.text || '',
          subject: subj,
          topic: wq.content?.topic || null,
          difficultyLevel: diff,
          resolvedSubject: subj,
          resolvedDifficulty: diff,
          resolvedTier: tier,
          targetUnitKey,
        });
      }
    }
  }

  // Group into Tier buckets (Beginner -> Standard -> Mastery -> Custom)
  const tierBucketMap = new Map<
    string,
    {
      targetUnitKey: string;
      tier: CurriculumTier;
      bySubject: Record<SubjectKey, EnrichedQueueItem[]>;
    }
  >();

  for (const item of combinedQueue) {
    if (!tierBucketMap.has(item.targetUnitKey)) {
      tierBucketMap.set(item.targetUnitKey, {
        targetUnitKey: item.targetUnitKey,
        tier: item.resolvedTier,
        bySubject: { marathi: [], gk: [], maths: [], reasoning: [] },
      });
    }
    tierBucketMap.get(item.targetUnitKey)!.bySubject[item.resolvedSubject].push(item);
  }

  const orderedTierBuckets = Array.from(tierBucketMap.values()).sort(
    (a, b) => getTierPriority(a.tier) - getTierPriority(b.tier)
  );

  const unitsToCreate: FitPlanUnitCreate[] = [];
  const nodesToCreate: FitPlanNodeCreate[] = [];
  const nodesToUpdate: FitPlanNodeUpdate[] = [];
  const lessonsToCreate: FitPlanLessonCreate[] = [];
  const lessonsToUpdate: FitPlanLessonUpdate[] = [];
  const assignments: FitPlanQuestionAssignment[] = [];
  const waitingPoolRows: IncrementalFitPlan['waitingPoolRows'] = [];
  const operations: FitPlanOperationSummary[] = [];
  const promotedNodeIds: string[] = [];
  const promotedNodeTitles: string[] = [];

  const originalOrderByExistingUnitId = new Map(simUnits.map((u) => [u.id, u.orderIndex]));
  const touchedUnitIds = new Set<string>();
  let seqCounter = 0;

  const doesUnitBelongToBucket = (u: SimUnit, bucketKey: string, tier: CurriculumTier): boolean => {
    if (tier === 'custom') {
      const normalizedKey = bucketKey.trim().toLowerCase();
      const uTitleLower = u.title.trim().toLowerCase();
      return (
        uTitleLower === normalizedKey ||
        uTitleLower.startsWith(`${normalizedKey} • भाग`)
      );
    }
    return u.tier === tier;
  };

  const evaluateSimNodeComplete = (node: SimNode): boolean => {
    if (node.isSpecial || node.lessons.length !== lessonsPerNode) return false;
    const slotCounts = new Map<LessonSlotSubject, SimLesson[]>();
    for (const l of node.lessons) {
      const list = slotCounts.get(l.slot) || [];
      list.push(l);
      slotCounts.set(l.slot, list);
    }
    for (let idx = 0; idx < 4; idx++) {
      const subj = SUBJECT_ORDER[idx];
      const matches = slotCounts.get(subj) || [];
      if (matches.length !== 1) return false;
      const lesson = matches[0];
      if (lesson.currentCount !== qPerLesson || lesson.subjectCounts[subj] !== qPerLesson) {
        return false;
      }
    }
    const mixedMatches = slotCounts.get('mixed') || [];
    if (mixedMatches.length !== 1) return false;
    const boss = mixedMatches[0];
    if (boss.currentCount !== qPerLesson) return false;
    return SUBJECT_ORDER.every((s) => (mixedQuotas[s] > 0 ? boss.subjectCounts[s] >= 1 : true));
  };

  const insertNewUnitForBucket = (bucketKey: string, tier: CurriculumTier): SimUnit => {
    const matchingExistingUnits = simUnits.filter((u) => doesUnitBelongToBucket(u, bucketKey, tier));
    const baseTitle = tier === 'custom' ? bucketKey.trim() : getTierBaseUnitTitle(tier);
    const usedUnitTitles = new Set(simUnits.map((u) => u.title.trim().toLowerCase()));

    let unitTitle = baseTitle;
    if (usedUnitTitles.has(unitTitle.toLowerCase()) || matchingExistingUnits.length > 0) {
      let part = matchingExistingUnits.length + 1;
      unitTitle = `${baseTitle} • भाग ${part}`;
      while (usedUnitTitles.has(unitTitle.toLowerCase())) {
        part += 1;
        unitTitle = `${baseTitle} • भाग ${part}`;
      }
    }

    let insertAtArrayIdx = simUnits.length;
    if (tier !== 'custom') {
      const tierPriority = getTierPriority(tier);
      let lastMatchingIdx = -1;
      for (let i = 0; i < simUnits.length; i++) {
        if (getTierPriority(simUnits[i].tier) <= tierPriority) {
          lastMatchingIdx = i;
        }
      }
      insertAtArrayIdx = lastMatchingIdx + 1;
    } else if (matchingExistingUnits.length > 0) {
      const lastMatch = matchingExistingUnits[matchingExistingUnits.length - 1];
      insertAtArrayIdx = simUnits.indexOf(lastMatch) + 1;
    }

    const prevOrder = insertAtArrayIdx > 0 ? simUnits[insertAtArrayIdx - 1].orderIndex : 0;
    const newOrderIndex = prevOrder + 1;
    for (let i = insertAtArrayIdx; i < simUnits.length; i++) {
      simUnits[i].orderIndex += 1;
    }

    const displayId = allocateUniqueUnitDisplayId(usedUnitDisplayIds, newOrderIndex);
    seqCounter += 1;
    const tempUnitId = `new_unit_${seqCounter}`;
    const newUnit: SimUnit = {
      id: tempUnitId,
      title: unitTitle,
      displayId,
      themeColor: tier === 'custom' ? '#4f46e5' : DIFFICULTY_RUBRIC[tier === 'beginner' ? 1 : tier === 'standard' ? 3 : 4].unitTitle.includes('Unit') ? '#58CC02' : '#4f46e5',
      orderIndex: newOrderIndex,
      tier,
      isLocked: false,
      nodes: [],
      isNew: true,
    };
    if (tier === 'standard') newUnit.themeColor = '#1CB0F6';
    else if (tier === 'mastery') newUnit.themeColor = '#CE82FF';
    else if (tier === 'beginner') newUnit.themeColor = '#58CC02';

    simUnits.splice(insertAtArrayIdx, 0, newUnit);
    touchedUnitIds.add(newUnit.id);
    unitsToCreate.push({
      tempUnitId,
      title: unitTitle,
      displayId,
      themeColor: newUnit.themeColor,
      orderIndex: newOrderIndex,
      tier,
    });
    operations.push({
      kind: 'new_unit',
      unitTitle,
      nodeTitle: baseTitle,
      subject: 'mixed',
      tier,
      beforeCount: 0,
      addedCount: 0,
      afterCount: 0,
      targetCapacity: nodesPerUnit,
    });

    return newUnit;
  };

  for (const bucket of orderedTierBuckets) {
    const sortedBySubject: Record<SubjectKey, EnrichedQueueItem[]> = {
      marathi: sortQuestionsEasyToHard(
        bucket.bySubject.marathi.map((q, idx) => ({
          ...q,
          difficultyLevel: q.resolvedDifficulty,
          questionNumber: idx + 1,
        }))
      ),
      gk: sortQuestionsEasyToHard(
        bucket.bySubject.gk.map((q, idx) => ({
          ...q,
          difficultyLevel: q.resolvedDifficulty,
          questionNumber: idx + 1,
        }))
      ),
      maths: sortQuestionsEasyToHard(
        bucket.bySubject.maths.map((q, idx) => ({
          ...q,
          difficultyLevel: q.resolvedDifficulty,
          questionNumber: idx + 1,
        }))
      ),
      reasoning: sortQuestionsEasyToHard(
        bucket.bySubject.reasoning.map((q, idx) => ({
          ...q,
          difficultyLevel: q.resolvedDifficulty,
          questionNumber: idx + 1,
        }))
      ),
    };
    const cursors: Record<SubjectKey, number> = { marathi: 0, gk: 0, maths: 0, reasoning: 0 };
    const remainingOf = (s: SubjectKey) => sortedBySubject[s].length - cursors[s];
    const hasRemaining = () => SUBJECT_ORDER.some((s) => remainingOf(s) > 0);

    const assignIntoLesson = (
      unit: SimUnit,
      node: SimNode,
      lesson: SimLesson,
      itemsToTake: EnrichedQueueItem[],
      slotSubject: LessonSlotSubject
    ) => {
      if (itemsToTake.length === 0) return;
      const before = lesson.currentCount;
      lesson.currentCount += itemsToTake.length;
      node.wasTouched = true;
      touchedUnitIds.add(unit.id);

      for (const q of itemsToTake) {
        lesson.subjectCounts[q.resolvedSubject] += 1;
        assignments.push({
          questionTempId: q.tempId,
          existingQuestionId: q.existingQuestionId,
          unitId: unit.id,
          unitTitle: unit.title,
          nodeId: node.id,
          nodeTitle: node.title,
          lessonId: lesson.id,
          lessonTitle: lesson.title,
          isTopUp: !lesson.isNew,
          isNewLesson: lesson.isNew,
          isNewNode: node.isNew,
          isNewUnit: unit.isNew,
          slotBefore: before,
          slotAfter: lesson.currentCount,
          subject: q.resolvedSubject,
          difficultyLevel: q.resolvedDifficulty,
          tier: bucket.tier,
        });
      }

      operations.push({
        kind: lesson.isNew ? 'new_lesson' : 'topup_lesson',
        unitTitle: unit.title,
        nodeTitle: node.title,
        lessonTitle: lesson.title,
        subject: slotSubject,
        tier: bucket.tier,
        beforeCount: before,
        addedCount: itemsToTake.length,
        afterCount: lesson.currentCount,
        targetCapacity: qPerLesson,
      });
    };

    const ensureLessonForSlot = (
      unit: SimUnit,
      node: SimNode,
      slotOrder: 1 | 2 | 3 | 4 | 5
    ): SimLesson | null => {
      const def = getLessonSlotDefinition(slotOrder);
      const existing = node.lessons.find((l) => l.slot === def.slotType);
      if (existing) return existing;
      if (node.lessons.length >= lessonsPerNode) return null;

      // Keep canonical slot ordering cleanly (avoid duplicate orderIndex inside this node)
      const usedOrders = new Set(node.lessons.map((l) => l.orderIndex));
      let chosenOrder = slotOrder;
      while (usedOrders.has(chosenOrder)) {
        chosenOrder += 1;
      }

      const displayId = allocateUniqueChildDisplayId(
        node.displayId,
        usedLessonDisplayIds,
        chosenOrder
      );
      seqCounter += 1;
      const tempLessonId = `new_lesson_${seqCounter}`;
      const createdLesson: SimLesson = {
        id: tempLessonId,
        nodeId: node.id,
        title: def.title,
        displayId,
        orderIndex: chosenOrder,
        slot: def.slotType,
        initialCount: 0,
        currentCount: 0,
        subjectCounts: { marathi: 0, gk: 0, maths: 0, reasoning: 0 },
        hasSlotCollision: false,
        isNew: true,
      };
      node.lessons.push(createdLesson);
      node.wasTouched = true;
      touchedUnitIds.add(unit.id);
      lessonsToCreate.push({
        tempLessonId,
        nodeId: node.id,
        isNewNode: node.isNew,
        unitId: unit.id,
        unitTitle: unit.title,
        nodeTitle: node.title,
        title: def.title,
        displayId,
        orderIndex: chosenOrder,
        subject: def.slotType,
        tier: bucket.tier,
      });
      return createdLesson;
    };

    // --- PHASE 1: Fill & Promote Existing Unlocked Incomplete Nodes FIRST (closest to 125/125 goes first!) ---
    const matchingUnits = simUnits.filter(
      (u) => !u.isLocked && doesUnitBelongToBucket(u, bucket.targetUnitKey, bucket.tier)
    );
    const incompleteCandidates: { unit: SimUnit; node: SimNode; totalQs: number }[] = [];
    for (const u of matchingUnits) {
      for (const n of u.nodes) {
        if (n.isLocked || n.isSpecial || n.initialComplete || evaluateSimNodeComplete(n)) continue;
        const totalQs = n.lessons.reduce((sum, l) => sum + l.currentCount, 0);
        incompleteCandidates.push({ unit: u, node: n, totalQs });
      }
    }
    // Descending by totalQs => node missing the fewest questions promotes fastest!
    incompleteCandidates.sort((a, b) => b.totalQs - a.totalQs);

    for (const { unit, node } of incompleteCandidates) {
      if (!hasRemaining()) break;

      // 1A: Fill Slots 1..4 per subject on this incomplete node
      for (let slotIdx = 0; slotIdx < Math.min(4, lessonsPerNode); slotIdx++) {
        const subj = SUBJECT_ORDER[slotIdx];
        if (remainingOf(subj) <= 0) continue;

        const existingLesson = node.lessons.find((l) => l.slot === subj);
        if (existingLesson) {
          if (existingLesson.currentCount < qPerLesson) {
            const room = qPerLesson - existingLesson.currentCount;
            const take = sortedBySubject[subj].slice(cursors[subj], cursors[subj] + room);
            cursors[subj] += take.length;
            assignIntoLesson(unit, node, existingLesson, take, subj);
          }
        } else if (node.lessons.length < lessonsPerNode) {
          if (holdIncompleteTail && remainingOf(subj) < qPerLesson) continue;
          const slotLesson = ensureLessonForSlot(unit, node, (slotIdx + 1) as 1 | 2 | 3 | 4);
          if (slotLesson) {
            const take = sortedBySubject[subj].slice(cursors[subj], cursors[subj] + qPerLesson);
            cursors[subj] += take.length;
            assignIntoLesson(unit, node, slotLesson, take, subj);
          }
        }
      }

      // 1B: Fill Slot 5 (Mixed Boss) on the SAME node cleanly within 6/6/7/6 quotas
      if (lessonsPerNode >= 5 && hasRemaining()) {
        const existingBoss = node.lessons.find((l) => l.slot === 'mixed');
        const currentCounts: Record<SubjectKey, number> = existingBoss
          ? { ...existingBoss.subjectCounts }
          : { marathi: 0, gk: 0, maths: 0, reasoning: 0 };
        const currentTotal = existingBoss ? existingBoss.currentCount : 0;

        if (currentTotal < qPerLesson) {
          const batchForBoss: EnrichedQueueItem[] = [];
          const simulatedSubjects = new Set<SubjectKey>(
            SUBJECT_ORDER.filter((s) => currentCounts[s] > 0)
          );
          let bossRoomLeft = qPerLesson - currentTotal;

          for (const subj of SUBJECT_ORDER) {
            if (bossRoomLeft <= 0 || remainingOf(subj) <= 0) continue;
            const quotaRoom = Math.max(0, mixedQuotas[subj] - currentCounts[subj]);
            const toTake = Math.min(quotaRoom, bossRoomLeft, remainingOf(subj));
            if (toTake > 0) {
              simulatedSubjects.add(subj);
              const slice = sortedBySubject[subj].slice(cursors[subj], cursors[subj] + toTake);
              cursors[subj] += slice.length;
              bossRoomLeft -= slice.length;
              batchForBoss.push(...slice);
            }
          }

          if (batchForBoss.length > 0) {
            const canCreateBoss =
              Boolean(existingBoss) ||
              (node.lessons.length < lessonsPerNode &&
                simulatedSubjects.size >= 2 &&
                (!holdIncompleteTail || currentTotal + batchForBoss.length >= qPerLesson));
            if (canCreateBoss) {
              const targetBoss =
                existingBoss || ensureLessonForSlot(unit, node, 5);
              if (targetBoss) {
                const orderedBossBatch = sortQuestionsEasyToHard(
                  batchForBoss.map((q, idx) => ({
                    ...q,
                    difficultyLevel: q.resolvedDifficulty,
                    questionNumber: idx + 1,
                  }))
                );
                assignIntoLesson(unit, node, targetBoss, orderedBossBatch, 'mixed');
              } else {
                // Roll back cursors if couldn't allocate slot
                for (const item of batchForBoss) {
                  cursors[item.resolvedSubject] -= 1;
                }
              }
            } else {
              // Roll back cursors so those questions wait cleanly or start a dedicated node
              for (const item of batchForBoss) {
                cursors[item.resolvedSubject] -= 1;
              }
            }
          }
        }
      }

      // Check immediate promotion status
      if (!node.initialComplete && evaluateSimNodeComplete(node)) {
        node.nodeType = 'complete';
      }
    }

    // --- PHASE 2: Create New Nodes (Complete Nodes FIRST while all 4 subjects suffice, else Incomplete) ---
    while (hasRemaining()) {
      const canFillAtLeastOneFull25Lesson = SUBJECT_ORDER.some((s) => remainingOf(s) >= qPerLesson);
      if (holdIncompleteTail && !canFillAtLeastOneFull25Lesson) {
        for (const subj of SUBJECT_ORDER) {
          const held = sortedBySubject[subj].slice(cursors[subj]);
          cursors[subj] = sortedBySubject[subj].length;
          for (const h of held) {
            waitingPoolRows.push({
              questionTempId: h.tempId,
              existingQuestionId: h.existingQuestionId,
              subject: subj,
              tier: bucket.tier,
              difficultyLevel: h.resolvedDifficulty,
            });
          }
          if (held.length > 0) {
            operations.push({
              kind: 'waiting_pool',
              unitTitle:
                bucket.tier === 'custom'
                  ? bucket.targetUnitKey
                  : getTierBaseUnitTitle(bucket.tier),
              nodeTitle: SUBJECT_CATALOG[subj].marathiLabel,
              subject: subj,
              tier: bucket.tier,
              beforeCount: 0,
              addedCount: held.length,
              afterCount: held.length,
              targetCapacity: qPerLesson,
            });
          }
        }
        break;
      }

      const willFormComplete =
        lessonsPerNode >= 5 &&
        SUBJECT_ORDER.every((s) => remainingOf(s) >= qPerLesson + mixedQuotas[s]);

      let targetUnit = simUnits.find(
        (u) =>
          !u.isLocked &&
          doesUnitBelongToBucket(u, bucket.targetUnitKey, bucket.tier) &&
          u.nodes.length < nodesPerUnit
      );
      if (!targetUnit) {
        targetUnit = insertNewUnitForBucket(bucket.targetUnitKey, bucket.tier);
      }

      const totalTierNodes = simUnits
        .filter((u) => doesUnitBelongToBucket(u, bucket.targetUnitKey, bucket.tier))
        .reduce((acc, u) => acc + u.nodes.filter((n) => !n.isSpecial).length, 0);
      const checkpointNum = totalTierNodes + 1;
      const nodeTitle = buildMultiSubjectNodeTitle(
        bucket.tier,
        checkpointNum,
        bucket.targetUnitKey
      );
      const nextNodeOrder =
        targetUnit.nodes.length > 0
          ? Math.max(...targetUnit.nodes.map((n) => n.orderIndex)) + 1
          : 1;
      const nodeDisplayId = allocateUniqueChildDisplayId(
        targetUnit.displayId,
        usedNodeDisplayIds,
        nextNodeOrder
      );
      seqCounter += 1;
      const tempNodeId = `new_node_${seqCounter}`;
      const newNode: SimNode = {
        id: tempNodeId,
        unitId: targetUnit.id,
        title: nodeTitle,
        displayId: nodeDisplayId,
        nodeType: willFormComplete ? 'complete' : 'incomplete',
        initialNodeType: willFormComplete ? 'complete' : 'incomplete',
        orderIndex: nextNodeOrder,
        initialOrderIndex: nextNodeOrder,
        isSpecial: false,
        isLocked: false,
        initialComplete: willFormComplete,
        lessons: [],
        isNew: true,
        wasTouched: true,
      };
      targetUnit.nodes.push(newNode);
      touchedUnitIds.add(targetUnit.id);

      const newNodeCreateEntry: FitPlanNodeCreate = {
        tempNodeId,
        unitId: targetUnit.id,
        isNewUnit: targetUnit.isNew,
        title: nodeTitle,
        displayId: nodeDisplayId,
        nodeType: newNode.nodeType,
        iconName: willFormComplete ? 'star' : 'clock',
        animationPreset: 'heartbeat',
        orderIndex: nextNodeOrder,
        subject: 'marathi',
        tier: bucket.tier,
      };
      nodesToCreate.push(newNodeCreateEntry);
      operations.push({
        kind: 'new_node',
        unitTitle: targetUnit.title,
        nodeTitle,
        subject: 'mixed',
        tier: bucket.tier,
        beforeCount: 0,
        addedCount: 0,
        afterCount: 0,
        targetCapacity: lessonsPerNode,
      });

      // Fill dedicated Slots 1..4 on this new node
      for (let slotIdx = 0; slotIdx < Math.min(4, lessonsPerNode); slotIdx++) {
        const subj = SUBJECT_ORDER[slotIdx];
        const rem = remainingOf(subj);
        if (rem <= 0) continue;
        if (holdIncompleteTail && rem < qPerLesson) continue;

        const take = sortedBySubject[subj].slice(cursors[subj], cursors[subj] + qPerLesson);
        cursors[subj] += take.length;
        const lesson = ensureLessonForSlot(targetUnit, newNode, (slotIdx + 1) as 1 | 2 | 3 | 4);
        if (lesson) {
          assignIntoLesson(targetUnit, newNode, lesson, take, subj);
        }
      }

      // Fill Slot 5 Mixed Boss on this new node if >= 2 subjects still have remaining Qs
      if (lessonsPerNode >= 5) {
        const remSubjs = SUBJECT_ORDER.filter((s) => remainingOf(s) > 0);
        if (remSubjs.length >= 2) {
          const bossPoolCheck = SUBJECT_ORDER.reduce(
            (sum, s) => sum + Math.min(mixedQuotas[s], remainingOf(s)),
            0
          );
          if (!holdIncompleteTail || bossPoolCheck >= qPerLesson) {
            const bossBatch: EnrichedQueueItem[] = [];
            for (const subj of SUBJECT_ORDER) {
              if (remainingOf(subj) <= 0) continue;
              const take = sortedBySubject[subj].slice(
                cursors[subj],
                cursors[subj] + mixedQuotas[subj]
              );
              cursors[subj] += take.length;
              bossBatch.push(...take);
            }
            if (bossBatch.length > 0) {
              const bossLesson = ensureLessonForSlot(targetUnit, newNode, 5);
              if (bossLesson) {
                const orderedBoss = sortQuestionsEasyToHard(
                  bossBatch.map((q, idx) => ({
                    ...q,
                    difficultyLevel: q.resolvedDifficulty,
                    questionNumber: idx + 1,
                  }))
                );
                assignIntoLesson(targetUnit, newNode, bossLesson, orderedBoss, 'mixed');
              }
            }
          }
        }
      }

      // Update exact completion classification
      const actuallyComplete = evaluateSimNodeComplete(newNode);
      newNode.nodeType = actuallyComplete ? 'complete' : 'incomplete';
      newNodeCreateEntry.nodeType = newNode.nodeType;
      newNodeCreateEntry.iconName = actuallyComplete ? 'star' : 'clock';

      // Safety guard: if nothing was taken inside this loop (e.g. holdIncompleteTail left <25 Qs), avoid infinite loop
      if (newNode.lessons.length === 0) {
        targetUnit.nodes.pop();
        nodesToCreate.pop();
        operations.pop();
        break;
      }
    }
  }

  // --- PHASE 3: Auto-Promote & Order Complete Nodes BEFORE Incomplete Nodes Inside Touched Unlocked Units ---
  for (const unit of simUnits) {
    if (unit.isLocked || !touchedUnitIds.has(unit.id)) continue;

    for (const node of unit.nodes) {
      if (node.isSpecial || node.isLocked) continue;
      const nowComplete = evaluateSimNodeComplete(node);
      const desiredType = nowComplete ? 'complete' : 'incomplete';
      node.nodeType = desiredType;

      if (!node.isNew && !node.initialComplete && nowComplete) {
        promotedNodeIds.push(node.id);
        promotedNodeTitles.push(node.title);
        operations.push({
          kind: 'promote_node',
          unitTitle: unit.title,
          nodeTitle: node.title,
          subject: 'mixed',
          tier: unit.tier,
          beforeCount: node.lessons.reduce((s, l) => s + l.initialCount, 0),
          addedCount:
            node.lessons.reduce((s, l) => s + l.currentCount, 0) -
            node.lessons.reduce((s, l) => s + l.initialCount, 0),
          afterCount: STRICT_LESSONS_PER_NODE * qPerLesson,
          targetCapacity: STRICT_LESSONS_PER_NODE * qPerLesson,
        });
      }
    }

    // Reorder unlocked nodes around any explicitly locked pinned positions:
    // Complete -> Incomplete -> Special Milestone/Reward
    const lockedSlotNumbers = new Set(
      unit.nodes.filter((n) => n.isLocked).map((n) => n.orderIndex)
    );
    const unlockedNodes = unit.nodes.filter((n) => !n.isLocked);
    const completeGroup = unlockedNodes.filter((n) => !n.isSpecial && n.nodeType === 'complete');
    const incompleteGroup = unlockedNodes.filter((n) => !n.isSpecial && n.nodeType !== 'complete');
    const specialGroup = unlockedNodes.filter((n) => n.isSpecial);
    const reordered = [...completeGroup, ...incompleteGroup, ...specialGroup];

    let nextOpenOrder = 1;
    for (const node of reordered) {
      while (lockedSlotNumbers.has(nextOpenOrder)) {
        nextOpenOrder += 1;
      }
      const targetOrder = nextOpenOrder;
      nextOpenOrder += 1;
      node.orderIndex = targetOrder;
      if (node.isNew) {
        const entry = nodesToCreate.find((c) => c.tempNodeId === node.id);
        if (entry) entry.orderIndex = targetOrder;
      } else if (
        node.initialNodeType !== node.nodeType ||
        node.initialOrderIndex !== targetOrder
      ) {
        nodesToUpdate.push({
          id: node.id,
          nodeType: node.nodeType,
          orderIndex: targetOrder,
        });
      }
    }
  }

  const unitsToShift = simUnits
    .filter((u) => !u.isNew && originalOrderByExistingUnitId.get(u.id) !== u.orderIndex)
    .map((u) => ({ id: u.id, newOrderIndex: u.orderIndex }));

  const toppedUpLessonIds = new Set(assignments.filter((a) => a.isTopUp).map((a) => a.lessonId));

  return {
    unitsToShift,
    unitsToCreate,
    nodesToCreate,
    nodesToUpdate,
    lessonsToCreate,
    lessonsToUpdate,
    assignments,
    promotedNodeIds,
    promotedNodeTitles,
    waitingPoolRows,
    operations,
    stats: {
      totalIncoming: incomingQuestions.length,
      reclaimedWaitingPool,
      assignedCount: assignments.length,
      waitingPoolCount: waitingPoolRows.length,
      toppedUpLessonsCount: toppedUpLessonIds.size,
      createdLessonsCount: lessonsToCreate.length,
      createdNodesCount: nodesToCreate.length,
      createdUnitsCount: unitsToCreate.length,
      promotedNodesCount: promotedNodeIds.length,
    },
  };
}

/**
 * Pure deterministic Audit & Auto-Pack planner for EXISTING live DB rows:
 *  - Groups existing questions inside each Tier zone (Unit 1 Beginner, Unit 2 Standard, Unit 3 Mastery)
 *    or inside a single selected Node (`scopeNodeId`).
 *  - Builds Complete 5-Lesson Multi-Subject Nodes FIRST (L1 Marathi, L2 GK, L3 Maths, L4 Reasoning, L5 Mixed Boss),
 *    tagged `node_type = 'complete'`.
 *  - Packs uneven remainder cleanly into trailing `incomplete` Nodes (`node_type = 'incomplete'`)
 *    preserving pure per-subject slots (`1..4`) and balanced Boss Mix (`5`).
 *  - Reuses existing Node/Lesson UUIDs in place and deletes empty dummy slots ONLY after moving all questions out.
 */
export function planDeterministicCurriculumRepair(
  snapshot: LiveCurriculumSnapshot,
  options?: {
    scopeNodeId?: string;
    questionsPerLesson?: number;
    lessonsPerNode?: number;
    nodesPerUnit?: number;
  }
): RepairCurriculumPlan {
  const qPerLesson = Math.max(1, options?.questionsPerLesson ?? STRICT_QUESTIONS_PER_LESSON);
  const lessonsPerNode = Math.max(1, options?.lessonsPerNode ?? STRICT_LESSONS_PER_NODE);
  const nodesPerUnit = Math.max(1, options?.nodesPerUnit ?? STRICT_NODES_PER_UNIT);
  const mixedQuotas = getMixedSlotSubjectQuotas(qPerLesson);

  const usedUnitDisplayIds = new Set(snapshot.units.map((u) => u.display_id));
  const usedNodeDisplayIds = new Set(snapshot.nodes.map((n) => n.display_id));
  const usedLessonDisplayIds = new Set(snapshot.lessons.map((l) => l.display_id));

  const unitsToCreate: FitPlanUnitCreate[] = [];
  const unitIdsToDelete: string[] = [];
  const nodesToCreate: FitPlanNodeCreate[] = [];
  const nodesToUpdate: RepairCurriculumPlan['nodesToUpdate'] = [];
  const lessonsToCreate: FitPlanLessonCreate[] = [];
  const lessonsToUpdate: RepairCurriculumPlan['lessonsToUpdate'] = [];
  const lessonIdsToDelete: string[] = [];
  const nodeIdsToDelete: string[] = [];
  const questionMoves: RepairMoveQuestion[] = [];
  const unitsToShift: { id: string; newOrderIndex: number }[] = [];

  let seqCounter = 0;
  let full25LessonsAfter = 0;
  let partialLessonsAfter = 0;
  let totalQuestionsRepacked = 0;
  let completeNodesAfter = 0;
  let incompleteNodesAfter = 0;
  let promotedNodesCount = 0;
  let preservedLockedOrCompleteNodesCount = 0;
  let blockedByLock = false;

  const questionsByLesson = new Map<string, DbQuestionRecord[]>();
  for (const q of snapshot.questions) {
    if (!q.lesson_id) continue;
    const arr = questionsByLesson.get(q.lesson_id) || [];
    arr.push(q);
    questionsByLesson.set(q.lesson_id, arr);
  }

  interface BuiltLessonSpec {
    slotDef: (typeof MULTI_SUBJECT_LESSON_SLOTS)[number];
    questions: DbQuestionRecord[];
  }
  interface BuiltNodeSpec {
    nodeType: 'complete' | 'incomplete';
    lessons: BuiltLessonSpec[];
  }

  const buildMultiSubjectNodeSequence = (
    rawQuestions: DbQuestionRecord[],
    singleNodeMode: boolean
  ): BuiltNodeSpec[] => {
    const bySubj: Record<SubjectKey, DbQuestionRecord[]> = {
      marathi: [],
      gk: [],
      maths: [],
      reasoning: [],
    };
    for (const q of rawQuestions) {
      const s = normalizeSubject(q.content?.subject_tag || '', q.content?.text);
      bySubj[s].push(q);
    }
    const sortedBySubj: Record<SubjectKey, DbQuestionRecord[]> = {
      marathi: sortQuestionsEasyToHard(
        bySubj.marathi.map((q, idx) => ({
          ...q,
          difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
          questionNumber: idx + 1,
        }))
      ),
      gk: sortQuestionsEasyToHard(
        bySubj.gk.map((q, idx) => ({
          ...q,
          difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
          questionNumber: idx + 1,
        }))
      ),
      maths: sortQuestionsEasyToHard(
        bySubj.maths.map((q, idx) => ({
          ...q,
          difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
          questionNumber: idx + 1,
        }))
      ),
      reasoning: sortQuestionsEasyToHard(
        bySubj.reasoning.map((q, idx) => ({
          ...q,
          difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
          questionNumber: idx + 1,
        }))
      ),
    };

    const cursors: Record<SubjectKey, number> = { marathi: 0, gk: 0, maths: 0, reasoning: 0 };
    const remOf = (s: SubjectKey) => sortedBySubj[s].length - cursors[s];
    const hasRemaining = () => SUBJECT_ORDER.some((s) => remOf(s) > 0);
    const canMakeComplete = () =>
      lessonsPerNode >= 5 &&
      SUBJECT_ORDER.every((s) => remOf(s) >= qPerLesson + mixedQuotas[s]);

    const result: BuiltNodeSpec[] = [];

    // 1. Complete Nodes FIRST
    while (canMakeComplete()) {
      const nodeLessons: BuiltLessonSpec[] = [];
      for (let i = 0; i < 4; i++) {
        const s = SUBJECT_ORDER[i];
        const take = sortedBySubj[s].slice(cursors[s], cursors[s] + qPerLesson);
        cursors[s] += take.length;
        nodeLessons.push({ slotDef: getLessonSlotDefinition(i + 1), questions: take });
      }
      const bossRaw: DbQuestionRecord[] = [];
      for (const s of SUBJECT_ORDER) {
        const take = sortedBySubj[s].slice(cursors[s], cursors[s] + mixedQuotas[s]);
        cursors[s] += take.length;
        bossRaw.push(...take);
      }
      const bossSorted = sortQuestionsEasyToHard(
        bossRaw.map((q, idx) => ({
          ...q,
          difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
          questionNumber: idx + 1,
        }))
      );
      nodeLessons.push({ slotDef: getLessonSlotDefinition(5), questions: bossSorted });
      result.push({ nodeType: 'complete', lessons: nodeLessons });
    }

    // 2. Incomplete Nodes SECOND (cleanly pack remaining Qs into L1..L4 and Boss Mix if >=2 subjects remain)
    while (hasRemaining()) {
      const nodeLessons: BuiltLessonSpec[] = [];
      for (let i = 0; i < Math.min(4, lessonsPerNode); i++) {
        const s = SUBJECT_ORDER[i];
        if (remOf(s) <= 0) continue;
        const take = sortedBySubj[s].slice(cursors[s], cursors[s] + qPerLesson);
        cursors[s] += take.length;
        nodeLessons.push({ slotDef: getLessonSlotDefinition(i + 1), questions: take });
      }

      if (lessonsPerNode >= 5) {
        const remSubjs = SUBJECT_ORDER.filter((s) => remOf(s) > 0);
        // Only fill Mixed Boss when >= 2 subjects remain so Boss stays a true 4-subject / multi-subject mix
        if (remSubjs.length >= 2) {
          const bossRaw: DbQuestionRecord[] = [];
          for (const s of SUBJECT_ORDER) {
            if (remOf(s) <= 0) continue;
            const take = sortedBySubj[s].slice(cursors[s], cursors[s] + mixedQuotas[s]);
            cursors[s] += take.length;
            bossRaw.push(...take);
          }
          if (bossRaw.length > 0) {
            const bossSorted = sortQuestionsEasyToHard(
              bossRaw.map((q, idx) => ({
                ...q,
                difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
                questionNumber: idx + 1,
              }))
            );
            nodeLessons.push({ slotDef: getLessonSlotDefinition(5), questions: bossSorted });
          }
        }
      }

      const isComplete =
        nodeLessons.length === 5 &&
        nodeLessons.every((l) => l.questions.length === qPerLesson) &&
        SUBJECT_ORDER.every((s) =>
          (nodeLessons[4]?.questions || []).some(
            (q) => normalizeSubject(q.content?.subject_tag || '', q.content?.text) === s
          )
        );
      result.push({ nodeType: isComplete ? 'complete' : 'incomplete', lessons: nodeLessons });
    }

    return result;
  };

  interface TargetRepairUnit {
    id: string;
    title: string;
    displayId: string;
    orderIndex: number;
    tier: CurriculumTier;
    specialNodesCount: number;
    assignedLearningCount: number;
    preservedUnlockedComplete?: DbNodeRecord[];
    lockedNodes?: DbNodeRecord[];
    unlockedSpecialNodes?: DbNodeRecord[];
    newlyPlacedNodes?: {
      id: string;
      isNew: boolean;
      nodeType: 'complete' | 'incomplete';
      title: string;
      orderIndex: number;
    }[];
  }

  const applyBuiltNodesIntoUnits = (
    builtSpecs: BuiltNodeSpec[],
    reusableNodesPool: {
      node: DbNodeRecord;
      existingLessons: DbLessonRecord[];
    }[],
    targetUnits: TargetRepairUnit[],
    tier: CurriculumTier,
    baseUnitTitle: string,
    createOverflowUnit: () => TargetRepairUnit,
    scopePlacement?: {
      primaryTitle: string;
      primaryOrderIndex: number;
      nextOverflowCheckpointStart: number;
    },
    preservedTitlesSet?: Set<string>
  ) => {
    let poolIdx = 0;
    let nextCheckpointCandidate = 1;
    const allocatedTitles = new Set<string>(preservedTitlesSet || []);

    const allocateNextCheckpointTitle = (): string => {
      while (true) {
        const candidate = buildMultiSubjectNodeTitle(tier, nextCheckpointCandidate, baseUnitTitle);
        nextCheckpointCandidate += 1;
        const key = candidate.trim().toLowerCase();
        if (!allocatedTitles.has(key)) {
          allocatedTitles.add(key);
          return candidate;
        }
      }
    };

    for (let specIdx = 0; specIdx < builtSpecs.length; specIdx++) {
      const spec = builtSpecs[specIdx];
      if (spec.nodeType === 'complete') completeNodesAfter += 1;
      else incompleteNodesAfter += 1;

      const nodeTitle =
        scopePlacement
          ? specIdx === 0
            ? scopePlacement.primaryTitle
            : buildMultiSubjectNodeTitle(
                tier,
                scopePlacement.nextOverflowCheckpointStart + specIdx - 1,
                baseUnitTitle
              )
          : allocateNextCheckpointTitle();
      let destUnit = targetUnits.find(
        (u) => u.assignedLearningCount + u.specialNodesCount < nodesPerUnit
      );
      if (!destUnit) {
        destUnit = createOverflowUnit();
        targetUnits.push(destUnit);
      }
      destUnit.assignedLearningCount += 1;
      const desiredOrderInUnit =
        scopePlacement && specIdx === 0
          ? scopePlacement.primaryOrderIndex
          : destUnit.assignedLearningCount;

      let targetNodeId: string;
      let targetNodeDisplayId: string;
      let existingLessonsForNode: DbLessonRecord[] = [];
      let isNewNode = false;

      if (poolIdx < reusableNodesPool.length) {
        const reused = reusableNodesPool[poolIdx++];
        targetNodeId = reused.node.id;
        targetNodeDisplayId = reused.node.display_id;
        existingLessonsForNode = [...reused.existingLessons].sort(
          (a, b) => (a.order_index || 0) - (b.order_index || 0)
        );
        const oldType = (reused.node.node_type || '').trim().toLowerCase();
        if (oldType !== 'complete' && spec.nodeType === 'complete') {
          promotedNodesCount += 1;
        }
        if (
          reused.node.unit_id !== destUnit.id ||
          reused.node.title !== nodeTitle ||
          oldType !== spec.nodeType ||
          reused.node.order_index !== desiredOrderInUnit
        ) {
          nodesToUpdate.push({
            id: reused.node.id,
            unitId: destUnit.id,
            title: nodeTitle,
            nodeType: spec.nodeType,
            orderIndex: desiredOrderInUnit,
          });
        }
      } else {
        seqCounter += 1;
        targetNodeId = `repair_node_${seqCounter}`;
        targetNodeDisplayId = allocateUniqueChildDisplayId(
          destUnit.displayId,
          usedNodeDisplayIds,
          desiredOrderInUnit
        );
        isNewNode = true;
        nodesToCreate.push({
          tempNodeId: targetNodeId,
          unitId: destUnit.id,
          isNewUnit: destUnit.id.startsWith('repair_unit_'),
          title: nodeTitle,
          displayId: targetNodeDisplayId,
          nodeType: spec.nodeType,
          iconName: spec.nodeType === 'complete' ? 'star' : 'clock',
          animationPreset: 'heartbeat',
          orderIndex: desiredOrderInUnit,
          subject: 'marathi',
          tier: destUnit.tier,
        });
      }

      if (!destUnit.newlyPlacedNodes) destUnit.newlyPlacedNodes = [];
      destUnit.newlyPlacedNodes.push({
        id: targetNodeId,
        isNew: isNewNode,
        nodeType: spec.nodeType,
        title: nodeTitle,
        orderIndex: desiredOrderInUnit,
      });

      // Match spec lessons to existing lessons by matching slot order_index first to minimize churn
      const usedExistingLessonIds = new Set<string>();
      const spareExistingLessons = () =>
        existingLessonsForNode.filter((l) => !usedExistingLessonIds.has(l.id));

      for (const lSpec of spec.lessons) {
        totalQuestionsRepacked += lSpec.questions.length;
        if (lSpec.questions.length >= qPerLesson) full25LessonsAfter += 1;
        else partialLessonsAfter += 1;

        const desiredOrder = lSpec.slotDef.orderIndex;
        const desiredTitle = lSpec.slotDef.title;

        // Try exact order_index match or first spare unused lesson on this node
        const exactMatch = existingLessonsForNode.find(
          (l) => !usedExistingLessonIds.has(l.id) && l.order_index === desiredOrder
        );
        const pickedExisting = exactMatch || spareExistingLessons()[0];

        let targetLessonId: string;
        if (pickedExisting) {
          usedExistingLessonIds.add(pickedExisting.id);
          targetLessonId = pickedExisting.id;
          if (
            pickedExisting.title !== desiredTitle ||
            pickedExisting.order_index !== desiredOrder ||
            pickedExisting.node_id !== targetNodeId
          ) {
            lessonsToUpdate.push({
              id: pickedExisting.id,
              title: desiredTitle,
              orderIndex: desiredOrder,
              nodeId: targetNodeId,
            });
          }
        } else {
          seqCounter += 1;
          targetLessonId = `repair_lesson_${seqCounter}`;
          const lessonDisplayId = allocateUniqueChildDisplayId(
            targetNodeDisplayId,
            usedLessonDisplayIds,
            desiredOrder
          );
          lessonsToCreate.push({
            tempLessonId: targetLessonId,
            nodeId: targetNodeId,
            isNewNode,
            unitId: destUnit.id,
            unitTitle: destUnit.title,
            nodeTitle,
            title: desiredTitle,
            displayId: lessonDisplayId,
            orderIndex: desiredOrder,
            subject: lSpec.slotDef.slotType,
            tier: destUnit.tier,
          });
        }

        for (const q of lSpec.questions) {
          if (q.lesson_id !== targetLessonId) {
            questionMoves.push({
              questionId: q.id,
              fromLessonId: q.lesson_id,
              toLessonId: targetLessonId,
            });
          }
        }
      }

      // Mark unused existing lessons on this reused node for cleanup AFTER questionMoves complete
      for (const spare of spareExistingLessons()) {
        lessonIdsToDelete.push(spare.id);
      }
    }

    // Any completely unused leftover existing nodes in the pool get cleaned up cleanly after moves
    while (poolIdx < reusableNodesPool.length) {
      const leftover = reusableNodesPool[poolIdx++];
      for (const l of leftover.existingLessons) {
        lessonIdsToDelete.push(l.id);
      }
      nodeIdsToDelete.push(leftover.node.id);
    }
  };

  if (options?.scopeNodeId) {
    const targetNode = snapshot.nodes.find((n) => n.id === options.scopeNodeId);
    if (targetNode) {
      const parentUnit = snapshot.units.find((u) => u.id === targetNode.unit_id);
      if (isRecordLocked(targetNode.is_locked) || isRecordLocked(parentUnit?.is_locked)) {
        blockedByLock = true;
      } else {
      const nodeLessons = snapshot.lessons
        .filter((l) => l.node_id === targetNode.id)
        .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
      const rawQs = nodeLessons.flatMap((l) => questionsByLesson.get(l.id) || []);
      const unitTier = parentUnit ? inferUnitTier(parentUnit, rawQs) : 'custom';

      if (rawQs.length === 0) {
        for (const l of nodeLessons) lessonIdsToDelete.push(l.id);
        nodesToUpdate.push({
          id: targetNode.id,
          unitId: targetNode.unit_id,
          title: targetNode.title,
          nodeType: 'incomplete',
          orderIndex: targetNode.order_index || 1,
        });
      } else {
        const specs = buildMultiSubjectNodeSequence(rawQs, true);
        const siblingNodesInUnit = parentUnit
          ? snapshot.nodes
              .filter((n) => n.unit_id === parentUnit.id)
              .sort((a, b) => (a.order_index || 0) - (b.order_index || 0))
          : [];
        const siblingSpecialCount = siblingNodesInUnit.filter((n) =>
          isSpecialCurriculumNode(n.node_type)
        ).length;
        const siblingLearningNodes = siblingNodesInUnit.filter(
          (n) => n.id !== targetNode.id && !isSpecialCurriculumNode(n.node_type)
        );
        const tierAllLearningNodesCount = snapshot.nodes.filter((n) => {
          if (isSpecialCurriculumNode(n.node_type)) return false;
          const nUnit = snapshot.units.find((u) => u.id === n.unit_id);
          if (!nUnit) return false;
          if (unitTier === 'custom') return nUnit.id === parentUnit?.id;
          return inferUnitTier(nUnit, []) === unitTier;
        }).length;

        const targetIdxInUnit = siblingLearningNodes.filter(
          (n) => (n.order_index || 0) < (targetNode.order_index || 0)
        ).length + 1;
        const preserveTitle =
          targetNode.title.includes('संच') || targetNode.title.toLowerCase().includes('set')
            ? targetNode.title
            : buildMultiSubjectNodeTitle(unitTier, targetIdxInUnit, parentUnit?.title || 'सराव');

        const unitRef: TargetRepairUnit = {
          id: parentUnit?.id || targetNode.unit_id,
          title: parentUnit?.title || 'Unit',
          displayId: parentUnit?.display_id || '01',
          orderIndex: parentUnit?.order_index || 1,
          tier: unitTier,
          specialNodesCount: siblingSpecialCount,
          assignedLearningCount: siblingLearningNodes.length,
        };
        const usedUnitTitles = new Set(snapshot.units.map((u) => u.title.toLowerCase()));
        applyBuiltNodesIntoUnits(
          specs,
          [{ node: targetNode, existingLessons: nodeLessons }],
          [unitRef],
          unitTier,
          parentUnit?.title || 'सराव',
          () => {
            seqCounter += 1;
            const uOrder = Math.max(0, ...snapshot.units.map((u) => u.order_index || 0)) + seqCounter;
            const uDid = allocateUniqueUnitDisplayId(usedUnitDisplayIds, uOrder);
            const uId = `repair_unit_${seqCounter}`;
            let uTitle = `${unitRef.title} • भाग ${seqCounter + 1}`;
            while (usedUnitTitles.has(uTitle.toLowerCase())) {
              seqCounter += 1;
              uTitle = `${unitRef.title} • भाग ${seqCounter + 1}`;
            }
            usedUnitTitles.add(uTitle.toLowerCase());
            unitsToCreate.push({
              tempUnitId: uId,
              title: uTitle,
              displayId: uDid,
              themeColor: parentUnit?.theme_color || '#4f46e5',
              orderIndex: uOrder,
              tier: unitTier,
            });
            return {
              id: uId,
              title: uTitle,
              displayId: uDid,
              orderIndex: uOrder,
              tier: unitTier,
              specialNodesCount: 0,
              assignedLearningCount: 0,
            };
          },
          {
            primaryTitle: preserveTitle,
            primaryOrderIndex: targetNode.order_index || 1,
            nextOverflowCheckpointStart: tierAllLearningNodesCount + 1,
          }
        );

        // Keep Complete nodes ordered before Incomplete nodes (and overflow nodes before Specials) in parentUnit, preserving locked pinned positions
        if (parentUnit) {
          const updatedTarget = nodesToUpdate.find((u) => u.id === targetNode.id);
          const targetFinalType = updatedTarget?.nodeType || specs[0]?.nodeType || 'incomplete';
          const createdInParent = nodesToCreate.filter(
            (c) => !c.isNewUnit && c.unitId === parentUnit.id
          );
          const lockedSlots = new Set(
            siblingNodesInUnit
              .filter((n) => isRecordLocked(n.is_locked))
              .map((n) => n.order_index)
          );
          const unlockedItems = [
            ...siblingNodesInUnit
              .filter((n) => n.unit_id === parentUnit.id && !isRecordLocked(n.is_locked))
              .map((n) => {
                const type =
                  n.id === targetNode.id
                    ? targetFinalType
                    : (n.node_type || '').trim().toLowerCase();
                return {
                  id: n.id,
                  unitId: n.unit_id,
                  title: n.title,
                  type,
                  isSpec: isSpecialCurriculumNode(type),
                  isNew: false,
                  currentOrder: n.order_index,
                };
              }),
            ...createdInParent.map((c) => ({
              id: c.tempNodeId,
              unitId: c.unitId,
              title: c.title,
              type: c.nodeType,
              isSpec: isSpecialCurriculumNode(c.nodeType),
              isNew: true,
              currentOrder: c.orderIndex,
            })),
          ];
          const compList = unlockedItems.filter((x) => !x.isSpec && x.type === 'complete');
          const incList = unlockedItems.filter((x) => !x.isSpec && x.type !== 'complete');
          const specList = unlockedItems.filter((x) => x.isSpec);
          const finalOrder = [...compList, ...incList, ...specList];
          let openSlot = 1;
          for (const entry of finalOrder) {
            while (lockedSlots.has(openSlot)) {
              openSlot += 1;
            }
            const desiredOrder = openSlot;
            openSlot += 1;
            if (entry.isNew) {
              const createdPatch = nodesToCreate.find((c) => c.tempNodeId === entry.id);
              if (createdPatch) createdPatch.orderIndex = desiredOrder;
              continue;
            }
            const existingPatch = nodesToUpdate.find((p) => p.id === entry.id);
            if (existingPatch) {
              existingPatch.orderIndex = desiredOrder;
            } else if (entry.currentOrder !== desiredOrder) {
              nodesToUpdate.push({
                id: entry.id,
                unitId: entry.unitId,
                title: entry.title,
                nodeType: entry.type || 'incomplete',
                orderIndex: desiredOrder,
              });
            }
          }
        }
      }
      }
    }
  } else {
    // --- Full Curriculum Audit & Multi-Subject Repack (per Tier Zone) ---
    // Complete Nodes (5/5 x 25 Qs), Locked Nodes, and Locked Units stay 100% protected & untouched!
    const simUnits = [...snapshot.units]
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0))
      .map((u) => {
        const unitNodes = snapshot.nodes
          .filter((n) => n.unit_id === u.id)
          .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
        const unitQs = unitNodes.flatMap((n) =>
          snapshot.lessons
            .filter((l) => l.node_id === n.id)
            .flatMap((l) => questionsByLesson.get(l.id) || [])
        );
        return {
          raw: u,
          id: u.id,
          title: u.title,
          displayId: u.display_id,
          themeColor: u.theme_color,
          orderIndex: u.order_index || 1,
          originalOrderIndex: u.order_index || 1,
          tier: inferUnitTier(u, unitQs),
          isLocked: isRecordLocked(u.is_locked),
          isNew: false,
        };
      });

    const usedUnitTitles = new Set(simUnits.map((u) => u.title.toLowerCase()));
    const tierBuckets = new Map<string, typeof simUnits>();
    for (const u of simUnits) {
      const tierKey = u.tier === 'custom' ? `custom:${u.id}` : u.tier;
      const arr = tierBuckets.get(tierKey) || [];
      arr.push(u);
      tierBuckets.set(tierKey, arr);
    }

    for (const [, groupUnits] of tierBuckets.entries()) {
      const tier = groupUnits[0].tier;
      const baseTitle = tier === 'custom' ? groupUnits[0].title : getTierBaseUnitTitle(tier);

      const reusablePool: { node: DbNodeRecord; existingLessons: DbLessonRecord[] }[] = [];
      const tierAllQuestions: DbQuestionRecord[] = [];
      const preservedTitlesSet = new Set<string>();
      const unlockedTargetUnits: TargetRepairUnit[] = [];

      for (const u of groupUnits) {
        const unitNodes = snapshot.nodes
          .filter((n) => n.unit_id === u.id)
          .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

        const preservedUnlockedComplete: DbNodeRecord[] = [];
        const lockedNodesInUnit: DbNodeRecord[] = [];
        const unlockedSpecialNodes: DbNodeRecord[] = [];
        let lockedSpecialCount = 0;

        for (const n of unitNodes) {
          const nLessons = snapshot.lessons
            .filter((l) => l.node_id === n.id)
            .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
          const summary = classifyNodeCompletion(n, nLessons, questionsByLesson, qPerLesson);
          const isSpecial = summary.status === 'special';
          const isExplicitLocked = u.isLocked || isRecordLocked(n.is_locked);
          const isPreserved = isExplicitLocked || (!isSpecial && summary.status === 'complete');

          if (isPreserved) {
            preservedLockedOrCompleteNodesCount += 1;
            preservedTitlesSet.add((n.title || '').trim().toLowerCase());
            if (!isSpecial) {
              if (summary.status === 'complete') completeNodesAfter += 1;
              else incompleteNodesAfter += 1;
              for (const l of nLessons) {
                const lCnt = (questionsByLesson.get(l.id) || []).length;
                if (lCnt >= qPerLesson) full25LessonsAfter += 1;
                else if (lCnt > 0) partialLessonsAfter += 1;
              }
            }
            if (isExplicitLocked) {
              if (isSpecial) lockedSpecialCount += 1;
              lockedNodesInUnit.push(n);
            } else {
              preservedUnlockedComplete.push(n);
            }
            continue;
          }

          if (isSpecial) {
            unlockedSpecialNodes.push(n);
            continue;
          }

          const nQs = nLessons.flatMap((l) => questionsByLesson.get(l.id) || []);
          tierAllQuestions.push(...nQs);
          reusablePool.push({ node: n, existingLessons: nLessons });
        }

        if (!u.isLocked) {
          unlockedTargetUnits.push({
            id: u.id,
            title: u.title,
            displayId: u.displayId,
            orderIndex: u.orderIndex,
            tier: u.tier,
            specialNodesCount: unlockedSpecialNodes.length + lockedSpecialCount,
            assignedLearningCount:
              preservedUnlockedComplete.length +
              lockedNodesInUnit.filter((ln) => !isSpecialCurriculumNode(ln.node_type)).length,
            preservedUnlockedComplete,
            lockedNodes: lockedNodesInUnit,
            unlockedSpecialNodes,
            newlyPlacedNodes: [],
          });
        }
      }

      const builtSpecs = buildMultiSubjectNodeSequence(tierAllQuestions, false);

      applyBuiltNodesIntoUnits(
        builtSpecs,
        reusablePool,
        unlockedTargetUnits,
        tier,
        baseTitle,
        () => {
          const lastUnit = groupUnits[groupUnits.length - 1];
          const lastIdx = simUnits.findIndex((u) => u.id === lastUnit.id);
          const insertIdx = lastIdx >= 0 ? lastIdx + 1 : simUnits.length;
          const prevOrder = insertIdx > 0 ? simUnits[insertIdx - 1].orderIndex : 0;
          const newOrder = prevOrder + 1;
          for (let i = insertIdx; i < simUnits.length; i++) {
            simUnits[i].orderIndex += 1;
          }

          let part = groupUnits.length + 1;
          let candidateTitle = `${baseTitle} • भाग ${part}`;
          while (usedUnitTitles.has(candidateTitle.toLowerCase())) {
            part += 1;
            candidateTitle = `${baseTitle} • भाग ${part}`;
          }
          usedUnitTitles.add(candidateTitle.toLowerCase());

          seqCounter += 1;
          const uDid = allocateUniqueUnitDisplayId(usedUnitDisplayIds, newOrder);
          const uId = `repair_unit_${seqCounter}`;
          const createdUnit = {
            raw: lastUnit.raw,
            id: uId,
            title: candidateTitle,
            displayId: uDid,
            themeColor: lastUnit.themeColor || '#4f46e5',
            orderIndex: newOrder,
            originalOrderIndex: newOrder,
            tier,
            isLocked: false,
            isNew: true,
          };
          simUnits.splice(insertIdx, 0, createdUnit);
          groupUnits.push(createdUnit);
          unitsToCreate.push({
            tempUnitId: uId,
            title: candidateTitle,
            displayId: uDid,
            themeColor: createdUnit.themeColor,
            orderIndex: newOrder,
            tier,
          });
          return {
            id: uId,
            title: candidateTitle,
            displayId: uDid,
            orderIndex: newOrder,
            tier,
            specialNodesCount: 0,
            assignedLearningCount: 0,
            preservedUnlockedComplete: [],
            lockedNodes: [],
            unlockedSpecialNodes: [],
            newlyPlacedNodes: [],
          };
        },
        undefined,
        preservedTitlesSet
      );

      // Reorder unlocked slots inside each unlocked Unit around any pinned locked slots:
      // Preserved Complete -> New Complete -> New Incomplete -> Unlocked Special
      // Also reclaim genuinely empty unlocked overflow Units (`• भाग N` / `(Part N)`).
      for (const u of unlockedTargetUnits) {
        const preservedComp = u.preservedUnlockedComplete || [];
        const lockedInU = u.lockedNodes || [];
        const specialInU = u.unlockedSpecialNodes || [];
        const newlyInU = u.newlyPlacedNodes || [];

        if (
          !u.id.startsWith('repair_unit_') &&
          preservedComp.length === 0 &&
          lockedInU.length === 0 &&
          newlyInU.length === 0 &&
          specialInU.length === 0 &&
          (u.title.includes('• भाग') || u.title.includes('(Part '))
        ) {
          unitIdsToDelete.push(u.id);
          continue;
        }

        const lockedSlots = new Set(lockedInU.map((n) => n.order_index));
        const newComplete = newlyInU.filter((n) => n.nodeType === 'complete');
        const newIncomplete = newlyInU.filter((n) => n.nodeType !== 'complete');

        let openSlot = 1;
        const takeNextSlot = () => {
          while (lockedSlots.has(openSlot)) openSlot += 1;
          return openSlot++;
        };

        for (const pComp of preservedComp) {
          const desiredOrder = takeNextSlot();
          const curType = (pComp.node_type || '').trim().toLowerCase();
          if (curType !== 'complete' || pComp.order_index !== desiredOrder) {
            nodesToUpdate.push({
              id: pComp.id,
              unitId: pComp.unit_id,
              title: pComp.title,
              nodeType: 'complete',
              orderIndex: desiredOrder,
            });
          }
        }

        for (const item of [...newComplete, ...newIncomplete]) {
          const desiredOrder = takeNextSlot();
          if (item.isNew) {
            const c = nodesToCreate.find((x) => x.tempNodeId === item.id);
            if (c) c.orderIndex = desiredOrder;
          } else {
            const upd = nodesToUpdate.find((x) => x.id === item.id);
            if (upd) {
              upd.orderIndex = desiredOrder;
            } else {
              const orig = snapshot.nodes.find((x) => x.id === item.id);
              if (orig && orig.order_index !== desiredOrder) {
                nodesToUpdate.push({
                  id: orig.id,
                  unitId: u.id,
                  title: orig.title,
                  nodeType: item.nodeType,
                  orderIndex: desiredOrder,
                });
              }
            }
          }
        }

        for (const sp of specialInU) {
          const desiredOrder = takeNextSlot();
          if (sp.order_index !== desiredOrder) {
            nodesToUpdate.push({
              id: sp.id,
              unitId: sp.unit_id,
              title: sp.title,
              nodeType: sp.node_type || 'milestone',
              orderIndex: desiredOrder,
            });
          }
        }
      }
    }

    const deletedUnitIdSet = new Set(unitIdsToDelete);
    for (const u of simUnits) {
      if (!u.isNew && !deletedUnitIdSet.has(u.id) && u.orderIndex !== u.originalOrderIndex) {
        unitsToShift.push({ id: u.id, newOrderIndex: u.orderIndex });
      }
    }
  }

  return {
    unitsToShift,
    unitsToCreate,
    unitIdsToDelete,
    nodesToCreate,
    nodesToUpdate,
    lessonsToCreate,
    lessonsToUpdate,
    lessonIdsToDelete,
    nodeIdsToDelete,
    questionMoves,
    summary: {
      totalQuestionsRepacked,
      movedQuestionsCount: questionMoves.length,
      createdUnits: unitsToCreate.length,
      deletedEmptyUnits: unitIdsToDelete.length,
      createdNodes: nodesToCreate.length,
      updatedNodes: nodesToUpdate.length,
      createdLessons: lessonsToCreate.length,
      updatedLessons: lessonsToUpdate.length,
      deletedEmptyLessons: lessonIdsToDelete.length,
      deletedEmptyNodes: nodeIdsToDelete.length,
      full25LessonsAfter,
      partialLessonsAfter,
      completeNodesAfter,
      incompleteNodesAfter,
      promotedNodesCount,
      preservedLockedOrCompleteNodesCount,
      blockedByLock,
    },
  };
}
