'use client';

import { useState, useEffect, useMemo } from 'react';
import {
  Calendar as CalendarIcon,
  Plus,
  CheckCircle2,
  Clock,
  Trash2,
  Eye,
  X,
  Sparkles,
  RefreshCw,
  Copy,
  Check,
  Power,
  Edit3,
  Search,
  BookOpen,
  Layers,
  Filter,
  Shuffle,
  Lock,
  ArrowUp,
  ArrowDown,
  ChevronRight,
} from 'lucide-react';
import { useFeedback } from '@/components/FeedbackDialog';
import {
  WeeklyTest,
  WeeklyTestQuestion,
  CurriculumCatalogData,
  fetchWeeklyTests,
  fetchCurriculumQuestionCatalog,
  saveWeeklyTest,
  deleteWeeklyTest,
  toggleWeeklyTestActive,
  checkWeeklyTestsTableExists,
  buildIstTimestamp,
  parseIstDateTimeParts,
  getTodayIstDate,
  getNextSundayIstDate,
  buildBalancedWeeklyPaper,
  computeSubjectBreakdown,
} from '@/lib/weeklyTestService';
import {
  DIFFICULTY_RUBRIC,
  DifficultyLevel,
  SUBJECT_CATALOG,
  SUBJECT_ORDER,
  SubjectKey,
  normalizeSubject,
} from '@/lib/curriculumAi';

const EXAM_TYPES: Array<{ value: string; label: string; isUnlockedInApp: boolean }> = [
  { value: 'Police Bharti', label: 'Police Bharti (Open in App)', isUnlockedInApp: true },
  { value: 'MPSC Rajyaseva', label: 'MPSC Rajyaseva (Coming Soon in App)', isUnlockedInApp: false },
  { value: 'Combine Group B & C', label: 'Combine Group B & C (Coming Soon in App)', isUnlockedInApp: false },
  { value: 'Talathi Bharti', label: 'Talathi Bharti (Coming Soon in App)', isUnlockedInApp: false },
];

const TEST_PRESETS = [
  { id: 'official_100', label: '100 Qs Official', count: 100, duration: 90, marks: 100 },
  { id: 'mini_50', label: '50 Qs Mini Mock', count: 50, duration: 45, marks: 50 },
  { id: 'sprint_25', label: '25 Qs Quick Sprint', count: 25, duration: 25, marks: 25 },
];

