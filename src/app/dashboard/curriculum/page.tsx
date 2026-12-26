'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import {
  Plus,
  ChevronDown,
  ChevronRight,
  Save,
  Loader2,
  Upload,
  Trash2,
  Edit,
  BookOpen,
  Layers,
  Target,
  CheckCircle2,
  X,
  Sparkles,
  AlertTriangle,
  Search,
  Check,
  FolderPlus,
  HelpCircle,
  FileSpreadsheet,
  CornerDownRight,
  RefreshCw,
  Copy,
  FileText,
  ArrowRightLeft,
  Move,
  Split,
  AlertCircle,
  CheckSquare,
  Square,
  Lock,
  Unlock,
} from 'lucide-react';
import Link from 'next/link';
import Papa from 'papaparse';
import { useFeedback } from '@/components/FeedbackDialog';
import { generateUnique6DigitId, isValid6DigitId } from '@/lib/idUtils';
import { fetchExistingQuestionDisplayIds } from '@/lib/supabaseDisplayIds';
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
} from '@/lib/curriculumAi';
import {
  auditCurriculumHealth,
  classifyNodeCompletion,
  isRecordLocked,
  isSpecialCurriculumNode,
  planDeterministicCurriculumRepair,
  planIncrementalCurriculumFit,
  RepairCurriculumPlan,
  STRICT_QUESTIONS_PER_LESSON,
} from '@/lib/curriculumAutoFit';
import {
  executeIncrementalFitPlan,
  executeRepairCurriculumPlan,
  fetchAllQuestionsPaginated,
  fetchFullCurriculumSnapshot,
} from '@/lib/curriculumDbExecutor';

export const DEFAULT_LESSON_TITLES = [
  ...LESSON_TIER_TITLES,
  'नोड अंतिम उजळणी व परीक्षा',
  'विशेष सराव चाचणी',
  'अंतिम कौशल्य सराव',
];

// --- DATA TYPES ---
interface Unit {
  id: string;
  display_id: string;
  title: string;
  theme_color: string;
  order_index: number;
  is_locked?: boolean | null;
}

interface NodeItem {
  id: string;
  unit_id: string;
  display_id: string;
  title: string;
  node_type: string;
  icon_name: string;
  animation_preset: string;
  info_note: string;
  order_index: number;
  is_locked?: boolean | null;
}

interface LessonItem {
  id: string;
  node_id: string;
  display_id: string;
  title: string;
  order_index: number;
}

interface QuestionItem {
  id: string;
  lesson_id: string | null;
  display_id: string;
  is_global_pool?: boolean | null;
  created_at?: string | null;
  question_type: string;
  correct_answer: string;
  content: {
    text: string;
    options: string[];
    explanation?: string;
    pyq_year?: number | null;
    district_tag?: string | null;
    subject_tag?: string | null;
    topic?: string | null;
    difficulty_level?: number | null;
    waiting_pool?: boolean | null;
    waiting_tier?: string | null;
    waiting_subject?: string | null;
  };
}

// --- IMPORT STAGING TYPES ---
interface StagedImportRow {
  id: string;
  displayId?: string;
  rowIndex: number;
  unitTitle: string;
  unitColor?: string;
  nodeTitle: string;
  nodeType?: string;
  lessonTitle: string;
  subject?: string;
  topic?: string;
  difficultyLevel?: number;
  questionText: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  pyqYear: number | null;
  districtTag: string | null;

  // Duplicate / Conflict Tracking
  isDuplicate: boolean;
  duplicateType?: 'database' | 'csv';
  existingLocation?: string;
  status: 'valid' | 'conflict_pending' | 'skipped' | 'edited';

  // Inline edited fields
  editedText: string;
  editedOptions: string[];
  editedCorrectAnswer: string;
  editedExplanation: string;
}

// Helper: Normalize question text for duplicate detection
function normalizeQuestionText(text: string): string {
  return (text || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\u200B-\u200D\uFEFF]+/g, ' ') // Remove multiple spaces & invisible unicode
    .replace(/[?!.,:;।॥]+$/g, '') // Remove trailing English & Devanagari punctuation
    .trim();
}

// Helper: Extract human-readable error message from both native Error and Supabase PostgrestError objects
function formatErrorMessage(err: unknown, fallback: string = 'An unknown error occurred'): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    if (typeof obj.message === 'string' && obj.message.trim()) {
      const parts = [obj.message.trim()];
      if (typeof obj.details === 'string' && obj.details.trim()) {
        parts.push(obj.details.trim());
      }
      return parts.join(' — ');
    }
  }
  return fallback;
}

