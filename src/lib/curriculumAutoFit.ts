import {
  DIFFICULTY_RUBRIC,
  DifficultyLevel,
  LESSON_TIER_TITLES,
  normalizeDifficulty,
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

export interface DbUnitRecord {
  id: string;
  display_id: string;
  title: string;
  theme_color: string;
  order_index: number;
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
  content?: {
    text?: string;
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
  subject: SubjectKey;
  tier: CurriculumTier;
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
  kind: 'topup_lesson' | 'new_lesson' | 'new_node' | 'new_unit' | 'waiting_pool';
  unitTitle: string;
  nodeTitle: string;
  lessonTitle?: string;
  subject: SubjectKey;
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
  lessonsToCreate: FitPlanLessonCreate[];
  assignments: FitPlanQuestionAssignment[];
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
  };
}

export interface CurriculumHealthAudit {
  totalUnits: number;
  totalNodes: number;
  totalLessons: number;
  totalAssignedQuestions: number;
  waitingPoolQuestions: number;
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
    subject: SubjectKey;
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
  nodesToCreate: FitPlanNodeCreate[];
  lessonsToCreate: FitPlanLessonCreate[];
  lessonsToUpdate: { id: string; title: string; orderIndex: number; nodeId: string }[];
  lessonIdsToDelete: string[];
  nodeIdsToDelete: string[];
  questionMoves: RepairMoveQuestion[];
  summary: {
    totalQuestionsRepacked: number;
    movedQuestionsCount: number;
    createdUnits: number;
    createdNodes: number;
    createdLessons: number;
    updatedLessons: number;
    deletedEmptyLessons: number;
    deletedEmptyNodes: number;
    full25LessonsAfter: number;
    partialLessonsAfter: number;
  };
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

export function inferUnitTier(
  unit: DbUnitRecord,
  unitQuestions: DbQuestionRecord[]
): CurriculumTier {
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

function buildNextSubjectNodeTitle(
  subject: SubjectKey,
  existingNodesInBucket: { title: string }[],
  existingNodesInUnit: { title: string }[]
): string {
  const base = SUBJECT_CATALOG[subject].marathiLabel;
  const usedTitles = new Set(existingNodesInUnit.map((n) => n.title.trim().toLowerCase()));
  if (!usedTitles.has(base.toLowerCase()) && existingNodesInBucket.length === 0) {
    return base;
  }
  let part = Math.max(2, existingNodesInBucket.length + 1);
  let candidate = `${base} • भाग ${part}`;
  while (usedTitles.has(candidate.toLowerCase())) {
    part += 1;
    candidate = `${base} • भाग ${part}`;
  }
  return candidate;
}

function buildStandardLessonTitle(lessonOrder1Based: number): string {
  const label = LESSON_TIER_TITLES[lessonOrder1Based - 1] || `सराव संच ${lessonOrder1Based}`;
  return `Lesson ${lessonOrder1Based}: ${label}`;
}

/**
 * Computes exact, real-time curriculum criteria health without mutating anything.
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
  let emptyLessonsCount = 0;
  let totalAssignedQuestions = 0;
  let fragmentedSubjectNodes = 0;

  const unitTierMap = new Map<string, CurriculumTier>();
  for (const u of snapshot.units) {
    const unitNodes = snapshot.nodes.filter((n) => n.unit_id === u.id);
    if (unitNodes.length > nTarget) {
      overNodeUnits.push({ unitId: u.id, title: u.title, nodeCount: unitNodes.length });
    }
    const unitQs: DbQuestionRecord[] = [];
    const subjNodePartialCount = new Map<SubjectKey, number>();

    for (const n of unitNodes) {
      const nodeLessons = snapshot.lessons
        .filter((l) => l.node_id === n.id)
        .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
      if (nodeLessons.length > lTarget) {
        overLessonNodes.push({ nodeId: n.id, title: n.title, lessonCount: nodeLessons.length });
      }
      const nodeQs: DbQuestionRecord[] = [];
      let nodeTotalQs = 0;
      for (const l of nodeLessons) {
        const lQs = questionsByLesson.get(l.id) || [];
        nodeQs.push(...lQs);
        nodeTotalQs += lQs.length;
      }
      unitQs.push(...nodeQs);
      const subj = inferNodeSubject(n, nodeQs);
      if (nodeTotalQs > 0 && (nodeTotalQs < qTarget * lTarget || nodeLessons.length < lTarget)) {
        subjNodePartialCount.set(subj, (subjNodePartialCount.get(subj) || 0) + 1);
      }
    }

    for (const partialNodes of subjNodePartialCount.values()) {
      if (partialNodes > 1) fragmentedSubjectNodes++;
    }
    unitTierMap.set(u.id, inferUnitTier(u, unitQs));
  }

  for (const lesson of snapshot.lessons) {
    const node = nodeMap.get(lesson.node_id);
    const unit = node ? unitMap.get(node.unit_id) : undefined;
    const lQs = questionsByLesson.get(lesson.id) || [];
    const count = lQs.length;
    totalAssignedQuestions += count;

    if (count === 0) {
      emptyLessonsCount++;
    } else if (count < qTarget) {
      const nodeLessons = snapshot.lessons.filter((l) => l.node_id === lesson.node_id);
      const nodeAllQs = nodeLessons.flatMap((l) => questionsByLesson.get(l.id) || []);
      const subj = node ? inferNodeSubject(node, nodeAllQs) : 'gk';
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
        subject: subj,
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
    fragmentedSubjectNodes === 0 &&
    underfilledLessons.length === 0;

  return {
    totalUnits: snapshot.units.length,
    totalNodes: snapshot.nodes.length,
    totalLessons: snapshot.lessons.length,
    totalAssignedQuestions,
    waitingPoolQuestions,
    overNodeUnits,
    overLessonNodes,
    underfilledLessons,
    emptyLessonsCount,
    overfilledLessons,
    fragmentedSubjectNodes,
    isHealthy,
  };
}

/**
 * Pure deterministic incremental slot-filling planner:
 *  1. Combines existing waiting-pool questions matching incoming buckets + incoming questions.
 *  2. Groups by Target Bucket (difficulty tier or chosen unit) + Subject, sorted Easy -> Hard.
 *  3. Tops up existing lessons with < 25 questions FIRST.
 *  4. Adds lessons to existing incomplete nodes (< 5 lessons).
 *  5. Adds new nodes to existing incomplete units (< 8 nodes).
 *  6. Overflows into new Units at the exact right tier order_index (shifting downstream units).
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
  const routingStrategy = options?.routingStrategy === 'weekly_test' ? 'smart_difficulty' : options?.routingStrategy ?? 'smart_difficulty';
  const holdIncompleteTail = Boolean(options?.holdIncompleteTail);
  const includeWaitingPool = options?.includeWaitingPool ?? true;

  // Build mutable simulation state from live snapshot
  const usedUnitDisplayIds = new Set(snapshot.units.map((u) => u.display_id));
  const usedNodeDisplayIds = new Set(snapshot.nodes.map((n) => n.display_id));
  const usedLessonDisplayIds = new Set(snapshot.lessons.map((l) => l.display_id));

  const lessonCountMap = new Map<string, number>();
  const questionsByLesson = new Map<string, DbQuestionRecord[]>();
  const waitingPoolRecords: DbQuestionRecord[] = [];

  for (const q of snapshot.questions) {
    if (!q.lesson_id) {
      if (includeWaitingPool && q.content?.waiting_pool) {
        waitingPoolRecords.push(q);
      }
      continue;
    }
    const list = questionsByLesson.get(q.lesson_id) || [];
    list.push(q);
    questionsByLesson.set(q.lesson_id, list);
  }

  for (const l of snapshot.lessons) {
    lessonCountMap.set(l.id, (questionsByLesson.get(l.id) || []).length);
  }

  interface SimLesson {
    id: string;
    nodeId: string;
    title: string;
    displayId: string;
    orderIndex: number;
    initialCount: number;
    currentCount: number;
    isNew: boolean;
  }

  interface SimNode {
    id: string;
    unitId: string;
    title: string;
    displayId: string;
    orderIndex: number;
    subject: SubjectKey;
    lessons: SimLesson[];
    isNew: boolean;
  }

  interface SimUnit {
    id: string;
    title: string;
    displayId: string;
    themeColor: string;
    orderIndex: number;
    tier: CurriculumTier;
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
        const nodeAllQs = nodeLessons.flatMap((l) => questionsByLesson.get(l.id) || []);
        unitAllQs.push(...nodeAllQs);

        return {
          id: n.id,
          unitId: u.id,
          title: n.title,
          displayId: n.display_id,
          orderIndex: n.order_index || 1,
          subject: inferNodeSubject(n, nodeAllQs),
          isNew: false,
          lessons: nodeLessons.map((l) => {
            const c = lessonCountMap.get(l.id) || 0;
            return {
              id: l.id,
              nodeId: n.id,
              title: l.title,
              displayId: l.display_id,
              orderIndex: l.order_index || 1,
              initialCount: c,
              currentCount: c,
              isNew: false,
            };
          }),
        };
      });

      return {
        id: u.id,
        title: u.title,
        displayId: u.display_id,
        themeColor: u.theme_color,
        orderIndex: u.order_index || 1,
        tier: inferUnitTier(u, unitAllQs),
        nodes: builtNodes,
        isNew: false,
      };
    });

  // Merge incoming questions with any waiting-pool questions matching incoming buckets
  const combinedQueue: (IncomingCurriculumQuestion & {
    resolvedSubject: SubjectKey;
    resolvedDifficulty: DifficultyLevel;
    resolvedTier: CurriculumTier;
    targetUnitKey: string;
  })[] = [];

  for (const item of incomingQuestions) {
    const subj = normalizeSubject(item.subject, item.questionText);
    const diff = normalizeDifficulty(item.difficultyLevel, 3);
    const tier: CurriculumTier =
      routingStrategy === 'single_unit' ? 'custom' : resolveDifficultyTier(diff);
    const targetUnitKey =
      routingStrategy === 'single_unit'
        ? (options?.manualUnitTitle?.trim() || item.unitTitle?.trim() || 'Custom Unit')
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
    const activeBucketKeys = new Set(
      combinedQueue.map((q) => `${q.targetUnitKey}:::${q.resolvedSubject}`)
    );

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
          ? (options?.manualUnitTitle?.trim() || 'Custom Unit')
          : tier;

      if (activeBucketKeys.has(`${targetUnitKey}:::${subj}`)) {
        reclaimedWaitingPool++;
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

  // Group into ordered buckets
  const bucketMap = new Map<
    string,
    {
      targetUnitKey: string;
      tier: CurriculumTier;
      subject: SubjectKey;
      items: typeof combinedQueue;
    }
  >();

  for (const item of combinedQueue) {
    const key = `${item.targetUnitKey}:::${item.resolvedSubject}`;
    if (!bucketMap.has(key)) {
      bucketMap.set(key, {
        targetUnitKey: item.targetUnitKey,
        tier: item.resolvedTier,
        subject: item.resolvedSubject,
        items: [],
      });
    }
    bucketMap.get(key)!.items.push(item);
  }

  const orderedBuckets = Array.from(bucketMap.values()).sort((a, b) => {
    const tDiff = getTierPriority(a.tier) - getTierPriority(b.tier);
    if (tDiff !== 0) return tDiff;
    return SUBJECT_ORDER.indexOf(a.subject) - SUBJECT_ORDER.indexOf(b.subject);
  });

  const unitsToCreate: FitPlanUnitCreate[] = [];
  const nodesToCreate: FitPlanNodeCreate[] = [];
  const lessonsToCreate: FitPlanLessonCreate[] = [];
  const assignments: FitPlanQuestionAssignment[] = [];
  const waitingPoolRows: IncrementalFitPlan['waitingPoolRows'] = [];
  const operations: FitPlanOperationSummary[] = [];

  const originalOrderByExistingUnitId = new Map(simUnits.map((u) => [u.id, u.orderIndex]));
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

  const insertNewUnitForBucket = (bucketKey: string, tier: CurriculumTier, subject: SubjectKey): SimUnit => {
    const matchingExistingUnits = simUnits.filter((u) => doesUnitBelongToBucket(u, bucketKey, tier));
    const baseTitle =
      tier === 'custom'
        ? bucketKey.trim()
        : getTierBaseUnitTitle(tier);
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

    // Insert right after the last unit of this tier (or at end if custom/none exist yet), shifting downstream order_index values cleanly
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

    // Bump all subsequent units forward so strict ordering is preserved
    for (let i = insertAtArrayIdx; i < simUnits.length; i++) {
      simUnits[i].orderIndex = simUnits[i].orderIndex + 1;
    }

    const displayId = allocateUniqueUnitDisplayId(usedUnitDisplayIds, newOrderIndex);
    seqCounter += 1;
    const tempUnitId = `new_unit_${seqCounter}`;
    const newUnit: SimUnit = {
      id: tempUnitId,
      title: unitTitle,
      displayId,
      themeColor: SUBJECT_CATALOG[subject].themeColor,
      orderIndex: newOrderIndex,
      tier,
      nodes: [],
      isNew: true,
    };

    simUnits.splice(insertAtArrayIdx, 0, newUnit);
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
      nodeTitle: SUBJECT_CATALOG[subject].marathiLabel,
      subject,
      tier,
      beforeCount: 0,
      addedCount: 0,
      afterCount: 0,
      targetCapacity: nodesPerUnit,
    });

    return newUnit;
  };

  for (const bucket of orderedBuckets) {
    const sortedItems = sortQuestionsEasyToHard(
      bucket.items.map((item, idx) => ({
        ...item,
        difficultyLevel: item.resolvedDifficulty,
        questionNumber: idx + 1,
      }))
    );

    let cursor = 0;

    // Helper: assign `slice` questions into a specific lesson (existing or new)
    const assignIntoLesson = (unit: SimUnit, node: SimNode, lesson: SimLesson, countToTake: number) => {
      const before = lesson.currentCount;
      const take = sortedItems.slice(cursor, cursor + countToTake);
      cursor += take.length;
      lesson.currentCount += take.length;

      for (const q of take) {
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
          subject: bucket.subject,
          difficultyLevel: q.resolvedDifficulty,
          tier: bucket.tier,
        });
      }

      operations.push({
        kind: lesson.isNew ? 'new_lesson' : 'topup_lesson',
        unitTitle: unit.title,
        nodeTitle: node.title,
        lessonTitle: lesson.title,
        subject: bucket.subject,
        tier: bucket.tier,
        beforeCount: before,
        addedCount: take.length,
        afterCount: lesson.currentCount,
        targetCapacity: qPerLesson,
      });
    };

    const canAllocateRemainingChunk = (remainingLen: number): number => {
      if (remainingLen <= 0) return 0;
      if (remainingLen >= qPerLesson) return qPerLesson;
      return holdIncompleteTail ? 0 : remainingLen;
    };

    // --- PHASE 1: Fill existing matching Subject Nodes (incomplete lessons < qPerLesson FIRST, then missing lessons < lessonsPerNode) ---
    const matchingUnits = simUnits.filter((u) => doesUnitBelongToBucket(u, bucket.targetUnitKey, bucket.tier));

    for (const unit of matchingUnits) {
      if (cursor >= sortedItems.length) break;
      const subjectNodes = unit.nodes.filter((n) => n.subject === bucket.subject);

      for (const node of subjectNodes) {
        if (cursor >= sortedItems.length) break;

        // 1A: Top up existing underfilled lessons (< qPerLesson)
        for (const lesson of node.lessons) {
          if (cursor >= sortedItems.length) break;
          if (lesson.currentCount < qPerLesson) {
            const room = qPerLesson - lesson.currentCount;
            const toTake = Math.min(room, sortedItems.length - cursor);
            // Note: ALWAYS top up an ALREADY-existing incomplete lesson even in wait-pool mode if it brings it closer to 25 (or completes it)
            if (toTake > 0) {
              assignIntoLesson(unit, node, lesson, toTake);
            }
          }
        }

        // 1B: Add missing lessons up to lessonsPerNode inside this existing node
        while (cursor < sortedItems.length && node.lessons.length < lessonsPerNode) {
          const takeCount = canAllocateRemainingChunk(sortedItems.length - cursor);
          if (takeCount === 0) break;

          const nextLessonOrder =
            node.lessons.length > 0
              ? Math.max(...node.lessons.map((l) => l.orderIndex)) + 1
              : 1;
          const displayId = allocateUniqueChildDisplayId(
            node.displayId,
            usedLessonDisplayIds,
            nextLessonOrder
          );
          const title = buildStandardLessonTitle(node.lessons.length + 1);
          seqCounter += 1;
          const tempLessonId = `new_lesson_${seqCounter}`;
          const newLesson: SimLesson = {
            id: tempLessonId,
            nodeId: node.id,
            title,
            displayId,
            orderIndex: nextLessonOrder,
            initialCount: 0,
            currentCount: 0,
            isNew: true,
          };
          node.lessons.push(newLesson);
          lessonsToCreate.push({
            tempLessonId,
            nodeId: node.id,
            isNewNode: node.isNew,
            unitId: unit.id,
            unitTitle: unit.title,
            nodeTitle: node.title,
            title,
            displayId,
            orderIndex: nextLessonOrder,
            subject: bucket.subject,
            tier: bucket.tier,
          });
          assignIntoLesson(unit, node, newLesson, takeCount);
        }
      }
    }

    // --- PHASE 2: Create new Nodes inside incomplete Units (< nodesPerUnit) or overflow into new Units ---
    while (cursor < sortedItems.length) {
      const remainingLen = sortedItems.length - cursor;
      const neededForFirstLesson = canAllocateRemainingChunk(remainingLen);
      if (neededForFirstLesson === 0) {
        // Hold remaining < qPerLesson questions safely in Waiting Pool
        const held = sortedItems.slice(cursor);
        for (const h of held) {
          waitingPoolRows.push({
            questionTempId: h.tempId,
            existingQuestionId: h.existingQuestionId,
            subject: bucket.subject,
            tier: bucket.tier,
            difficultyLevel: h.resolvedDifficulty,
          });
        }
        operations.push({
          kind: 'waiting_pool',
          unitTitle:
            bucket.tier === 'custom'
              ? bucket.targetUnitKey
              : getTierBaseUnitTitle(bucket.tier),
          nodeTitle: SUBJECT_CATALOG[bucket.subject].marathiLabel,
          subject: bucket.subject,
          tier: bucket.tier,
          beforeCount: 0,
          addedCount: held.length,
          afterCount: held.length,
          targetCapacity: qPerLesson,
        });
        cursor = sortedItems.length;
        break;
      }

      // Find earliest matching Unit with < nodesPerUnit nodes
      let targetUnit = simUnits.find(
        (u) => doesUnitBelongToBucket(u, bucket.targetUnitKey, bucket.tier) && u.nodes.length < nodesPerUnit
      );
      if (!targetUnit) {
        targetUnit = insertNewUnitForBucket(bucket.targetUnitKey, bucket.tier, bucket.subject);
      }

      const existingSubjectNodesInTier = simUnits
        .filter((u) => doesUnitBelongToBucket(u, bucket.targetUnitKey, bucket.tier))
        .flatMap((u) => u.nodes)
        .filter((n) => n.subject === bucket.subject);

      const nodeTitle = buildNextSubjectNodeTitle(
        bucket.subject,
        existingSubjectNodesInTier,
        targetUnit.nodes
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
        orderIndex: nextNodeOrder,
        subject: bucket.subject,
        lessons: [],
        isNew: true,
      };
      targetUnit.nodes.push(newNode);
      nodesToCreate.push({
        tempNodeId,
        unitId: targetUnit.id,
        isNewUnit: targetUnit.isNew,
        title: nodeTitle,
        displayId: nodeDisplayId,
        nodeType: 'learning',
        iconName: 'star',
        animationPreset: 'heartbeat',
        orderIndex: nextNodeOrder,
        subject: bucket.subject,
        tier: bucket.tier,
      });
      operations.push({
        kind: 'new_node',
        unitTitle: targetUnit.title,
        nodeTitle,
        subject: bucket.subject,
        tier: bucket.tier,
        beforeCount: 0,
        addedCount: 0,
        afterCount: 0,
        targetCapacity: lessonsPerNode,
      });

      while (cursor < sortedItems.length && newNode.lessons.length < lessonsPerNode) {
        const takeCount = canAllocateRemainingChunk(sortedItems.length - cursor);
        if (takeCount === 0) break;

        const lessonOrder = newNode.lessons.length + 1;
        const lessonDisplayId = allocateUniqueChildDisplayId(
          newNode.displayId,
          usedLessonDisplayIds,
          lessonOrder
        );
        const lessonTitle = buildStandardLessonTitle(lessonOrder);
        seqCounter += 1;
        const tempLessonId = `new_lesson_${seqCounter}`;
        const newLesson: SimLesson = {
          id: tempLessonId,
          nodeId: newNode.id,
          title: lessonTitle,
          displayId: lessonDisplayId,
          orderIndex: lessonOrder,
          initialCount: 0,
          currentCount: 0,
          isNew: true,
        };
        newNode.lessons.push(newLesson);
        lessonsToCreate.push({
          tempLessonId,
          nodeId: newNode.id,
          isNewNode: true,
          unitId: targetUnit.id,
          unitTitle: targetUnit.title,
          nodeTitle: newNode.title,
          title: lessonTitle,
          displayId: lessonDisplayId,
          orderIndex: lessonOrder,
          subject: bucket.subject,
          tier: bucket.tier,
        });
        assignIntoLesson(targetUnit, newNode, newLesson, takeCount);
      }
    }
  }

  const unitsToShift = simUnits
    .filter((u) => !u.isNew && originalOrderByExistingUnitId.get(u.id) !== u.orderIndex)
    .map((u) => ({ id: u.id, newOrderIndex: u.orderIndex }));

  const toppedUpLessonIds = new Set(
    assignments.filter((a) => a.isTopUp).map((a) => a.lessonId)
  );

  return {
    unitsToShift,
    unitsToCreate,
    nodesToCreate,
    lessonsToCreate,
    assignments,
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
    },
  };
}

/**
 * Pure deterministic Audit & Auto-Pack planner for EXISTING live DB rows:
 *  - Groups existing questions inside each (Tier Unit Zone, Subject) or inside a single selected node.
 *  - Sorts strictly Easy -> Hard (L1 -> L5).
 *  - Re-packs sequentially 25 Qs/Lesson, max 5 Lessons/Node, max 8 Nodes/Unit.
 *  - Reuses existing Lesson IDs & Node IDs in place where possible and cleans up 0-Q empty dummy lessons.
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

  const usedUnitDisplayIds = new Set(snapshot.units.map((u) => u.display_id));
  const usedNodeDisplayIds = new Set(snapshot.nodes.map((n) => n.display_id));
  const usedLessonDisplayIds = new Set(snapshot.lessons.map((l) => l.display_id));

  const unitsToCreate: FitPlanUnitCreate[] = [];
  const nodesToCreate: FitPlanNodeCreate[] = [];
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

  const questionsByLesson = new Map<string, DbQuestionRecord[]>();
  for (const q of snapshot.questions) {
    if (!q.lesson_id) continue;
    const arr = questionsByLesson.get(q.lesson_id) || [];
    arr.push(q);
    questionsByLesson.set(q.lesson_id, arr);
  }

  const packStreamIntoNodes = (
    sortedQs: DbQuestionRecord[],
    existingNodesPool: {
      node: DbNodeRecord;
      existingLessons: DbLessonRecord[];
    }[],
    eligibleUnits: {
      id: string;
      title: string;
      displayId: string;
      orderIndex: number;
      tier: CurriculumTier;
      nodes: { title: string }[];
    }[],
    subject: SubjectKey,
    createOverflowUnit: () => {
      id: string;
      title: string;
      displayId: string;
      orderIndex: number;
      tier: CurriculumTier;
      nodes: { title: string }[];
    }
  ) => {
    totalQuestionsRepacked += sortedQs.length;
    let cursor = 0;
    let poolIdx = 0;

    const getNextNode = (): {
      id: string;
      unitId: string;
      unitTitle: string;
      title: string;
      displayId: string;
      existingLessons: DbLessonRecord[];
      isNew: boolean;
    } => {
      while (poolIdx < existingNodesPool.length) {
        const reused = existingNodesPool[poolIdx++];
        const parentUnit =
          eligibleUnits.find((u) => u.id === reused.node.unit_id) || eligibleUnits[0];
        if (parentUnit) {
          return {
            id: reused.node.id,
            unitId: parentUnit.id,
            unitTitle: parentUnit.title,
            title: reused.node.title,
            displayId: reused.node.display_id,
            existingLessons: [...reused.existingLessons].sort(
              (a, b) => (a.order_index || 0) - (b.order_index || 0)
            ),
            isNew: false,
          };
        }
      }

      let targetUnit = eligibleUnits.find((u) => u.nodes.length < nodesPerUnit);
      if (!targetUnit) {
        targetUnit = createOverflowUnit();
        eligibleUnits.push(targetUnit);
      }

      const nextNodeOrder = targetUnit.nodes.length + 1;
      const nodeTitle = buildNextSubjectNodeTitle(
        subject,
        Array.from({ length: poolIdx }, () => ({ title: SUBJECT_CATALOG[subject].marathiLabel })),
        targetUnit.nodes
      );
      const nodeDisplayId = allocateUniqueChildDisplayId(
        targetUnit.displayId,
        usedNodeDisplayIds,
        nextNodeOrder
      );
      seqCounter += 1;
      const tempNodeId = `repair_node_${seqCounter}`;
      targetUnit.nodes.push({ title: nodeTitle });
      nodesToCreate.push({
        tempNodeId,
        unitId: targetUnit.id,
        isNewUnit: targetUnit.id.startsWith('repair_unit_'),
        title: nodeTitle,
        displayId: nodeDisplayId,
        nodeType: 'learning',
        iconName: 'star',
        animationPreset: 'heartbeat',
        orderIndex: nextNodeOrder,
        subject,
        tier: targetUnit.tier,
      });
      poolIdx += 1;

      return {
        id: tempNodeId,
        unitId: targetUnit.id,
        unitTitle: targetUnit.title,
        title: nodeTitle,
        displayId: nodeDisplayId,
        existingLessons: [],
        isNew: true,
      };
    };

    while (cursor < sortedQs.length) {
      const targetNode = getNextNode();
      const neededLessons = Math.min(
        lessonsPerNode,
        Math.ceil((sortedQs.length - cursor) / qPerLesson)
      );

      for (let lIdx = 0; lIdx < neededLessons; lIdx++) {
        const chunk = sortedQs.slice(cursor, cursor + qPerLesson);
        cursor += chunk.length;
        if (chunk.length >= qPerLesson) full25LessonsAfter++;
        else partialLessonsAfter++;

        const desiredOrder = lIdx + 1;
        const desiredTitle = buildStandardLessonTitle(desiredOrder);

        let targetLessonId: string;
        if (lIdx < targetNode.existingLessons.length) {
          const existingLesson = targetNode.existingLessons[lIdx];
          targetLessonId = existingLesson.id;
          if (
            existingLesson.order_index !== desiredOrder ||
            existingLesson.title !== desiredTitle ||
            existingLesson.node_id !== targetNode.id
          ) {
            lessonsToUpdate.push({
              id: existingLesson.id,
              title: desiredTitle,
              orderIndex: desiredOrder,
              nodeId: targetNode.id,
            });
          }
        } else {
          seqCounter += 1;
          targetLessonId = `repair_lesson_${seqCounter}`;
          const lessonDisplayId = allocateUniqueChildDisplayId(
            targetNode.displayId,
            usedLessonDisplayIds,
            desiredOrder
          );
          lessonsToCreate.push({
            tempLessonId: targetLessonId,
            nodeId: targetNode.id,
            isNewNode: targetNode.isNew,
            unitId: targetNode.unitId,
            unitTitle: targetNode.unitTitle,
            nodeTitle: targetNode.title,
            title: desiredTitle,
            displayId: lessonDisplayId,
            orderIndex: desiredOrder,
            subject,
            tier: eligibleUnits[0]?.tier || 'beginner',
          });
        }

        for (const q of chunk) {
          if (q.lesson_id !== targetLessonId) {
            questionMoves.push({
              questionId: q.id,
              fromLessonId: q.lesson_id,
              toLessonId: targetLessonId,
            });
          }
        }
      }

      for (let extra = neededLessons; extra < targetNode.existingLessons.length; extra++) {
        lessonIdsToDelete.push(targetNode.existingLessons[extra].id);
      }
    }

    while (poolIdx < existingNodesPool.length) {
      const leftoverNode = existingNodesPool[poolIdx++];
      for (const l of leftoverNode.existingLessons) {
        lessonIdsToDelete.push(l.id);
      }
      nodeIdsToDelete.push(leftoverNode.node.id);
      const ownerUnit = eligibleUnits.find((u) => u.id === leftoverNode.node.unit_id);
      if (ownerUnit) {
        const idx = ownerUnit.nodes.findIndex(
          (n) => n.title.trim().toLowerCase() === leftoverNode.node.title.trim().toLowerCase()
        );
        if (idx !== -1) ownerUnit.nodes.splice(idx, 1);
      }
    }
  };

  // --- Scope: Single Node Repair ---
  if (options?.scopeNodeId) {
    const targetNode = snapshot.nodes.find((n) => n.id === options.scopeNodeId);
    if (targetNode) {
      const parentUnit = snapshot.units.find((u) => u.id === targetNode.unit_id);
      const nodeLessons = snapshot.lessons
        .filter((l) => l.node_id === targetNode.id)
        .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
      const rawQs = nodeLessons.flatMap((l) => questionsByLesson.get(l.id) || []);
      const subject = inferNodeSubject(targetNode, rawQs);
      const sortedQs = sortQuestionsEasyToHard(
        rawQs.map((q, idx) => ({
          ...q,
          difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
          questionNumber: idx + 1,
        }))
      );

      if (sortedQs.length === 0) {
        for (const l of nodeLessons.slice(1)) {
          lessonIdsToDelete.push(l.id);
        }
      } else {
        const siblingNodes = parentUnit
          ? snapshot.nodes.filter((n) => n.unit_id === parentUnit.id)
          : [targetNode];
        const unitTier = parentUnit ? resolveUnitTier(parentUnit.title) : ('custom' as CurriculumTier);
        const unitRef = {
          id: parentUnit?.id || targetNode.unit_id,
          title: parentUnit?.title || 'Unit',
          displayId: parentUnit?.display_id || '01',
          orderIndex: parentUnit?.order_index || 1,
          tier: unitTier,
          nodes: siblingNodes.map((n) => ({ title: n.title })),
        };
        const usedUnitTitles = new Set(snapshot.units.map((u) => u.title.toLowerCase()));
        packStreamIntoNodes(
          sortedQs,
          [{ node: targetNode, existingLessons: nodeLessons }],
          [unitRef],
          subject,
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
              themeColor: SUBJECT_CATALOG[subject].themeColor,
              orderIndex: uOrder,
              tier: unitTier,
            });
            return {
              id: uId,
              title: uTitle,
              displayId: uDid,
              orderIndex: uOrder,
              tier: unitTier,
              nodes: [],
            };
          }
        );
      }
    }
  } else {
    // --- Full Curriculum Audit & Auto-Pack (grouped cleanly by tier zone + subject) ---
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
          nodes: unitNodes.map((n) => ({ title: n.title })),
          isNew: false,
        };
      });

    const usedUnitTitles = new Set(simUnits.map((u) => u.title.toLowerCase()));

    // Group units by tier zone ('beginner', 'standard', 'mastery') or individual custom unit ID
    const tierBuckets = new Map<string, typeof simUnits>();
    for (const u of simUnits) {
      const tierKey = u.tier === 'custom' ? `custom:${u.id}` : u.tier;
      const arr = tierBuckets.get(tierKey) || [];
      arr.push(u);
      tierBuckets.set(tierKey, arr);
    }

    for (const [, groupUnits] of tierBuckets.entries()) {
      const tier = groupUnits[0].tier;
      const bySubject = new Map<
        SubjectKey,
        {
          node: DbNodeRecord;
          existingLessons: DbLessonRecord[];
          questions: DbQuestionRecord[];
        }[]
      >();

      for (const u of groupUnits) {
        const unitNodes = snapshot.nodes
          .filter((n) => n.unit_id === u.id)
          .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

        for (const n of unitNodes) {
          const nLessons = snapshot.lessons
            .filter((l) => l.node_id === n.id)
            .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
          const nQs = nLessons.flatMap((l) => questionsByLesson.get(l.id) || []);
          const subj = inferNodeSubject(n, nQs);
          const list = bySubject.get(subj) || [];
          list.push({ node: n, existingLessons: nLessons, questions: nQs });
          bySubject.set(subj, list);
        }
      }

      for (const subj of SUBJECT_ORDER) {
        const subjEntries = bySubject.get(subj);
        if (!subjEntries || subjEntries.length === 0) continue;

        const allSubjQs = subjEntries.flatMap((e) => e.questions);
        if (allSubjQs.length === 0) {
          for (const e of subjEntries) {
            for (const l of e.existingLessons.slice(1)) {
              lessonIdsToDelete.push(l.id);
            }
          }
          continue;
        }

        const sortedQs = sortQuestionsEasyToHard(
          allSubjQs.map((q, idx) => ({
            ...q,
            difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
            questionNumber: idx + 1,
          }))
        );

        const eligibleUnits = groupUnits.map((u) => ({
          id: u.id,
          title: u.title,
          displayId: u.displayId,
          orderIndex: u.orderIndex,
          tier: u.tier,
          nodes: u.nodes,
        }));

        packStreamIntoNodes(
          sortedQs,
          subjEntries.map((e) => ({ node: e.node, existingLessons: e.existingLessons })),
          eligibleUnits,
          subj,
          () => {
            const baseUnit = groupUnits[0];
            const lastGroupIdx = simUnits.findIndex(
              (u) => u.id === groupUnits[groupUnits.length - 1].id
            );
            const insertIdx = lastGroupIdx >= 0 ? lastGroupIdx + 1 : simUnits.length;
            const prevOrder = insertIdx > 0 ? simUnits[insertIdx - 1].orderIndex : 0;
            const newOrder = prevOrder + 1;
            for (let i = insertIdx; i < simUnits.length; i++) {
              simUnits[i].orderIndex = simUnits[i].orderIndex + 1;
            }

            const baseTitle =
              tier === 'custom' ? baseUnit.title : getTierBaseUnitTitle(tier);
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
            const createdSimUnit = {
              raw: baseUnit.raw,
              id: uId,
              title: candidateTitle,
              displayId: uDid,
              themeColor: baseUnit.themeColor || SUBJECT_CATALOG[subj].themeColor,
              orderIndex: newOrder,
              originalOrderIndex: newOrder,
              tier,
              nodes: [] as { title: string }[],
              isNew: true,
            };
            simUnits.splice(insertIdx, 0, createdSimUnit);
            groupUnits.push(createdSimUnit);
            unitsToCreate.push({
              tempUnitId: uId,
              title: candidateTitle,
              displayId: uDid,
              themeColor: createdSimUnit.themeColor,
              orderIndex: newOrder,
              tier,
            });
            return {
              id: uId,
              title: candidateTitle,
              displayId: uDid,
              orderIndex: newOrder,
              tier,
              nodes: createdSimUnit.nodes,
            };
          }
        );
      }
    }

    for (const u of simUnits) {
      if (!u.isNew && u.orderIndex !== u.originalOrderIndex) {
        unitsToShift.push({ id: u.id, newOrderIndex: u.orderIndex });
      }
    }
  }

  return {
    unitsToShift,
    unitsToCreate,
    nodesToCreate,
    lessonsToCreate,
    lessonsToUpdate,
    lessonIdsToDelete,
    nodeIdsToDelete,
    questionMoves,
    summary: {
      totalQuestionsRepacked,
      movedQuestionsCount: questionMoves.length,
      createdUnits: unitsToCreate.length,
      createdNodes: nodesToCreate.length,
      createdLessons: lessonsToCreate.length,
      updatedLessons: lessonsToUpdate.length,
      deletedEmptyLessons: lessonIdsToDelete.length,
      deletedEmptyNodes: nodeIdsToDelete.length,
      full25LessonsAfter,
      partialLessonsAfter,
    },
  };
}