export default function WeeklyTestsPage() {
  const { toast, confirm, alert: customAlert } = useFeedback();

  const [tests, setTests] = useState<WeeklyTest[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [tableExists, setTableExists] = useState<boolean>(true);

  // Curriculum catalog cache for picking / auto-building
  const [catalog, setCatalog] = useState<CurriculumCatalogData | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState<boolean>(false);

  // List Filters
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [testSearch, setTestSearch] = useState<string>('');

  // Builder Modal State (Create & Edit)
  const [showBuilderModal, setShowBuilderModal] = useState<boolean>(false);
  const [editingTestId, setEditingTestId] = useState<string | null>(null);
  const [editingSource, setEditingSource] = useState<'table' | 'nodes' | undefined>(undefined);
  const [testTitle, setTestTitle] = useState<string>('महाराष्ट्र पोलीस भरती साप्ताहिक महासराव चाचणी #1');
  const [testDescription, setTestDescription] = useState<string>('');
  const [examType, setExamType] = useState<string>('Police Bharti');
  const [scheduledDate, setScheduledDate] = useState<string>(() => getNextSundayIstDate(0));
  const [scheduledTime, setScheduledTime] = useState<string>('12:00');
  const [durationMinutes, setDurationMinutes] = useState<number>(90);
  const [targetCount, setTargetCount] = useState<number>(100);
  const [isActiveOnSave, setIsActiveOnSave] = useState<boolean>(true);
  const [selectedQuestions, setSelectedQuestions] = useState<WeeklyTestQuestion[]>([]);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Picker Tab & Filters inside Builder
  const [builderTab, setBuilderTab] = useState<'curriculum' | 'selected'>('curriculum');
  const [pickerUnitId, setPickerUnitId] = useState<string>('');
  const [pickerNodeId, setPickerNodeId] = useState<string>('');
  const [pickerLessonId, setPickerLessonId] = useState<string>('');
  const [pickerSubject, setPickerSubject] = useState<'all' | SubjectKey>('all');
  const [pickerDifficulty, setPickerDifficulty] = useState<'all' | DifficultyLevel>('all');
  const [pickerSearch, setPickerSearch] = useState<string>('');
  const [pickerVisibleLimit, setPickerVisibleLimit] = useState<number>(40);

  // Question Preview Modal State
  const [previewTest, setPreviewTest] = useState<WeeklyTest | null>(null);
  const [previewSearch, setPreviewSearch] = useState<string>('');

  // SQL Copy State
  const [copiedSql, setCopiedSql] = useState<boolean>(false);

  useEffect(() => {
    loadInitialData();
  }, []);

  const loadInitialData = async () => {
    setLoading(true);
    try {
      const [exists, testsData] = await Promise.all([
        checkWeeklyTestsTableExists(),
        fetchWeeklyTests(),
      ]);
      setTableExists(exists);
      setTests(testsData);
      // Warm curriculum catalog quietly in parallel
      ensureCatalogLoaded();
    } catch (err: unknown) {
      toast('error', 'Failed to load weekly tests', err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  };

  const ensureCatalogLoaded = async (): Promise<CurriculumCatalogData | null> => {
    if (catalog) return catalog;
    setLoadingCatalog(true);
    try {
      const data = await fetchCurriculumQuestionCatalog();
      setCatalog(data);
      return data;
    } catch (err: unknown) {
      toast('error', 'Failed to load curriculum bank', err instanceof Error ? err.message : 'Unknown error');
      return null;
    } finally {
      setLoadingCatalog(false);
    }
  };

  const resetPickerFilters = () => {
    setPickerUnitId('');
    setPickerNodeId('');
    setPickerLessonId('');
    setPickerSubject('all');
    setPickerDifficulty('all');
    setPickerSearch('');
    setPickerVisibleLimit(40);
  };

  const handleOpenCreateModal = async () => {
    const nextNum = tests.length + 1;
    setEditingTestId(null);
    setEditingSource(undefined);
    setTestTitle(`महाराष्ट्र पोलीस भरती साप्ताहिक महासराव चाचणी #${nextNum}`);
    setTestDescription('');
    setExamType('Police Bharti');
    setScheduledDate(getNextSundayIstDate(0));
    setScheduledTime('12:00');
    setDurationMinutes(90);
    setTargetCount(100);
    setIsActiveOnSave(true);
    setBuilderTab('curriculum');
    resetPickerFilters();

    let loadedQuestions: WeeklyTestQuestion[] = [];
    if (typeof window !== 'undefined') {
      const pendingExtractor = sessionStorage.getItem('prashnix_pending_weekly_test_questions');
      if (pendingExtractor) {
        try {
          const parsed = JSON.parse(pendingExtractor);
          if (Array.isArray(parsed) && parsed.length > 0) {
            loadedQuestions = parsed;
            if (parsed.length <= 25) {
              setTargetCount(25);
              setDurationMinutes(25);
            } else if (parsed.length <= 50) {
              setTargetCount(50);
              setDurationMinutes(45);
            }
            setBuilderTab('selected');
            toast('info', 'Loaded from PDF Extractor', `Imported ${parsed.length} staged questions. You can add more from Curriculum below.`);
          }
        } catch {}
      }
    }

    setSelectedQuestions(loadedQuestions);
    setShowBuilderModal(true);
    await ensureCatalogLoaded();
  };

  const handleOpenEditModal = async (test: WeeklyTest) => {
    const { date, time } = parseIstDateTimeParts(test.start_time, test.scheduled_date);
    setEditingTestId(test.id);
    setEditingSource(test.source);
    setTestTitle(test.title);
    setTestDescription(test.description || '');
    setExamType(test.exam_type || 'Police Bharti');
    setScheduledDate(date);
    setScheduledTime(time);
    setDurationMinutes(test.duration_minutes || 90);
    setTargetCount(Math.max(1, test.questions?.length || test.total_questions || 100));
    setIsActiveOnSave(test.is_active);
    setSelectedQuestions(test.questions || []);
    setBuilderTab('selected');
    resetPickerFilters();
    setShowBuilderModal(true);
    await ensureCatalogLoaded();
  };

  const handleDuplicateTest = async (test: WeeklyTest) => {
    setEditingTestId(null);
    setEditingSource(undefined);
    setTestTitle(`${test.title} (Copy)`);
    setTestDescription(test.description || '');
    setExamType(test.exam_type || 'Police Bharti');
    setScheduledDate(getNextSundayIstDate(0));
    setScheduledTime('12:00');
    setDurationMinutes(test.duration_minutes || 90);
    setTargetCount(Math.max(1, test.questions?.length || 100));
    setIsActiveOnSave(true);
    setSelectedQuestions(test.questions || []);
    setBuilderTab('selected');
    resetPickerFilters();
    setShowBuilderModal(true);
    await ensureCatalogLoaded();
  };

  const selectedIds = useMemo(() => new Set(selectedQuestions.map((q) => q.id)), [selectedQuestions]);
  const selectedBreakdown = useMemo(() => computeSubjectBreakdown(selectedQuestions), [selectedQuestions]);

  // Cascading Curriculum Tree lists
  const availableNodes = useMemo(() => {
    if (!catalog) return [];
    if (!pickerUnitId) return catalog.nodes;
    return catalog.nodes.filter((n) => n.unit_id === pickerUnitId);
  }, [catalog, pickerUnitId]);

  const availableLessons = useMemo(() => {
    if (!catalog) return [];
    if (pickerNodeId) return catalog.lessons.filter((l) => l.node_id === pickerNodeId);
    if (pickerUnitId) {
      const nodeIds = new Set(availableNodes.map((n) => n.id));
      return catalog.lessons.filter((l) => nodeIds.has(l.node_id));
    }
    return catalog.lessons;
  }, [catalog, pickerNodeId, pickerUnitId, availableNodes]);

  const filteredCurriculumQuestions = useMemo(() => {
    if (!catalog) return [];
    const term = pickerSearch.trim().toLowerCase();
    return catalog.questions.filter((q) => {
      if (pickerUnitId && q.unitId !== pickerUnitId) return false;
      if (pickerNodeId && q.nodeId !== pickerNodeId) return false;
      if (pickerLessonId && q.lessonId !== pickerLessonId) return false;
      if (pickerSubject !== 'all' && normalizeSubject(q.subjectTag, q.questionText) !== pickerSubject) {
        return false;
      }
      if (pickerDifficulty !== 'all' && q.difficultyLevel !== pickerDifficulty) return false;
      if (term) {
        const hay = `${q.questionText} ${q.displayId || ''} ${q.nodeTitle || ''} ${q.lessonTitle || ''}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [catalog, pickerUnitId, pickerNodeId, pickerLessonId, pickerSubject, pickerDifficulty, pickerSearch]);

  const toggleQuestionInSelection = (q: WeeklyTestQuestion) => {
    setSelectedQuestions((prev) => {
      if (prev.some((item) => item.id === q.id)) {
        return prev
          .filter((item) => item.id !== q.id)
          .map((item, idx) => ({ ...item, questionNumber: idx + 1 }));
      }
      if (prev.length >= 200) {
        toast('warning', 'Limit Reached', 'Maximum 200 questions allowed per weekly test.');
        return prev;
      }
      return [...prev, { ...q, questionNumber: prev.length + 1 }];
    });
  };

  const handleAutoBuildBalanced = async (mode: 'replace' | 'topup') => {
    const data = await ensureCatalogLoaded();
    if (!data || data.questions.length === 0) {
      toast('warning', 'Empty Curriculum Bank', 'No questions found in Supabase curriculum yet.');
      return;
    }

    const base = mode === 'topup' ? [...selectedQuestions] : [];
    const needed = mode === 'topup' ? Math.max(0, targetCount - base.length) : targetCount;

    if (needed === 0) {
      toast('info', 'Already Full', `You already have ${base.length} questions selected.`);
      return;
    }

    const excludeSet = new Set(base.map((q) => q.id));
    const additions = buildBalancedWeeklyPaper(data.questions, {
      targetCount: needed,
      excludeIds: excludeSet,
      unitId: pickerUnitId || undefined,
      nodeId: pickerNodeId || undefined,
      lessonId: pickerLessonId || undefined,
      shuffle: true,
    });

    if (additions.length === 0) {
      toast('warning', 'No Matching Questions', 'Clear unit/node filters or add more questions to curriculum.');
      return;
    }

    const combined = [...base, ...additions].map((q, idx) => ({ ...q, questionNumber: idx + 1 }));
    setSelectedQuestions(combined);
    toast(
      'success',
      mode === 'replace' ? 'Balanced Paper Generated' : 'Added Missing Questions',
      `Paper now has ${combined.length} questions across Marathi, GK, Maths & Reasoning.`
    );
  };

  const handleAddFilteredBatch = (capToTarget = true) => {
    const toAdd: WeeklyTestQuestion[] = [];
    const currentSet = new Set(selectedIds);
    const maxTotal = capToTarget ? Math.max(targetCount, selectedQuestions.length) : 200;

    for (const q of filteredCurriculumQuestions) {
      if (selectedQuestions.length + toAdd.length >= maxTotal) break;
      if (currentSet.has(q.id)) continue;
      toAdd.push(q);
      currentSet.add(q.id);
    }

    if (toAdd.length === 0) {
      toast('info', 'Nothing Added', 'All matching filtered questions are already selected or target count is reached.');
      return;
    }

    setSelectedQuestions((prev) =>
      [...prev, ...toAdd].map((q, idx) => ({ ...q, questionNumber: idx + 1 }))
    );
    toast('success', 'Added from Curriculum', `Added ${toAdd.length} questions from current view.`);
  };

  const handleMoveQuestion = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= selectedQuestions.length) return;
    setSelectedQuestions((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(targetIdx, 0, item);
      return next.map((q, i) => ({ ...q, questionNumber: i + 1 }));
    });
  };

  const handleShuffleSelected = () => {
    setSelectedQuestions((prev) =>
      [...prev]
        .sort(() => Math.random() - 0.5)
        .map((q, i) => ({ ...q, questionNumber: i + 1 }))
    );
    toast('info', 'Paper Shuffled', 'Question sequence randomized.');
  };

  const handleSaveTest = async () => {
    if (!testTitle.trim()) {
      toast('warning', 'Title Required', 'Please enter a test title.');
      return;
    }
    if (!scheduledDate) {
      toast('warning', 'Date Required', 'Please choose a scheduled test date.');
      return;
    }
    if (selectedQuestions.length === 0) {
      toast('warning', 'No Questions Selected', 'Use "Auto-Fill Balanced" or pick questions from Curriculum first.');
      return;
    }

    setIsSaving(true);
    try {
      const startTimestamp = buildIstTimestamp(scheduledDate, scheduledTime);
      const result = await saveWeeklyTest({
        id: editingTestId ?? undefined,
        source: editingSource,
        title: testTitle.trim(),
        description: testDescription.trim(),
        exam_type: examType,
        scheduled_date: scheduledDate,
        start_time: startTimestamp,
        duration_minutes: Math.max(5, durationMinutes || 90),
        total_marks: selectedQuestions.length,
        questions: selectedQuestions,
        is_active: isActiveOnSave,
      });

      if (!result.success) {
        throw new Error(result.error || 'Failed to save weekly test');
      }

      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('prashnix_pending_weekly_test_questions');
      }

      toast(
        'success',
        editingTestId ? 'Weekly Test Updated' : 'Weekly Test Scheduled',
        `"${testTitle.trim()}" (${selectedQuestions.length} Qs) scheduled for ${scheduledDate} at ${scheduledTime} IST.`
      );
      setShowBuilderModal(false);
      await loadInitialData();
    } catch (err: unknown) {
      customAlert('Save Failed', err instanceof Error ? err.message : 'Unknown error', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = (test: WeeklyTest) => {
    confirm({
      title: 'Delete Weekly Test?',
      message: `Are you sure you want to delete "${test.title}" (${test.scheduled_date})?`,
      confirmText: 'Delete Test',
      onConfirm: async () => {
        try {
          await deleteWeeklyTest(test.id, test.source);
          toast('success', 'Test Deleted', 'Weekly test removed from Supabase.');
          loadInitialData();
        } catch (err: unknown) {
          toast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unknown error');
        }
      },
    });
  };

  const handleToggleActive = async (test: WeeklyTest) => {
    try {
      await toggleWeeklyTestActive(test.id, !test.is_active, test.source);
      toast('info', 'Status Updated', `Test is now ${!test.is_active ? 'Active' : 'Paused'}.`);
      loadInitialData();
    } catch (err: unknown) {
      toast('error', 'Status Update Failed', err instanceof Error ? err.message : 'Unknown error');
    }
  };

  const copySqlSchema = () => {
    const sql = `-- Weekly Tests Table (Supabase)
CREATE TABLE IF NOT EXISTS public.weekly_tests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  exam_type TEXT NOT NULL DEFAULT 'Police Bharti',
  scheduled_date DATE NOT NULL,
  start_time TIMESTAMPTZ,
  end_time TIMESTAMPTZ,
  duration_minutes INTEGER DEFAULT 90,
  total_marks INTEGER DEFAULT 100,
  total_questions INTEGER DEFAULT 100,
  questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);`;
    navigator.clipboard.writeText(sql);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2000);
    toast('success', 'SQL Copied', 'Schema SQL copied to clipboard.');
  };

  const filteredTests = useMemo(() => {
    const q = testSearch.trim().toLowerCase();
    return tests.filter((t) => {
      if (statusFilter === 'active' && !t.is_active) return false;
      if (statusFilter === 'inactive' && t.is_active) return false;
      if (q && !`${t.title} ${t.exam_type} ${t.scheduled_date}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [tests, statusFilter, testSearch]);

  const activeCount = useMemo(() => tests.filter((t) => t.is_active).length, [tests]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-medium text-slate-900 tracking-tight">
            Weekly examinations &amp; test builder
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Schedule mock tests in IST, balance all 4 subjects, or pick questions straight from your Curriculum.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copySqlSchema}
            className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            {copiedSql ? <Check size={14} className="text-emerald-700" /> : <Copy size={14} />}
            <span>{copiedSql ? 'SQL copied' : 'Schema SQL'}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <Plus size={15} />
            <span>Schedule weekly test</span>
          </button>
        </div>
      </div>

      {/* KPI Strip + Curriculum Bank Readiness */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Scheduled Tests</div>
          <div className="text-xl font-semibold text-slate-900 mt-1">{tests.length}</div>
          <div className="text-[11px] text-emerald-700 mt-0.5">{activeCount} active live</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Storage Engine</div>
          <div className="text-sm font-semibold text-slate-900 mt-1.5">
            {tableExists ? 'weekly_tests' : 'nodes fallback'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">IST (+05:30) sync</div>
        </div>
        {SUBJECT_ORDER.map((key) => (
          <div key={key} className="bg-white border border-slate-200 rounded-xl p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: SUBJECT_CATALOG[key].themeColor }}
              />
              <span className="truncate">{SUBJECT_CATALOG[key].shortLabel}</span>
            </div>
            <div className="text-xl font-semibold text-slate-900 mt-1">
              {loadingCatalog ? '…' : (catalog?.subjectCounts[key] ?? 0)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">Curriculum pool</div>
          </div>
        ))}
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {(['all', 'active', 'inactive'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${
                statusFilter === tab
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="relative flex-1 max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={testSearch}
            onChange={(e) => setTestSearch(e.target.value)}
            placeholder="Filter tests by title or category..."
            className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-slate-400"
          />
        </div>
      </div>

      {/* Test List */}
      {loading ? (
        <div className="bg-white p-12 rounded-xl border border-slate-200 text-center space-y-3">
          <RefreshCw size={22} className="animate-spin text-slate-600 mx-auto" />
          <div className="text-sm font-medium text-slate-600">Loading weekly tests from Supabase...</div>
        </div>
      ) : filteredTests.length === 0 ? (
        <div className="bg-white p-12 rounded-xl border border-dashed border-slate-300 text-center space-y-4">
          <div className="w-12 h-12 bg-slate-100 text-slate-700 rounded-xl flex items-center justify-center mx-auto">
            <CalendarIcon size={24} />
          </div>
          <div>
            <h3 className="font-medium text-slate-900 text-base">
              {tests.length === 0 ? 'No weekly tests scheduled yet' : 'No tests match this filter'}
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Create an official 100-question mock exam in one click using balanced questions from your Curriculum, or hand-pick specific lessons.
            </p>
          </div>
          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors"
          >
            <Plus size={15} />
            <span>Schedule Police Bharti test</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredTests.map((test) => {
            const { date, time } = parseIstDateTimeParts(test.start_time, test.scheduled_date);
            const breakdown = computeSubjectBreakdown(test.questions || []);
            const isPoliceBharti = test.exam_type === 'Police Bharti';
            const totalQs = test.total_questions || test.questions?.length || 100;

            return (
              <div
                key={test.id}
                className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl p-5 transition-colors flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-800 border border-slate-200">
                        {test.exam_type}
                      </span>
                      {!isPoliceBharti && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1">
                          <Lock size={10} /> Coming Soon in App
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleActive(test)}
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                        test.is_active
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                          : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-slate-200'
                      }`}
                    >
                      <Power size={10} />
                      <span>{test.is_active ? 'Active' : 'Paused'}</span>
                    </button>
                  </div>

                  <div>
                    <h3 className="font-medium text-slate-900 text-base leading-snug line-clamp-2">
                      {test.title}
                    </h3>
                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-2">
                      <span className="inline-flex items-center gap-1">
                        <CalendarIcon size={13} className="text-slate-400" />
                        {date}
                      </span>
                      <span>•</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock size={13} className="text-slate-400" />
                        {time} IST
                      </span>
                    </div>
                  </div>

                  {/* Specs */}
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 bg-slate-50 rounded-lg border border-slate-100">
                      <div className="text-[10px] text-slate-500">Questions</div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">{totalQs}</div>
                    </div>
                    <div className="p-2 bg-slate-50 rounded-lg border border-slate-100">
                      <div className="text-[10px] text-slate-500">Duration</div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">
                        {test.duration_minutes || 90}m
                      </div>
                    </div>
                    <div className="p-2 bg-slate-50 rounded-lg border border-slate-100">
                      <div className="text-[10px] text-slate-500">Marks</div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">
                        {test.total_marks || totalQs}
                      </div>
                    </div>
                  </div>

                  {/* Subject Distribution */}
                  <div className="grid grid-cols-4 gap-1 text-[10px]">
                    {SUBJECT_ORDER.map((k) => (
                      <div
                        key={k}
                        className="px-1.5 py-1 rounded bg-slate-50 border border-slate-100 text-center truncate"
                        title={SUBJECT_CATALOG[k].marathiLabel}
                      >
                        <span className="text-slate-500">{SUBJECT_CATALOG[k].shortLabel}: </span>
                        <span className="font-semibold text-slate-900">{breakdown[k]}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenEditModal(test)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1"
                    >
                      <Edit3 size={13} />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewSearch('');
                        setPreviewTest(test);
                      }}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1"
                    >
                      <Eye size={13} />
                      <span>Preview</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleDuplicateTest(test)}
                      className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg"
                      title="Duplicate test"
                    >
                      <Copy size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(test)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                      title="Delete test"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Test Studio Modal */}
      {showBuilderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/50 backdrop-blur-[2px]">
          <div className="bg-white rounded-2xl w-full max-w-6xl border border-slate-200 shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70 shrink-0">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {editingTestId ? 'Edit weekly mock test' : 'Schedule new weekly test'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Auto-balance from Curriculum or select individual Units, Nodes, and Lessons.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBuilderModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg"
              >
                <X size={18} />
              </button>
            </div>

            {/* Split Content */}
            <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
              {/* Left Column: Schedule, Presets & Live Subject Quota */}
              <div className="lg:col-span-5 p-5 space-y-4 text-xs">
                <div>
                  <label className="font-medium text-slate-700 block mb-1">Test title</label>
                  <input
                    type="text"
                    value={testTitle}
                    onChange={(e) => setTestTitle(e.target.value)}
                    placeholder="महाराष्ट्र पोलीस भरती साप्ताहिक महासराव चाचणी #1"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-900 focus:border-slate-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="font-medium text-slate-700 block mb-1">Target exam category</label>
                  <select
                    value={examType}
                    onChange={(e) => setExamType(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-900 focus:border-slate-400 focus:outline-none"
                  >
                    {EXAM_TYPES.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  {examType !== 'Police Bharti' && (
                    <p className="text-[11px] text-amber-700 mt-1">
                      Note: Learners currently see “Coming Soon” for {examType} in the mobile app.
                    </p>
                  )}
                </div>

                {/* Quick Schedule Presets */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-medium text-slate-700">Date &amp; time (IST)</label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setScheduledDate(getTodayIstDate());
                          setScheduledTime('09:00');
                        }}
                        className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-medium"
                      >
                        Live today
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setScheduledDate(getNextSundayIstDate(0));
                          setScheduledTime('12:00');
                        }}
                        className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-medium"
                      >
                        This Sunday
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <input
                      type="date"
                      value={scheduledDate}
                      onChange={(e) => setScheduledDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-900"
                    />
                    <input
                      type="time"
                      value={scheduledTime}
                      onChange={(e) => setScheduledTime(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-900"
                    />
                  </div>
                </div>

                {/* Format Presets */}
                <div className="space-y-2">
                  <label className="font-medium text-slate-700 block">Paper blueprint preset</label>
                  <div className="grid grid-cols-3 gap-2">
                    {TEST_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setTargetCount(preset.count);
                          setDurationMinutes(preset.duration);
                        }}
                        className={`p-2 rounded-lg border text-left transition-colors ${
                          targetCount === preset.count && durationMinutes === preset.duration
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="font-semibold text-[11px]">{preset.label}</div>
                        <div className="text-[10px] opacity-75">{preset.duration} min</div>
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-1">Target Qs</label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={targetCount}
                        onChange={(e) =>
                          setTargetCount(Math.min(200, Math.max(1, parseInt(e.target.value, 10) || 100)))
                        }
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-1">Duration (mins)</label>
                      <input
                        type="number"
                        min={5}
                        max={240}
                        value={durationMinutes}
                        onChange={(e) =>
                          setDurationMinutes(Math.max(5, parseInt(e.target.value, 10) || 90))
                        }
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-900"
                      />
                    </div>
                  </div>
                </div>

                {/* Live Subject Quota Card */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-900">Selected Paper Balance</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        selectedQuestions.length === targetCount
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-800'
                      }`}
                    >
                      {selectedQuestions.length} / {targetCount} Qs
                    </span>
                  </div>

                  {/* Proportional Subject Bar */}
                  <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden flex">
                    {selectedQuestions.length > 0 &&
                      SUBJECT_ORDER.map((k) => {
                        const pct = (selectedBreakdown[k] / Math.max(1, selectedQuestions.length)) * 100;
                        if (pct <= 0) return null;
                        return (
                          <div
                            key={k}
                            style={{ width: `${pct}%`, backgroundColor: SUBJECT_CATALOG[k].themeColor }}
                            title={`${SUBJECT_CATALOG[k].shortLabel}: ${selectedBreakdown[k]}`}
                          />
                        );
                      })}
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {SUBJECT_ORDER.map((k) => (
                      <div
                        key={k}
                        className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg flex items-center justify-between"
                      >
                        <span className="flex items-center gap-1.5 text-slate-700 truncate">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: SUBJECT_CATALOG[k].themeColor }}
                          />
                          {SUBJECT_CATALOG[k].shortLabel}
                        </span>
                        <span className="font-semibold text-slate-900">{selectedBreakdown[k]}</span>
                      </div>
                    ))}
                  </div>

                  {/* 1-Click Auto Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleAutoBuildBalanced('replace')}
                      disabled={loadingCatalog}
                      className="flex-1 px-3 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg text-[11px] font-medium inline-flex items-center justify-center gap-1.5"
                    >
                      <Sparkles size={13} />
                      <span>Auto-fill balanced {targetCount}</span>
                    </button>
                    {selectedQuestions.length > 0 && selectedQuestions.length < targetCount && (
                      <button
                        type="button"
                        onClick={() => handleAutoBuildBalanced('topup')}
                        disabled={loadingCatalog}
                        className="px-3 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-lg text-[11px] font-medium"
                      >
                        + Fill remaining ({targetCount - selectedQuestions.length})
                      </button>
                    )}
                  </div>
                </div>

                {/* Active Toggle */}
                <label className="flex items-center justify-between p-3 bg-white border border-slate-200 rounded-xl cursor-pointer">
                  <div>
                    <div className="font-medium text-slate-900">Publish as active immediately</div>
                    <div className="text-[11px] text-slate-500">
                      Visible to Police Bharti learners on the Weekly Exam tab.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={isActiveOnSave}
                    onChange={(e) => setIsActiveOnSave(e.target.checked)}
                    className="h-4 w-4 accent-slate-900 rounded"
                  />
                </label>
              </div>

              {/* Right Column: Curriculum Picker & Selected Questions Queue */}
              <div className="lg:col-span-7 flex flex-col min-h-[480px] max-h-[75vh] lg:max-h-none">
                {/* Sub-tabs */}
                <div className="px-5 pt-4 pb-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/40 shrink-0">
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setBuilderTab('curriculum')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                        builderTab === 'curriculum'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <BookOpen size={13} />
                      <span>Pick from Curriculum ({catalog?.questions.length ?? 0})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBuilderTab('selected')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                        builderTab === 'selected'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Layers size={13} />
                      <span>Selected Paper ({selectedQuestions.length})</span>
                    </button>
                  </div>

                  {builderTab === 'selected' && selectedQuestions.length > 0 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleShuffleSelected}
                        className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md inline-flex items-center gap-1"
                      >
                        <Shuffle size={12} /> Shuffle
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedQuestions([])}
                        className="px-2.5 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-md"
                      >
                        Clear all
                      </button>
                    </div>
                  )}
                </div>

                {builderTab === 'curriculum' ? (
                  <div className="flex-1 flex flex-col overflow-hidden">
                    {/* Curriculum Hierarchy & Filters */}
                    <div className="p-4 border-b border-slate-200 space-y-3 bg-white shrink-0 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <select
                          value={pickerUnitId}
                          onChange={(e) => {
                            setPickerUnitId(e.target.value);
                            setPickerNodeId('');
                            setPickerLessonId('');
                            setPickerVisibleLimit(40);
                          }}
                          className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                        >
                          <option value="">All Units ({catalog?.units.length ?? 0})</option>
                          {catalog?.units.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.title}
                            </option>
                          ))}
                        </select>

                        <select
                          value={pickerNodeId}
                          onChange={(e) => {
                            setPickerNodeId(e.target.value);
                            setPickerLessonId('');
                            setPickerVisibleLimit(40);
                          }}
                          className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                        >
                          <option value="">All Nodes / Chapters ({availableNodes.length})</option>
                          {availableNodes.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.title}
                            </option>
                          ))}
                        </select>

                        <select
                          value={pickerLessonId}
                          onChange={(e) => {
                            setPickerLessonId(e.target.value);
                            setPickerVisibleLimit(40);
                          }}
                          className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                        >
                          <option value="">All Lessons ({availableLessons.length})</option>
                          {availableLessons.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.title}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPickerSubject('all')}
                            className={`px-2 py-1 rounded text-[11px] font-medium ${
                              pickerSubject === 'all'
                                ? 'bg-slate-900 text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            All
                          </button>
                          {SUBJECT_ORDER.map((k) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => setPickerSubject(k)}
                              className={`px-2 py-1 rounded text-[11px] font-medium ${
                                pickerSubject === k
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              {SUBJECT_CATALOG[k].shortLabel}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-1">
                          {(['all', 1, 2, 3, 4, 5] as const).map((lvl) => (
                            <button
                              key={lvl}
                              type="button"
                              onClick={() => setPickerDifficulty(lvl)}
                              className={`px-2 py-1 rounded text-[11px] font-medium ${
                                pickerDifficulty === lvl
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              {lvl === 'all' ? 'All Lvl' : `L${lvl}`}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px]">
                          <Search
                            size={13}
                            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                          />
                          <input
                            type="text"
                            value={pickerSearch}
                            onChange={(e) => {
                              setPickerSearch(e.target.value);
                              setPickerVisibleLimit(40);
                            }}
                            placeholder="Search question text or #6-digit ID..."
                            className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-slate-400"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => handleAddFilteredBatch(true)}
                          disabled={filteredCurriculumQuestions.length === 0}
                          className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white rounded-lg text-[11px] font-medium inline-flex items-center gap-1 shrink-0"
                        >
                          <Plus size={12} />
                          <span>
                            Add filtered ({filteredCurriculumQuestions.length})
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Question Rows */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-2 bg-slate-50/40">
                      {loadingCatalog ? (
                        <div className="py-12 text-center text-xs text-slate-500">
                          <RefreshCw size={18} className="animate-spin mx-auto mb-2 text-slate-500" />
                          Syncing all curriculum questions...
                        </div>
                      ) : filteredCurriculumQuestions.length === 0 ? (
                        <div className="py-12 text-center text-xs text-slate-500">
                          <Filter size={18} className="mx-auto mb-2 text-slate-400" />
                          No questions match the selected curriculum filters.
                        </div>
                      ) : (
                        <>
                          {filteredCurriculumQuestions
                            .slice(0, pickerVisibleLimit)
                            .map((q) => {
                              const isChecked = selectedIds.has(q.id);
                              const subjKey = normalizeSubject(q.subjectTag, q.questionText);
                              const diffMeta =
                                DIFFICULTY_RUBRIC[q.difficultyLevel ?? 3] ?? DIFFICULTY_RUBRIC[3];

                              return (
                                <button
                                  key={q.id}
                                  type="button"
                                  onClick={() => toggleQuestionInSelection(q)}
                                  className={`w-full text-left p-3 rounded-xl border transition-colors flex items-start gap-3 ${
                                    isChecked
                                      ? 'bg-emerald-50/70 border-emerald-400'
                                      : 'bg-white border-slate-200 hover:border-slate-300'
                                  }`}
                                >
                                  <div
                                    className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                      isChecked
                                        ? 'bg-emerald-600 border-emerald-600 text-white'
                                        : 'border-slate-300 bg-white'
                                    }`}
                                  >
                                    {isChecked && <Check size={11} />}
                                  </div>

                                  <div className="flex-1 min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                      {q.displayId && (
                                        <span className="font-mono px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">
                                          #{q.displayId}
                                        </span>
                                      )}
                                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                                        {SUBJECT_CATALOG[subjKey].shortLabel}
                                      </span>
                                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                                        {diffMeta.code}
                                      </span>
                                      <span className="text-slate-400 truncate inline-flex items-center gap-0.5">
                                        {q.nodeTitle}
                                        <ChevronRight size={10} />
                                        {q.lessonTitle}
                                      </span>
                                    </div>
                                    <div className="text-xs font-medium text-slate-900 line-clamp-2">
                                      {q.questionText}
                                    </div>
                                    <div className="text-[11px] text-emerald-700 truncate">
                                      Ans ({q.correctOption}): {q.correctAnswer}
                                    </div>
                                  </div>
                                </button>
                              );
                            })}

                          {filteredCurriculumQuestions.length > pickerVisibleLimit && (
                            <button
                              type="button"
                              onClick={() => setPickerVisibleLimit((n) => n + 50)}
                              className="w-full py-2.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700"
                            >
                              Show 50 more ({filteredCurriculumQuestions.length - pickerVisibleLimit} remaining)
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 overflow-y-auto p-4 space-y-2 bg-slate-50/40">
                    {selectedQuestions.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-500 space-y-3">
                        <p>No questions added yet.</p>
                        <button
                          type="button"
                          onClick={() => handleAutoBuildBalanced('replace')}
                          className="px-3.5 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <Sparkles size={13} /> Auto-fill balanced {targetCount} questions
                        </button>
                      </div>
                    ) : (
                      selectedQuestions.map((q, idx) => {
                        const subjKey = normalizeSubject(q.subjectTag, q.questionText);
                        return (
                          <div
                            key={`${q.id}_${idx}`}
                            className="p-3 bg-white border border-slate-200 rounded-xl flex items-start justify-between gap-3"
                          >
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                <span className="font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-900 text-white">
                                  Q{idx + 1}
                                </span>
                                {q.displayId && (
                                  <span className="font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                    #{q.displayId}
                                  </span>
                                )}
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                                  {SUBJECT_CATALOG[subjKey].shortLabel}
                                </span>
                              </div>
                              <div className="text-xs font-medium text-slate-900 leading-relaxed">
                                {q.questionText}
                              </div>
                              <div className="text-[11px] text-emerald-700">
                                {q.correctOption}) {q.correctAnswer}
                              </div>
                            </div>

                            <div className="flex flex-col gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleMoveQuestion(idx, -1)}
                                disabled={idx === 0}
                                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                                title="Move up"
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveQuestion(idx, 1)}
                                disabled={idx === selectedQuestions.length - 1}
                                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                                title="Move down"
                              >
                                <ArrowDown size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleQuestionInSelection(q)}
                                className="p-1 text-rose-400 hover:text-rose-700"
                                title="Remove question"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-slate-600 flex items-center gap-2">
                {selectedQuestions.length === targetCount ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                    <CheckCircle2 size={14} /> Exact {targetCount} questions ready
                  </span>
                ) : (
                  <span>
                    {selectedQuestions.length} selected ({targetCount} target — you can publish any valid paper or top up from Curriculum)
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowBuilderModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/60 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveTest}
                  disabled={isSaving || selectedQuestions.length === 0}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                >
                  {isSaving ? (
                    <>
                      <RefreshCw size={13} className="animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <CalendarIcon size={13} />
                      <span>
                        {editingTestId
                          ? `Save Changes (${selectedQuestions.length} Qs)`
                          : `Publish Test (${selectedQuestions.length} Qs)`}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Preview Questions Modal */}
      {previewTest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px]">
          <div className="bg-white rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="font-semibold text-slate-900 text-base">{previewTest.title}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {previewTest.exam_type} • {parseIstDateTimeParts(previewTest.start_time, previewTest.scheduled_date).date} at{' '}
                  {parseIstDateTimeParts(previewTest.start_time, previewTest.scheduled_date).time} IST •{' '}
                  {previewTest.questions?.length || previewTest.total_questions} Questions
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTest(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg"
              >
                <X size={18} />
              </button>
            </div>

            <div className="px-5 py-2.5 border-b border-slate-200 bg-white">
              <div className="relative">
                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={previewSearch}
                  onChange={(e) => setPreviewSearch(e.target.value)}
                  placeholder="Search within preview paper..."
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                />
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              {previewTest.questions && previewTest.questions.length > 0 ? (
                previewTest.questions
                  .filter(
                    (q) =>
                      !previewSearch.trim() ||
                      q.questionText.toLowerCase().includes(previewSearch.trim().toLowerCase())
                  )
                  .map((q, idx) => {
                    const subjKey = normalizeSubject(q.subjectTag, q.questionText);
                    return (
                      <div key={`${q.id}_${idx}`} className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                        <div className="flex items-start gap-2">
                          <span className="px-2 py-0.5 bg-slate-900 text-white font-mono font-semibold rounded text-[11px] shrink-0">
                            #{q.questionNumber || idx + 1}
                          </span>
                          <span className="px-2 py-0.5 bg-white border border-slate-200 text-slate-600 rounded text-[10px] shrink-0">
                            {SUBJECT_CATALOG[subjKey].shortLabel}
                          </span>
                          <span className="font-medium text-slate-900 leading-relaxed">{q.questionText}</span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                          {(['A', 'B', 'C', 'D'] as const).map((letter) => {
                            const val =
                              letter === 'A'
                                ? q.optionA
                                : letter === 'B'
                                  ? q.optionB
                                  : letter === 'C'
                                    ? q.optionC
                                    : q.optionD;
                            const isCorrect = q.correctOption === letter;
                            return (
                              <div
                                key={letter}
                                className={`p-2 rounded-lg border ${
                                  isCorrect
                                    ? 'bg-emerald-50 border-emerald-300 font-semibold text-emerald-900'
                                    : 'bg-white border-slate-200 text-slate-700'
                                }`}
                              >
                                {letter}) {val}
                              </div>
                            );
                          })}
                        </div>

                        {q.explanation && (
                          <div className="text-[11px] text-slate-700 bg-white p-2 rounded-lg border border-slate-200">
                            <strong className="text-slate-900">Explanation:</strong> {q.explanation}
                          </div>
                        )}
                      </div>
                    );
                  })
              ) : (
                <div className="text-center py-8 text-slate-500">
                  No embedded questions found on this test.
                </div>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-between items-center">
              <button
                type="button"
                onClick={() => {
                  const target = previewTest;
                  setPreviewTest(null);
                  handleOpenEditModal(target);
                }}
                className="px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <Edit3 size={13} /> Edit Paper
              </button>
              <button
                type="button"
                onClick={() => setPreviewTest(null)}
                className="px-4 py-1.5 text-xs font-medium bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