export default function CurriculumBuilderPage() {
  const { toast, confirm, alert: customAlert } = useFeedback();
  const [units, setUnits] = useState<Unit[]>([]);
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [lessons, setLessons] = useState<LessonItem[]>([]);
  const [allQuestions, setAllQuestions] = useState<QuestionItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Search & Navigation
  const [treeSearch, setTreeSearch] = useState('');
  const [nodeStatusFilter, setNodeStatusFilter] = useState<'all' | 'complete' | 'incomplete'>('all');
  const [expandedUnits, setExpandedUnits] = useState<Set<string>>(new Set());
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());

  // Master-Detail State
  const [selection, setSelection] = useState<{
    type: 'unit' | 'node' | 'lesson';
    item: any;
  } | null>(null);
  const [editForm, setEditForm] = useState<any>({});
  const [lessonQuestions, setLessonQuestions] = useState<QuestionItem[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);

  // Manual Add / Edit Modals
  const [activeModal, setActiveModal] = useState<
    'unit' | 'node' | 'lesson' | 'question' | null
  >(null);
  const [selectedParentId, setSelectedParentId] = useState<string | null>(null);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [copiedQuestionId, setCopiedQuestionId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [addForm, setAddForm] = useState({
    title: '',
    theme_color: '#4f46e5',
    node_type: 'learning',
    animation_preset: 'heartbeat',
    info_note: '',
  });

  const [addQuestionForm, setAddQuestionForm] = useState({
    question_text: '',
    option_a: '',
    option_b: '',
    option_c: '',
    option_d: '',
    correct_option: 'A',
    explanation: '',
    subject: 'gk' as SubjectKey,
    difficulty_level: 3 as DifficultyLevel,
  });

  // --- BULK CSV IMPORT & ANTI-DUPLICATE STAGING STATE ---
  const bulkFileInputRef = useRef<HTMLInputElement>(null);
  const lessonFileInputRef = useRef<HTMLInputElement>(null);
  const [importLessonId, setImportLessonId] = useState<string | null>(null);

  const [stagedRows, setStagedRows] = useState<StagedImportRow[]>([]);
  const [isMegaCurriculum, setIsMegaCurriculum] = useState(false);
  const [showStagingModal, setShowStagingModal] = useState(false);
  const [stagingTab, setStagingTab] = useState<'duplicates' | 'unique' | 'hierarchy'>('duplicates');
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<string | null>(null);

  // Auto-Fit & Auto-partition configuration (8 nodes/unit, 5 lessons/node, 25 Qs/lesson)
  const [hierarchyMode, setHierarchyMode] = useState<'auto_fit' | 'auto_partition' | 'strict_csv'>('auto_fit');
  const [allowPartialFinalLesson, setAllowPartialFinalLesson] = useState<boolean>(true);
  const [holdIncompleteTail, setHoldIncompleteTail] = useState<boolean>(false);
  const [routingStrategy, setRoutingStrategy] = useState<RoutingStrategy>('smart_difficulty');
  const [manualUnitTitle, setManualUnitTitle] = useState<string>('');
  const [lessonsPerNode, setLessonsPerNode] = useState<number>(5);
  const [detectedExamTitle, setDetectedExamTitle] = useState<string>('');
  const [consolidateCustomTitle, setConsolidateCustomTitle] = useState<string>('');
  const [repairPreviewPlan, setRepairPreviewPlan] = useState<RepairCurriculumPlan | null>(null);
  const [showRepairModal, setShowRepairModal] = useState<boolean>(false);

  // Move & Drag-Drop State (Enforcing 8 Nodes / Unit & 5 Lessons / Node)
  const [moveModal, setMoveModal] = useState<{
    type: 'lesson' | 'node' | 'batch_lessons';
    itemIds: string[];
    sourceParentId: string;
    targetUnitId: string;
    targetNodeId: string;
    title: string;
  } | null>(null);
  const [selectedLessonIds, setSelectedLessonIds] = useState<Set<string>>(new Set());
  const [draggedItem, setDraggedItem] = useState<{
    type: 'lesson' | 'node';
    id: string;
    sourceParentId: string;
    title: string;
  } | null>(null);
  const [dragOverTargetId, setDragOverTargetId] = useState<string | null>(null);

  const fetchData = useCallback(async (): Promise<{
    units: Unit[];
    nodes: NodeItem[];
    lessons: LessonItem[];
    questions: QuestionItem[];
  }> => {
    setLoading(true);
    try {
      const [unitsRes, nodesRes, lessonsRes, paginatedQuestions] = await Promise.all([
        supabase.from('units').select('*').order('order_index', { ascending: true }),
        supabase.from('nodes').select('*').order('order_index', { ascending: true }),
        supabase.from('lessons').select('*').order('order_index', { ascending: true }),
        fetchAllQuestionsPaginated<QuestionItem>(),
      ]);

      const loadedUnits = (unitsRes.data || []) as Unit[];
      const loadedNodes = (nodesRes.data || []) as NodeItem[];
      const loadedLessons = (lessonsRes.data || []) as LessonItem[];

      setUnits(loadedUnits);
      setNodes(loadedNodes);
      setLessons(loadedLessons);
      setAllQuestions(paginatedQuestions);

      if (loadedUnits.length > 0) {
        setExpandedUnits((prev) => (prev.size === 0 ? new Set([loadedUnits[0].id]) : prev));
      }

      return {
        units: loadedUnits,
        nodes: loadedNodes,
        lessons: loadedLessons,
        questions: paginatedQuestions,
      };
    } catch (err: unknown) {
      console.error('Failed to load curriculum:', err);
      return { units: [], nodes: [], lessons: [], questions: [] };
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Re-evaluates affected Nodes after manual question edits, additions, deletions,
   * or lesson moves: automatically promotes Incomplete Nodes -> Complete (5x25 all 4 subjects + Boss)
   * or demotes if questions drop below 25, and keeps Complete Nodes ordered before Incomplete Nodes.
   */
  const syncAffectedNodeStatuses = useCallback(
    async (candidateNodeIds: string[]) => {
      const cleanIds = Array.from(new Set(candidateNodeIds.filter(Boolean)));
      if (cleanIds.length === 0) return;

      const fresh = await fetchFullCurriculumSnapshot();
      const qByLesson = new Map<string, typeof fresh.questions>();
      for (const q of fresh.questions) {
        if (!q.lesson_id) continue;
        const list = qByLesson.get(q.lesson_id) || [];
        list.push(q);
        qByLesson.set(q.lesson_id, list);
      }

      const unitIdsToSync = new Set<string>();
      for (const nId of cleanIds) {
        const node = fresh.nodes.find((n) => n.id === nId);
        if (node) unitIdsToSync.add(node.unit_id);
      }

      const promotedTitles: string[] = [];
      for (const unitId of unitIdsToSync) {
        const unitObj = fresh.units.find((u) => u.id === unitId);
        if (isRecordLocked(unitObj?.is_locked)) continue;

        const unitNodes = fresh.nodes
          .filter((n) => n.unit_id === unitId)
          .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

        const evals = unitNodes.map((n) => {
          const nLessons = fresh.lessons.filter((l) => l.node_id === n.id);
          const summary = classifyNodeCompletion(n, nLessons, qByLesson, STRICT_QUESTIONS_PER_LESSON);
          return { node: n, summary };
        });

        for (const item of evals) {
          if (isRecordLocked(item.node.is_locked)) continue;
          const oldType = (item.node.node_type || '').trim().toLowerCase();
          if (oldType !== 'complete' && item.summary.status === 'complete' && cleanIds.includes(item.node.id)) {
            promotedTitles.push(item.node.title);
          }
        }

        const lockedSlots = new Set(
          evals.filter((e) => isRecordLocked(e.node.is_locked)).map((e) => e.node.order_index)
        );
        const unlocked = evals.filter((e) => !isRecordLocked(e.node.is_locked));
        const completeNodes = unlocked.filter((e) => !isSpecialCurriculumNode(e.node.node_type) && e.summary.status === 'complete');
        const incompleteNodes = unlocked.filter((e) => !isSpecialCurriculumNode(e.node.node_type) && e.summary.status !== 'complete');
        const specialNodes = unlocked.filter((e) => isSpecialCurriculumNode(e.node.node_type));
        const ordered = [...completeNodes, ...incompleteNodes, ...specialNodes];

        let nextSlot = 1;
        for (const { node, summary } of ordered) {
          while (lockedSlots.has(nextSlot)) nextSlot += 1;
          const targetOrder = nextSlot;
          nextSlot += 1;
          const targetType = summary.status === 'special' ? (node.node_type || 'milestone') : summary.targetDbNodeType;
          if (node.order_index !== targetOrder || (node.node_type || '').trim() !== targetType) {
            const payload: Record<string, unknown> = {
              node_type: targetType,
              order_index: targetOrder,
            };
            if (targetType === 'complete') payload.icon_name = 'star';
            else if (targetType === 'incomplete') payload.icon_name = 'clock';
            await supabase.from('nodes').update(payload).eq('id', node.id);
          }
        }
      }

      if (promotedTitles.length > 0) {
        toast(
          'success',
          'Promoted to Complete Node!',
          `${promotedTitles.join(', ')} reached all 5 lessons × 25 questions and moved to Complete Nodes.`
        );
      }
    },
    [toast]
  );

  useEffect(() => {
    const init = async () => {
      const loaded = await fetchData();

      // Check for pending staged rows from AI PDF Extractor
      if (typeof window !== 'undefined') {
        const pendingExam = sessionStorage.getItem('prashnix_pending_exam_title');
        if (pendingExam) {
          setDetectedExamTitle(pendingExam);
          setConsolidateCustomTitle(pendingExam);
        }

        const pendingStrategy = sessionStorage.getItem('prashnix_pending_routing_strategy');
        if (pendingStrategy === 'single_unit' || pendingStrategy === 'smart_difficulty') {
          setRoutingStrategy(pendingStrategy);
        }
        const pendingUnit = sessionStorage.getItem('prashnix_pending_manual_unit_title');
        if (pendingUnit) {
          setManualUnitTitle(pendingUnit);
        }

        const pendingStaged = sessionStorage.getItem('prashnix_pending_staged_import');
        if (pendingStaged) {
          try {
            const parsed = JSON.parse(pendingStaged);
            if (Array.isArray(parsed) && parsed.length > 0) {
              sessionStorage.removeItem('prashnix_pending_staged_import');

              // Run live DB & intra-batch duplicate detection on incoming PDF Extractor questions
              const dbLessonMap = new Map<string, string>();
              const uById = new Map(loaded.units.map((u) => [u.id, u]));
              const nById = new Map(loaded.nodes.map((n) => [n.id, n]));
              for (const l of loaded.lessons) {
                const n = nById.get(l.node_id);
                const u = n ? uById.get(n.unit_id) : undefined;
                dbLessonMap.set(
                  l.id,
                  `${u?.title || 'Unit'} > ${n?.title || 'Node'} > ${l.title}`
                );
              }
              const dbNormMap = new Map<string, string>();
              for (const q of loaded.questions) {
                const norm = normalizeQuestionText(q.content?.text || '');
                if (!norm) continue;
                const loc = q.lesson_id
                  ? dbLessonMap.get(q.lesson_id) || 'Curriculum'
                  : q.content?.waiting_pool
                  ? 'Pending Auto-Fit Pool'
                  : 'Question Bank (Global Pool)';
                dbNormMap.set(norm, loc);
              }
              const seenInBatch = new Map<string, number>();
              const deduped: StagedImportRow[] = parsed.map((row: StagedImportRow, idx: number) => {
                const norm = normalizeQuestionText(row.questionText || '');
                if (norm && dbNormMap.has(norm)) {
                  return {
                    ...row,
                    isDuplicate: true,
                    duplicateType: 'database' as const,
                    existingLocation: dbNormMap.get(norm),
                    status: 'conflict_pending' as const,
                  };
                }
                if (norm && seenInBatch.has(norm)) {
                  return {
                    ...row,
                    isDuplicate: true,
                    duplicateType: 'csv' as const,
                    existingLocation: `Duplicate inside extracted PDF (row #${seenInBatch.get(norm)})`,
                    status: 'conflict_pending' as const,
                  };
                }
                if (norm) seenInBatch.set(norm, idx + 1);
                return row;
              });

              const dupCount = deduped.filter((r) => r.isDuplicate).length;
              setStagedRows(deduped);
              setIsMegaCurriculum(true);
              setHierarchyMode('auto_fit');
              setStagingTab(dupCount > 0 ? 'duplicates' : 'hierarchy');
              setShowStagingModal(true);
            }
          } catch (e) {
            console.error('Failed to load pending staged questions:', e);
          }
        }
      }
    };
    void init();
  }, [fetchData]);

  // Select Item for Right Panel
  const selectItem = async (type: 'unit' | 'node' | 'lesson', item: any) => {
    setSelection({ type, item });
    setEditForm({ ...item });

    if (type === 'lesson') {
      setLoadingQuestions(true);
      const { data } = await supabase
        .from('questions')
        .select('*')
        .eq('lesson_id', item.id)
        .order('created_at', { ascending: true });
      const sorted = sortQuestionsEasyToHard(
        ((data || []) as QuestionItem[]).map((q, idx) => ({
          ...q,
          difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
          questionNumber: idx + 1,
        }))
      );
      setLessonQuestions(sorted);
      setLoadingQuestions(false);
    }
  };

  // Update Item in DB
  const handleUpdate = async () => {
    if (!selection) return;
    setActionLoading(true);
    try {
      const table =
        selection.type === 'unit'
          ? 'units'
          : selection.type === 'node'
          ? 'nodes'
          : 'lessons';
      const { id: _id, ...payload } = editForm;
      const { error } = await supabase.from(table).update(payload).eq('id', selection.item.id);
      if (error) throw error;

      await fetchData();
      setSelection({ type: selection.type, item: editForm });
      toast('success', 'Updated Successfully', `${selection.type.toUpperCase()} settings have been saved.`);
    } catch (err: unknown) {
      toast('error', 'Update Failed', formatErrorMessage(err, 'Unknown error'));
    } finally {
      setActionLoading(false);
    }
  };

  // Manual Admin-only Lock / Unlock Toggles (Audit & Auto-Pack + PDF Auto-Fit never overwrite)
  const handleToggleUnitLock = async (unit: Unit) => {
    const nextLocked = !isRecordLocked(unit.is_locked);
    setActionLoading(true);
    try {
      const { error } = await supabase
        .from('units')
        .update({ is_locked: nextLocked })
        .eq('id', unit.id);
      if (error) throw error;

      setUnits((prev) =>
        prev.map((u) => (u.id === unit.id ? { ...u, is_locked: nextLocked } : u))
      );
      if (selection?.type === 'unit' && selection.item.id === unit.id) {
        setSelection({ type: 'unit', item: { ...selection.item, is_locked: nextLocked } });
        setEditForm((prev: Record<string, unknown>) => ({ ...prev, is_locked: nextLocked }));
      }
      toast(
        'success',
        nextLocked ? 'Unit Locked' : 'Unit Unlocked',
        nextLocked
          ? `"${unit.title}" is now frozen from Audit & Auto-Pack. Manual editing still works.`
          : `"${unit.title}" is unlocked and can now be packed or extended.`
      );
    } catch (err: unknown) {
      toast('error', 'Lock Update Failed', formatErrorMessage(err, 'Unknown error'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleNodeLock = async (node: NodeItem) => {
    const nextLocked = !isRecordLocked(node.is_locked);
    setActionLoading(true);
    try {
      const { error } = await supabase
        .from('nodes')
        .update({ is_locked: nextLocked })
        .eq('id', node.id);
      if (error) throw error;

      setNodes((prev) =>
        prev.map((n) => (n.id === node.id ? { ...n, is_locked: nextLocked } : n))
      );
      if (selection?.type === 'node' && selection.item.id === node.id) {
        setSelection({ type: 'node', item: { ...selection.item, is_locked: nextLocked } });
        setEditForm((prev: Record<string, unknown>) => ({ ...prev, is_locked: nextLocked }));
      }
      toast(
        'success',
        nextLocked ? 'Node Locked' : 'Node Unlocked',
        nextLocked
          ? `"${node.title}" is frozen from Audit & Auto-Pack. Manual edits stay enabled.`
          : `"${node.title}" is unlocked for Audit & Auto-Pack.`
      );
    } catch (err: unknown) {
      toast('error', 'Lock Update Failed', formatErrorMessage(err, 'Unknown error'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleNodeCompleteStatus = async (node: NodeItem) => {
    const dbIsComplete = (node.node_type || '').trim().toLowerCase() === 'complete';
    const nextType = dbIsComplete ? 'incomplete' : 'complete';
    setActionLoading(true);
    try {
      const { error } = await supabase
        .from('nodes')
        .update({ node_type: nextType })
        .eq('id', node.id);
      if (error) throw error;

      setNodes((prev) =>
        prev.map((n) => (n.id === node.id ? { ...n, node_type: nextType } : n))
      );
      if (selection?.type === 'node' && selection.item.id === node.id) {
        setSelection({ type: 'node', item: { ...selection.item, node_type: nextType } });
        setEditForm((prev: Record<string, unknown>) => ({ ...prev, node_type: nextType }));
      }
      toast(
        'success',
        nextType === 'complete' ? 'Node Marked Complete (Live)' : 'Node Marked Incomplete (Hidden)',
        nextType === 'complete'
          ? `"${node.title}" is now visible to app users.`
          : `"${node.title}" is now hidden from app users.`
      );
    } catch (err: unknown) {
      toast('error', 'Status Update Failed', formatErrorMessage(err, 'Unknown error'));
    } finally {
      setActionLoading(false);
    }
  };

  // Delete Unit/Node/Lesson
  const handleDelete = (table: string, id: string) => {
    confirm({
      title: `Delete ${selection?.type || 'item'}?`,
      message: `Are you sure you want to delete this ${selection?.type}? It will permanently delete all nested content and cannot be undone.`,
      confirmText: 'Yes, Delete',
      isDestructive: true,
      onConfirm: async () => {
        try {
          const { error } = await supabase.from(table).delete().eq('id', id);
          if (error) throw error;
          if (selection?.item.id === id) setSelection(null);
          await fetchData();
          toast('success', 'Deleted Successfully', `${table.slice(0, -1)} has been deleted.`);
        } catch (err: unknown) {
          toast('error', 'Delete Failed', formatErrorMessage(err, 'Unknown error'));
        }
      },
    });
  };

  // Delete Single Question
  const handleDeleteQuestion = (id: string) => {
    confirm({
      title: 'Delete Question?',
      message: 'Are you sure you want to delete this question? It will be removed from this lesson.',
      confirmText: 'Delete Question',
      isDestructive: true,
      onConfirm: async () => {
        try {
          const targetQuestion =
            lessonQuestions.find((q) => q.id === id) || allQuestions.find((q) => q.id === id);
          const parentLesson = lessons.find((l) => l.id === targetQuestion?.lesson_id);
          const { error } = await supabase.from('questions').delete().eq('id', id);
          if (error) throw error;
          setLessonQuestions((prev) => prev.filter((q) => q.id !== id));
          setAllQuestions((prev) => prev.filter((q) => q.id !== id));
          if (parentLesson?.node_id) {
            await syncAffectedNodeStatuses([parentLesson.node_id]);
            await fetchData();
          }
          toast('success', 'Question Deleted', 'The question was removed from this lesson.');
        } catch (err: unknown) {
          toast('error', 'Delete Failed', formatErrorMessage(err, 'Unknown error'));
        }
      },
    });
  };

  // Open manual add modals
  const openModal = (
    type: 'unit' | 'node' | 'lesson' | 'question',
    parentId: string | null = null
  ) => {
    setErrorMsg(null);
    setSelectedParentId(parentId);
    setEditingQuestionId(null);
    setAddForm({
      title: '',
      theme_color: '#4f46e5',
      node_type: 'incomplete',
      animation_preset: 'heartbeat',
      info_note: '',
    });
    setAddQuestionForm({
      question_text: '',
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct_option: 'A',
      explanation: '',
      subject: 'gk',
      difficulty_level: 3,
    });
    setActiveModal(type);
  };

  // Open edit modal for an existing question
  const openEditQuestionModal = (q: any) => {
    setErrorMsg(null);
    setEditingQuestionId(q.id);
    setSelectedParentId(q.lesson_id);

    const opts = q.content?.options || [];
    setAddQuestionForm({
      question_text: q.content?.text || '',
      option_a: opts[0] || '',
      option_b: opts[1] || '',
      option_c: opts[2] || '',
      option_d: opts[3] || '',
      correct_option:
        q.correct_answer === opts[0]
          ? 'A'
          : q.correct_answer === opts[1]
          ? 'B'
          : q.correct_answer === opts[2]
          ? 'C'
          : q.correct_answer === opts[3]
          ? 'D'
          : 'A',
      explanation: q.content?.explanation || '',
      subject: normalizeSubject(q.content?.subject_tag, q.content?.text),
      difficulty_level: normalizeDifficulty(q.content?.difficulty_level, 3),
    });
    setActiveModal('question');
  };

  // Helper for formatting question & explanation prompt
  const getFormattedPrompt = (
    text: string,
    options: string[],
    correctAnswer: string,
    existingExplanation?: string
  ) => {
    const optionsText = options
      .map((opt, i) => `${String.fromCharCode(65 + i)}) ${opt}`)
      .join('\n');

    const normAns = (correctAnswer || '').trim();
    let correctDisplay = normAns;
    options.forEach((opt, i) => {
      const letter = String.fromCharCode(65 + i);
      const num = String(i + 1);
      if (normAns === opt || normAns.toUpperCase() === letter || normAns === num) {
        correctDisplay = `${letter}) ${opt}`;
      }
    });

    const explanationPart = existingExplanation?.trim()
      ? `${existingExplanation.trim()}\n\n(Prompt: Give me a small explanation of the correct answer.)`
      : 'Give me a small explanation of the correct answer.';

    return `Question:\n${text}\n\nOptions:\n${optionsText}\n\nCorrect Answer:\n${correctDisplay}\n\nExplanation:\n${explanationPart}`;
  };

  const handleCopyQuestionPrompt = async (
    qId: string,
    text: string,
    options: string[],
    correctAnswer: string,
    explanation?: string
  ) => {
    const formatted = getFormattedPrompt(text, options, correctAnswer, explanation);
    try {
      await navigator.clipboard.writeText(formatted);
      setCopiedQuestionId(qId);
      toast(
        'success',
        'AI Prompt Copied!',
        'Question, options, answer, and explanation prompt copied to clipboard.'
      );
      setTimeout(() => {
        setCopiedQuestionId((curr) => (curr === qId ? null : curr));
      }, 2000);
    } catch (err: unknown) {
      toast('error', 'Copy Failed', err instanceof Error ? err.message : 'Clipboard access denied.');
    }
  };

  const copyModalQuestionPrompt = async () => {
    const opts = [
      addQuestionForm.option_a,
      addQuestionForm.option_b,
      addQuestionForm.option_c,
      addQuestionForm.option_d,
    ].filter(Boolean);

    const letter = addQuestionForm.correct_option?.toUpperCase() || 'A';
    let correctText = '';
    if (letter === 'A') correctText = addQuestionForm.option_a;
    else if (letter === 'B') correctText = addQuestionForm.option_b;
    else if (letter === 'C') correctText = addQuestionForm.option_c;
    else if (letter === 'D') correctText = addQuestionForm.option_d;

    const correctDisplay = correctText ? `${letter}) ${correctText}` : `Option ${letter}`;

    await handleCopyQuestionPrompt(
      editingQuestionId || 'modal_question',
      addQuestionForm.question_text,
      opts,
      correctDisplay,
      addQuestionForm.explanation
    );
  };

  const QUESTIONS_PER_LESSON = 25;

  // Helper to sort node questions Easy -> Hard and partition into 25-question lessons.
  const partitionNodeQuestions = (
    nodeQuestions: StagedImportRow[],
    targetLessonsCount: number,
    mode: 'auto_fit' | 'auto_partition' | 'strict_csv',
    allowPartial: boolean = allowPartialFinalLesson
  ): {
    lessons: { lessonTitle: string; lessonIndex: number; rows: StagedImportRow[] }[];
    abortedRows: StagedImportRow[];
  } => {
    const sortedNodeQuestions = sortQuestionsEasyToHard(nodeQuestions);

    if (mode === 'strict_csv') {
      const lessonMap = new Map<string, StagedImportRow[]>();
      for (const row of sortedNodeQuestions) {
        const title = row.lessonTitle || 'Lesson 1';
        if (!lessonMap.has(title)) lessonMap.set(title, []);
        lessonMap.get(title)!.push(row);
      }
      let idx = 1;
      const lessons: { lessonTitle: string; lessonIndex: number; rows: StagedImportRow[] }[] = [];
      const abortedRows: StagedImportRow[] = [];

      lessonMap.forEach((rows, title) => {
        const sortedLessonRows = sortQuestionsEasyToHard(rows);
        if (sortedLessonRows.length < QUESTIONS_PER_LESSON && !allowPartial) {
          abortedRows.push(...sortedLessonRows);
        } else {
          lessons.push({
            lessonTitle: title,
            lessonIndex: idx++,
            rows: sortedLessonRows.slice(0, QUESTIONS_PER_LESSON),
          });
          if (sortedLessonRows.length > QUESTIONS_PER_LESSON) {
            abortedRows.push(...sortedLessonRows.slice(QUESTIONS_PER_LESSON));
          }
        }
      });
      return { lessons, abortedRows };
    }

    // Auto-partition mode: chunk Easy -> Hard into 25-Q lessons
    const fullLessonCount = Math.floor(sortedNodeQuestions.length / QUESTIONS_PER_LESSON);
    const hasPartial = sortedNodeQuestions.length % QUESTIONS_PER_LESSON > 0 && allowPartial;
    const totalNeeded = fullLessonCount + (hasPartial ? 1 : 0);
    const maxLessons = targetLessonsCount > 0 ? targetLessonsCount : 999;
    const numLessons = Math.min(maxLessons, totalNeeded);

    const lessons: { lessonTitle: string; lessonIndex: number; rows: StagedImportRow[] }[] = [];
    let totalAllocated = 0;

    for (let i = 0; i < numLessons; i++) {
      const defaultName = DEFAULT_LESSON_TITLES[i] || `सराव भाग ${i + 1}`;
      const slice = sortedNodeQuestions.slice(i * QUESTIONS_PER_LESSON, (i + 1) * QUESTIONS_PER_LESSON);
      totalAllocated += slice.length;
      lessons.push({
        lessonTitle: `Lesson ${i + 1}: ${defaultName}`,
        lessonIndex: i + 1,
        rows: slice,
      });
    }

    const abortedRows = sortedNodeQuestions.slice(totalAllocated);
    return { lessons, abortedRows };
  };

  // Consolidate staged questions into Structured 5-Lesson Nodes & Units (8 Nodes max)
  const handleConsolidateQuestions = (mode: 'exam' | 'unit') => {
    if (stagedRows.length === 0) return;

    if (mode === 'exam') {
      const examName =
        consolidateCustomTitle.trim() ||
        detectedExamTitle.trim() ||
        (stagedRows[0]?.districtTag
          ? `${stagedRows[0]?.districtTag} पोलीस भरती सराव पेपर ${stagedRows[0]?.pyqYear || ''}`.trim()
          : stagedRows[0]?.nodeTitle || 'पोलीस भरती संपूर्ण सराव प्रश्नपत्रिका');

      const examUnit = 'पोलीस भरती PYQ प्रश्नपत्रिका';
      const approvedCount = stagedRows.filter((r) => r.status !== 'skipped').length;
      const totalUnits = Math.max(1, Math.ceil(approvedCount / 1000));
      const totalNodes = Math.max(1, Math.ceil(approvedCount / 125));

      let activeIdx = 0;
      setStagedRows((prev) =>
        prev.map((r) => {
          if (r.status === 'skipped') return r;
          const currentIdx = activeIdx++;
          const globalLessonIdx = Math.floor(currentIdx / 25);
          const globalNodeIdx = Math.floor(globalLessonIdx / 5);
          const globalUnitIdx = Math.floor(globalNodeIdx / 8);
          const nodeInUnitIdx = (globalNodeIdx % 8) + 1;
          const lessonInNodeIdx = (globalLessonIdx % 5) + 1;

          const unitTitle = totalUnits > 1 ? `${examUnit} - भाग ${globalUnitIdx + 1}` : examUnit;
          const nodeTitle =
            totalNodes > 1
              ? `${examName} - घटक ${nodeInUnitIdx} (संच ${globalNodeIdx + 1})`
              : examName;
          const lessonTitle = `Lesson ${lessonInNodeIdx}: ${
            DEFAULT_LESSON_TITLES[lessonInNodeIdx - 1] || `सराव भाग ${lessonInNodeIdx}`
          }`;

          return {
            ...r,
            unitTitle,
            nodeTitle,
            lessonTitle,
            status: 'valid' as const,
          };
        })
      );

      const fullLessons = Math.floor(approvedCount / 25);
      toast(
        'success',
        'Consolidated into 5-Lesson Nodes & Units!',
        `Structured ${approvedCount} questions into ${totalUnits} Unit(s), ${totalNodes} Node(s) (max 5 lessons), and ${fullLessons} Lessons (25 Qs each).`
      );
    } else {
      // Consolidate by Unit: combine questions in each unit into structured 5-lesson nodes
      const approvedCount = stagedRows.filter((r) => r.status !== 'skipped').length;
      let activeIdx = 0;
      setStagedRows((prev) =>
        prev.map((r) => {
          if (r.status === 'skipped') return r;
          const currentIdx = activeIdx++;
          const nodeIdx = Math.floor(currentIdx / 125) + 1;
          const lessonIdx = (Math.floor(currentIdx / 25) % 5) + 1;
          return {
            ...r,
            nodeTitle: `${r.unitTitle} - घटक ${nodeIdx}`,
            lessonTitle: `Lesson ${lessonIdx}: ${
              DEFAULT_LESSON_TITLES[lessonIdx - 1] || `सराव भाग ${lessonIdx}`
            }`,
            status: 'valid' as const,
          };
        })
      );
      toast(
        'success',
        'Consolidated by Unit!',
        `Combined ${approvedCount} questions into structured 5-lesson nodes.`
      );
    }
  };

  // Deterministic Multi-Subject 5x25 Easy -> Hard packing for a single Node (never creates 0-Q dummy lessons)
  const handleRebalanceNode = async (nodeId: string) => {
    const targetNode = nodes.find((n) => n.id === nodeId);
    const parentUnit = targetNode ? units.find((u) => u.id === targetNode.unit_id) : undefined;
    if (isRecordLocked(targetNode?.is_locked) || isRecordLocked(parentUnit?.is_locked)) {
      customAlert(
        'Locked from Auto-Pack',
        `"${targetNode?.title || 'This node'}" is locked${
          isRecordLocked(parentUnit?.is_locked) ? ` (parent Unit "${parentUnit?.title}" is locked)` : ''
        }. Unlock it first if you want Auto-Pack to reorganize it, or continue editing its questions manually.`,
        'info'
      );
      return;
    }

    confirm({
      title: `Auto-Pack "${targetNode?.title || 'Node'}" (5×25 Multi-Subject)?`,
      message: `Deterministically sorts all existing questions Easy → Hard into the 5-Lesson Multi-Subject layout (L1 Marathi, L2 GK, L3 Maths, L4 Reasoning, L5 Mixed Boss — 25 Qs each), auto-promotes to Complete if all 5 slots fill, removes empty 0-Q lessons, and cascades surplus to a new Incomplete node if needed.`,
      confirmText: 'Auto-Pack Multi-Subject',
      onConfirm: async () => {
        setActionLoading(true);
        try {
          const freshSnapshot = await fetchFullCurriculumSnapshot();
          const repairPlan = planDeterministicCurriculumRepair(freshSnapshot, {
            scopeNodeId: nodeId,
            questionsPerLesson: STRICT_QUESTIONS_PER_LESSON,
          });
          await executeRepairCurriculumPlan(repairPlan);
          await fetchData();
          toast(
            'success',
            repairPlan.summary.promotedNodesCount > 0
              ? 'Node Packed & Promoted to Complete!'
              : 'Node Packed Deterministically!',
            `Packed ${repairPlan.summary.totalQuestionsRepacked} Qs into ${repairPlan.summary.completeNodesAfter} Complete + ${repairPlan.summary.incompleteNodesAfter} Incomplete node(s) (${repairPlan.summary.full25LessonsAfter} full 25-Q slots)${
              repairPlan.summary.deletedEmptyLessons > 0
                ? `, cleaned ${repairPlan.summary.deletedEmptyLessons} empty lesson(s)`
                : ''
            }.`
          );
        } catch (err: unknown) {
          toast('error', 'Pack Failed', formatErrorMessage(err, 'Unknown error'));
        } finally {
          setActionLoading(false);
        }
      },
    });
  };

  // Opens deterministic Audit & Auto-Pack preview across the entire curriculum
  const handleRebalanceAllNodes = async () => {
    setActionLoading(true);
    try {
      const freshSnapshot = await fetchFullCurriculumSnapshot();
      const repairPlan = planDeterministicCurriculumRepair(freshSnapshot, {
        questionsPerLesson: STRICT_QUESTIONS_PER_LESSON,
      });
      setRepairPreviewPlan(repairPlan);
      setShowRepairModal(true);
    } catch (err: unknown) {
      toast('error', 'Audit Failed', formatErrorMessage(err, 'Unknown error'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmRepairPlan = async () => {
    if (!repairPreviewPlan) return;
    setActionLoading(true);
    try {
      await executeRepairCurriculumPlan(repairPreviewPlan, (msg) => setImportProgress(msg));
      setShowRepairModal(false);
      setRepairPreviewPlan(null);
      await fetchData();
      toast(
        'success',
        'Curriculum Audited & Repacked!',
        `Built ${repairPreviewPlan.summary.completeNodesAfter} Complete + ${repairPreviewPlan.summary.incompleteNodesAfter} Incomplete nodes (${repairPreviewPlan.summary.movedQuestionsCount} Q moves, ${repairPreviewPlan.summary.updatedNodes} node updates, ${repairPreviewPlan.summary.deletedEmptyLessons} empty lessons removed).`
      );
    } catch (err: unknown) {
      toast('error', 'Repair Failed', formatErrorMessage(err, 'Unknown error'));
    } finally {
      setImportProgress(null);
      setActionLoading(false);
    }
  };

  // --- AUTO-CASCADE & SPLIT NODE ---
  // Takes any node with > 5 lessons and cascades excess lessons into new nodes (5 lessons each) and units (max 8 nodes)
  const handleAutoCascadeNode = async (nodeId: string) => {
    const sourceNode = nodes.find((n) => n.id === nodeId);
    if (!sourceNode) return;
    const parentUnit = units.find((u) => u.id === sourceNode.unit_id);
    if (isRecordLocked(sourceNode.is_locked) || isRecordLocked(parentUnit?.is_locked)) {
      customAlert(
        'Locked from Auto-Cascade',
        `"${sourceNode.title}" is locked. Unlock it first if you want Auto-Cascade to split its lessons.`,
        'info'
      );
      return;
    }

    const nodeLessons = lessons
      .filter((l) => l.node_id === nodeId)
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

    if (nodeLessons.length <= 5) {
      customAlert(
        'Node within Limits',
        `This node has ${nodeLessons.length} lessons, which already complies with the 5-lesson limit. No cascade needed.`,
        'info'
      );
      return;
    }

    const excessCount = nodeLessons.length - 5;
    const newNodesNeeded = Math.ceil(excessCount / 5);

    confirm({
      title: `Auto-Cascade Node "${sourceNode.title}"?`,
      message: `This node currently has ${nodeLessons.length} lessons (limit is 5 lessons per node).

Auto-Cascade will:
1. Keep the first 5 lessons in this node ("${sourceNode.title}").
2. Group the remaining ${excessCount} lessons into ${newNodesNeeded} new node(s) (5 lessons each).
3. Place nodes under the current Unit (max 8 nodes).
4. If the Unit reaches 8 nodes, automatically create/use the next Unit!

Do you want to proceed?`,
      confirmText: `Cascade into ${newNodesNeeded + 1} Nodes`,
      onConfirm: async () => {
        setActionLoading(true);
        try {
          const [uRes, nRes, lRes] = await Promise.all([
            supabase.from('units').select('*').order('order_index', { ascending: true }),
            supabase.from('nodes').select('*').order('order_index', { ascending: true }),
            supabase.from('lessons').select('*').order('order_index', { ascending: true }),
          ]);

          const freshUnits = uRes.data ? [...uRes.data] : [...units];
          const freshNodes = nRes.data ? [...nRes.data] : [...nodes];
          const freshLessons = lRes.data ? [...lRes.data] : [...lessons];

          const sourceUnit = freshUnits.find((u) => u.id === sourceNode.unit_id) || freshUnits[0];

          // 1. Keep first 5 lessons in sourceNode and re-index them 1..5
          for (let i = 0; i < 5; i++) {
            const l = nodeLessons[i];
            const newDisplayId = `${sourceNode.display_id}.${i + 1}`;
            await supabase
              .from('lessons')
              .update({ order_index: i + 1, display_id: newDisplayId })
              .eq('id', l.id);
          }

          // 2. Cascade remaining lessons in chunks of 5
          const remainingLessons = nodeLessons.slice(5);
          let activeUnit = sourceUnit;
          let activeUnitNodes = freshNodes.filter((n) => n.unit_id === activeUnit.id);
          let partNumber = 2;

          for (let i = 0; i < remainingLessons.length; i += 5) {
            const chunk = remainingLessons.slice(i, i + 5);

            // If current unit already has 8 nodes, spill over into next unit
            if (activeUnitNodes.length >= 8) {
              const nextUnitOrder =
                freshUnits.length > 0 ? Math.max(...freshUnits.map((u) => u.order_index || 0)) + 1 : 1;
              const newUnitDisplayId = nextUnitOrder.toString().padStart(2, '0');

              const { data: newUnit, error: uErr } = await supabase
                .from('units')
                .insert({
                  title: `${sourceUnit.title} (Part ${freshUnits.length + 1})`,
                  display_id: newUnitDisplayId,
                  theme_color: sourceUnit.theme_color || '#4f46e5',
                  order_index: nextUnitOrder,
                })
                .select()
                .single();
              if (uErr) throw uErr;

              freshUnits.push(newUnit);
              activeUnit = newUnit;
              activeUnitNodes = [];
            }

            // Create new node under activeUnit
            const nextNodeOrder =
              activeUnitNodes.length > 0
                ? Math.max(...activeUnitNodes.map((n) => n.order_index || 0)) + 1
                : 1;
            const newNodeDisplayId = `${activeUnit.display_id}.${nextNodeOrder}`;

            const { data: newNode, error: nErr } = await supabase
              .from('nodes')
              .insert({
                unit_id: activeUnit.id,
                title: `${sourceNode.title} (Part ${partNumber})`,
                display_id: newNodeDisplayId,
                node_type: sourceNode.node_type || 'learning',
                animation_preset: sourceNode.animation_preset || 'heartbeat',
                icon_name: sourceNode.icon_name || 'star',
                info_note: sourceNode.info_note || '',
                order_index: nextNodeOrder,
              })
              .select()
              .single();
            if (nErr) throw nErr;

            freshNodes.push(newNode);
            activeUnitNodes.push(newNode);
            partNumber++;

            // Move the lessons in this chunk into newNode
            for (let lIdx = 0; lIdx < chunk.length; lIdx++) {
              const lesson = chunk[lIdx];
              const lessonDisplayId = `${newNode.display_id}.${lIdx + 1}`;
              const { error: lErr } = await supabase
                .from('lessons')
                .update({
                  node_id: newNode.id,
                  order_index: lIdx + 1,
                  display_id: lessonDisplayId,
                })
                .eq('id', lesson.id);
              if (lErr) throw lErr;
            }
          }

          await fetchData();
          toast(
            'success',
            'Auto-Cascade Completed!',
            `Split ${nodeLessons.length} lessons into ${newNodesNeeded + 1} nodes of 5 lessons each across units.`
          );
        } catch (err: unknown) {
          toast('error', 'Cascade Failed', formatErrorMessage(err, 'Unknown error'));
        } finally {
          setActionLoading(false);
        }
      },
    });
  };

  // --- MOVE LESSON(S) & MOVE NODE ---
  const handleMoveLesson = async (lessonIds: string[], targetNodeId: string) => {
    if (!lessonIds || lessonIds.length === 0 || !targetNodeId) return;

    const targetNode = nodes.find((n) => n.id === targetNodeId);
    if (!targetNode) return;

    const targetNodeLessons = lessons.filter((l) => l.node_id === targetNodeId);
    const newTotal = targetNodeLessons.length + lessonIds.length;

    if (newTotal > 5) {
      const proceed = await new Promise<boolean>((resolve) => {
        confirm({
          title: 'Target Node Exceeds 5 Lessons Limit',
          message: `Target node "${targetNode.title}" currently has ${targetNodeLessons.length} lessons. Adding ${lessonIds.length} lesson(s) will make it ${newTotal}/5 lessons. Do you still want to move?`,
          confirmText: 'Move Anyway',
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
      if (!proceed) return;
    }

    setActionLoading(true);
    try {
      let nextOrder =
        targetNodeLessons.length > 0
          ? Math.max(...targetNodeLessons.map((l) => l.order_index || 0)) + 1
          : 1;

      for (const lId of lessonIds) {
        const lessonDisplayId = `${targetNode.display_id}.${nextOrder}`;
        const { error } = await supabase
          .from('lessons')
          .update({
            node_id: targetNodeId,
            order_index: nextOrder,
            display_id: lessonDisplayId,
          })
          .eq('id', lId);
        if (error) throw error;
        nextOrder++;
      }

      await syncAffectedNodeStatuses([targetNodeId, ...lessonIds.map((id) => lessons.find((l) => l.id === id)?.node_id || '')]);
      setMoveModal(null);
      setSelectedLessonIds(new Set());
      await fetchData();
      toast(
        'success',
        'Lesson(s) Moved!',
        `Successfully moved ${lessonIds.length} lesson(s) to "${targetNode.title}".`
      );
    } catch (err: unknown) {
      toast('error', 'Move Failed', formatErrorMessage(err, 'Unknown error'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleMoveNode = async (nodeId: string, targetUnitId: string) => {
    const sourceNode = nodes.find((n) => n.id === nodeId);
    const targetUnit = units.find((u) => u.id === targetUnitId);
    if (!sourceNode || !targetUnit) return;

    const targetUnitNodes = nodes.filter((n) => n.unit_id === targetUnitId);
    if (targetUnitNodes.length >= 8) {
      const proceed = await new Promise<boolean>((resolve) => {
        confirm({
          title: 'Target Unit Exceeds 8 Nodes Limit',
          message: `Target unit "${targetUnit.title}" currently has ${targetUnitNodes.length} nodes (limit is 8). Moving this node here will make it ${targetUnitNodes.length + 1}/8 nodes. Do you still want to proceed?`,
          confirmText: 'Move Anyway',
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
      if (!proceed) return;
    }

    setActionLoading(true);
    try {
      const nextNodeOrder =
        targetUnitNodes.length > 0
          ? Math.max(...targetUnitNodes.map((n) => n.order_index || 0)) + 1
          : 1;
      const newNodeDisplayId = `${targetUnit.display_id}.${nextNodeOrder}`;

      const { error: nErr } = await supabase
        .from('nodes')
        .update({
          unit_id: targetUnitId,
          order_index: nextNodeOrder,
          display_id: newNodeDisplayId,
        })
        .eq('id', nodeId);
      if (nErr) throw nErr;

      // Update display_id of all child lessons
      const nodeLessons = lessons.filter((l) => l.node_id === nodeId);
      for (const l of nodeLessons) {
        await supabase
          .from('lessons')
          .update({
            display_id: `${newNodeDisplayId}.${l.order_index}`,
          })
          .eq('id', l.id);
      }

      setMoveModal(null);
      await fetchData();
      toast('success', 'Node Moved!', `Node moved to Unit "${targetUnit.title}".`);
    } catch (err: unknown) {
      toast('error', 'Move Failed', formatErrorMessage(err, 'Unknown error'));
    } finally {
      setActionLoading(false);
    }
  };

  const openMoveModal = (
    type: 'lesson' | 'node' | 'batch_lessons',
    itemId: string | string[],
    sourceParentId: string,
    title: string
  ) => {
    const itemIds = Array.isArray(itemId) ? itemId : [itemId];
    const defaultUnit = units[0]?.id || '';
    const defaultNodes = nodes.filter((n) => n.unit_id === defaultUnit);
    const defaultNode = defaultNodes[0]?.id || '';

    setMoveModal({
      type,
      itemIds,
      sourceParentId,
      targetUnitId: defaultUnit,
      targetNodeId: defaultNode,
      title,
    });
  };

  // Drag and Drop event handlers
  const handleDragStart = (
    e: React.DragEvent,
    type: 'lesson' | 'node',
    id: string,
    sourceParentId: string,
    title: string
  ) => {
    e.dataTransfer.setData('application/json', JSON.stringify({ type, id, sourceParentId, title }));
    e.dataTransfer.effectAllowed = 'move';
    setDraggedItem({ type, id, sourceParentId, title });
  };

  const handleDragEnd = () => {
    setDraggedItem(null);
    setDragOverTargetId(null);
  };

  const handleDropOnNode = (e: React.DragEvent, targetNodeId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverTargetId(null);

    try {
      const dataStr = e.dataTransfer.getData('application/json');
      if (!dataStr) return;
      const data = JSON.parse(dataStr);
      if (data.type === 'lesson' && data.sourceParentId !== targetNodeId) {
        handleMoveLesson([data.id], targetNodeId);
      }
    } catch (err) {
      console.error('Drop error on node:', err);
    } finally {
      setDraggedItem(null);
    }
  };

  const handleDropOnUnit = (e: React.DragEvent, targetUnitId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverTargetId(null);

    try {
      const dataStr = e.dataTransfer.getData('application/json');
      if (!dataStr) return;
      const data = JSON.parse(dataStr);
      if (data.type === 'node' && data.sourceParentId !== targetUnitId) {
        handleMoveNode(data.id, targetUnitId);
      }
    } catch (err) {
      console.error('Drop error on unit:', err);
    } finally {
      setDraggedItem(null);
    }
  };

  // Save manual add / edit
  const handleSaveAdd = async () => {
    if (activeModal !== 'question' && !addForm.title.trim())
      return setErrorMsg('Title is required.');
    if (activeModal === 'question' && !addQuestionForm.question_text.trim())
      return setErrorMsg('Question text is required.');

    setActionLoading(true);
    try {
      if (activeModal === 'unit') {
        let nextOrder =
          units.length > 0 ? Math.max(...units.map((u) => u.order_index || 0)) + 1 : 1;
        let unitDisplayId = nextOrder.toString().padStart(2, '0');
        while (units.some((u) => u.display_id === unitDisplayId)) {
          nextOrder += 1;
          unitDisplayId = nextOrder.toString().padStart(2, '0');
        }
        const { error } = await supabase.from('units').insert({
          display_id: unitDisplayId,
          title: addForm.title.trim(),
          theme_color: addForm.theme_color || '#4f46e5',
          order_index: nextOrder,
        });
        if (error) throw error;
      } else if (activeModal === 'node' && selectedParentId) {
        const parentUnit = units.find((u) => u.id === selectedParentId);
        if (!parentUnit) throw new Error('Parent unit not found.');
        const unitNodes = nodes.filter((n) => n.unit_id === selectedParentId);
        let nextOrder =
          unitNodes.length > 0 ? Math.max(...unitNodes.map((n) => n.order_index || 0)) + 1 : 1;
        let nodeDisplayId = `${parentUnit.display_id}.${nextOrder}`;
        while (nodes.some((n) => n.display_id === nodeDisplayId)) {
          nextOrder += 1;
          nodeDisplayId = `${parentUnit.display_id}.${nextOrder}`;
        }
        const targetNodeType = addForm.node_type || 'incomplete';
        const { error } = await supabase.from('nodes').insert({
          unit_id: selectedParentId,
          display_id: nodeDisplayId,
          title: addForm.title.trim(),
          node_type: targetNodeType,
          icon_name:
            targetNodeType === 'milestone'
              ? 'trophy'
              : targetNodeType === 'complete'
              ? 'star'
              : 'clock',
          animation_preset: addForm.animation_preset || 'heartbeat',
          info_note: addForm.info_note || '',
          order_index: nextOrder,
        });
        if (error) throw error;
      } else if (activeModal === 'lesson' && selectedParentId) {
        const parentNode = nodes.find((n) => n.id === selectedParentId);
        if (!parentNode) throw new Error('Parent node not found.');
        const nodeLessons = lessons.filter((l) => l.node_id === selectedParentId);
        let nextOrder =
          nodeLessons.length > 0 ? Math.max(...nodeLessons.map((l) => l.order_index || 0)) + 1 : 1;
        let lessonDisplayId = `${parentNode.display_id}.${nextOrder}`;
        while (lessons.some((l) => l.display_id === lessonDisplayId)) {
          nextOrder += 1;
          lessonDisplayId = `${parentNode.display_id}.${nextOrder}`;
        }
        const { error } = await supabase.from('lessons').insert({
          node_id: selectedParentId,
          display_id: lessonDisplayId,
          title: addForm.title.trim(),
          order_index: nextOrder,
        });
        if (error) throw error;
      } else if (activeModal === 'question' && selectedParentId) {
        const correctText =
          addQuestionForm.correct_option === 'A'
            ? addQuestionForm.option_a
            : addQuestionForm.correct_option === 'B'
            ? addQuestionForm.option_b
            : addQuestionForm.correct_option === 'C'
            ? addQuestionForm.option_c
            : addQuestionForm.option_d;

        const contentPayload = {
          text: addQuestionForm.question_text,
          options: [
            addQuestionForm.option_a,
            addQuestionForm.option_b,
            addQuestionForm.option_c,
            addQuestionForm.option_d,
          ].filter((o) => o.trim() !== ''),
          explanation: addQuestionForm.explanation,
          subject_tag: SUBJECT_CATALOG[addQuestionForm.subject].marathiLabel,
          difficulty_level: addQuestionForm.difficulty_level,
        };

        if (editingQuestionId) {
          const existingQuestion = allQuestions.find((q) => q.id === editingQuestionId);
          const mergedContent = {
            ...(existingQuestion?.content || {}),
            ...contentPayload,
          };
          const { error } = await supabase
            .from('questions')
            .update({
              content: mergedContent,
              correct_answer: correctText,
            })
            .eq('id', editingQuestionId);
          if (error) throw error;
        } else {
          const parentLesson = lessons.find((l) => l.id === selectedParentId);
          const existingIds = await fetchExistingQuestionDisplayIds();
          const uniqueDisplayId = generateUnique6DigitId(existingIds);
          const { error } = await supabase.from('questions').insert({
            lesson_id: parentLesson?.id,
            display_id: uniqueDisplayId,
            is_global_pool: false,
            question_type: 'multiple_choice',
            content: contentPayload,
            correct_answer: correctText,
          });
          if (error) throw error;
        }

        if (selection?.item.id === selectedParentId) {
          const { data } = await supabase
            .from('questions')
            .select('*')
            .eq('lesson_id', selectedParentId)
            .order('created_at', { ascending: true });
          const sorted = sortQuestionsEasyToHard(
            ((data || []) as QuestionItem[]).map((q, idx) => ({
              ...q,
              difficultyLevel: normalizeDifficulty(q.content?.difficulty_level, 3),
              questionNumber: idx + 1,
            }))
          );
          setLessonQuestions(sorted);
        }
        const editedLesson = lessons.find((l) => l.id === selectedParentId);
        if (editedLesson?.node_id) {
          await syncAffectedNodeStatuses([editedLesson.node_id]);
        }
      } else if (activeModal === 'lesson' && selectedParentId) {
        await syncAffectedNodeStatuses([selectedParentId]);
      }

      await fetchData();
      setActiveModal(null);
    } catch (err: unknown) {
      setErrorMsg(formatErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  };

  // --- CSV PARSING & ANTI-DUPLICATE DETECTION ENGINE ---
  const handleCSVUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    isTargetedLesson: boolean = false
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setActionLoading(true);

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().replace(/^\uFEFF/, ''),
      complete: async (results) => {
        try {
          const rows = results.data as any[];
          if (!rows || rows.length === 0) {
            customAlert('Empty File', 'The uploaded CSV file contains no rows or data.', 'warning');
            setActionLoading(false);
            return;
          }

          // Check if this CSV has Unit and Node columns (Mega Curriculum)
          const sample = rows[0];
          const hasUnitCol = Object.keys(sample).some((k) =>
            /unit/i.test(k.replace(/[^a-zA-Z]/g, ''))
          );
          const hasNodeCol = Object.keys(sample).some((k) =>
            /node/i.test(k.replace(/[^a-zA-Z]/g, ''))
          );
          const isMega = !isTargetedLesson && (hasUnitCol || hasNodeCol);
          setIsMegaCurriculum(isMega);

          // Build a lookup map of all questions currently in Supabase for fast O(1) matching
          // Key: normalized question text -> { id, locationPath }
          const dbQuestionMap = new Map<string, { id: string; locationPath: string }>();

          // Build quick lookup for lessons -> nodes -> units
          const lessonLookup = new Map<string, { lessonTitle: string; nodeTitle: string; unitTitle: string }>();
          for (const l of lessons) {
            const node = nodes.find((n) => n.id === l.node_id);
            const unit = units.find((u) => u.id === node?.unit_id);
            lessonLookup.set(l.id, {
              lessonTitle: l.title,
              nodeTitle: node?.title || 'Unknown Node',
              unitTitle: unit?.title || 'Unknown Unit',
            });
          }

          for (const q of allQuestions) {
            const norm = normalizeQuestionText(q.content?.text || '');
            if (norm) {
              const loc = q.lesson_id ? lessonLookup.get(q.lesson_id) : null;
              const locationPath = loc
                ? `Unit: "${loc.unitTitle}" > Node: "${loc.nodeTitle}" > Lesson: "${loc.lessonTitle}"`
                : 'Question Bank (Global Pool)';
              dbQuestionMap.set(norm, { id: q.id, locationPath });
            }
          }

          // Also track duplicates WITHIN the CSV file itself
          const csvSeenMap = new Map<string, number>();

          // Target lesson context if single-lesson import
          let targetLessonTitle = '';
          let targetNodeTitle = '';
          let targetUnitTitle = '';
          if (isTargetedLesson && importLessonId) {
            const loc = lessonLookup.get(importLessonId);
            if (loc) {
              targetLessonTitle = loc.lessonTitle;
              targetNodeTitle = loc.nodeTitle;
              targetUnitTitle = loc.unitTitle;
            }
          }

          const parsedStagedRows: StagedImportRow[] = [];

          for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const qText = String(
              row['Question Text'] ??
                row['question_text'] ??
                row['Question'] ??
                row['question'] ??
                ''
            ).trim();

            if (!qText) continue; // Skip blank rows

            const uTitle = isMega
              ? String(
                  row['Unit Title'] ??
                    row['unit_title'] ??
                    row['Unit'] ??
                    row['unit'] ??
                    'General Knowledge'
                ).trim()
              : targetUnitTitle || 'Current Unit';

            const uColor = String(
              row['Theme Color'] ??
                row['theme_color'] ??
                row['Color'] ??
                '#4f46e5'
            ).trim();

            const nTitle = isMega
              ? String(
                  row['Node Title'] ??
                    row['node_title'] ??
                    row['Node'] ??
                    row['node'] ??
                    'Core Practice'
                ).trim()
              : targetNodeTitle || 'Current Node';

            const nType = String(
              row['Node Type'] ??
                row['node_type'] ??
                row['Type'] ??
                'learning'
            ).trim().toLowerCase();

            const lTitle = isMega
              ? String(
                  row['Lesson Title'] ??
                    row['lesson_title'] ??
                    row['Lesson'] ??
                    row['lesson'] ??
                    'Lesson 1'
                ).trim()
              : targetLessonTitle || 'Selected Lesson';

            const getVal = (aliases: string[]): string => {
              for (const a of aliases) {
                if (row[a] !== undefined && row[a] !== null && String(row[a]).trim() !== '') {
                  return String(row[a]).trim();
                }
              }
              const rowKeys = Object.keys(row);
              for (const a of aliases) {
                const foundKey = rowKeys.find((k) => k.trim().toLowerCase() === a.toLowerCase());
                if (
                  foundKey &&
                  row[foundKey] !== undefined &&
                  row[foundKey] !== null &&
                  String(row[foundKey]).trim() !== ''
                ) {
                  return String(row[foundKey]).trim();
                }
              }
              return '';
            };

            const optA = getVal(['Option A', 'option_a', 'Option 1', 'option_1', 'OptionA', 'optionA', 'A', '1']);
            const optB = getVal(['Option B', 'option_b', 'Option 2', 'option_2', 'OptionB', 'optionB', 'B', '2']);
            const optC = getVal(['Option C', 'option_c', 'Option 3', 'option_3', 'OptionC', 'optionC', 'C', '3']);
            const optD = getVal(['Option D', 'option_d', 'Option 4', 'option_4', 'OptionD', 'optionD', 'D', '4']);

            const rawCorrect = getVal([
              'Correct Option (A/B/C/D)',
              'Correct Option',
              'correct_option',
              'Correct Option(A/B/C/D)',
              'Correct Answer',
              'correct_answer',
              'Correct Answer (A/B/C/D)',
              'Correct',
              'correct',
              'Answer',
              'answer',
              'Ans',
              'ans',
              'Key',
              'key',
              'Answer Key',
            ]);

            const cleanCorrect = rawCorrect.replace(/^[(\[]|[)\]]$/g, '').trim().toUpperCase();

            let correctText = '';
            if (cleanCorrect === 'A' || cleanCorrect === '1' || cleanCorrect === 'OPTION A' || cleanCorrect === 'OPTION 1') {
              correctText = optA;
            } else if (cleanCorrect === 'B' || cleanCorrect === '2' || cleanCorrect === 'OPTION B' || cleanCorrect === 'OPTION 2') {
              correctText = optB;
            } else if (cleanCorrect === 'C' || cleanCorrect === '3' || cleanCorrect === 'OPTION C' || cleanCorrect === 'OPTION 3') {
              correctText = optC;
            } else if (cleanCorrect === 'D' || cleanCorrect === '4' || cleanCorrect === 'OPTION D' || cleanCorrect === 'OPTION 4') {
              correctText = optD;
            } else if (rawCorrect && optA && rawCorrect.toLowerCase() === optA.toLowerCase()) {
              correctText = optA;
            } else if (rawCorrect && optB && rawCorrect.toLowerCase() === optB.toLowerCase()) {
              correctText = optB;
            } else if (rawCorrect && optC && rawCorrect.toLowerCase() === optC.toLowerCase()) {
              correctText = optC;
            } else if (rawCorrect && optD && rawCorrect.toLowerCase() === optD.toLowerCase()) {
              correctText = optD;
            } else if (rawCorrect) {
              correctText = rawCorrect;
            } else {
              correctText = optA || 'A';
            }

            const explanation = String(row['Explanation'] ?? row['explanation'] ?? '').trim();
            const pyqYear = row['PYQ Year']
              ? parseInt(String(row['PYQ Year']), 10)
              : row['pyq_year']
              ? parseInt(String(row['pyq_year']), 10)
              : null;
            const districtTag = row['District']
              ? String(row['District']).trim()
              : row['district']
              ? String(row['district']).trim()
              : null;

            const norm = normalizeQuestionText(qText);

            // ANTI-DUPLICATE CHECK
            let isDup = false;
            let dupType: 'database' | 'csv' | undefined = undefined;
            let existingLoc: string | undefined = undefined;

            if (dbQuestionMap.has(norm)) {
              isDup = true;
              dupType = 'database';
              existingLoc = dbQuestionMap.get(norm)?.locationPath;
            } else if (csvSeenMap.has(norm)) {
              isDup = true;
              dupType = 'csv';
              existingLoc = `Same CSV (First appeared in row #${csvSeenMap.get(norm)})`;
            } else {
              csvSeenMap.set(norm, i + 1);
            }

            parsedStagedRows.push({
              id: `staged_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 6)}`,
              displayId: isValid6DigitId(String(row['Question ID'] ?? ''))
                ? String(row['Question ID']).trim()
                : undefined,
              rowIndex: i + 1,
              unitTitle: uTitle,
              unitColor: uColor.startsWith('#') ? uColor : '#4f46e5',
              nodeTitle: nTitle,
              nodeType: ['learning', 'reward', 'boss', 'milestone'].includes(nType)
                ? nType
                : 'learning',
              lessonTitle: lTitle,
              subject: row['Subject'] ? normalizeSubject(String(row['Subject']), qText) : undefined,
              topic: row['Topic'] ? String(row['Topic']).trim() : undefined,
              difficultyLevel: row['Difficulty (1-5)']
                ? normalizeDifficulty(row['Difficulty (1-5)'], 3)
                : undefined,
              questionText: qText,
              options: [optA, optB, optC, optD].filter((o) => o !== ''),
              correctAnswer: correctText,
              explanation,
              pyqYear: isNaN(pyqYear as number) ? null : pyqYear,
              districtTag,
              isDuplicate: isDup,
              duplicateType: dupType,
              existingLocation: existingLoc,
              status: isDup ? 'conflict_pending' : 'valid',
              editedText: qText,
              editedOptions: [optA, optB, optC, optD],
              editedCorrectAnswer: correctText,
              editedExplanation: explanation,
            });
          }

          if (parsedStagedRows.length === 0) {
            customAlert('No Valid Questions', 'No valid questions were found in this CSV. Please verify that column headers match the template.', 'warning');
            setActionLoading(false);
            return;
          }

          setStagedRows(parsedStagedRows);

          // If there are duplicates, default to the duplicates tab; otherwise go straight to summary
          const duplicateCount = parsedStagedRows.filter((r) => r.isDuplicate).length;
          setStagingTab(duplicateCount > 0 ? 'duplicates' : 'hierarchy');
          setShowStagingModal(true);
        } catch (err: unknown) {
          toast('error', 'CSV Parse Error', formatErrorMessage(err, 'Unknown error'));
        } finally {
          setActionLoading(false);
          if (bulkFileInputRef.current) bulkFileInputRef.current.value = '';
          if (lessonFileInputRef.current) lessonFileInputRef.current.value = '';
        }
      },
      error: (err) => {
        toast('error', 'CSV Reading Error', err.message);
        setActionLoading(false);
      },
    });
  };

  // Skip individual duplicate
  const handleSkipDuplicate = (rowId: string) => {
    setStagedRows((prev) =>
      prev.map((r) => (r.id === rowId ? { ...r, status: 'skipped' } : r))
    );
  };

  // Restore skipped duplicate
  const handleRestoreRow = (rowId: string) => {
    setStagedRows((prev) =>
      prev.map((r) =>
        r.id === rowId ? { ...r, status: r.isDuplicate ? 'conflict_pending' : 'valid' } : r
      )
    );
  };

  // Save inline edit for duplicate question
  const handleSaveInlineEdit = (rowId: string) => {
    setStagedRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const norm = normalizeQuestionText(r.editedText);
        // Re-check against all DB questions
        const dbCollision = allQuestions.some(
          (q) => normalizeQuestionText(q.content?.text || '') === norm
        );

        return {
          ...r,
          questionText: r.editedText,
          options: r.editedOptions.filter((o) => o.trim() !== ''),
          correctAnswer: r.editedCorrectAnswer,
          explanation: r.editedExplanation,
          status: 'edited',
          isDuplicate: dbCollision,
          duplicateType: dbCollision ? 'database' : undefined,
          existingLocation: dbCollision
            ? 'Warning: Still matches an existing question in database'
            : undefined,
        };
      })
    );
    setEditingRowId(null);
  };

  // Bulk Skip all unresolved duplicates
  const handleSkipAllDuplicates = () => {
    setStagedRows((prev) =>
      prev.map((r) => (r.status === 'conflict_pending' ? { ...r, status: 'skipped' } : r))
    );
  };

  // --- ATOMIC COMMIT & AUTOMATED HIERARCHY BUILDER ---
  const handleConfirmBuildCurriculum = async () => {
    // Only import rows that are valid or edited
    const rowsToImport = stagedRows.filter(
      (r) => r.status === 'valid' || r.status === 'edited'
    );

    if (rowsToImport.length === 0) {
      customAlert('No Questions Selected', 'There are no approved questions to import. Please review skipped items.', 'warning');
      return;
    }

    setActionLoading(true);
    setImportProgress('Fetching latest curriculum state from database...');

    try {
      if (isMegaCurriculum && hierarchyMode === 'auto_fit') {
        setImportProgress('Auditing live curriculum capacities in Supabase...');
        const liveSnapshot = await fetchFullCurriculumSnapshot();
        const stagedByTempId = new Map(rowsToImport.map((r) => [r.id, r]));
        const existingSnapshotMap = new Map(liveSnapshot.questions.map((q) => [q.id, q]));

        const fitPlan = planIncrementalCurriculumFit(
          liveSnapshot,
          rowsToImport.map((r) => ({
            tempId: r.id,
            questionText: r.editedText || r.questionText,
            subject: r.subject,
            topic: r.topic,
            difficultyLevel: r.difficultyLevel,
            unitTitle: r.unitTitle,
            unitColor: r.unitColor,
          })),
          {
            routingStrategy,
            manualUnitTitle: manualUnitTitle.trim(),
            questionsPerLesson: STRICT_QUESTIONS_PER_LESSON,
            lessonsPerNode: 5,
            nodesPerUnit: 8,
            holdIncompleteTail,
            includeWaitingPool: true,
          }
        );

        const execRes = await executeIncrementalFitPlan(
          fitPlan,
          stagedByTempId,
          existingSnapshotMap,
          (msg) => setImportProgress(msg)
        );

        const refreshed = await fetchData();
        setShowStagingModal(false);
        setStagedRows([]);

        customAlert(
          'Auto-Fit Complete',
          <div className="space-y-3 text-sm text-slate-600">
            <p>Questions were sorted Easy → Hard per subject and placed into 5-lesson nodes (Incomplete nodes filled and promoted first):</p>
            <div className="grid grid-cols-2 gap-2.5 p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs">
              <div><span className="text-slate-500">Questions Placed:</span> <span className="font-semibold text-slate-900">{execRes.insertedCount}</span></div>
              <div><span className="text-slate-500">Promoted to Complete:</span> <span className="font-semibold text-emerald-700">{execRes.promotedNodesCount} Node(s)</span></div>
              <div><span className="text-slate-500">Existing Lessons Topped Up:</span> <span className="font-semibold text-slate-900">{fitPlan.stats.toppedUpLessonsCount}</span></div>
              <div><span className="text-slate-500">New Lessons Created:</span> <span className="font-semibold text-slate-900">{fitPlan.stats.createdLessonsCount}</span></div>
              <div><span className="text-slate-500">New Nodes / Units:</span> <span className="font-semibold text-slate-900">{fitPlan.stats.createdNodesCount} Nodes • {fitPlan.stats.createdUnitsCount} Units</span></div>
              {execRes.reclaimedWaitingCount > 0 && (
                <div><span className="text-slate-500">Reclaimed from Pool:</span> <span className="font-semibold text-slate-900">{execRes.reclaimedWaitingCount}</span></div>
              )}
              {execRes.waitingHeldCount > 0 && (
                <div><span className="text-slate-500">Held in Waiting Pool:</span> <span className="font-semibold text-amber-700">{execRes.waitingHeldCount}</span></div>
              )}
            </div>
          </div>,
          'success'
        );

        if (execRes.firstCreatedOrUpdatedLessonId) {
          const targetLesson = refreshed.lessons.find(
            (l) => l.id === execRes.firstCreatedOrUpdatedLessonId
          );
          if (targetLesson) await selectItem('lesson', targetLesson);
        }
        return;
      }

      // 0. FETCH FRESH HIERARCHY & UNIQUE DISPLAY ID REGISTRY DIRECTLY FROM SUPABASE
      const [unitsRes, nodesRes, lessonsRes, existingDisplayIds] = await Promise.all([
        supabase.from('units').select('*').order('order_index', { ascending: true }),
        supabase.from('nodes').select('*').order('order_index', { ascending: true }),
        supabase.from('lessons').select('*').order('order_index', { ascending: true }),
        fetchExistingQuestionDisplayIds(),
      ]);

      if (unitsRes.error) throw unitsRes.error;
      if (nodesRes.error) throw nodesRes.error;
      if (lessonsRes.error) throw lessonsRes.error;

      const currentUnits = unitsRes.data ? [...unitsRes.data] : [];
      const currentNodes = nodesRes.data ? [...nodesRes.data] : [];
      const currentLessons = lessonsRes.data ? [...lessonsRes.data] : [];

      const normalize = (s?: string) => (s || '').trim().toLowerCase();

      if (isMegaCurriculum) {
        // --- 1. RESOLVE / CREATE UNITS ---
        setImportProgress('Mapping and resolving Units...');
        const uniqueUnitTitles = Array.from(new Set(rowsToImport.map((r) => (r.unitTitle || '').trim()).filter(Boolean)));
        const unitIdMap = new Map<string, { id: string; display_id: string }>();

        for (const uTitle of uniqueUnitTitles) {
          const sampleRow = rowsToImport.find((r) => normalize(r.unitTitle) === normalize(uTitle));
          const existingUnit = currentUnits.find(
            (u) => normalize(u.title) === normalize(uTitle)
          );

          if (existingUnit) {
            unitIdMap.set(uTitle, {
              id: existingUnit.id,
              display_id: existingUnit.display_id,
            });
          } else {
            let maxUnitOrder =
              currentUnits.length > 0 ? Math.max(...currentUnits.map((u) => u.order_index || 0)) : 0;
            maxUnitOrder += 1;
            let newDisplayId = maxUnitOrder.toString().padStart(2, '0');
            while (currentUnits.some((u) => u.display_id === newDisplayId)) {
              maxUnitOrder += 1;
              newDisplayId = maxUnitOrder.toString().padStart(2, '0');
            }

            const { data: newUnit, error } = await supabase
              .from('units')
              .insert({
                title: uTitle,
                display_id: newDisplayId,
                theme_color: sampleRow?.unitColor || '#4f46e5',
                order_index: maxUnitOrder,
              })
              .select()
              .single();

            if (error) throw error;
            currentUnits.push(newUnit);
            unitIdMap.set(uTitle, { id: newUnit.id, display_id: newUnit.display_id });
          }
        }

        // --- 2. RESOLVE / CREATE NODES ---
        setImportProgress('Mapping and resolving Nodes...');
        const uniqueNodes = Array.from(
          new Set(rowsToImport.map((r) => `${(r.unitTitle || '').trim()}:::${(r.nodeTitle || '').trim()}`))
        );
        const nodeIdMap = new Map<string, { id: string; display_id: string }>();

        for (const composite of uniqueNodes) {
          const [uTitle, nTitle] = composite.split(':::');
          const unitInfo = unitIdMap.get(uTitle)!;
          const sampleRow = rowsToImport.find(
            (r) => normalize(r.unitTitle) === normalize(uTitle) && normalize(r.nodeTitle) === normalize(nTitle)
          );

          const existingNode = currentNodes.find(
            (n) => n.unit_id === unitInfo.id && normalize(n.title) === normalize(nTitle)
          );

          if (existingNode) {
            nodeIdMap.set(composite, {
              id: existingNode.id,
              display_id: existingNode.display_id,
            });
          } else {
            const unitNodes = currentNodes.filter((n) => n.unit_id === unitInfo.id);
            let nextNodeOrder =
              unitNodes.length > 0 ? Math.max(...unitNodes.map((n) => n.order_index || 0)) + 1 : 1;
            let newDisplayId = `${unitInfo.display_id}.${nextNodeOrder}`;
            while (currentNodes.some((n) => n.display_id === newDisplayId)) {
              nextNodeOrder += 1;
              newDisplayId = `${unitInfo.display_id}.${nextNodeOrder}`;
            }

            const { data: newNode, error } = await supabase
              .from('nodes')
              .insert({
                unit_id: unitInfo.id,
                title: nTitle,
                display_id: newDisplayId,
                node_type: sampleRow?.nodeType || 'learning',
                animation_preset: 'heartbeat',
                icon_name: 'star',
                info_note: '',
                order_index: nextNodeOrder,
              })
              .select()
              .single();

            if (error) throw error;
            currentNodes.push(newNode);
            nodeIdMap.set(composite, { id: newNode.id, display_id: newNode.display_id });
          }
        }

        // --- 3. RESOLVE / CREATE LESSONS & PREPARE QUESTION PAYLOADS ---
        setImportProgress(
          hierarchyMode === 'auto_partition'
            ? `Allocating questions into ${lessonsPerNode} lessons per node...`
            : 'Mapping and resolving Lessons from CSV...'
        );

        const allQuestionPayloads: any[] = [];
        let totalGeneratedLessons = 0;
        let totalAbortedQuestionsCount = 0;

        for (const composite of uniqueNodes) {
          const [uTitle, nTitle] = composite.split(':::');
          const nodeInfo = nodeIdMap.get(composite)!;
          const nodeRows = rowsToImport.filter(
            (r) => normalize(r.unitTitle) === normalize(uTitle) && normalize(r.nodeTitle) === normalize(nTitle)
          );

          const { lessons: partitions, abortedRows } = partitionNodeQuestions(
            nodeRows,
            lessonsPerNode,
            hierarchyMode,
            allowPartialFinalLesson
          );
          totalGeneratedLessons += partitions.length;
          totalAbortedQuestionsCount += abortedRows.length;

          for (const p of partitions) {
            let lessonRecord = currentLessons.find(
              (l) => l.node_id === nodeInfo.id && normalize(l.title) === normalize(p.lessonTitle)
            );

            if (!lessonRecord) {
              const nodeLessons = currentLessons.filter((l) => l.node_id === nodeInfo.id);
              let nextLessonOrder =
                nodeLessons.length > 0
                  ? Math.max(...nodeLessons.map((l) => l.order_index || 0)) + 1
                  : p.lessonIndex;
              let newDisplayId = `${nodeInfo.display_id}.${nextLessonOrder}`;
              while (currentLessons.some((l) => l.display_id === newDisplayId)) {
                nextLessonOrder += 1;
                newDisplayId = `${nodeInfo.display_id}.${nextLessonOrder}`;
              }

              const { data: newLesson, error } = await supabase
                .from('lessons')
                .insert({
                  node_id: nodeInfo.id,
                  title: p.lessonTitle,
                  display_id: newDisplayId,
                  order_index: nextLessonOrder,
                })
                .select()
                .single();

              if (error) throw error;
              lessonRecord = newLesson;
              currentLessons.push(newLesson);
            }

            p.rows.forEach((r) => {
              const qText = r.editedText || r.questionText;
              const qOptions = (r.editedOptions && r.editedOptions.length > 0 ? r.editedOptions : r.options).filter(Boolean);
              const qAns = (r.editedCorrectAnswer || r.correctAnswer || qOptions[0] || 'A').trim();
              const qExp = r.editedExplanation || r.explanation || '';
              const chosenDisplayId =
                r.displayId && isValid6DigitId(r.displayId) && !existingDisplayIds.has(r.displayId)
                  ? (existingDisplayIds.add(r.displayId), r.displayId)
                  : generateUnique6DigitId(existingDisplayIds);
              const resolvedSubject = r.subject ? normalizeSubject(r.subject, qText) : null;
              const resolvedDiff = r.difficultyLevel ? normalizeDifficulty(r.difficultyLevel, 3) : null;

              allQuestionPayloads.push({
                lesson_id: lessonRecord.id,
                display_id: chosenDisplayId,
                is_global_pool: false,
                question_type: 'multiple_choice',
                content: {
                  text: qText,
                  options: qOptions,
                  explanation: qExp,
                  pyq_year: r.pyqYear || '2026',
                  district_tag: r.districtTag || '',
                  subject_tag: resolvedSubject ? SUBJECT_CATALOG[resolvedSubject].marathiLabel : null,
                  topic: r.topic || null,
                  difficulty_level: resolvedDiff,
                },
                correct_answer: qAns,
              });
            });
          }
        }

        // --- 4. BATCH INSERT QUESTIONS ---
        setImportProgress(`Inserting ${allQuestionPayloads.length} verified questions...`);
        const CHUNK_SIZE = 50;
        for (let i = 0; i < allQuestionPayloads.length; i += CHUNK_SIZE) {
          const chunk = allQuestionPayloads.slice(i, i + CHUNK_SIZE);
          const { error } = await supabase.from('questions').insert(chunk);
          if (error) throw error;
        }

        customAlert(
          'Curriculum Built Successfully!',
          <div className="space-y-3 text-sm text-slate-300">
            <p>Your full curriculum hierarchy has been generated and questions inserted (Strict 25 questions per lesson):</p>
            <div className="grid grid-cols-2 gap-2 p-3 bg-slate-900/60 rounded-xl border border-slate-700/50">
              <div><span className="text-slate-400">Units:</span> <span className="font-bold text-white">{uniqueUnitTitles.length}</span></div>
              <div><span className="text-slate-400">Nodes:</span> <span className="font-bold text-white">{uniqueNodes.length}</span></div>
              <div><span className="text-slate-400">Lessons:</span> <span className="font-bold text-white">{totalGeneratedLessons} (25 Qs each)</span></div>
              <div><span className="text-slate-400">Questions:</span> <span className="font-bold text-emerald-400">{allQuestionPayloads.length}</span></div>
            </div>
            {totalAbortedQuestionsCount > 0 && (
              <p className="text-xs text-rose-400 font-medium">
                Aborted {totalAbortedQuestionsCount} leftover questions because they could not form a full 25-question lesson.
              </p>
            )}
            {stagedRows.length - rowsToImport.length > 0 && (
              <p className="text-xs text-amber-400 font-medium">
                Skipped {stagedRows.length - rowsToImport.length} duplicate questions.
              </p>
            )}
          </div>,
          'success'
        );
      } else {
        // Single Lesson Import
        if (!importLessonId) throw new Error('Target lesson not selected.');
        const parentLesson = currentLessons.find((l) => l.id === importLessonId) || lessons.find((l) => l.id === importLessonId);
        if (!parentLesson) throw new Error('Target lesson not found.');

        setImportProgress(`Importing ${rowsToImport.length} questions into "${parentLesson.title}"...`);

        const questionPayloads = sortQuestionsEasyToHard(rowsToImport).map((r) => {
          const qText = r.editedText || r.questionText;
          const qOptions = (r.editedOptions && r.editedOptions.length > 0 ? r.editedOptions : r.options).filter(Boolean);
          const qAns = (r.editedCorrectAnswer || r.correctAnswer || qOptions[0] || 'A').trim();
          const qExp = r.editedExplanation || r.explanation || '';
          const chosenDisplayId =
            r.displayId && isValid6DigitId(r.displayId) && !existingDisplayIds.has(r.displayId)
              ? (existingDisplayIds.add(r.displayId), r.displayId)
              : generateUnique6DigitId(existingDisplayIds);
          const resolvedSubject = r.subject ? normalizeSubject(r.subject, qText) : null;
          const resolvedDiff = r.difficultyLevel ? normalizeDifficulty(r.difficultyLevel, 3) : null;

          return {
            lesson_id: parentLesson.id,
            display_id: chosenDisplayId,
            is_global_pool: false,
            question_type: 'multiple_choice',
            content: {
              text: qText,
              options: qOptions,
              explanation: qExp,
              pyq_year: r.pyqYear || '2026',
              district_tag: r.districtTag || '',
              subject_tag: resolvedSubject ? SUBJECT_CATALOG[resolvedSubject].marathiLabel : null,
              topic: r.topic || null,
              difficulty_level: resolvedDiff,
            },
            correct_answer: qAns,
          };
        });

        const CHUNK_SIZE = 50;
        for (let i = 0; i < questionPayloads.length; i += CHUNK_SIZE) {
          const chunk = questionPayloads.slice(i, i + CHUNK_SIZE);
          const { error } = await supabase.from('questions').insert(chunk);
          if (error) throw error;
        }

        toast('success', 'Import Successful', `Imported ${rowsToImport.length} verified questions into "${parentLesson.title}"!`);
      }

      await fetchData();
      setShowStagingModal(false);
      setStagedRows([]);

      // Auto select the first lesson if mega curriculum
      if (isMegaCurriculum && currentLessons.length > 0) {
        selectItem('lesson', currentLessons[0]);
      } else if (importLessonId) {
        const updatedLesson = currentLessons.find((l) => l.id === importLessonId);
        if (updatedLesson) selectItem('lesson', updatedLesson);
      }
    } catch (err: unknown) {
      console.error('Build Curriculum error:', err);
      const extractError = (e: any): string => {
        if (!e) return 'Unknown error occurred';
        if (typeof e === 'string') return e;
        if (e.message) {
          let msg = e.message;
          if (e.details) msg += ` (${e.details})`;
          if (e.hint) msg += ` [Hint: ${e.hint}]`;
          return msg;
        }
        if (e.error_description) return e.error_description;
        try {
          return JSON.stringify(e);
        } catch {
          return String(e);
        }
      };
      customAlert('Build Failed', extractError(err), 'error');
      await fetchData();
    } finally {
      setActionLoading(false);
      setImportProgress(null);
    }
  };

  const healthAudit = useMemo(
    () =>
      auditCurriculumHealth({
        units,
        nodes,
        lessons,
        questions: allQuestions,
      }),
    [units, nodes, lessons, allQuestions]
  );

  // --- TREE FILTERING ---
  const filteredUnits = useMemo(() => {
    const query = treeSearch.trim().toLowerCase();

    return units.filter((unit) => {
      const unitNodes = nodes.filter((n) => n.unit_id === unit.id);
      const statusMatchingNodes =
        nodeStatusFilter === 'all'
          ? unitNodes
          : unitNodes.filter((n) => {
              const dbIsComplete = (n.node_type || '').trim().toLowerCase() === 'complete';
              const summary = healthAudit.nodeAudits[n.id];
              if (summary?.status === 'special') return false;
              const effectiveStatus = dbIsComplete || summary?.status === 'complete' ? 'complete' : 'incomplete';
              return effectiveStatus === nodeStatusFilter;
            });

      if (nodeStatusFilter !== 'all' && statusMatchingNodes.length === 0) {
        return false;
      }
      if (!query) return true;

      const matchUnit = unit.title.toLowerCase().includes(query);
      const matchNodes = statusMatchingNodes.some((n) => n.title.toLowerCase().includes(query));
      const matchLessons = lessons.some((l) => {
        const parentNode = statusMatchingNodes.find((n) => n.id === l.node_id);
        return parentNode?.unit_id === unit.id && l.title.toLowerCase().includes(query);
      });
      return matchUnit || matchNodes || matchLessons;
    });
  }, [units, nodes, lessons, treeSearch, nodeStatusFilter, healthAudit]);

  // Fast counts & live DB health audit
  const curriculumCounts = useMemo(() => {
    const byLesson = new Map<string, number>();
    for (const q of allQuestions) {
      if (!q.lesson_id) continue;
      byLesson.set(q.lesson_id, (byLesson.get(q.lesson_id) || 0) + 1);
    }
    const byNode = new Map<string, number>();
    for (const l of lessons) {
      byNode.set(l.node_id, (byNode.get(l.node_id) || 0) + (byLesson.get(l.id) || 0));
    }
    const byUnit = new Map<string, number>();
    for (const n of nodes) {
      byUnit.set(n.unit_id, (byUnit.get(n.unit_id) || 0) + (byNode.get(n.id) || 0));
    }
    return { byLesson, byNode, byUnit };
  }, [allQuestions, lessons, nodes]);

  // Live Auto-Fit plan preview when Auto-Fit mode is selected
  const incrementalFitPlan = useMemo(() => {
    if (!showStagingModal || !isMegaCurriculum || hierarchyMode !== 'auto_fit') {
      return null;
    }
    const activeRows = stagedRows.filter((r) => r.status === 'valid' || r.status === 'edited');
    return planIncrementalCurriculumFit(
      { units, nodes, lessons, questions: allQuestions },
      activeRows.map((r) => ({
        tempId: r.id,
        questionText: r.editedText || r.questionText,
        subject: r.subject,
        topic: r.topic,
        difficultyLevel: r.difficultyLevel,
        unitTitle: r.unitTitle,
        unitColor: r.unitColor,
      })),
      {
        routingStrategy,
        manualUnitTitle: manualUnitTitle.trim(),
        questionsPerLesson: STRICT_QUESTIONS_PER_LESSON,
        lessonsPerNode: 5,
        nodesPerUnit: 8,
        holdIncompleteTail,
        includeWaitingPool: true,
      }
    );
  }, [
    showStagingModal,
    isMegaCurriculum,
    hierarchyMode,
    stagedRows,
    units,
    nodes,
    lessons,
    allQuestions,
    routingStrategy,
    manualUnitTitle,
    holdIncompleteTail,
  ]);

  // Hierarchy stats for staging preview
  const hierarchyPreviewStats = useMemo(() => {
    const activeRows = stagedRows.filter((r) => r.status === 'valid' || r.status === 'edited');
    if (isMegaCurriculum && hierarchyMode === 'auto_fit' && incrementalFitPlan) {
      return {
        unitsCount: incrementalFitPlan.stats.createdUnitsCount,
        nodesCount: incrementalFitPlan.stats.createdNodesCount,
        lessonsCount:
          incrementalFitPlan.stats.toppedUpLessonsCount +
          incrementalFitPlan.stats.createdLessonsCount,
        questionsCount: incrementalFitPlan.stats.assignedCount,
        totalCsvApprovedCount: activeRows.length,
        abortedQuestionsCount: incrementalFitPlan.stats.waitingPoolCount,
        skippedCount: stagedRows.filter((r) => r.status === 'skipped').length,
      };
    }

    const uSet = new Set(activeRows.map((r) => r.unitTitle));
    const nSet = new Set(activeRows.map((r) => `${r.unitTitle}:::${r.nodeTitle}`));

    let totalLessonsCount = 0;
    let totalAssignedQuestionsCount = 0;
    let totalAbortedQuestionsCount = 0;

    nSet.forEach((composite) => {
      const [uTitle, nTitle] = composite.split(':::');
      const nodeRows = activeRows.filter((r) => r.unitTitle === uTitle && r.nodeTitle === nTitle);
      const { lessons: parts, abortedRows } = partitionNodeQuestions(
        nodeRows,
        lessonsPerNode,
        hierarchyMode,
        allowPartialFinalLesson
      );
      totalLessonsCount += parts.length;
      totalAbortedQuestionsCount += abortedRows.length;
      totalAssignedQuestionsCount += parts.reduce((acc, p) => acc + p.rows.length, 0);
    });

    return {
      unitsCount: uSet.size,
      nodesCount: nSet.size,
      lessonsCount: totalLessonsCount,
      questionsCount: totalAssignedQuestionsCount,
      totalCsvApprovedCount: activeRows.length,
      abortedQuestionsCount: totalAbortedQuestionsCount,
      skippedCount: stagedRows.filter((r) => r.status === 'skipped').length,
    };
  }, [
    stagedRows,
    hierarchyMode,
    lessonsPerNode,
    allowPartialFinalLesson,
    isMegaCurriculum,
    incrementalFitPlan,
  ]);

  // Answer distribution stats for pre-flight review to detect single-option skew
  const answerDistributionStats = useMemo(() => {
    const activeRows = stagedRows.filter((r) => r.status === 'valid' || r.status === 'edited');
    const counts = { A: 0, B: 0, C: 0, D: 0, other: 0 };
    const total = activeRows.length;
    if (total === 0) {
      return {
        counts,
        percentages: { A: 0, B: 0, C: 0, D: 0, other: 0 },
        maxSkewOption: null,
        maxPct: 0,
        isSkewed: false,
      };
    }

    activeRows.forEach((r) => {
      const opts = r.options || [];
      const ans = (r.correctAnswer || '').trim();
      if (ans === opts[0]) counts.A++;
      else if (ans === opts[1]) counts.B++;
      else if (ans === opts[2]) counts.C++;
      else if (ans === opts[3]) counts.D++;
      else counts.other++;
    });

    const percentages = {
      A: Math.round((counts.A / total) * 100),
      B: Math.round((counts.B / total) * 100),
      C: Math.round((counts.C / total) * 100),
      D: Math.round((counts.D / total) * 100),
      other: Math.round((counts.other / total) * 100),
    };

    let maxSkewOption: string | null = null;
    let maxPct = 0;
    if (percentages.A >= 75) { maxSkewOption = 'Option A'; maxPct = percentages.A; }
    else if (percentages.B >= 75) { maxSkewOption = 'Option B'; maxPct = percentages.B; }
    else if (percentages.C >= 75) { maxSkewOption = 'Option C'; maxPct = percentages.C; }
    else if (percentages.D >= 75) { maxSkewOption = 'Option D'; maxPct = percentages.D; }

    return {
      counts,
      percentages,
      maxSkewOption,
      maxPct,
      isSkewed: !!maxSkewOption,
    };
  }, [stagedRows]);

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[60vh] text-sm text-slate-500">
        <Loader2 className="animate-spin text-slate-600 mr-2" size={18} />
        Loading curriculum...
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto h-[calc(100vh-64px)] min-h-[600px] flex flex-col gap-4">
      {/* Hidden File Inputs */}
      <input
        type="file"
        ref={bulkFileInputRef}
        onChange={(e) => handleCSVUpload(e, false)}
        accept=".csv"
        className="hidden"
      />
      <input
        type="file"
        ref={lessonFileInputRef}
        onChange={(e) => handleCSVUpload(e, true)}
        accept=".csv"
        className="hidden"
      />

      {/* --- HEADER --- */}
      <div className="flex flex-col md:flex-row md:items-baseline justify-between gap-4 shrink-0">
        <div>
          <h1 className="text-2xl font-medium text-slate-900 tracking-tight">Curriculum structure</h1>
          <p className="text-sm text-slate-500 mt-1">
            Organize units, learning nodes, locks, and 5×25 lesson pools for the Prashnix skill path.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Download Templates Button */}
          <div className="relative group">
            <button className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors font-medium text-xs">
              <FileSpreadsheet size={14} className="text-slate-500" />
              Templates
              <ChevronDown size={12} className="text-slate-400" />
            </button>
            <div className="absolute right-0 mt-1 w-64 bg-white border border-slate-200 rounded-lg shadow-lg py-1 hidden group-hover:block z-30">
              <a
                href="/police_bharti_300_curriculum.csv"
                download
                className="flex items-center gap-2 px-3.5 py-2 text-xs text-slate-700 hover:bg-slate-50 font-medium"
              >
                <FileSpreadsheet size={13} className="text-slate-500" />
                <span>Police Bharti 300 Qs CSV</span>
              </a>
              <div className="border-t border-slate-100 my-0.5" />
              <a
                href="/curriculum_bulk_template.csv"
                download
                className="flex items-center gap-2 px-3.5 py-2 text-xs text-slate-700 hover:bg-slate-50 font-medium"
              >
                <FileSpreadsheet size={13} className="text-slate-500" />
                <span>Blank curriculum template</span>
              </a>
              <div className="border-t border-slate-100 my-0.5" />
              <a
                href="/template.csv"
                download
                className="flex items-center gap-2 px-3.5 py-2 text-xs text-slate-700 hover:bg-slate-50 font-medium"
              >
                <BookOpen size={13} className="text-slate-500" />
                <span>Single lesson template</span>
              </a>
            </div>
          </div>

          {/* Automated Mega Import Button */}
          <button
            onClick={() => bulkFileInputRef.current?.click()}
            className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors font-medium text-xs"
            title="Import an entire curriculum from a single CSV with strict 25 questions per lesson"
          >
            <Upload size={14} className="text-slate-500" />
            Import CSV
          </button>

          {/* Quick Audit & Auto-Pack Button */}
          <button
            onClick={() => handleRebalanceAllNodes()}
            disabled={actionLoading}
            className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors font-medium text-xs border ${
              healthAudit.isHealthy
                ? 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                : 'bg-amber-50 border-amber-200 hover:bg-amber-100 text-amber-900'
            }`}
            title="Audit & Auto-Pack unlocked Incomplete nodes while preserving Complete & Locked items"
          >
            <RefreshCw size={13} className={healthAudit.isHealthy ? 'text-slate-500' : 'text-amber-600'} />
            Audit &amp; Auto-Pack
          </button>

          {/* Add Unit Button */}
          <button
            onClick={() => openModal('unit')}
            className="bg-slate-900 hover:bg-slate-800 text-white px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors font-medium text-xs"
          >
            <Plus size={14} />
            Add unit
          </button>
        </div>
      </div>

      {/* --- CURRICULUM CRITERIA HEALTH BAR (5-Lesson Multi-Subject Nodes: Complete vs Incomplete + Locks) --- */}
      {units.length > 0 && (
        <div
          className={`px-4 py-2.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs shrink-0 ${
            healthAudit.isHealthy
              ? 'bg-white border-slate-200 text-slate-700'
              : 'bg-amber-50/60 border-amber-200 text-amber-950'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium flex items-center gap-1.5 text-slate-900">
              {healthAudit.isHealthy ? (
                <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle size={14} className="text-amber-600 shrink-0" />
              )}
              {healthAudit.isHealthy
                ? 'Curriculum 5×25 Multi-Subject: Synced'
                : 'Audit Found Fixable Unlocked Items'}
            </span>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
              {healthAudit.totalAssignedQuestions.toLocaleString()} Qs
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
              {healthAudit.completeNodesCount} Complete (Live)
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
              {healthAudit.incompleteNodesCount} Incomplete (Hidden)
            </span>
            {(healthAudit.lockedUnitsCount > 0 || healthAudit.lockedNodesCount > 0) && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-300 inline-flex items-center gap-1">
                <Lock size={11} className="text-slate-600" />
                {healthAudit.lockedUnitsCount}U • {healthAudit.lockedNodesCount}N Locked
              </span>
            )}
            {healthAudit.isHealthy && healthAudit.underfilledLessons.length > 0 && (
              <span className="text-[11px] text-slate-500 px-1.5">
                {healthAudit.underfilledLessons.length} open staging slot(s)
              </span>
            )}
            {healthAudit.mixedSubjectLegacyLessons > 0 && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-amber-100/70 text-amber-900 border border-amber-200">
                {healthAudit.mixedSubjectLegacyLessons} need subject pack
              </span>
            )}
            {healthAudit.nodesNeedingStatusSync > 0 && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-200">
                {healthAudit.nodesNeedingStatusSync} status sync
              </span>
            )}
            {healthAudit.misorderedNodesCount > 0 && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-200">
                {healthAudit.misorderedNodesCount} order sync
              </span>
            )}
            {healthAudit.fragmentedSubjectNodes > 0 && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-amber-100/70 text-amber-900 border border-amber-200">
                {healthAudit.packableCompleteNodesCount > 0
                  ? `${healthAudit.packableCompleteNodesCount} new Complete packable`
                  : `${healthAudit.fragmentedSubjectNodes} consolidatable gap(s)`}
              </span>
            )}
            {healthAudit.emptyLessonsCount > 0 && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-rose-50 text-rose-800 border border-rose-200">
                {healthAudit.emptyLessonsCount} empty lesson(s)
              </span>
            )}
            {healthAudit.emptyOverflowUnitsCount > 0 && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-rose-50 text-rose-800 border border-rose-200">
                {healthAudit.emptyOverflowUnitsCount} empty overflow unit(s)
              </span>
            )}
            {healthAudit.waitingPoolQuestions > 0 && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                {healthAudit.waitingPoolQuestions} Waiting Pool Qs
              </span>
            )}
          </div>
          {!healthAudit.isHealthy && (
            <button
              type="button"
              onClick={() => handleRebalanceAllNodes()}
              disabled={actionLoading}
              className="shrink-0 bg-slate-900 hover:bg-slate-800 text-white px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
            >
              Auto-Pack Unlocked →
            </button>
          )}
        </div>
      )}

      {/* --- MASTER-DETAIL SPLIT CONTAINER --- */}
      <div className="flex flex-1 gap-5 min-h-0">
        {/* LEFT PANEL: Tree View */}
        <div className="w-full lg:w-[405px] xl:w-[430px] shrink-0 bg-white rounded-xl border border-slate-200 flex flex-col overflow-hidden">
          {/* Tree Header & Search */}
          <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-medium text-slate-900 text-sm">
                <Layers size={15} className="text-slate-600" />
                Curriculum hierarchy
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <button
                  onClick={() => {
                    setExpandedUnits(new Set(units.map((u) => u.id)));
                    setExpandedNodes(new Set(nodes.map((n) => n.id)));
                  }}
                  className="hover:text-slate-900 transition-colors"
                >
                  Expand
                </button>
                <span className="text-slate-300">|</span>
                <button
                  onClick={() => {
                    setExpandedUnits(new Set());
                    setExpandedNodes(new Set());
                  }}
                  className="hover:text-slate-900 transition-colors"
                >
                  Collapse
                </button>
              </div>
            </div>

            {/* Tree Search Bar */}
            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search units, nodes, lessons..."
                value={treeSearch}
                onChange={(e) => {
                  setTreeSearch(e.target.value);
                  if (e.target.value.trim()) {
                    setExpandedUnits(new Set(units.map((u) => u.id)));
                    setExpandedNodes(new Set(nodes.map((n) => n.id)));
                  }
                }}
                className="w-full bg-white border border-slate-200 pl-8 pr-3 py-1.5 rounded-lg text-xs outline-none focus:border-slate-400 text-slate-900 placeholder-slate-400"
              />
            </div>

            {/* Complete vs Incomplete Node Filter Tabs */}
            <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-lg text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setNodeStatusFilter('all')}
                className={`py-1 rounded-md transition-colors ${
                  nodeStatusFilter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({nodes.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setNodeStatusFilter('complete');
                  setExpandedUnits(new Set(units.map((u) => u.id)));
                }}
                className={`py-1 rounded-md transition-colors flex items-center justify-center gap-1 ${
                  nodeStatusFilter === 'complete'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Live ({healthAudit.completeNodesCount})
              </button>
              <button
                type="button"
                onClick={() => {
                  setNodeStatusFilter('incomplete');
                  setExpandedUnits(new Set(units.map((u) => u.id)));
                }}
                className={`py-1 rounded-md transition-colors flex items-center justify-center gap-1 ${
                  nodeStatusFilter === 'incomplete'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                Hidden ({healthAudit.incompleteNodesCount})
              </button>
            </div>
          </div>

          {/* Tree Scroll List */}
          <div className="p-2.5 overflow-y-auto flex-1 space-y-1">
            {filteredUnits.length === 0 ? (
              <div className="text-slate-400 text-center py-10 text-xs">
                {treeSearch ? 'No curriculum matching search.' : 'No units found. Click "Add unit".'}
              </div>
            ) : (
              filteredUnits.map((unit) => {
                const isSelectedUnit = selection?.type === 'unit' && selection.item.id === unit.id;
                const unitNodes = nodes.filter((n) => n.unit_id === unit.id);
                const isExpandedUnit = expandedUnits.has(unit.id);
                const unitLocked = isRecordLocked(unit.is_locked);

                return (
                  <div key={unit.id} className="select-none">
                    {/* Unit Row */}
                    <div
                      onClick={() => {
                        selectItem('unit', unit);
                        const n = new Set(expandedUnits);
                        n.has(unit.id) ? n.delete(unit.id) : n.add(unit.id);
                        setExpandedUnits(n);
                      }}
                      onDragOver={(e) => {
                        if (draggedItem?.type === 'node' && draggedItem.sourceParentId !== unit.id) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          setDragOverTargetId(unit.id);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverTargetId === unit.id) setDragOverTargetId(null);
                      }}
                      onDrop={(e) => handleDropOnUnit(e, unit.id)}
                      className={`flex items-center justify-between gap-2 px-2 py-2 rounded-lg cursor-pointer transition-colors ${
                        dragOverTargetId === unit.id
                          ? 'ring-1 ring-slate-900 bg-slate-100 border-l-2 border-slate-900'
                          : isSelectedUnit
                          ? 'bg-slate-100 border-l-2 border-slate-900'
                          : 'hover:bg-slate-50 border-l-2 border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-medium text-slate-900 text-xs min-w-0 flex-1">
                        {isExpandedUnit ? (
                          <ChevronDown size={14} className="text-slate-400 shrink-0" />
                        ) : (
                          <ChevronRight size={14} className="text-slate-400 shrink-0" />
                        )}
                        <div
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: unit.theme_color || '#0f172a' }}
                        />
                        <span className="truncate" title={unit.title}>
                          {unit.display_id} - {unit.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                            unitNodes.length > 8
                              ? 'bg-amber-50 text-amber-800 font-semibold border-amber-200'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                          title={unitNodes.length > 8 ? `Over limit! ${unitNodes.length} nodes (limit is 8)` : undefined}
                        >
                          {unitNodes.length}/8 • {curriculumCounts.byUnit.get(unit.id) || 0}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleUnitLock(unit);
                          }}
                          disabled={actionLoading}
                          className={`p-1 rounded transition-colors ${
                            unitLocked
                              ? 'bg-slate-900 text-white hover:bg-slate-800'
                              : 'text-slate-400 hover:text-slate-800 hover:bg-slate-200/70'
                          }`}
                          title={
                            unitLocked
                              ? 'Unit Locked (protected from Audit & Auto-Pack — click to unlock)'
                              : 'Lock Unit to protect from Audit & Auto-Pack'
                          }
                        >
                          {unitLocked ? <Lock size={12} /> : <Unlock size={12} />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openModal('node', unit.id);
                          }}
                          className="text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 p-1 rounded transition-colors"
                          title="Add Node under this Unit"
                        >
                          <Plus size={13} />
                        </button>
                      </div>
                    </div>

                    {/* Nodes under Unit */}
                    {isExpandedUnit && (
                      <div className="ml-4 mt-1 space-y-0.5 border-l border-slate-200 pl-2">
                        {unitNodes.length === 0 ? (
                          <div className="text-[11px] text-slate-400 py-1.5 pl-2 italic">
                            No nodes yet. Click + to add one.
                          </div>
                        ) : (
                          unitNodes
                            .filter((node) => {
                              if (nodeStatusFilter === 'all') return true;
                              const dbIsComplete = (node.node_type || '').trim().toLowerCase() === 'complete';
                              const summary = healthAudit.nodeAudits[node.id];
                              if (summary?.status === 'special') return false;
                              const effectiveStatus = dbIsComplete || summary?.status === 'complete' ? 'complete' : 'incomplete';
                              return effectiveStatus === nodeStatusFilter;
                            })
                            .map((node) => {
                            const isSelectedNode =
                              selection?.type === 'node' && selection.item.id === node.id;
                            const nodeLessons = lessons.filter((l) => l.node_id === node.id);
                            const isExpandedNode = expandedNodes.has(node.id);
                            const auditSummary = healthAudit.nodeAudits[node.id];
                            const dbIsComplete = (node.node_type || '').trim().toLowerCase() === 'complete';
                            const isSpecialNode = auditSummary?.status === 'special';
                            const isCompleteNode = !isSpecialNode && (dbIsComplete || auditSummary?.status === 'complete');
                            const isIncompleteNode = !isSpecialNode && !isCompleteNode;
                            const nodeQTotal = curriculumCounts.byNode.get(node.id) || 0;
                            const explicitNodeLocked = isRecordLocked(node.is_locked);
                            const effectiveLocked = unitLocked || explicitNodeLocked;

                            return (
                              <div key={node.id}>
                                {/* Node Row (Draggable to move unit, Drop target for lessons) */}
                                <div
                                  draggable
                                  onDragStart={(e) =>
                                    handleDragStart(e, 'node', node.id, unit.id, node.title)
                                  }
                                  onDragEnd={handleDragEnd}
                                  onDragOver={(e) => {
                                    if (
                                      draggedItem?.type === 'lesson' &&
                                      draggedItem.sourceParentId !== node.id
                                    ) {
                                      e.preventDefault();
                                      e.dataTransfer.dropEffect = 'move';
                                      setDragOverTargetId(node.id);
                                    }
                                  }}
                                  onDragLeave={() => {
                                    if (dragOverTargetId === node.id) setDragOverTargetId(null);
                                  }}
                                  onDrop={(e) => handleDropOnNode(e, node.id)}
                                  onClick={() => {
                                    selectItem('node', node);
                                    const n = new Set(expandedNodes);
                                    n.has(node.id) ? n.delete(node.id) : n.add(node.id);
                                    setExpandedNodes(n);
                                  }}
                                  className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg cursor-pointer transition-colors ${
                                    dragOverTargetId === node.id
                                      ? 'ring-1 ring-slate-900 bg-slate-100'
                                      : isSelectedNode
                                      ? 'bg-slate-100 text-slate-900 font-medium'
                                      : 'hover:bg-slate-50 text-slate-700'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 text-xs min-w-0 flex-1">
                                    {isExpandedNode ? (
                                      <ChevronDown size={13} className="text-slate-400 shrink-0" />
                                    ) : (
                                      <ChevronRight size={13} className="text-slate-400 shrink-0" />
                                    )}
                                    <Target
                                      size={13}
                                      className={
                                        isCompleteNode
                                          ? 'text-emerald-600 shrink-0'
                                          : isIncompleteNode
                                          ? 'text-amber-500 shrink-0'
                                          : 'text-slate-400 shrink-0'
                                      }
                                    />
                                    <span className="truncate" title={node.title}>
                                      {node.title}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {!isSpecialNode && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleToggleNodeCompleteStatus(node);
                                        }}
                                        disabled={actionLoading}
                                        className={`text-[10px] px-1.5 py-0.5 rounded border transition-colors ${
                                          isCompleteNode
                                            ? 'font-medium bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                            : 'font-mono bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                                        }`}
                                        title={
                                          isCompleteNode
                                            ? `Complete (${nodeQTotal}/125 Qs) — Live in app. Click to mark Incomplete.`
                                            : `Incomplete (${nodeQTotal}/125 Qs) — Hidden from app. Click to mark Complete.`
                                        }
                                      >
                                        {isCompleteNode ? 'Live' : `${nodeQTotal}/125`}
                                      </button>
                                    )}
                                    <span
                                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                                        nodeLessons.length > 5
                                          ? 'bg-rose-50 text-rose-700 font-semibold border-rose-200 flex items-center gap-0.5'
                                          : 'bg-slate-50 text-slate-500 border-slate-200'
                                      }`}
                                      title={
                                        nodeLessons.length > 5
                                          ? `Over limit! ${nodeLessons.length} lessons (limit is 5)`
                                          : undefined
                                      }
                                    >
                                      {nodeLessons.length}/5
                                    </span>
                                    {nodeLessons.length > 5 && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleAutoCascadeNode(node.id);
                                        }}
                                        className="text-rose-600 hover:bg-rose-50 p-1 rounded transition-colors"
                                        title={`Over limit! Click to Auto-Cascade ${nodeLessons.length} lessons`}
                                      >
                                        <Split size={12} />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleToggleNodeLock(node);
                                      }}
                                      disabled={actionLoading}
                                      className={`p-1 rounded transition-colors ${
                                        explicitNodeLocked
                                          ? 'bg-slate-900 text-white hover:bg-slate-800'
                                          : effectiveLocked
                                          ? 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                                          : 'text-slate-400 hover:text-slate-800 hover:bg-slate-200/70'
                                      }`}
                                      title={
                                        explicitNodeLocked
                                          ? 'Node Locked (protected from Audit & Auto-Pack — click to unlock)'
                                          : unitLocked
                                          ? 'Protected by Locked parent Unit (click to toggle individual node lock)'
                                          : 'Lock Node to protect from Audit & Auto-Pack'
                                      }
                                    >
                                      {effectiveLocked ? <Lock size={11} /> : <Unlock size={11} />}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openMoveModal('node', node.id, unit.id, node.title);
                                      }}
                                      className="text-slate-400 hover:text-slate-800 hover:bg-slate-200/70 p-1 rounded transition-colors"
                                      title="Move Node to another Unit"
                                    >
                                      <Move size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openModal('lesson', node.id);
                                      }}
                                      className="text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 p-1 rounded transition-colors"
                                      title="Add Lesson under this Node"
                                    >
                                      <Plus size={12} />
                                    </button>
                                  </div>
                                </div>

                                {/* Lessons under Node */}
                                {isExpandedNode && (
                                  <div className="ml-4 mt-0.5 space-y-0.5 border-l border-slate-200 pl-2">
                                    {nodeLessons.length === 0 ? (
                                      <div className="text-[11px] text-slate-400 py-1 pl-2 italic">
                                        No lessons yet.
                                      </div>
                                    ) : (
                                      nodeLessons.map((lesson) => {
                                        const isSelectedLesson =
                                          selection?.type === 'lesson' &&
                                          selection.item.id === lesson.id;

                                        return (
                                          <div
                                            key={lesson.id}
                                            draggable
                                            onDragStart={(e) =>
                                              handleDragStart(
                                                e,
                                                'lesson',
                                                lesson.id,
                                                node.id,
                                                lesson.title
                                              )
                                            }
                                            onDragEnd={handleDragEnd}
                                            onClick={() => selectItem('lesson', lesson)}
                                            className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg cursor-pointer text-xs transition-colors ${
                                              isSelectedLesson
                                                ? 'bg-slate-100 text-slate-900 font-medium border-l-2 border-slate-900'
                                                : 'hover:bg-slate-50 text-slate-600'
                                            }`}
                                          >
                                            <div className="flex items-center gap-2 min-w-0 flex-1">
                                              <BookOpen
                                                size={12}
                                                className={
                                                  isSelectedLesson
                                                    ? 'text-slate-900 shrink-0'
                                                    : 'text-slate-400 shrink-0'
                                                }
                                              />
                                              <span className="truncate" title={lesson.title}>{lesson.title}</span>
                                            </div>
                                            <div className="flex items-center gap-1 shrink-0">
                                              {(() => {
                                                const qCount = curriculumCounts.byLesson.get(lesson.id) || 0;
                                                const badgeCls =
                                                  qCount === 25
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    : qCount === 0
                                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                    : qCount > 25
                                                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                                                    : 'bg-amber-50 text-amber-800 border-amber-200';
                                                return (
                                                  <span
                                                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${badgeCls}`}
                                                    title={
                                                      qCount === 25
                                                        ? 'Full 25-question lesson'
                                                        : qCount < 25
                                                        ? `Staging: needs ${25 - qCount} more question(s) to reach 25`
                                                        : `${qCount} questions (over 25 limit)`
                                                    }
                                                  >
                                                    {qCount}/25
                                                  </span>
                                                );
                                              })()}
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  openMoveModal(
                                                    'lesson',
                                                    lesson.id,
                                                    node.id,
                                                    lesson.title
                                                  );
                                                }}
                                                className="text-slate-400 hover:text-slate-900 hover:bg-slate-200/70 p-1 rounded transition-colors"
                                                title="Move Lesson to another Node"
                                              >
                                                <ArrowRightLeft size={11} />
                                              </button>
                                            </div>
                                          </div>
                                        );
                                      })
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT PANEL: Details & Editor */}
        <div className="flex-1 min-w-0 bg-white rounded-xl border border-slate-200 flex flex-col overflow-hidden relative">
          {!selection ? (
            <div className="flex-1 flex flex-col items-center justify-center text-slate-400 p-8 text-center">
              <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400 mb-3 border border-slate-200">
                <Layers size={22} className="stroke-[1.5]" />
              </div>
              <h2 className="text-sm font-medium text-slate-800">Select an item to view and edit</h2>
              <p className="mt-1 text-xs text-slate-500 max-w-sm leading-relaxed">
                Choose a unit, node, or lesson from the hierarchy on the left. Only Complete nodes appear to learners in the app.
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  onClick={() => openModal('unit')}
                  className="bg-slate-900 hover:bg-slate-800 text-white px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
                >
                  <Plus size={13} />
                  Add unit
                </button>
                <button
                  onClick={() => bulkFileInputRef.current?.click()}
                  className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
                >
                  <Upload size={13} />
                  Import CSV
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col h-full">
              {/* Detail Header */}
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap justify-between items-start gap-3 shrink-0">
                <div className="flex-1 min-w-[220px]">
                  <div className="text-[11px] font-mono text-slate-500 font-semibold uppercase tracking-wider mb-1 flex items-center gap-1.5">
                    {selection.type === 'unit' && <Layers size={13} />}
                    {selection.type === 'node' && <Target size={13} />}
                    {selection.type === 'lesson' && <BookOpen size={13} />}
                    {selection.type} settings
                  </div>
                  <input
                    type="text"
                    value={editForm.title || ''}
                    onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                    className="text-xl font-medium bg-transparent border-b border-transparent hover:border-slate-300 focus:border-slate-900 outline-none text-slate-900 transition-colors w-full pb-0.5"
                  />
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {(selection.type === 'unit' || selection.type === 'node') && (() => {
                    const isItemLocked =
                      selection.type === 'unit'
                        ? isRecordLocked(
                            units.find((u) => u.id === selection.item.id)?.is_locked ??
                              selection.item.is_locked
                          )
                        : isRecordLocked(
                            nodes.find((n) => n.id === selection.item.id)?.is_locked ??
                              selection.item.is_locked
                          );
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          if (selection.type === 'unit') {
                            const liveUnit = units.find((u) => u.id === selection.item.id) || selection.item;
                            handleToggleUnitLock(liveUnit);
                          } else {
                            const liveNode = nodes.find((n) => n.id === selection.item.id) || selection.item;
                            handleToggleNodeLock(liveNode);
                          }
                        }}
                        disabled={actionLoading}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border transition-colors ${
                          isItemLocked
                            ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                        title={
                          isItemLocked
                            ? 'Locked from Audit & Auto-Pack (manual editing stays enabled). Click to unlock.'
                            : 'Click to lock from Audit & Auto-Pack'
                        }
                      >
                        {isItemLocked ? <Lock size={13} /> : <Unlock size={13} className="text-slate-500" />}
                        {isItemLocked ? 'Locked' : 'Unlocked'}
                      </button>
                    );
                  })()}
                  {selection.type === 'node' && (
                    <button
                      onClick={() =>
                        openMoveModal(
                          'node',
                          selection.item.id,
                          selection.item.unit_id,
                          selection.item.title
                        )
                      }
                      className="px-3 py-1.5 text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
                      title="Move Node to another Unit"
                    >
                      <Move size={13} className="text-slate-500" />
                      Move node
                    </button>
                  )}
                  {selection.type === 'lesson' && (
                    <button
                      onClick={() =>
                        openMoveModal(
                          'lesson',
                          selection.item.id,
                          selection.item.node_id,
                          selection.item.title
                        )
                      }
                      className="px-3 py-1.5 text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
                      title="Move Lesson to another Node"
                    >
                      <ArrowRightLeft size={13} className="text-slate-500" />
                      Move lesson
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(selection.type + 's', selection.item.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors border border-transparent hover:border-rose-200"
                    title="Delete"
                  >
                    <Trash2 size={16} />
                  </button>
                  <button
                    onClick={handleUpdate}
                    disabled={actionLoading}
                    className="bg-slate-900 hover:bg-slate-800 text-white px-4 py-1.5 rounded-lg font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50 text-xs"
                  >
                    {actionLoading ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                    Save
                  </button>
                </div>
              </div>

              {/* Detail Body */}
              <div className="p-6 overflow-y-auto flex-1">
                {/* Unit Specific Fields */}
                {selection.type === 'unit' && (() => {
                  const liveUnit = units.find((u) => u.id === selection.item.id) || selection.item;
                  const unitLocked = isRecordLocked(liveUnit.is_locked);
                  return (
                  <div className="space-y-5">
                    <div
                      className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                        unitLocked
                          ? 'bg-slate-50 border-slate-300 text-slate-800'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        {unitLocked ? (
                          <Lock size={15} className="text-slate-800 shrink-0 mt-0.5" />
                        ) : (
                          <Unlock size={15} className="text-slate-400 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="font-medium text-slate-900">
                            {unitLocked
                              ? 'Unit is Locked from Audit & Auto-Pack'
                              : 'Unit is Unlocked for Auto-Pack'}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {unitLocked
                              ? 'PDF Auto-Fit and Audit & Auto-Pack will not add, move, or modify nodes inside this unit. Only you can unlock it; manual edits still work.'
                              : 'Audit & Auto-Pack can fill unlocked Incomplete nodes here while preserving Complete & Locked nodes.'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleUnitLock(liveUnit)}
                        disabled={actionLoading}
                        className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          unitLocked
                            ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                            : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
                        }`}
                      >
                        {unitLocked ? 'Unlock unit' : 'Lock unit'}
                      </button>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-2">
                        Theme Color
                      </label>
                      <div className="flex gap-3 items-center">
                        <input
                          type="color"
                          value={editForm.theme_color || '#4f46e5'}
                          onChange={(e) =>
                            setEditForm({ ...editForm, theme_color: e.target.value })
                          }
                          className="h-10 w-10 rounded-lg cursor-pointer border border-slate-200 p-0.5 bg-white"
                        />
                        <input
                          type="text"
                          value={editForm.theme_color || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, theme_color: e.target.value })
                          }
                          className="border border-slate-200 rounded-lg px-3 py-2 uppercase font-mono text-slate-900 bg-white w-32 text-xs focus:border-slate-400 outline-none"
                        />
                      </div>
                    </div>
                  </div>
                  );
                })()}

                {/* Node Specific Fields */}
                {selection.type === 'node' && (() => {
                  const liveNode = nodes.find((n) => n.id === selection.item.id) || selection.item;
                  const parentUnit = units.find((u) => u.id === liveNode.unit_id);
                  const explicitLocked = isRecordLocked(liveNode.is_locked);
                  const unitLocked = isRecordLocked(parentUnit?.is_locked);
                  const effectiveLocked = explicitLocked || unitLocked;
                  const summary = healthAudit.nodeAudits[selection.item.id];
                  const dbIsComplete = (liveNode.node_type || '').trim().toLowerCase() === 'complete';
                  const isComp = dbIsComplete || summary?.status === 'complete';
                  return (
                  <div className="grid grid-cols-2 gap-5 mb-6">
                    <div
                      className={`col-span-2 p-3.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        effectiveLocked
                          ? 'bg-slate-50 border-slate-300 text-slate-800'
                          : isComp
                          ? 'bg-emerald-50/40 border-emerald-200 text-slate-800'
                          : 'bg-amber-50/40 border-amber-200 text-slate-800'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        {effectiveLocked ? (
                          <Lock size={15} className="text-slate-900 shrink-0 mt-0.5" />
                        ) : isComp ? (
                          <CheckCircle2 size={15} className="text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="font-medium text-slate-900">
                            {isComp
                              ? 'Live to App Users (Complete Node)'
                              : 'Hidden from App Users (Incomplete Node)'}
                            {effectiveLocked
                              ? explicitLocked
                                ? ' • Locked'
                                : ` • Protected by "${parentUnit?.title}"`
                              : ''}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {effectiveLocked
                              ? 'Audit & Auto-Pack and PDF Auto-Fit cannot modify this node. Manual edits stay enabled.'
                              : isComp
                              ? 'Shown in the Prashnix app. Click "Mark incomplete" anytime to hide it.'
                              : 'Hidden from app users. Auto-promotes at 5×25 valid Qs, or click "Mark complete".'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {summary?.status !== 'special' && (
                          <button
                            type="button"
                            onClick={() => handleToggleNodeCompleteStatus(liveNode)}
                            disabled={actionLoading}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                              dbIsComplete
                                ? 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                                : 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                            }`}
                          >
                            {dbIsComplete ? 'Mark incomplete' : 'Mark complete'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleToggleNodeLock(liveNode)}
                          disabled={actionLoading}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                            explicitLocked
                              ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                              : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
                          }`}
                        >
                          {explicitLocked ? 'Unlock' : 'Lock'}
                        </button>
                      </div>
                    </div>

                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Node Type
                      </label>
                      <select
                        value={editForm.node_type || 'incomplete'}
                        onChange={(e) =>
                          setEditForm({ ...editForm, node_type: e.target.value })
                        }
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white text-slate-900 text-xs focus:border-slate-400 outline-none"
                      >
                        <option value="complete">Complete Node (Live in App)</option>
                        <option value="incomplete">Incomplete Node (Hidden)</option>
                        <option value="learning">Learning (Standard)</option>
                        <option value="reward">Reward Chest</option>
                        <option value="boss">Boss Challenge</option>
                        <option value="milestone">Milestone Exam</option>
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Internal Notes
                      </label>
                      <textarea
                        value={editForm.info_note || ''}
                        onChange={(e) =>
                          setEditForm({ ...editForm, info_note: e.target.value })
                        }
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 h-20 text-slate-900 bg-white resize-none text-xs focus:border-slate-400 outline-none"
                        placeholder="Internal notes about this node..."
                      />
                    </div>

                    {/* 5-LESSON MULTI-SUBJECT COMPLETION STATUS CARD */}
                    {(() => {
                      if (!summary || summary.status === 'special') return null;
                      return (
                        <div
                          className={`col-span-2 p-4 rounded-xl border ${
                            isComp
                              ? 'bg-emerald-50/50 border-emerald-200'
                              : 'bg-amber-50/50 border-amber-200'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                            <div className="flex items-center gap-2">
                              {isComp ? (
                                <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                              ) : (
                                <AlertTriangle size={15} className="text-amber-600 shrink-0" />
                              )}
                              <div>
                                <div className="text-xs font-semibold text-slate-900">
                                  {isComp
                                    ? 'Complete Multi-Subject Node (5/5 Lessons Ready)'
                                    : `Incomplete Staging Node (${summary.validQuestions}/${summary.targetQuestions} Qs)`}
                                </div>
                                <div className="text-[11px] text-slate-600">
                                  {isComp
                                    ? 'All 4 subjects + Mixed Boss Mix verified at 25 Qs per lesson.'
                                    : 'Hidden from app users until all 5 lessons reach 25 verified Qs.'}
                                </div>
                              </div>
                            </div>
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border shrink-0 ${
                                isComp
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {isComp ? 'Complete' : `${summary.fullSlotsCount}/5 Slots Full`}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                            {summary.slots.map((slot) => (
                              <div
                                key={slot.orderIndex}
                                className={`p-2 rounded-lg border text-[11px] ${
                                  slot.isFull
                                    ? 'bg-white border-emerald-200 text-emerald-900'
                                    : slot.count > 0
                                    ? 'bg-white border-amber-200 text-amber-950'
                                    : 'bg-slate-50 border-slate-200 text-slate-500'
                                }`}
                              >
                                <div className="font-medium truncate">L{slot.orderIndex}: {slot.shortTag}</div>
                                <div className="font-mono mt-0.5 text-slate-700">
                                  {slot.matchingSubjectCount}/{slot.target} Qs
                                </div>
                                {slot.foreignSubjectCount > 0 && (
                                  <div className="text-[10px] text-rose-600 font-medium mt-0.5">
                                    {slot.foreignSubjectCount} off-subject
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                    {/* OVER-LIMIT WARNING & AUTO-CASCADE CARD */}
                    {(() => {
                      const currentNodeLessons = lessons.filter(
                        (l) => l.node_id === selection.item.id
                      );
                      const isOverLimit = currentNodeLessons.length > 5;
                      return (
                        <div
                          className={`col-span-2 p-4 rounded-xl border ${
                            isOverLimit
                              ? 'bg-rose-50/70 border-rose-200'
                              : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                              <div className="text-xs font-semibold flex items-center gap-1.5">
                                {isOverLimit ? (
                                  <>
                                    <AlertTriangle size={15} className="text-rose-600" />
                                    <span className="text-rose-900">
                                      Over Limit: {currentNodeLessons.length} Lessons (Limit is 5)
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <Split size={14} className="text-slate-600" />
                                    <span className="text-slate-900">
                                      Lesson Capacity ({currentNodeLessons.length}/5)
                                    </span>
                                  </>
                                )}
                              </div>
                              <p
                                className={`text-[11px] mt-1 ${
                                  isOverLimit ? 'text-rose-700' : 'text-slate-500'
                                }`}
                              >
                                {isOverLimit
                                  ? `Exceeds 5-lesson limit by ${currentNodeLessons.length - 5}. Auto-Cascade moves excess into new nodes.`
                                  : 'Splits excess lessons into new nodes if count exceeds 5 per node.'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleAutoCascadeNode(selection.item.id)}
                              disabled={actionLoading || effectiveLocked}
                              className={`shrink-0 px-3.5 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                                isOverLimit
                                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                                  : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                              }`}
                            >
                              <Split size={13} />
                              {effectiveLocked ? 'Locked' : 'Auto-Cascade'}
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Quick Deterministic Multi-Subject Pack Card for this node */}
                    <div className="col-span-2 bg-slate-50 p-4 rounded-xl border border-slate-200">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                            <Sparkles size={14} className="text-slate-600" />
                            Auto-Pack this Node (5×25 Multi-Subject)
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {effectiveLocked
                              ? 'Unlock this node/unit first if you want Auto-Pack to reorganize it.'
                              : 'Sorts questions Easy → Hard into L1 Marathi, L2 GK, L3 Maths, L4 Reasoning & L5 Mixed Boss.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRebalanceNode(selection.item.id)}
                          disabled={actionLoading || effectiveLocked}
                          className="shrink-0 px-3.5 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
                        >
                          {effectiveLocked && <Lock size={12} />}
                          {effectiveLocked ? 'Locked' : 'Pack 5×25 Multi-Subject'}
                        </button>
                      </div>
                    </div>

                    {/* Node Lessons Batch Manager */}
                    {(() => {
                      const currentNodeLessons = lessons
                        .filter((l) => l.node_id === selection.item.id)
                        .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

                      if (currentNodeLessons.length === 0) return null;

                      const selectedCount = currentNodeLessons.filter((l) =>
                        selectedLessonIds.has(l.id)
                      ).length;

                      return (
                        <div className="col-span-2 pt-1 space-y-2.5">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-800">
                                Lessons in this Node ({currentNodeLessons.length})
                              </span>
                              {selectedCount > 0 && (
                                <span className="text-[11px] bg-slate-900 text-white font-medium px-2 py-0.5 rounded-full">
                                  {selectedCount} selected
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {currentNodeLessons.length > 5 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const excess = new Set(
                                      currentNodeLessons.slice(5).map((l) => l.id)
                                    );
                                    setSelectedLessonIds(excess);
                                  }}
                                  className="text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2.5 py-1 rounded-lg transition-colors"
                                >
                                  Select Excess ({currentNodeLessons.length - 5})
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  if (selectedCount === currentNodeLessons.length) {
                                    setSelectedLessonIds(new Set());
                                  } else {
                                    setSelectedLessonIds(
                                      new Set(currentNodeLessons.map((l) => l.id))
                                    );
                                  }
                                }}
                                className="text-[11px] font-medium text-slate-600 hover:text-slate-900 transition-colors"
                              >
                                {selectedCount === currentNodeLessons.length
                                  ? 'Deselect All'
                                  : 'Select All'}
                              </button>
                              {selectedCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const chosenIds = currentNodeLessons
                                      .filter((l) => selectedLessonIds.has(l.id))
                                      .map((l) => l.id);
                                    openMoveModal(
                                      'batch_lessons',
                                      chosenIds,
                                      selection.item.id,
                                      `${chosenIds.length} Selected Lessons`
                                    );
                                  }}
                                  className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-medium rounded-lg flex items-center gap-1 transition-colors"
                                >
                                  <ArrowRightLeft size={12} />
                                  Move Selected ({selectedCount})
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                            {currentNodeLessons.map((l, idx) => {
                              const isExcess = idx >= 5;
                              const isChecked = selectedLessonIds.has(l.id);
                              return (
                                <div
                                  key={l.id}
                                  className={`flex items-center justify-between p-2 rounded-lg border text-xs transition-colors ${
                                    isExcess
                                      ? isChecked
                                        ? 'bg-rose-50 border-rose-300 text-rose-900 font-medium'
                                        : 'bg-rose-50/40 border-rose-200 text-rose-800'
                                      : isChecked
                                      ? 'bg-slate-100 border-slate-300 text-slate-900 font-medium'
                                      : 'bg-white border-slate-200 text-slate-700'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 truncate">
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={() => {
                                        const next = new Set(selectedLessonIds);
                                        next.has(l.id) ? next.delete(l.id) : next.add(l.id);
                                        setSelectedLessonIds(next);
                                      }}
                                      className="rounded border-slate-300 text-slate-900 cursor-pointer"
                                    />
                                    <span className="font-mono text-[10px] text-slate-400">
                                      #{idx + 1}
                                    </span>
                                    <span className="truncate">{l.title}</span>
                                    {isExcess && (
                                      <span className="text-[9px] font-semibold bg-rose-100 text-rose-800 px-1.5 py-0.5 rounded">
                                        EXCESS
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openMoveModal('lesson', l.id, selection.item.id, l.title)
                                    }
                                    className="text-slate-400 hover:text-slate-900 p-1 rounded shrink-0"
                                    title="Move this lesson"
                                  >
                                    <ArrowRightLeft size={12} />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                  );
                })()}

                {/* Lesson Questions View */}
                {selection.type === 'lesson' && (
                  <div>
                    {/* Action Bar */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 bg-slate-50 p-4 rounded-xl border border-slate-200">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                          <BookOpen size={16} className="text-slate-600" />
                          Lesson Questions
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {lessonQuestions.length} questions attached to this lesson.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => {
                            setImportLessonId(selection.item.id);
                            lessonFileInputRef.current?.click();
                          }}
                          className="bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
                          title="Import CSV questions directly into this lesson with anti-duplicate detection"
                        >
                          <Upload size={13} className="text-slate-500" />
                          Import CSV into Lesson
                        </button>
                        <button
                          onClick={() => openModal('question', selection.item.id)}
                          className="bg-slate-900 text-white hover:bg-slate-800 px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
                        >
                          <Plus size={13} />
                          Add Question
                        </button>
                      </div>
                    </div>

                    {/* Questions List */}
                    {loadingQuestions ? (
                      <div className="flex justify-center p-12">
                        <Loader2 className="animate-spin text-slate-600 w-6 h-6" />
                      </div>
                    ) : lessonQuestions.length === 0 ? (
                      <div className="text-center py-12 border border-dashed border-slate-300 rounded-xl bg-slate-50">
                        <Target size={32} className="mx-auto text-slate-300 mb-2" />
                        <p className="text-slate-700 font-medium text-sm">No questions in this lesson yet.</p>
                        <p className="text-xs text-slate-400 mt-1">
                          Add questions manually or use &quot;Import CSV into Lesson&quot;.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {lessonQuestions.map((q, idx) => {
                          const opts = q.content?.options || [];
                          const correctOpt = q.correct_answer;
                          return (
                            <div
                              key={q.id}
                              className="bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-300 transition-colors relative group"
                            >
                              <div className="flex items-start justify-between gap-3 mb-3">
                                <div className="flex items-start gap-2.5 flex-1 min-w-0">
                                  <div className="bg-slate-100 text-slate-700 border border-slate-200 font-mono font-semibold rounded-md w-6 h-6 flex items-center justify-center shrink-0 text-xs mt-0.5">
                                    {idx + 1}
                                  </div>
                                  <div className="flex-1 min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {q.display_id && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-700 border border-slate-200 rounded">
                                          #{q.display_id}
                                        </span>
                                      )}
                                      {q.content?.difficulty_level && (
                                        <span className="text-[10px] font-medium px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded">
                                          L{q.content.difficulty_level}
                                        </span>
                                      )}
                                      {q.content?.subject_tag && (
                                        <span className="text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">
                                          {q.content.subject_tag}
                                        </span>
                                      )}
                                    </div>
                                    <p className="font-medium text-slate-900 text-sm leading-snug">
                                      {q.content?.text || 'Untitled Question'}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    onClick={() =>
                                      handleCopyQuestionPrompt(
                                        q.id,
                                        q.content?.text || '',
                                        q.content?.options || [],
                                        q.correct_answer || '',
                                        q.content?.explanation
                                      )
                                    }
                                    className="text-slate-500 hover:text-slate-900 p-1.5 bg-white rounded-md border border-slate-200 hover:border-slate-300 transition-colors"
                                    title="Copy Question & AI Prompt"
                                  >
                                    {copiedQuestionId === q.id ? (
                                      <Check size={14} className="text-emerald-600" />
                                    ) : (
                                      <Copy size={14} />
                                    )}
                                  </button>
                                  <button
                                    onClick={() => openEditQuestionModal(q)}
                                    className="text-slate-500 hover:text-slate-900 p-1.5 bg-white rounded-md border border-slate-200 hover:border-slate-300 transition-colors"
                                    title="Edit"
                                  >
                                    <Edit size={14} />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteQuestion(q.id)}
                                    className="text-slate-500 hover:text-rose-600 p-1.5 bg-white rounded-md border border-slate-200 hover:border-rose-300 transition-colors"
                                    title="Delete"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3 pl-8">
                                {opts.map((text, i) => {
                                  const isCorrect = correctOpt === text;
                                  const letter = ['A', 'B', 'C', 'D'][i] || '?';
                                  return (
                                    <div
                                      key={i}
                                      className={`p-2 rounded-lg text-xs flex items-center gap-2 border ${
                                        isCorrect
                                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-medium'
                                          : 'bg-slate-50/70 border-slate-200 text-slate-700'
                                      }`}
                                    >
                                      <span
                                        className={`w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-[10px] font-semibold ${
                                          isCorrect
                                            ? 'bg-emerald-600 text-white'
                                            : 'bg-slate-200 text-slate-600'
                                        }`}
                                      >
                                        {letter}
                                      </span>
                                      <span className="truncate">{text}</span>
                                      {isCorrect && (
                                        <CheckCircle2
                                          size={14}
                                          className="text-emerald-600 ml-auto shrink-0"
                                        />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>

                              {(q.content?.explanation ||
                                q.content?.pyq_year ||
                                q.content?.district_tag) && (
                                <div className="ml-8 bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs text-slate-700">
                                  {q.content.explanation && (
                                    <p className="mb-1">
                                      <span className="font-semibold text-slate-900">
                                        Explanation:{' '}
                                      </span>
                                      {q.content.explanation}
                                    </p>
                                  )}
                                  <div className="flex gap-3 text-[11px] font-medium text-slate-500">
                                    {q.content.pyq_year && <span>PYQ: {q.content.pyq_year}</span>}
                                    {q.content.district_tag && (
                                      <span>District: {q.content.district_tag}</span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* --- PRE-FLIGHT CSV STAGING & ANTI-DUPLICATE RESOLUTION MODAL --- */}
      {/* ========================================================================= */}
      {showStagingModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {isMegaCurriculum
                    ? 'Curriculum Pre-Flight Review'
                    : 'Lesson Questions Pre-Flight Review'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Checked against existing Supabase rows (complete and locked items stay untouched).
                </p>
              </div>
              <button
                onClick={() => setShowStagingModal(false)}
                className="text-slate-400 hover:text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 p-1.5 rounded-lg transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Summary KPI Cards */}
            <div className="px-6 py-3 bg-white border-b border-slate-200 grid grid-cols-2 sm:grid-cols-5 gap-3 shrink-0">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div className="text-[11px] font-medium text-slate-500">Total Staged</div>
                <div className="text-lg font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {stagedRows.length} Qs
                </div>
                {hierarchyMode === 'auto_fit' && incrementalFitPlan && incrementalFitPlan.stats.reclaimedWaitingPool > 0 && (
                  <div className="text-[11px] text-slate-500">
                    +{incrementalFitPlan.stats.reclaimedWaitingPool} from pool
                  </div>
                )}
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div className="text-[11px] font-medium text-slate-500">
                  {hierarchyMode === 'auto_fit' ? 'Slotted Live' : 'Ready (25 Qs/Lesson)'}
                </div>
                <div className="text-lg font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {hierarchyPreviewStats.questionsCount}
                </div>
                <div className="text-[11px] text-slate-500 whitespace-nowrap">
                  {hierarchyMode === 'auto_fit' && incrementalFitPlan
                    ? `${incrementalFitPlan.stats.toppedUpLessonsCount} top-up · ${incrementalFitPlan.stats.createdLessonsCount} new`
                    : `${hierarchyPreviewStats.lessonsCount} full lessons`}
                </div>
              </div>
              <div
                className={`p-3 rounded-xl border ${
                  hierarchyPreviewStats.abortedQuestionsCount > 0 && hierarchyMode !== 'auto_fit'
                    ? 'bg-rose-50/60 border-rose-200'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div
                  className={`text-[11px] font-medium ${
                    hierarchyPreviewStats.abortedQuestionsCount > 0 && hierarchyMode !== 'auto_fit'
                      ? 'text-rose-700'
                      : 'text-slate-500'
                  }`}
                >
                  {hierarchyMode === 'auto_fit' ? 'Waiting Pool' : 'Aborted Leftover'}
                </div>
                <div
                  className={`text-lg font-semibold mt-0.5 tabular-nums ${
                    hierarchyPreviewStats.abortedQuestionsCount > 0
                      ? hierarchyMode === 'auto_fit'
                        ? 'text-amber-700'
                        : 'text-rose-700'
                      : 'text-slate-900'
                  }`}
                >
                  {hierarchyPreviewStats.abortedQuestionsCount}
                </div>
                <div className="text-[11px] text-slate-500 whitespace-nowrap">
                  {hierarchyMode === 'auto_fit'
                    ? holdIncompleteTail
                      ? '<25 tail held cleanly'
                      : 'Partial tail placed'
                    : '< 25 Qs (Incomplete)'}
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div className="text-[11px] font-medium text-slate-500">
                  {hierarchyMode === 'auto_fit' ? 'New Structure' : 'Hierarchy to Build'}
                </div>
                <div className="text-xs font-medium text-slate-900 mt-1.5 leading-snug tabular-nums">
                  {hierarchyPreviewStats.unitsCount}U · {hierarchyPreviewStats.nodesCount}N · {hierarchyPreviewStats.lessonsCount}L
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 whitespace-nowrap">
                  Units · Nodes · Lessons
                </div>
              </div>
              <div className={`p-3 rounded-xl border ${answerDistributionStats.isSkewed ? 'bg-rose-50/70 border-rose-200' : 'bg-slate-50 border-slate-200'}`}>
                <div className={`text-[11px] font-medium ${answerDistributionStats.isSkewed ? 'text-rose-700' : 'text-slate-500'}`}>
                  Answer Balance
                </div>
                <div className="text-[11px] font-medium mt-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono tabular-nums">
                  <span className={answerDistributionStats.percentages.A >= 70 ? 'text-rose-600 font-semibold' : 'text-slate-700'}>A {answerDistributionStats.percentages.A}%</span>
                  <span className={answerDistributionStats.percentages.B >= 70 ? 'text-rose-600 font-semibold' : 'text-slate-700'}>B {answerDistributionStats.percentages.B}%</span>
                  <span className={answerDistributionStats.percentages.C >= 70 ? 'text-rose-600 font-semibold' : 'text-slate-700'}>C {answerDistributionStats.percentages.C}%</span>
                  <span className={answerDistributionStats.percentages.D >= 70 ? 'text-rose-600 font-semibold' : 'text-slate-700'}>D {answerDistributionStats.percentages.D}%</span>
                </div>
              </div>
            </div>

            {/* Answer Skew Warning Banner */}
            {answerDistributionStats.isSkewed && (
              <div className="mx-6 mt-3 p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 flex items-start gap-3">
                <AlertTriangle className="text-rose-600 shrink-0 mt-0.5" size={18} />
                <div className="space-y-1">
                  <div className="font-semibold text-rose-950">
                    Critical Answer Skew Detected: {answerDistributionStats.maxSkewOption} accounts for {answerDistributionStats.maxPct}% of questions!
                  </div>
                  <p className="text-rose-800 text-[11px] leading-relaxed">
                    Most questions in this CSV resolve to <strong>{answerDistributionStats.maxSkewOption}</strong>. Verify answers before building the curriculum.
                  </p>
                  <div className="flex items-center gap-2 pt-1 font-mono text-[11px]">
                    <span className="px-2 py-0.5 bg-rose-100 rounded text-rose-800 font-medium">A: {answerDistributionStats.percentages.A}%</span>
                    <span className="px-2 py-0.5 bg-rose-100 rounded text-rose-800 font-medium">B: {answerDistributionStats.percentages.B}%</span>
                    <span className="px-2 py-0.5 bg-rose-100 rounded text-rose-800 font-medium">C: {answerDistributionStats.percentages.C}%</span>
                    <span className="px-2 py-0.5 bg-rose-100 rounded text-rose-800 font-medium">D: {answerDistributionStats.percentages.D}%</span>
                    <label className="inline-flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowPartialFinalLesson}
                        onChange={(e) => setAllowPartialFinalLesson(e.target.checked)}
                        className="rounded border-slate-300 text-slate-900"
                      />
                      <span>Keep partial final lesson (&lt; 25 Qs)</span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* Auto-Fit & Lesson Allocation Configuration Bar */}
            {isMegaCurriculum && (
              <div className="mx-6 mt-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">
                    Placement Strategy · 8 Nodes/Unit · 5 Lessons/Node · 25 Qs/Lesson
                  </div>
                  <p className="text-slate-500 text-[11px] mt-0.5">
                    {hierarchyMode === 'auto_fit'
                      ? 'Fills unlocked Incomplete lessons first (never modifies Complete or Locked items), then spills to new nodes and overflow units.'
                      : hierarchyMode === 'auto_partition'
                      ? 'Builds fresh 25-question lessons sorted Easy -> Hard inside CSV unit/node labels.'
                      : 'Uses exact lesson titles from CSV.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="flex bg-white rounded-lg p-0.5 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setHierarchyMode('auto_fit')}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                        hierarchyMode === 'auto_fit'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Auto-Fit Live DB
                    </button>
                    <button
                      type="button"
                      onClick={() => setHierarchyMode('auto_partition')}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                        hierarchyMode === 'auto_partition'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Auto-Structure
                    </button>
                    <button
                      type="button"
                      onClick={() => setHierarchyMode('strict_csv')}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                        hierarchyMode === 'strict_csv'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Exact CSV
                    </button>
                  </div>

                  {hierarchyMode === 'auto_fit' && (
                    <label className="inline-flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={holdIncompleteTail}
                        onChange={(e) => setHoldIncompleteTail(e.target.checked)}
                        className="rounded border-slate-300 text-slate-900"
                      />
                      <span>Hold &lt;25 leftover in Waiting Pool</span>
                    </label>
                  )}

                  {hierarchyMode === 'auto_partition' && (
                    <div className="flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-slate-200">
                      <span className="text-[11px] font-medium text-slate-500 mr-1">Lessons/Node:</span>
                      {[5, 6, 0].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setLessonsPerNode(num)}
                          className={`px-2.5 py-1 rounded flex items-center justify-center text-xs font-medium transition-colors ${
                            lessonsPerNode === num
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                          title={num === 0 ? 'Build all available 25-question lessons' : `Target up to ${num} lessons of 25 questions each`}
                        >
                          {num === 0 ? 'All Full' : `${num} Lessons`}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Questions Consolidation Banner (for CSV Auto-Structure leftovers only) */}
            {isMegaCurriculum && hierarchyMode !== 'auto_fit' && (hierarchyPreviewStats.abortedQuestionsCount > 0 || hierarchyPreviewStats.questionsCount === 0) && (
              <div className="mx-6 mt-3 p-4 bg-amber-50/70 border border-amber-200 rounded-xl text-xs space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <div className="p-2 bg-amber-100 text-amber-800 rounded-lg shrink-0 mt-0.5">
                      <AlertTriangle size={16} />
                    </div>
                    <div>
                      <div className="font-semibold text-amber-950 text-sm">
                        {hierarchyPreviewStats.questionsCount === 0
                          ? 'Action required: 0 lessons ready (all questions currently excluded)'
                          : `${hierarchyPreviewStats.abortedQuestionsCount} leftover questions excluded`}
                      </div>
                      <p className="text-amber-800 mt-1 leading-relaxed">
                        Prashnix enforces a strict <strong>25 questions per lesson</strong> rule. Consolidate them below to form full 25-question lessons immediately.
                      </p>
                    </div>
                  </div>

                  <span className="shrink-0 text-[10px] font-medium px-2.5 py-1 bg-amber-100 text-amber-900 rounded font-mono border border-amber-200">
                    Strict 25 Qs/Lesson
                  </span>
                </div>

                {/* Consolidation Action Controls */}
                <div className="pt-2 border-t border-amber-200/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-1">
                    <label className="font-medium text-amber-950 shrink-0 text-xs">Exam paper node name:</label>
                    <input
                      type="text"
                      value={consolidateCustomTitle}
                      onChange={(e) => setConsolidateCustomTitle(e.target.value)}
                      placeholder={detectedExamTitle || 'उदा. SRPF गट २ पुणे पोलीस भरती पेपर २०२४'}
                      className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-900 w-full max-w-sm focus:border-slate-400 outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleConsolidateQuestions('unit')}
                      className="px-3.5 py-1.5 bg-white hover:bg-amber-100 border border-amber-200 text-amber-900 rounded-lg font-medium text-xs transition-colors flex items-center gap-1.5"
                    >
                      <Layers size={13} className="text-amber-700" />
                      Consolidate by unit
                    </button>

                    <button
                      type="button"
                      onClick={() => handleConsolidateQuestions('exam')}
                      className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-medium text-xs transition-colors flex items-center gap-1.5"
                    >
                      Consolidate into 1 exam node ({Math.floor(stagedRows.filter((r) => r.status !== 'skipped').length / 25)} lessons × 25 Qs)
                    </button>
                    <label className="inline-flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowPartialFinalLesson}
                        onChange={(e) => setAllowPartialFinalLesson(e.target.checked)}
                        className="rounded border-slate-300 text-slate-900"
                      />
                      <span>Keep partial final lesson (&lt; 25 Qs)</span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* Modal Navigation Tabs */}
            <div className="px-6 border-b border-slate-200 flex gap-5 shrink-0 bg-white">
              <button
                onClick={() => setStagingTab('duplicates')}
                className={`py-3 text-xs font-medium border-b-2 flex items-center gap-1.5 transition-colors ${
                  stagingTab === 'duplicates'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <AlertTriangle
                  size={14}
                  className={
                    stagedRows.filter((r) => r.isDuplicate && r.status !== 'skipped').length > 0
                      ? 'text-amber-500'
                      : 'text-slate-400'
                  }
                />
                Duplicate Conflicts (
                {stagedRows.filter((r) => r.isDuplicate && r.status !== 'skipped').length})
              </button>

              <button
                onClick={() => setStagingTab('unique')}
                className={`py-3 text-xs font-medium border-b-2 flex items-center gap-1.5 transition-colors ${
                  stagingTab === 'unique'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <CheckCircle2 size={14} className="text-emerald-600" />
                Approved / Unique ({hierarchyPreviewStats.questionsCount})
              </button>

              <button
                onClick={() => setStagingTab('hierarchy')}
                className={`py-3 text-xs font-medium border-b-2 flex items-center gap-1.5 transition-colors ${
                  stagingTab === 'hierarchy'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Layers size={14} className="text-slate-600" />
                Curriculum Blueprint Map
              </button>
            </div>

            {/* Modal Tab Body */}
            <div className="p-6 overflow-y-auto flex-1 space-y-4">
              {/* TAB 1: DUPLICATES & CONFLICTS */}
              {stagingTab === 'duplicates' && (
                <div>
                  <div className="flex items-center justify-between mb-4 bg-amber-50/60 p-3 rounded-xl border border-amber-200">
                    <div className="text-xs text-amber-900">
                      <strong>Anti-Repetition Protection:</strong> These questions already exist in your
                      database or repeat inside this CSV file. You can skip them or edit them into new questions.
                    </div>
                    {stagedRows.filter((r) => r.status === 'conflict_pending').length > 0 && (
                      <button
                        onClick={handleSkipAllDuplicates}
                        className="bg-amber-600 hover:bg-amber-700 text-white text-xs px-3 py-1.5 rounded-lg font-semibold shrink-0 transition-colors shadow-sm"
                      >
                        Skip All Duplicates
                      </button>
                    )}
                  </div>

                  {stagedRows.filter((r) => r.isDuplicate).length === 0 ? (
                    <div className="text-center py-12 text-gray-500">
                      <CheckCircle2 size={40} className="mx-auto text-emerald-500 mb-2" />
                      <p className="font-semibold text-gray-700">Zero duplicates detected!</p>
                      <p className="text-xs text-gray-400 mt-1">
                        All questions in this CSV are 100% unique and safe to import.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {stagedRows
                        .filter((r) => r.isDuplicate)
                        .map((row) => {
                          const isSkipped = row.status === 'skipped';
                          const isEdited = row.status === 'edited';
                          const isBeingEdited = editingRowId === row.id;

                          return (
                            <div
                              key={row.id}
                              className={`p-4 rounded-xl border transition-all ${
                                isSkipped
                                  ? 'bg-gray-50/60 border-gray-200 opacity-60'
                                  : isEdited
                                  ? 'bg-emerald-50/50 border-emerald-200 shadow-sm'
                                  : 'bg-white border-amber-200 shadow-sm'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-3 mb-2">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[10px] font-mono bg-gray-100 text-gray-600 px-2 py-0.5 rounded font-bold">
                                    Row #{row.rowIndex}
                                  </span>

                                  {row.duplicateType === 'database' ? (
                                    <span className="text-[11px] bg-red-100 text-red-700 px-2 py-0.5 rounded-md font-semibold flex items-center gap-1">
                                      <AlertTriangle size={12} />
                                      Already in Supabase
                                    </span>
                                  ) : (
                                    <span className="text-[11px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-md font-semibold flex items-center gap-1">
                                      <RefreshCw size={12} />
                                      Duplicate in this CSV
                                    </span>
                                  )}

                                  {isSkipped && (
                                    <span className="text-[11px] bg-gray-200 text-gray-700 px-2 py-0.5 rounded-md font-semibold">
                                      Skipped (Will not import)
                                    </span>
                                  )}

                                  {isEdited && (
                                    <span className="text-[11px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md font-semibold flex items-center gap-1">
                                      <Check size={12} />
                                      Edited & Approved
                                    </span>
                                  )}
                                </div>

                                {/* Row Actions */}
                                <div className="flex items-center gap-2">
                                  {isSkipped ? (
                                    <button
                                      onClick={() => handleRestoreRow(row.id)}
                                      className="text-xs text-slate-700 hover:underline font-medium"
                                    >
                                      Restore
                                    </button>
                                  ) : (
                                    <>
                                      <button
                                        onClick={() =>
                                          handleCopyQuestionPrompt(
                                            row.id,
                                            row.editedText || row.questionText,
                                            row.editedOptions || row.options,
                                            row.editedCorrectAnswer || row.correctAnswer,
                                            row.editedExplanation
                                          )
                                        }
                                        className="text-xs bg-gray-50 text-gray-700 hover:bg-gray-100 border border-gray-200 px-2.5 py-1 rounded-md font-medium flex items-center gap-1 transition-colors"
                                        title="Copy Question & AI Prompt"
                                      >
                                        {copiedQuestionId === row.id ? (
                                          <Check size={12} className="text-emerald-600" />
                                        ) : (
                                          <Copy size={12} />
                                        )}
                                        {copiedQuestionId === row.id ? 'Copied' : 'Copy'}
                                      </button>
                                      <button
                                        onClick={() =>
                                          setEditingRowId(isBeingEdited ? null : row.id)
                                        }
                                        className="text-xs bg-slate-100 text-slate-800 hover:bg-slate-200 px-2.5 py-1 rounded-md font-medium flex items-center gap-1 transition-colors"
                                      >
                                        <Edit size={12} />
                                        {isBeingEdited ? 'Close Editor' : 'Edit Question'}
                                      </button>
                                      <button
                                        onClick={() => handleSkipDuplicate(row.id)}
                                        className="text-xs bg-red-50 text-red-600 hover:bg-red-100 px-2.5 py-1 rounded-md font-medium transition-colors"
                                      >
                                        Skip
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>

                              {/* Path & Conflict Location */}
                              <div className="text-[11px] text-gray-500 mb-2 flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-gray-700">Target:</span>
                                <span>{row.unitTitle}</span>
                                <ChevronRight size={10} className="text-gray-400" />
                                <span>{row.nodeTitle}</span>
                                <ChevronRight size={10} className="text-gray-400" />
                                <span>{row.lessonTitle}</span>
                                <span className="text-gray-300">|</span>
                                <span className="text-amber-800 font-medium">
                                  Found in: {row.existingLocation}
                                </span>
                              </div>

                              {/* Question Text */}
                              <div className="font-medium text-gray-900 text-sm mb-2">
                                {row.questionText}
                              </div>

                              {/* Options */}
                              <div className="grid grid-cols-2 gap-2 text-xs text-gray-600 mb-1">
                                {row.options.map((opt, i) => (
                                  <div
                                    key={i}
                                    className={`p-1.5 rounded border ${
                                      opt === row.correctAnswer
                                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-medium'
                                        : 'bg-gray-50 border-gray-100'
                                    }`}
                                  >
                                    <span className="font-bold mr-1">
                                      {String.fromCharCode(65 + i)}.
                                    </span>
                                    {opt}
                                  </div>
                                ))}
                              </div>

                              {/* INLINE QUESTION EDITOR */}
                              {isBeingEdited && (
                                <div className="mt-3 p-4 bg-gray-50 rounded-xl border border-gray-200 space-y-3">
                                  <div className="text-xs font-bold text-gray-700 uppercase">
                                    Edit Question to Make It Unique
                                  </div>
                                  <div>
                                    <label className="text-[11px] font-medium text-gray-600 block mb-1">
                                      Question Text
                                    </label>
                                    <textarea
                                      value={row.editedText}
                                      onChange={(e) =>
                                        setStagedRows((prev) =>
                                          prev.map((r) =>
                                            r.id === row.id ? { ...r, editedText: e.target.value } : r
                                          )
                                        )
                                      }
                                      className="w-full text-xs p-2.5 border border-gray-300 rounded-lg outline-none bg-white text-gray-900"
                                      rows={2}
                                    />
                                  </div>
                                  <div className="grid grid-cols-2 gap-2">
                                    {[0, 1, 2, 3].map((optIdx) => (
                                      <div key={optIdx}>
                                        <label className="text-[10px] font-medium text-gray-500 uppercase block mb-0.5">
                                          Option {String.fromCharCode(65 + optIdx)}
                                        </label>
                                        <input
                                          type="text"
                                          value={row.editedOptions[optIdx] || ''}
                                          onChange={(e) => {
                                            const newOpts = [...row.editedOptions];
                                            newOpts[optIdx] = e.target.value;
                                            setStagedRows((prev) =>
                                              prev.map((r) =>
                                                r.id === row.id
                                                  ? { ...r, editedOptions: newOpts }
                                                  : r
                                              )
                                            );
                                          }}
                                          className="w-full text-xs p-1.5 border border-gray-300 rounded-lg bg-white text-gray-900"
                                        />
                                      </div>
                                    ))}
                                  </div>
                                  <div className="flex items-center justify-between pt-1">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-medium text-gray-600">
                                        Correct Option:
                                      </span>
                                      <select
                                        value={
                                          row.editedOptions.indexOf(row.editedCorrectAnswer) >= 0
                                            ? row.editedOptions.indexOf(row.editedCorrectAnswer)
                                            : (() => {
                                                const trimmedLower = (row.editedCorrectAnswer || '').trim().toLowerCase();
                                                const lowerIdx = row.editedOptions.findIndex((o) => (o || '').trim().toLowerCase() === trimmedLower);
                                                if (lowerIdx >= 0) return lowerIdx;
                                                if (trimmedLower === 'a' || trimmedLower === '1') return 0;
                                                if (trimmedLower === 'b' || trimmedLower === '2') return 1;
                                                if (trimmedLower === 'c' || trimmedLower === '3') return 2;
                                                if (trimmedLower === 'd' || trimmedLower === '4') return 3;
                                                return 0;
                                              })()
                                        }
                                        onChange={(e) => {
                                          const idx = parseInt(e.target.value, 10);
                                          const newCorrect = row.editedOptions[idx] || '';
                                          setStagedRows((prev) =>
                                            prev.map((r) =>
                                              r.id === row.id
                                                ? { ...r, editedCorrectAnswer: newCorrect }
                                                : r
                                            )
                                          );
                                        }}
                                        className="text-xs border border-gray-300 rounded p-1 bg-white max-w-[200px] truncate"
                                      >
                                        <option value={0}>A: {row.editedOptions[0] ? (row.editedOptions[0].length > 25 ? row.editedOptions[0].slice(0, 25) + '...' : row.editedOptions[0]) : 'Empty'}</option>
                                        <option value={1}>B: {row.editedOptions[1] ? (row.editedOptions[1].length > 25 ? row.editedOptions[1].slice(0, 25) + '...' : row.editedOptions[1]) : 'Empty'}</option>
                                        <option value={2}>C: {row.editedOptions[2] ? (row.editedOptions[2].length > 25 ? row.editedOptions[2].slice(0, 25) + '...' : row.editedOptions[2]) : 'Empty'}</option>
                                        <option value={3}>D: {row.editedOptions[3] ? (row.editedOptions[3].length > 25 ? row.editedOptions[3].slice(0, 25) + '...' : row.editedOptions[3]) : 'Empty'}</option>
                                      </select>
                                    </div>
                                    <button
                                      onClick={() => handleSaveInlineEdit(row.id)}
                                      className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-3.5 py-1.5 rounded-lg font-semibold transition-colors"
                                    >
                                      Save & Validate
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: APPROVED / UNIQUE QUESTIONS */}
              {stagingTab === 'unique' && (
                <div className="space-y-3">
                  <div className="text-xs text-gray-500 mb-2">
                    Showing all {hierarchyPreviewStats.questionsCount} questions verified to be
                    imported.
                  </div>
                  {stagedRows
                    .filter((r) => r.status === 'valid' || r.status === 'edited')
                    .map((row, idx) => (
                      <div
                        key={row.id}
                        className="p-3.5 bg-white border border-slate-200 rounded-xl text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-slate-400 font-medium">#{idx + 1}</span>
                          <span className="text-[11px] text-slate-600 font-medium">
                            {row.unitTitle} &gt; {row.nodeTitle} &gt; {row.lessonTitle}
                          </span>
                        </div>
                        <div className="font-semibold text-slate-900 text-sm">{row.questionText}</div>
                        <div className="text-slate-500 flex gap-2">
                          <span className="font-medium text-emerald-700">
                            Answer: {row.correctAnswer}
                          </span>
                          {row.pyqYear && <span>• PYQ: {row.pyqYear}</span>}
                          {row.districtTag && <span>• District: {row.districtTag}</span>}
                        </div>
                      </div>
                    ))}
                </div>
              )}

              {/* TAB 3: CURRICULUM BLUEPRINT HIERARCHY */}
              {stagingTab === 'hierarchy' && hierarchyMode === 'auto_fit' && incrementalFitPlan && (
                <div className="space-y-3">
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900">Placement plan:</span>{' '}
                      Sorted Easy → Hard per subject. Incomplete nodes are filled and promoted first (L1 Marathi, L2 GK, L3 Maths, L4 Reasoning, L5 Mixed Boss).
                    </div>
                    <span className="shrink-0 bg-white border border-slate-200 text-slate-800 font-medium px-2.5 py-1 rounded-md text-[11px] tabular-nums">
                      {incrementalFitPlan.stats.assignedCount} slotted · {incrementalFitPlan.stats.waitingPoolCount} pool
                    </span>
                  </div>

                  {incrementalFitPlan.operations.length === 0 ? (
                    <div className="text-center py-8 text-xs text-slate-400">
                      No approved questions ready to fit. Check the Duplicates tab.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {incrementalFitPlan.operations.map((op, idx) => {
                        const subjectLabel =
                          op.subject === 'mixed'
                            ? '4 Subjects (Boss)'
                            : SUBJECT_CATALOG[op.subject].shortLabel;
                        const labelMap = {
                          topup_lesson: 'Top up',
                          new_lesson: 'New lesson',
                          new_node: 'New node',
                          new_unit: 'New unit',
                          waiting_pool: 'Waiting pool',
                          promote_node: 'Promoted',
                        };
                          return (
                            <div
                              key={idx}
                              className="p-3 bg-white border border-slate-200 rounded-xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                            >
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span
                                  className={`px-2 py-0.5 rounded-md font-medium text-[11px] border ${
                                    op.kind === 'promote_node'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : op.kind === 'waiting_pool'
                                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                                      : 'bg-slate-100 text-slate-700 border-slate-200'
                                  }`}
                                >
                                  {labelMap[op.kind]}
                                </span>
                                <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-50 text-slate-700 border border-slate-200">
                                  {subjectLabel}
                                </span>
                                <span className="font-medium text-slate-800 truncate">
                                  {op.unitTitle} &gt; {op.nodeTitle}
                                  {op.lessonTitle ? ` > ${op.lessonTitle}` : ''}
                                </span>
                              </div>
                              <div className="font-mono text-[11px] font-medium text-slate-600 shrink-0 tabular-nums">
                                {op.kind === 'topup_lesson' || op.kind === 'new_lesson'
                                  ? `${op.beforeCount} + ${op.addedCount} → ${op.afterCount}/25 Qs`
                                  : op.kind === 'waiting_pool'
                                  ? `${op.addedCount} Qs held cleanly`
                                  : op.kind === 'promote_node'
                                  ? `Promoted → Complete (${op.afterCount}/${op.targetCapacity} Qs)`
                                  : 'Created for structure'}
                              </div>
                            </div>
                          );
                      })}
                    </div>
                  )}
                </div>
              )}

              {stagingTab === 'hierarchy' && (hierarchyMode !== 'auto_fit' || !incrementalFitPlan) && (
                <div className="space-y-4">
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 leading-relaxed flex items-center justify-between gap-3">
                    <div>
                      <strong className="text-slate-900">Automated Structure Generation:</strong>{' '}
                      {hierarchyMode === 'auto_partition'
                        ? `Each lesson contains strictly 25 questions. Any leftover questions insufficient to form a full 25-question lesson are aborted.`
                        : 'Using exact lesson titles from CSV (lessons with < 25 questions are aborted).'}
                    </div>
                    {hierarchyMode === 'auto_partition' && (
                      <span className="shrink-0 bg-slate-900 text-white font-medium px-3 py-1 rounded-full text-xs">
                        Strict 25 Qs / Lesson ({lessonsPerNode === 0 ? 'All Full Lessons' : `Max ${lessonsPerNode} Lessons`})
                      </span>
                    )}
                  </div>

                  {Array.from(
                    new Set(
                      stagedRows
                        .filter((r) => r.status === 'valid' || r.status === 'edited')
                        .map((r) => r.unitTitle)
                    )
                  ).map((uTitle) => {
                    const unitRows = stagedRows.filter(
                      (r) =>
                        r.unitTitle === uTitle && (r.status === 'valid' || r.status === 'edited')
                    );
                    const unitNodes = Array.from(new Set(unitRows.map((r) => r.nodeTitle)));
                    const existingUnit = units.find(
                      (u) => u.title.toLowerCase() === uTitle.toLowerCase()
                    );

                    return (
                      <div
                        key={uTitle}
                        className="border border-gray-200 rounded-xl overflow-hidden bg-white shadow-sm"
                      >
                        <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                          <div className="flex items-center gap-2 font-medium text-sm text-slate-900">
                            <Layers size={15} className="text-slate-600" />
                            Unit: {uTitle}
                            {existingUnit ? (
                              <span className="text-[10px] bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 rounded font-normal">
                                Merging into Existing Unit
                              </span>
                            ) : (
                              <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded font-normal">
                                New Unit will be created
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-slate-500 font-medium">
                            {unitRows.length} questions
                          </span>
                        </div>

                        <div className="p-3 space-y-3">
                          {unitNodes.map((nTitle) => {
                            const nodeRows = unitRows.filter((r) => r.nodeTitle === nTitle);
                            const { lessons: partitions, abortedRows } = partitionNodeQuestions(
                              nodeRows,
                              lessonsPerNode,
                              hierarchyMode,
                              allowPartialFinalLesson
                            );

                            return (
                              <div
                                key={nTitle}
                                className="ml-2 pl-3 border-l-2 border-slate-200 text-xs space-y-2"
                              >
                                <div className="font-medium text-slate-800 flex items-center justify-between bg-slate-50 p-2 rounded-lg border border-slate-200">
                                  <div className="flex items-center gap-1.5">
                                    <Target size={14} className="text-slate-600" />
                                    <span>Node: {nTitle}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {abortedRows.length > 0 && (
                                      <span
                                        className="text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full flex items-center gap-1"
                                        title={`${abortedRows.length} leftover questions cannot form a full 25-question lesson and will be aborted.`}
                                      >
                                        <AlertTriangle size={12} className="text-rose-600" />
                                        {abortedRows.length} Aborted
                                      </span>
                                    )}
                                    <span className="text-[11px] font-medium text-slate-700 bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                                      {partitions.length} Lessons • {partitions.reduce((acc, p) => acc + p.rows.length, 0)} Qs
                                    </span>
                                  </div>
                                </div>

                                {partitions.length === 0 ? (
                                  <div className="ml-3 p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs flex items-center gap-2">
                                    <AlertTriangle size={15} className="text-rose-600 shrink-0" />
                                    <span>
                                      Node Aborted: Only has {nodeRows.length} questions. Minimum 25 questions required for a complete lesson. All {nodeRows.length} questions excluded.
                                    </span>
                                  </div>
                                ) : (
                                  <>
                                    <div className="ml-3 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                      {partitions.map((p) => (
                                        <div
                                          key={p.lessonTitle}
                                          className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-700"
                                        >
                                          <div className="flex items-center gap-1.5 truncate mr-2">
                                            <BookOpen size={12} className="text-slate-500 shrink-0" />
                                            <span className="font-medium text-xs truncate">{p.lessonTitle}</span>
                                          </div>
                                          <span className="text-[11px] text-emerald-700 font-medium bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded shrink-0 flex items-center gap-1">
                                            <Check size={11} className="text-emerald-600" />
                                            {p.rows.length} Qs
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                    {abortedRows.length > 0 && (
                                      <div className="ml-3 p-2 bg-amber-50/80 border border-amber-200 rounded-lg text-amber-900 text-[11px] flex items-center justify-between">
                                        <span className="flex items-center gap-1.5">
                                          <AlertTriangle size={13} className="text-amber-600 shrink-0" />
                                          <span>Last lesson aborted: <strong>{abortedRows.length} leftover questions</strong> excluded (cannot form a full 25-question lesson).</span>
                                        </span>
                                        <span className="font-mono text-[10px] text-amber-700 font-semibold">Strict 25 Qs/Lesson</span>
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Bottom Footer */}
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/80 flex items-center justify-between shrink-0">
              <button
                onClick={() => setShowStagingModal(false)}
                className="px-4 py-2 text-xs text-slate-700 font-medium bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors"
              >
                Cancel
              </button>

              <button
                onClick={handleConfirmBuildCurriculum}
                disabled={
                  actionLoading ||
                  (hierarchyPreviewStats.questionsCount === 0 &&
                    !(hierarchyMode === 'auto_fit' && incrementalFitPlan && incrementalFitPlan.waitingPoolRows.length > 0))
                }
                className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2 rounded-lg font-medium flex items-center gap-2 transition-colors disabled:opacity-50 text-xs"
              >
                {actionLoading ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    {importProgress || 'Building Curriculum...'}
                  </>
                ) : (
                  <>
                    <Check size={15} />
                    {hierarchyMode === 'auto_fit'
                      ? `Confirm & Auto-Fit (${hierarchyPreviewStats.questionsCount} Live${
                          incrementalFitPlan && incrementalFitPlan.waitingPoolRows.length > 0
                            ? ` + ${incrementalFitPlan.waitingPoolRows.length} Pool`
                            : ''
                        })`
                      : `Confirm & Build Curriculum (${hierarchyPreviewStats.questionsCount} Questions)`}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- ADD MODALS (Unit, Node, Lesson, Question) --- */}
      {activeModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-slate-50/80">
              <div className="flex items-center gap-3">
                <h3 className="text-base font-semibold text-slate-900 capitalize">
                  {activeModal === 'question' && editingQuestionId
                    ? 'Edit question'
                    : `Create new ${activeModal}`}
                </h3>
                {activeModal === 'question' && (
                  <button
                    type="button"
                    onClick={copyModalQuestionPrompt}
                    className="text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                    title="Copy Question & AI Prompt"
                  >
                    {copiedQuestionId === (editingQuestionId || 'modal_question') ? (
                      <Check size={13} className="text-emerald-600" />
                    ) : (
                      <Copy size={13} />
                    )}
                    <span>{copiedQuestionId === (editingQuestionId || 'modal_question') ? 'Prompt Copied!' : 'Copy AI Prompt'}</span>
                  </button>
                )}
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="text-slate-400 hover:text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 p-1.5 rounded-lg transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              {errorMsg && (
                <div className="bg-rose-50 text-rose-700 text-xs p-3 rounded-lg border border-rose-200">
                  {errorMsg}
                </div>
              )}

              {activeModal !== 'question' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Title</label>
                  <input
                    type="text"
                    value={addForm.title}
                    onChange={(e) => setAddForm({ ...addForm, title: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3.5 py-2 focus:border-slate-400 outline-none text-slate-900 bg-white text-sm"
                    placeholder="e.g. पायाभूत संच 10"
                  />
                </div>
              )}

              {activeModal === 'unit' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Theme Color
                  </label>
                  <div className="flex gap-3 items-center">
                    <input
                      type="color"
                      value={addForm.theme_color}
                      onChange={(e) => setAddForm({ ...addForm, theme_color: e.target.value })}
                      className="h-10 w-10 rounded-lg cursor-pointer border border-slate-200 p-0.5 bg-white"
                    />
                    <input
                      type="text"
                      value={addForm.theme_color}
                      onChange={(e) => setAddForm({ ...addForm, theme_color: e.target.value })}
                      className="border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono uppercase text-slate-900 w-28"
                    />
                  </div>
                </div>
              )}

              {activeModal === 'node' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Node Type
                  </label>
                  <select
                    value={addForm.node_type}
                    onChange={(e) => setAddForm({ ...addForm, node_type: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white text-slate-900"
                  >
                    <option value="incomplete">Incomplete (Hidden)</option>
                    <option value="complete">Complete (Live in App)</option>
                    <option value="learning">Learning (Standard)</option>
                    <option value="reward">Reward Chest</option>
                    <option value="boss">Boss Challenge</option>
                    <option value="milestone">Milestone Exam</option>
                  </select>
                </div>
              )}

              {activeModal === 'question' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Question Text
                    </label>
                    <textarea
                      value={addQuestionForm.question_text}
                      onChange={(e) =>
                        setAddQuestionForm({ ...addQuestionForm, question_text: e.target.value })
                      }
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-slate-400 h-24 resize-none text-slate-900 bg-white text-sm"
                      placeholder="Enter the question..."
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {['a', 'b', 'c', 'd'].map((opt) => (
                      <div key={opt}>
                        <label className="block text-xs font-medium text-slate-500 mb-1 uppercase">
                          Option {opt}
                        </label>
                        <input
                          type="text"
                          value={(addQuestionForm as any)[`option_${opt}`]}
                          onChange={(e) =>
                            setAddQuestionForm({
                              ...addQuestionForm,
                              [`option_${opt}`]: e.target.value,
                            })
                          }
                          className="w-full border border-slate-200 rounded-lg px-3 py-1.5 outline-none focus:border-slate-400 text-xs text-slate-900 bg-white"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Correct Option
                      </label>
                      <select
                        value={addQuestionForm.correct_option}
                        onChange={(e) =>
                          setAddQuestionForm({ ...addQuestionForm, correct_option: e.target.value })
                        }
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white text-slate-900"
                      >
                        <option value="A">Option A</option>
                        <option value="B">Option B</option>
                        <option value="C">Option C</option>
                        <option value="D">Option D</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Subject
                      </label>
                      <select
                        value={addQuestionForm.subject}
                        onChange={(e) =>
                          setAddQuestionForm({
                            ...addQuestionForm,
                            subject: e.target.value as SubjectKey,
                          })
                        }
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white text-slate-900"
                      >
                        {SUBJECT_ORDER.map((s) => (
                          <option key={s} value={s}>
                            {SUBJECT_CATALOG[s].shortLabel} ({SUBJECT_CATALOG[s].englishLabel})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Difficulty
                      </label>
                      <select
                        value={addQuestionForm.difficulty_level}
                        onChange={(e) =>
                          setAddQuestionForm({
                            ...addQuestionForm,
                            difficulty_level: Number(e.target.value) as DifficultyLevel,
                          })
                        }
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white text-slate-900"
                      >
                        {([1, 2, 3, 4, 5] as DifficultyLevel[]).map((lvl) => (
                          <option key={lvl} value={lvl}>
                            L{lvl} • {DIFFICULTY_RUBRIC[lvl].label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-xs font-medium text-slate-700">
                        Explanation (Optional)
                      </label>
                    </div>
                    <textarea
                      value={addQuestionForm.explanation}
                      onChange={(e) =>
                        setAddQuestionForm({ ...addQuestionForm, explanation: e.target.value })
                      }
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2 outline-none focus:border-slate-400 h-20 resize-none text-xs text-slate-900 bg-white"
                      placeholder="Why is this correct?"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/80 flex justify-between items-center gap-3">
              {activeModal === 'question' ? (
                <button
                  type="button"
                  onClick={copyModalQuestionPrompt}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 rounded-lg border border-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Copy formatted question, options, correct answer, and explanation prompt"
                >
                  {copiedQuestionId === (editingQuestionId || 'modal_question') ? (
                    <Check size={13} className="text-emerald-600" />
                  ) : (
                    <Copy size={13} />
                  )}
                  <span>{copiedQuestionId === (editingQuestionId || 'modal_question') ? 'Prompt Copied!' : 'Copy AI Prompt'}</span>
                </button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2.5">
                <button
                  onClick={() => setActiveModal(null)}
                  className="px-4 py-1.5 text-xs text-slate-700 font-medium bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveAdd}
                  disabled={actionLoading}
                  className="bg-slate-900 hover:bg-slate-800 text-white px-4 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  {actionLoading ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  {activeModal === 'question' && editingQuestionId ? 'Update' : 'Create'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* --- MOVE MODAL (Lesson / Node / Batch Lessons) --- */}
      {moveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="p-5 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                  {moveModal.type === 'node' ? <Move size={16} /> : <ArrowRightLeft size={16} />}
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-slate-900 text-sm truncate">
                    {moveModal.type === 'node'
                      ? 'Move Node to Another Unit'
                      : moveModal.itemIds.length > 1
                      ? `Move ${moveModal.itemIds.length} Selected Lessons`
                      : 'Move Lesson to Another Node'}
                  </h3>
                  <p className="text-xs text-slate-500 truncate max-w-xs">{moveModal.title}</p>
                </div>
              </div>
              <button
                onClick={() => setMoveModal(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Destination Unit */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Select Destination Unit
                </label>
                <select
                  value={moveModal.targetUnitId}
                  onChange={(e) => {
                    const uId = e.target.value;
                    const uNodes = nodes.filter((n) => n.unit_id === uId);
                    setMoveModal({
                      ...moveModal,
                      targetUnitId: uId,
                      targetNodeId: uNodes[0]?.id || '',
                    });
                  }}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white text-slate-900 focus:border-slate-400 outline-none"
                >
                  {units.map((u) => {
                    const uNodes = nodes.filter((n) => n.unit_id === u.id);
                    return (
                      <option key={u.id} value={u.id}>
                        {u.display_id} - {u.title} ({uNodes.length}/8 nodes
                        {uNodes.length >= 8 ? ' (Full)' : ''})
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Destination Node (if moving lesson) */}
              {moveModal.type !== 'node' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Select Destination Node
                  </label>
                  {nodes.filter((n) => n.unit_id === moveModal.targetUnitId).length === 0 ? (
                    <p className="text-xs text-slate-400 italic">
                      No nodes in this unit. Please select another unit.
                    </p>
                  ) : (
                    <select
                      value={moveModal.targetNodeId}
                      onChange={(e) =>
                        setMoveModal({ ...moveModal, targetNodeId: e.target.value })
                      }
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white text-slate-900 focus:border-slate-400 outline-none"
                    >
                      {nodes
                        .filter((n) => n.unit_id === moveModal.targetUnitId)
                        .map((n) => {
                          const nLessons = lessons.filter((l) => l.node_id === n.id);
                          return (
                            <option key={n.id} value={n.id}>
                              {n.display_id} - {n.title} ({nLessons.length}/5 lessons
                              {nLessons.length >= 5 ? ' (Full)' : ''})
                            </option>
                          );
                        })}
                    </select>
                  )}
                </div>
              )}

              {/* Capacity Warning Alert */}
              {(() => {
                if (moveModal.type === 'node') {
                  const targetUnitNodes = nodes.filter(
                    (n) => n.unit_id === moveModal.targetUnitId
                  );
                  if (targetUnitNodes.length >= 8) {
                    return (
                      <div className="p-3 bg-amber-50 rounded-lg border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
                        <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          Destination Unit already has {targetUnitNodes.length} nodes (8-node limit reached).
                          Moving this node will make it {targetUnitNodes.length + 1}/8.
                        </span>
                      </div>
                    );
                  }
                } else {
                  const targetNodeLessons = lessons.filter(
                    (l) => l.node_id === moveModal.targetNodeId
                  );
                  const totalAfterMove = targetNodeLessons.length + moveModal.itemIds.length;
                  if (totalAfterMove > 5) {
                    return (
                      <div className="p-3 bg-rose-50 rounded-lg border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                        <AlertTriangle size={15} className="text-rose-600 shrink-0 mt-0.5" />
                        <span>
                          Destination Node currently has {targetNodeLessons.length} lessons.
                          Moving will result in {totalAfterMove}/5 lessons (exceeds 5-lesson limit).
                        </span>
                      </div>
                    );
                  }
                }
                return null;
              })()}
            </div>

            <div className="p-4 bg-slate-50/80 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                onClick={() => setMoveModal(null)}
                className="px-4 py-1.5 border border-slate-200 bg-white rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
              >
                Cancel
              </button>
              <button
                disabled={
                  actionLoading ||
                  (moveModal.type !== 'node' && !moveModal.targetNodeId)
                }
                onClick={() => {
                  if (moveModal.type === 'node') {
                    handleMoveNode(moveModal.itemIds[0], moveModal.targetUnitId);
                  } else {
                    handleMoveLesson(moveModal.itemIds, moveModal.targetNodeId);
                  }
                }}
                className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 disabled:opacity-50"
              >
                {actionLoading ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Check size={14} />
                )}
                Confirm Move
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- AUDIT & AUTO-PACK PREVIEW MODAL (MULTI-SUBJECT 5x25 COMPLETE VS INCOMPLETE) --- */}
      {showRepairModal && repairPreviewPlan && (() => {
        const s = repairPreviewPlan.summary;
        const hasPendingDbChanges =
          repairPreviewPlan.unitsToShift.length > 0 ||
          s.movedQuestionsCount > 0 ||
          s.createdUnits > 0 ||
          s.deletedEmptyUnits > 0 ||
          s.createdNodes > 0 ||
          s.updatedNodes > 0 ||
          s.createdLessons > 0 ||
          s.updatedLessons > 0 ||
          s.deletedEmptyLessons > 0 ||
          s.deletedEmptyNodes > 0;

        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full overflow-hidden border border-slate-200">
            <div className="p-5 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-slate-900 text-base">Audit &amp; Multi-Subject Auto-Pack</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Repacks unlocked Incomplete nodes while keeping all Complete &amp; Locked nodes/units untouched.
                </p>
              </div>
              <button
                onClick={() => setShowRepairModal(false)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <div className="text-slate-500">Unlocked Qs Repacked</div>
                  <div className="text-lg font-semibold text-slate-900 mt-0.5">
                    {s.totalQuestionsRepacked} Qs
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {s.movedQuestionsCount} question move(s)
                  </div>
                </div>
                <div className="p-3 bg-emerald-50/60 rounded-xl border border-emerald-200">
                  <div className="text-emerald-700">Complete vs Incomplete</div>
                  <div className="text-base font-semibold text-emerald-900 mt-0.5">
                    {s.completeNodesAfter} Complete • {s.incompleteNodesAfter} Incomplete
                  </div>
                  <div className="text-[11px] text-emerald-700">
                    {s.preservedLockedOrCompleteNodesCount} node(s) protected in place
                  </div>
                </div>
                <div className="p-3 bg-rose-50/60 rounded-xl border border-rose-200">
                  <div className="text-rose-700">Cleanup</div>
                  <div className="text-sm font-semibold text-rose-900 mt-0.5">
                    {s.deletedEmptyLessons} empty lesson(s)
                  </div>
                  <div className="text-[11px] text-rose-700">
                    {s.deletedEmptyNodes} redundant node(s){s.deletedEmptyUnits > 0 ? ` • ${s.deletedEmptyUnits} empty unit(s)` : ''}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <div className="text-slate-600">Sync &amp; Expansion</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">
                    {s.updatedNodes} node sync • +{s.createdNodes} nodes
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {s.promotedNodesCount > 0 ? `${s.promotedNodesCount} promoted • ` : ''}+{s.createdLessons} lessons / +{s.createdUnits} units
                  </div>
                </div>
              </div>
              {hasPendingDbChanges ? (
                <p className="text-[11px] text-slate-600 leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-200">
                  Protected Complete &amp; Locked nodes/units are never modified or unpacked. Only unlocked staging Incomplete items will be consolidated cleanly. Zero questions are deleted.
                </p>
              ) : (
                <div className="text-[11px] text-emerald-800 leading-relaxed bg-emerald-50/70 p-3 rounded-xl border border-emerald-200 flex items-center gap-2 font-medium">
                  <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                  <span>
                    All unlocked curriculum nodes are already 100% synced and packed ({s.preservedLockedOrCompleteNodesCount} Complete/Locked node(s) safely preserved).
                  </span>
                </div>
              )}
            </div>

            <div className="p-4 bg-slate-50/80 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                onClick={() => setShowRepairModal(false)}
                disabled={actionLoading}
                className="px-4 py-1.5 border border-slate-200 bg-white rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
              >
                {hasPendingDbChanges ? 'Cancel' : 'Close'}
              </button>
              <button
                onClick={handleConfirmRepairPlan}
                disabled={actionLoading || !hasPendingDbChanges}
                className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                {actionLoading ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    {importProgress || 'Auto-Packing...'}
                  </>
                ) : hasPendingDbChanges ? (
                  <>
                    <Check size={14} />
                    Run Audit &amp; Auto-Pack Now
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} />
                    Already Synced &amp; Packed
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
