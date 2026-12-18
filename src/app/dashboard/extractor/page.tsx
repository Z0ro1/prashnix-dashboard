'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Download,
  Edit,
  FileText,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Terminal,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import Papa from 'papaparse';
import { useFeedback } from '@/components/FeedbackDialog';
import {
  buildCurriculumHierarchyAssignments,
  countWords,
  DEFAULT_EXTRACTION_PROMPT,
  DIFFICULTY_RUBRIC,
  DifficultyLevel,
  ExtractionScope,
  normalizeDifficulty,
  normalizeSubject,
  RoutingStrategy,
  sortQuestionsEasyToHard,
  SUBJECT_CATALOG,
  SUBJECT_ORDER,
  SubjectKey,
} from '@/lib/curriculumAi';
import { generateUnique6DigitId, isValid6DigitId } from '@/lib/idUtils';
import {
  ClientPdfChunk,
  isTimeoutOrHeavyError,
  MAX_VERCEL_CHUNK_BYTES,
  PipelineOutcome,
  resolvePipelineSummary,
  safeParseJsonResponse,
  slicePdfIntoAdaptiveChunks,
  splitChunkInHalf,
  StepStatus,
} from '@/lib/pdfClientChunker';
import { fetchExistingQuestionDisplayIds } from '@/lib/supabaseDisplayIds';
import { buildIstTimestamp, saveWeeklyTest, WeeklyTestQuestion } from '@/lib/weeklyTestService';

interface ExtractedQuestion {
  id: string;
  displayId: string;
  rowIndex: number;
  subject: SubjectKey;
  topic: string;
  difficultyLevel: DifficultyLevel;
  unitTitle: string;
  nodeTitle: string;
  nodeType: string;
  lessonTitle: string;
  questionText: string;
  options: string[];
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctOption: 'A' | 'B' | 'C' | 'D';
  correctAnswer: string;
  explanation: string;
  pyqYear: number | null;
  districtTag: string | null;
  isGeneratedWarmup?: boolean;
}

interface AvailableModelOption {
  id: string;
  label: string;
}

const PROMPT_STORAGE_KEY = 'prashnix_custom_ai_prompt_v1';
const EXAM_TYPES = [
  'Police Bharti',
  'MPSC Rajyaseva',
  'Combine Group B & C',
  'Talathi Bharti',
];

const FALLBACK_MODELS: AvailableModelOption[] = [
  { id: 'gemini-flash-latest', label: 'Gemini Flash Latest (Stable quota)' },
  { id: 'gemini-flash-lite-latest', label: 'Gemini Flash Lite Latest (High RPM)' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview (OCR)' },
];

function getDifficultyBadgeClass(level: DifficultyLevel): string {
  if (level <= 2) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (level === 3) return 'bg-amber-50 text-amber-800 border-amber-200';
  if (level === 4) return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-rose-100 text-rose-800 border-rose-300';
}

export default function PdfExtractorPage() {
  const router = useRouter();
  const { toast, alert: customAlert } = useFeedback();

  // Multi-PDF upload & extraction pipeline state
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [currentFileIdx, setCurrentFileIdx] = useState<number>(0);
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [processingStatus, setProcessingStatus] = useState<string>('');
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [pipelineOutcome, setPipelineOutcome] = useState<PipelineOutcome>('idle');
  const [stepStates, setStepStates] = useState<Record<1 | 2 | 3 | 4 | 5 | 6, StepStatus>>({
    1: 'waiting',
    2: 'waiting',
    3: 'waiting',
    4: 'waiting',
    5: 'waiting',
    6: 'waiting',
  });
  const [pipelineLogs, setPipelineLogs] = useState<
    { time: string; msg: string; type?: 'info' | 'success' | 'warn' | 'error' }[]
  >([]);

  // Extracted Data
  const [extractedQuestions, setExtractedQuestions] = useState<ExtractedQuestion[]>([]);
  const [detectedExamTitle, setDetectedExamTitle] = useState<string>('');
  const [failedChunkQueue, setFailedChunkQueue] = useState<ClientPdfChunk[]>([]);
  const [pageRangeStart, setPageRangeStart] = useState<string>('');
  const [pageRangeEnd, setPageRangeEnd] = useState<string>('');

  // Gemini Model, Key & API Token/Rate Monitor
  const [availableModels, setAvailableModels] = useState<AvailableModelOption[]>(FALLBACK_MODELS);
  const [selectedModel, setSelectedModel] = useState<string>('gemini-flash-latest');
  const [syncingModels, setSyncingModels] = useState<boolean>(false);
  const [modelSource, setModelSource] = useState<'live' | 'fallback'>('fallback');
  const [hasEnvKey, setHasEnvKey] = useState<boolean>(true);
  const [customApiKey, setCustomApiKey] = useState<string>('');
  const [showApiKeyInput, setShowApiKeyInput] = useState<boolean>(false);

  const [sessionTokensUsed, setSessionTokensUsed] = useState<number>(0);
  const [sessionRequestsCount, setSessionRequestsCount] = useState<number>(0);
  const [rateStatus, setRateStatus] = useState<'ready' | 'rate_limited' | 'error'>('ready');

  // Extraction Mode & Editable Prompt
  const [extractionDepth, setExtractionDepth] = useState<'bulk_unlimited' | 'weekly_test_100'>('bulk_unlimited');
  const [extractionScope, setExtractionScope] = useState<ExtractionScope>('all_sorted');
  const [customPrompt, setCustomPrompt] = useState<string>(DEFAULT_EXTRACTION_PROMPT);
  const [showPromptEditor, setShowPromptEditor] = useState<boolean>(false);
  const [promptSavedState, setPromptSavedState] = useState<'default' | 'custom' | 'saved'>('default');

  // Routing & Filters
  const [routingStrategy, setRoutingStrategy] = useState<RoutingStrategy>('smart_difficulty');
  const [manualUnitTitle, setManualUnitTitle] = useState<string>('Unit 1 • Foundation (Beginner)');
  const [weeklyTestSetIndex, setWeeklyTestSetIndex] = useState<number>(0);
  const [subjectFilter, setSubjectFilter] = useState<'all' | SubjectKey>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | 'easy' | 'medium' | 'hard'>('all');
  const [sendFilteredOnly, setSendFilteredOnly] = useState<boolean>(false);

  // Weekly Test Schedule State
  const [testTitle, setTestTitle] = useState<string>('महाराष्ट्र पोलीस भरती साप्ताहिक महासराव चाचणी');
  const [examType, setExamType] = useState<string>('Police Bharti');
  const [scheduledDate, setScheduledDate] = useState<string>(() => {
    const d = new Date();
    const day = d.getDay();
    const diff = (7 - day) % 7 || 7;
    d.setDate(d.getDate() + diff);
    return d.toISOString().split('T')[0];
  });
  const [scheduledTime] = useState<string>('12:00');
  const [durationMinutes] = useState<number>(90);
  const [isPublishingWeeklyTest, setIsPublishingWeeklyTest] = useState<boolean>(false);

  // Review, Edit & AI Warmup Generator Modal State
  const [showQuestionsList, setShowQuestionsList] = useState<boolean>(true);
  const [editingQuestion, setEditingQuestion] = useState<ExtractedQuestion | null>(null);
  const [showWarmupModal, setShowWarmupModal] = useState<boolean>(false);
  const [warmupSubject, setWarmupSubject] = useState<SubjectKey>('maths');
  const [warmupCount, setWarmupCount] = useState<number>(10);
  const [isGeneratingWarmup, setIsGeneratingWarmup] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const syncAvailableModels = useCallback(
    async (overrideKey?: string) => {
      setSyncingModels(true);
      try {
        const keyToUse = (overrideKey ?? customApiKey).trim();
        const res = keyToUse
          ? await fetch('/api/ai/models', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ apiKey: keyToUse }),
            })
          : await fetch('/api/ai/models', { method: 'GET' });

        if (res.ok) {
          const data = (await res.json()) as {
            hasEnvKey?: boolean;
            source?: 'live' | 'fallback';
            models?: AvailableModelOption[];
          };
          if (typeof data.hasEnvKey === 'boolean') {
            setHasEnvKey(data.hasEnvKey);
          }
          if (data.source) {
            setModelSource(data.source);
          }
          if (Array.isArray(data.models) && data.models.length > 0) {
            setAvailableModels(data.models);
            setSelectedModel((prev) =>
              data.models!.some((m) => m.id === prev) ? prev : data.models![0].id
            );
          }
        }
      } catch {
        // keep fallback options cleanly
      } finally {
        setSyncingModels(false);
      }
    },
    [customApiKey]
  );

  // Hydrate persisted prompt & sync live Gemini models asynchronously on mount
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      await Promise.resolve();
      if (cancelled) return;
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem(PROMPT_STORAGE_KEY);
        if (saved && saved.trim()) {
          setCustomPrompt(saved);
          setPromptSavedState('saved');
        }
      }
      await syncAvailableModels();
    };
    void init();
    return () => {
      cancelled = true;
    };
    // Run once on mount; manual Sync invokes syncAvailableModels directly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSavePrompt = () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(PROMPT_STORAGE_KEY, customPrompt.trim() || DEFAULT_EXTRACTION_PROMPT);
    }
    setPromptSavedState('saved');
    toast('success', 'Prompt saved', 'Custom AI instructions will be used for PDF extraction.');
  };

  const handleResetPrompt = () => {
    setCustomPrompt(DEFAULT_EXTRACTION_PROMPT);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(PROMPT_STORAGE_KEY);
    }
    setPromptSavedState('default');
    toast('info', 'Prompt reset', 'Restored default Police Bharti classification rules.');
  };

  const handleFilesSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (files.length === 0) {
      toast('warning', 'No PDFs selected', 'Please choose one or more PDF files.');
      return;
    }

    setPdfFiles((prev) => [...prev, ...files]);

    if (!detectedExamTitle && files[0]) {
      const cleanName = files[0].name
        .replace(/\.[^/.]+$/, '')
        .replace(/[_.-]+/g, ' ')
        .trim();
      setDetectedExamTitle(cleanName);
      setTestTitle(cleanName);
    }
  };

  const handleRemoveFile = (index: number) => {
    setPdfFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const addPipelineLog = (msg: string, type: 'info' | 'success' | 'warn' | 'error' = 'info') => {
    const time = new Date().toLocaleTimeString('en-IN', { hour12: false });
    setPipelineLogs((prev) => [...prev.slice(-60), { time, msg, type }]);
  };

  const executeChunkQueue = async ({
    initialChunks,
    useWeeklyDualBatch,
    usedDisplayIds,
    seenTexts,
    collected,
    onProgress,
  }: {
    initialChunks: ClientPdfChunk[];
    useWeeklyDualBatch: boolean;
    usedDisplayIds: Set<string>;
    seenTexts: Set<string>;
    collected: ExtractedQuestion[];
    onProgress: (processed: number, estimatedTotal: number, chunkLabel: string) => void;
  }): Promise<{
    succeededChunks: number;
    failedChunks: number;
    failedList: ClientPdfChunk[];
    extraSplitChunks: number;
  }> => {
    const chunkQueue: ClientPdfChunk[] = [...initialChunks];
    let processed = 0;
    let succeededChunks = 0;
    let failedChunks = 0;
    let extraSplitChunks = 0;
    const failedList: ClientPdfChunk[] = [];
    const chunkRetryMap = new Map<string, number>();

    while (chunkQueue.length > 0) {
      const chunk = chunkQueue.shift()!;
      const estimatedTotal = processed + chunkQueue.length + 1;
      const chunkLabel = `Pages ${chunk.startPage}-${chunk.endPage} (${
        processed + 1
      }/${estimatedTotal}, ${(chunk.byteLength / (1024 * 1024)).toFixed(2)} MB)`;

      onProgress(processed, estimatedTotal, chunkLabel);

      const chunkBlob = new Blob([new Uint8Array(chunk.bytes)], { type: 'application/pdf' });
      const chunkFile = new File([chunkBlob], `slice_${chunk.startPage}_${chunk.endPage}.pdf`, {
        type: 'application/pdf',
      });

      const chunkForm = new FormData();
      chunkForm.append('file', chunkFile);
      chunkForm.append('model', selectedModel);
      chunkForm.append('extractionDepth', useWeeklyDualBatch ? 'weekly_test_100' : 'bulk_unlimited');
      chunkForm.append('extractionScope', extractionScope);
      chunkForm.append('customPrompt', customPrompt);
      chunkForm.append('excludeDisplayIds', Array.from(usedDisplayIds).slice(0, 500).join(','));
      if (customApiKey.trim()) chunkForm.append('apiKey', customApiKey.trim());

      const attemptSplitAndRequeue = async (reasonMsg: string): Promise<boolean> => {
        if (chunk.endPage <= chunk.startPage) return false;
        try {
          const halves = await splitChunkInHalf(chunk);
          if (!halves) return false;
          const [firstHalf, secondHalf] = halves;
          chunkQueue.unshift(firstHalf, secondHalf);
          extraSplitChunks += 1;
          addPipelineLog(
            `[${chunkLabel}] Slow/heavy slice (${reasonMsg}) → auto-splitting into ${firstHalf.startPage}-${firstHalf.endPage} & ${secondHalf.startPage}-${secondHalf.endPage}.`,
            'warn'
          );
          return true;
        } catch {
          return false;
        }
      };

      const controller = new AbortController();
      const clientTimeout = setTimeout(() => controller.abort(), 165_000);

      try {
        const res = await fetch('/api/ai/extract-pdf', {
          method: 'POST',
          body: chunkForm,
          signal: controller.signal,
        });
        const parsedRes = await safeParseJsonResponse<{
          error?: string;
          examTitle?: string;
          modelUsed?: string;
          questions?: ExtractedQuestion[];
          usage?: { totalTokenCount?: number };
          rateLimited?: boolean;
        }>(res);

        setSessionRequestsCount((prev) => prev + (useWeeklyDualBatch ? 2 : 1));
        if (parsedRes.data?.usage?.totalTokenCount) {
          setSessionTokensUsed((prev) => prev + (parsedRes.data?.usage?.totalTokenCount || 0));
        }
        if (parsedRes.status === 429 || parsedRes.data?.rateLimited) {
          setRateStatus('rate_limited');
        }

        if (!parsedRes.ok || !parsedRes.data) {
          const errMsg = parsedRes.errorMessage || '';
          const isTransientCapacity =
            parsedRes.status === 503 ||
            parsedRes.status === 429 ||
            /high demand|overloaded|unavailable|rate limit|quota/i.test(errMsg);
          const chunkKey = `${chunk.startPage}-${chunk.endPage}`;
          const prevRetries = chunkRetryMap.get(chunkKey) || 0;

          if (isTransientCapacity && prevRetries < 2) {
            const nextRetry = prevRetries + 1;
            chunkRetryMap.set(chunkKey, nextRetry);
            const waitSec = nextRetry * 6;
            addPipelineLog(
              `[${chunkLabel}] Gemini busy — waiting ${waitSec}s before retry ${nextRetry}/2...`,
              'warn'
            );
            setProcessingStatus(`[${chunkLabel}] Gemini busy — retrying in ${waitSec}s (${nextRetry}/2)...`);
            await new Promise((r) => setTimeout(r, waitSec * 1000));
            chunkQueue.unshift(chunk);
            continue;
          }

          if (
            isTimeoutOrHeavyError(parsedRes.status, parsedRes.errorMessage) &&
            (await attemptSplitAndRequeue(`HTTP ${parsedRes.status}`))
          ) {
            continue;
          }
          failedChunks++;
          failedList.push(chunk);
          processed++;
          addPipelineLog(
            `[${chunkLabel}] Failed: ${parsedRes.errorMessage || 'Server error'}`,
            'error'
          );
          continue;
        }

        succeededChunks++;
        processed++;
        const data = parsedRes.data;

        if (data.examTitle && !detectedExamTitle) {
          setDetectedExamTitle(data.examTitle);
          setTestTitle(data.examTitle);
        }

        let addedCount = 0;
        for (const q of data.questions || []) {
          const norm = q.questionText.trim().toLowerCase();
          if (!seenTexts.has(norm)) {
            seenTexts.add(norm);
            const safeId =
              isValid6DigitId(q.displayId) && !usedDisplayIds.has(q.displayId)
                ? q.displayId
                : generateUnique6DigitId(usedDisplayIds);
            usedDisplayIds.add(safeId);
            collected.push({ ...q, displayId: safeId });
            addedCount++;
          }
        }

        const sortedLive = sortQuestionsEasyToHard(collected).map((q, idx) => ({
          ...q,
          rowIndex: idx + 1,
        }));
        setExtractedQuestions(sortedLive);

        if (sortedLive.length > 0) {
          setStepStates((prev) => ({ ...prev, 4: 'running', 5: 'running' }));
        }

        addPipelineLog(
          `[${chunkLabel}] Extracted ${addedCount} Qs • Tokens: ${
            data.usage?.totalTokenCount?.toLocaleString() || '0'
          } • Running total: ${sortedLive.length}`,
          'success'
        );
      } catch (chunkErr: unknown) {
        const errMsg = chunkErr instanceof Error ? chunkErr.message : 'Request failed';
        const isAbort =
          chunkErr instanceof Error &&
          (chunkErr.name === 'AbortError' || errMsg.toLowerCase().includes('abort'));
        if ((isAbort || isTimeoutOrHeavyError(0, errMsg)) && (await attemptSplitAndRequeue('timeout'))) {
          continue;
        }
        failedChunks++;
        failedList.push(chunk);
        processed++;
        addPipelineLog(
          `[${chunkLabel}] Error: ${isAbort ? 'Timed out waiting for AI response' : errMsg}`,
          'error'
        );
      } finally {
        clearTimeout(clientTimeout);
      }

      if (chunkQueue.length > 0) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }

    return { succeededChunks, failedChunks, failedList, extraSplitChunks };
  };

  const handleStartBatchExtraction = async () => {
    if (pdfFiles.length === 0) {
      toast('warning', 'Drop PDFs first', 'Please select one or more PDF files.');
      return;
    }

    if (!hasEnvKey && !customApiKey.trim()) {
      setShowApiKeyInput(true);
      toast('warning', 'API key needed', 'Enter your Gemini API key in AI configuration.');
      return;
    }

    const startPageFilter = parseInt(pageRangeStart, 10);
    const endPageFilter = parseInt(pageRangeEnd, 10);
    const hasStartFilter = !Number.isNaN(startPageFilter) && startPageFilter >= 1;
    const hasEndFilter = !Number.isNaN(endPageFilter) && endPageFilter >= 1;

    setIsExtracting(true);
    setPipelineOutcome('running');
    setProgressPercent(4);
    setElapsedSeconds(0);
    setExtractedQuestions([]);
    setFailedChunkQueue([]);
    setRateStatus('ready');
    setStepStates({ 1: 'running', 2: 'waiting', 3: 'waiting', 4: 'waiting', 5: 'waiting', 6: 'waiting' });

    const nowStr = () => new Date().toLocaleTimeString('en-IN', { hour12: false });
    setPipelineLogs([
      {
        time: nowStr(),
        msg: `Initialized pipeline • Model: ${selectedModel} • Scope: ${
          extractionScope === 'beginner_only' ? 'Beginner Filter (L1–L2)' : 'Extract All + Sort L1–L5'
        }${hasStartFilter || hasEndFilter ? ` • Pages ${hasStartFilter ? startPageFilter : 1}–${hasEndFilter ? endPageFilter : 'end'}` : ''}`,
        type: 'info',
      },
    ]);

    setProcessingStatus(`Reading PDF(s) in browser & preparing chunks (<3.2 MB each)...`);

    const timerInterval = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);

    const usedDisplayIds = await fetchExistingQuestionDisplayIds().catch(() => new Set<string>());
    const seenTexts = new Set<string>();
    const collected: ExtractedQuestion[] = [];
    const allFailedChunks: ClientPdfChunk[] = [];

    let totalPlannedChunks = 0;
    let succeededChunks = 0;
    let failedChunks = 0;
    let hadIngestError = false;
    let hadSliceError = false;

    try {
      for (let i = 0; i < pdfFiles.length; i++) {
        const file = pdfFiles[i];
        setCurrentFileIdx(i);
        setStepStates((prev) => ({ ...prev, 1: 'running' }));
        addPipelineLog(
          `[File ${i + 1}/${pdfFiles.length}] Reading "${file.name}" (${(file.size / (1024 * 1024)).toFixed(2)} MB) locally in browser...`
        );

        let fileBytes: ArrayBuffer;
        let sliceResult: Awaited<ReturnType<typeof slicePdfIntoAdaptiveChunks>>;
        try {
          fileBytes = await file.arrayBuffer();
          setStepStates((prev) => ({ ...prev, 1: 'done', 2: 'running' }));
          setProcessingStatus(`Analyzing pages & splitting "${file.name}" under Vercel 4.5 MB cap...`);

          const targetPages =
            extractionDepth === 'weekly_test_100' && file.size <= MAX_VERCEL_CHUNK_BYTES ? 20 : 2;
          sliceResult = await slicePdfIntoAdaptiveChunks(fileBytes, {
            targetPagesPerChunk: targetPages,
            maxChunkBytes: MAX_VERCEL_CHUNK_BYTES,
          });
        } catch (readErr: unknown) {
          hadIngestError = true;
          const msg = readErr instanceof Error ? readErr.message : 'Unable to parse PDF in browser.';
          addPipelineLog(`[File ${i + 1}] Ingest error: ${msg}`, 'error');
          setStepStates((prev) => ({ ...prev, 1: 'failed' }));
          continue;
        }

        const { totalPages, chunks: rawChunks, oversizedSinglePages } = sliceResult;
        const chunks = rawChunks.filter((c) => {
          if (hasStartFilter && c.endPage < startPageFilter) return false;
          if (hasEndFilter && c.startPage > endPageFilter) return false;
          return true;
        });

        addPipelineLog(
          `"${file.name}" has ${totalPages} page(s) → prepared ${chunks.length} upload chunk(s) (each ≤ 3.2 MB).`
        );

        if (oversizedSinglePages.length > 0) {
          hadSliceError = true;
          const pageList = oversizedSinglePages
            .map((p) => `p.${p.page} (${(p.byteLength / (1024 * 1024)).toFixed(2)} MB)`)
            .join(', ');
          addPipelineLog(
            `Skipped oversized scanned page(s) > 3.2 MB: ${pageList}. Compress PDF images to process these pages.`,
            'warn'
          );
        }

        if (chunks.length === 0) {
          hadSliceError = true;
          setStepStates((prev) => ({ ...prev, 2: 'failed' }));
          continue;
        }

        setStepStates((prev) => ({
          ...prev,
          2: oversizedSinglePages.length > 0 ? 'partial' : 'done',
          3: 'running',
        }));

        totalPlannedChunks += chunks.length;

        const useWeeklyDualBatch =
          extractionDepth === 'weekly_test_100' && chunks.length === 1 && chunks[0].byteLength <= MAX_VERCEL_CHUNK_BYTES;

        const batchResult = await executeChunkQueue({
          initialChunks: chunks,
          useWeeklyDualBatch,
          usedDisplayIds,
          seenTexts,
          collected,
          onProgress: (processed, estimatedTotal, chunkLabel) => {
            const fileShare = 1 / pdfFiles.length;
            const chunkFraction = (processed + 0.3) / Math.max(1, estimatedTotal);
            const prog = Math.min(92, Math.round((i * fileShare + chunkFraction * fileShare) * 84 + 8));
            setProgressPercent(prog);
            setProcessingStatus(
              `[${chunkLabel}] Extracting MCQs & sorting Easy → Hard... (${collected.length} Qs extracted)`
            );
          },
        });

        totalPlannedChunks += batchResult.extraSplitChunks;
        succeededChunks += batchResult.succeededChunks;
        failedChunks += batchResult.failedChunks;
        allFailedChunks.push(...batchResult.failedList);
      }

      setFailedChunkQueue(allFailedChunks);
      const finalSorted = sortQuestionsEasyToHard(collected).map((q, idx) => ({
        ...q,
        rowIndex: idx + 1,
      }));
      setExtractedQuestions(finalSorted);
      setShowQuestionsList(finalSorted.length > 0);

      const summary = resolvePipelineSummary({
        totalPlannedChunks,
        succeededChunks,
        failedChunks,
        extractedCount: finalSorted.length,
        hadIngestError,
        hadSliceError,
        extractionScope,
      });

      setPipelineOutcome(summary.outcome);
      setProgressPercent(summary.progressPercent);
      setProcessingStatus(summary.statusMessage);
      setStepStates(summary.steps);

      if (summary.outcome === 'failed') {
        setRateStatus((prev) => (prev === 'rate_limited' ? 'rate_limited' : 'error'));
        addPipelineLog(summary.statusMessage, 'error');
        customAlert('Extraction Failed', summary.statusMessage, 'error');
      } else if (summary.outcome === 'partial') {
        addPipelineLog(summary.statusMessage, 'warn');
        toast('warning', 'Extraction Incomplete', summary.statusMessage);
      } else {
        addPipelineLog(
          `Complete: ${finalSorted.length} unique questions categorized across 4 subjects, sorted Easy → Hard with unique 6-digit IDs.`,
          'success'
        );
        toast(
          'success',
          'Extraction Complete',
          `Extracted and sorted ${finalSorted.length} questions across ${pdfFiles.length} PDF(s).`
        );
      }
    } catch (err: unknown) {
      setRateStatus('error');
      setPipelineOutcome('failed');
      setStepStates({ 1: 'done', 2: 'done', 3: 'failed', 4: 'waiting', 5: 'waiting', 6: 'waiting' });
      const msg = err instanceof Error ? err.message : 'Error extracting questions from PDF.';
      setProcessingStatus(msg);
      addPipelineLog(`Extraction halted: ${msg}`, 'error');
      customAlert('Extraction Failed', msg, 'error');
    } finally {
      clearInterval(timerInterval);
      setIsExtracting(false);
    }
  };

  const handleRetryFailedChunks = async () => {
    if (failedChunkQueue.length === 0 || isExtracting) return;

    setIsExtracting(true);
    setPipelineOutcome('running');
    setProgressPercent(10);
    setStepStates((prev) => ({ ...prev, 3: 'running', 6: 'waiting' }));
    addPipelineLog(`Retrying ${failedChunkQueue.length} failed chunk(s) using ${selectedModel}...`, 'info');

    const timerInterval = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);

    try {
      const usedDisplayIds = await fetchExistingQuestionDisplayIds().catch(() => new Set<string>());
      const seenTexts = new Set<string>();
      for (const existing of extractedQuestions) {
        seenTexts.add(existing.questionText.trim().toLowerCase());
        if (existing.displayId) usedDisplayIds.add(existing.displayId);
      }
      const collected: ExtractedQuestion[] = [...extractedQuestions];

      const batchResult = await executeChunkQueue({
        initialChunks: failedChunkQueue,
        useWeeklyDualBatch: false,
        usedDisplayIds,
        seenTexts,
        collected,
        onProgress: (processed, estimatedTotal, chunkLabel) => {
          const prog = Math.min(95, Math.round(((processed + 0.3) / Math.max(1, estimatedTotal)) * 85 + 10));
          setProgressPercent(prog);
          setProcessingStatus(`[Retry ${chunkLabel}] Extracting MCQs... (${collected.length} total Qs)`);
        },
      });

      setFailedChunkQueue(batchResult.failedList);
      const finalSorted = sortQuestionsEasyToHard(collected).map((q, idx) => ({
        ...q,
        rowIndex: idx + 1,
      }));
      setExtractedQuestions(finalSorted);
      setShowQuestionsList(finalSorted.length > 0);

      if (batchResult.failedList.length === 0) {
        setPipelineOutcome('success');
        setProgressPercent(100);
        setProcessingStatus(`Retry complete: all chunks succeeded (${finalSorted.length} total Qs).`);
        setStepStates({ 1: 'done', 2: 'done', 3: 'done', 4: 'done', 5: 'done', 6: 'done' });
        toast('success', 'Retry Complete', `All failed pages succeeded! Total: ${finalSorted.length} Qs.`);
      } else {
        setPipelineOutcome('partial');
        setProgressPercent(100);
        setProcessingStatus(
          `Extracted ${finalSorted.length} Qs (${batchResult.failedList.length} chunk(s) still failed).`
        );
        setStepStates({ 1: 'done', 2: 'done', 3: 'partial', 4: 'done', 5: 'done', 6: 'partial' });
        toast('warning', 'Partial Retry', `${batchResult.failedList.length} chunk(s) still failed.`);
      }
    } finally {
      clearInterval(timerInterval);
      setIsExtracting(false);
    }
  };

  // Filtered & sorted questions for Review panel
  const filteredQuestions = useMemo(() => {
    const list = extractedQuestions
      .filter((q) => subjectFilter === 'all' || q.subject === subjectFilter)
      .filter((q) => {
        if (difficultyFilter === 'easy') return q.difficultyLevel <= 2;
        if (difficultyFilter === 'medium') return q.difficultyLevel === 3;
        if (difficultyFilter === 'hard') return q.difficultyLevel >= 4;
        return true;
      });
    return sortQuestionsEasyToHard(list);
  }, [extractedQuestions, subjectFilter, difficultyFilter]);

  // Metrics breakdown
  const statsSummary = useMemo(() => {
    const bySubject: Record<SubjectKey, number> = {
      marathi: 0,
      gk: 0,
      maths: 0,
      reasoning: 0,
    };
    let easyCount = 0;
    let mediumCount = 0;
    let hardCount = 0;

    for (const q of extractedQuestions) {
      bySubject[q.subject] = (bySubject[q.subject] || 0) + 1;
      if (q.difficultyLevel <= 2) easyCount++;
      else if (q.difficultyLevel === 3) mediumCount++;
      else hardCount++;
    }

    return { bySubject, easyCount, mediumCount, hardCount };
  }, [extractedQuestions]);

  // Generate missing Beginner L1 warmup questions via Gemini
  const handleGenerateWarmups = async () => {
    setIsGeneratingWarmup(true);
    try {
      const topicHints = Array.from(
        new Set(
          extractedQuestions
            .filter((q) => q.subject === warmupSubject && q.topic)
            .map((q) => q.topic)
        )
      ).slice(0, 6);

      const usedIds = await fetchExistingQuestionDisplayIds().catch(() => new Set<string>());
      for (const q of extractedQuestions) {
        if (isValid6DigitId(q.displayId)) usedIds.add(q.displayId);
      }

      const res = await fetch('/api/ai/generate-warmup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: customApiKey.trim() || undefined,
          model: selectedModel,
          subject: warmupSubject,
          topicHints,
          count: warmupCount,
          customPrompt,
          excludeDisplayIds: Array.from(usedIds).slice(0, 500),
        }),
      });

      const parsedWarmup = await safeParseJsonResponse<{
        error?: string;
        questions?: ExtractedQuestion[];
        usage?: { totalTokenCount?: number };
      }>(res);

      setSessionRequestsCount((prev) => prev + 1);
      if (parsedWarmup.data?.usage?.totalTokenCount) {
        setSessionTokensUsed((prev) => prev + (parsedWarmup.data?.usage?.totalTokenCount || 0));
      }

      if (!parsedWarmup.ok || !parsedWarmup.data) {
        throw new Error(parsedWarmup.errorMessage || 'Failed to generate warmup questions');
      }

      const data = parsedWarmup.data;

      const newItems = (data.questions || []).map((q) => ({
        ...q,
        unitTitle: SUBJECT_CATALOG[warmupSubject].marathiLabel,
        nodeTitle: SUBJECT_CATALOG[warmupSubject].marathiLabel,
        nodeType: 'learning',
        lessonTitle: 'Lesson 1',
      }));

      setExtractedQuestions((prev) =>
        sortQuestionsEasyToHard([...newItems, ...prev]).map((q, idx) => ({
          ...q,
          rowIndex: idx + 1,
        }))
      );
      setShowWarmupModal(false);
      toast(
        'success',
        'Beginner Warmups Added',
        `Added ${newItems.length} Level-1 ${SUBJECT_CATALOG[warmupSubject].shortLabel} questions cleanly sorted at the front.`
      );
    } catch (err: unknown) {
      customAlert(
        'Warmup Generation Failed',
        err instanceof Error ? err.message : 'Unable to generate warmup questions.',
        'error'
      );
    } finally {
      setIsGeneratingWarmup(false);
    }
  };

  // Route staged rows into Curriculum Builder with strict 4-Subject-per-Unit & Easy->Hard ordering
  const handleAddToCurriculum = () => {
    const sourceQuestions = sendFilteredOnly ? filteredQuestions : extractedQuestions;
    if (sourceQuestions.length === 0) {
      toast('warning', 'No questions to add', 'Extract or select at least 1 question first.');
      return;
    }

    const assigned = buildCurriculumHierarchyAssignments(sourceQuestions, {
      routingStrategy: routingStrategy === 'weekly_test' ? 'smart_difficulty' : routingStrategy,
      manualUnitTitle: manualUnitTitle.trim(),
      questionsPerLesson: 25,
      lessonsPerNode: 5,
    });

    const stagedRows = assigned.map((q, idx) => ({
      id: `staged_ai_${Date.now()}_${idx}`,
      displayId: q.displayId,
      rowIndex: idx + 1,
      unitTitle: q.unitTitle,
      unitColor: q.unitColor,
      nodeTitle: q.nodeTitle,
      nodeType: q.nodeType || 'learning',
      lessonTitle: q.lessonTitle,
      subject: q.subject,
      topic: q.topic,
      difficultyLevel: q.difficultyLevel,
      questionText: q.questionText,
      options: [q.optionA, q.optionB, q.optionC, q.optionD].filter(Boolean),
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      pyqYear: q.pyqYear || new Date().getFullYear(),
      districtTag: q.districtTag || '',
      isDuplicate: false,
      status: 'valid' as const,
      editedText: q.questionText,
      editedOptions: [q.optionA, q.optionB, q.optionC, q.optionD],
      editedCorrectAnswer: q.correctAnswer,
      editedExplanation: q.explanation,
    }));

    const resolvedStrategy =
      routingStrategy === 'weekly_test' ? 'smart_difficulty' : routingStrategy;
    sessionStorage.setItem('prashnix_pending_staged_import', JSON.stringify(stagedRows));
    sessionStorage.setItem(
      'prashnix_pending_exam_title',
      detectedExamTitle || 'पोलीस भरती पायाभूत सराव'
    );
    sessionStorage.setItem('prashnix_pending_routing_strategy', resolvedStrategy);
    sessionStorage.setItem('prashnix_pending_manual_unit_title', manualUnitTitle.trim());

    const uniqueSubjects = new Set(stagedRows.map((r) => r.subject)).size;

    toast(
      'success',
      'Ready for Multi-Subject Auto-Fit',
      `Staged ${stagedRows.length} sorted questions across ${uniqueSubjects} Subject(s). Open review to auto-fill & promote incomplete nodes first.`
    );
    router.push('/dashboard/curriculum');
  };

  const handleDownloadCsv = () => {
    const source = sendFilteredOnly ? filteredQuestions : extractedQuestions;
    if (source.length === 0) return;

    const assigned = buildCurriculumHierarchyAssignments(source, {
      routingStrategy: routingStrategy === 'weekly_test' ? 'smart_difficulty' : routingStrategy,
      manualUnitTitle: manualUnitTitle.trim(),
      questionsPerLesson: 25,
      lessonsPerNode: 5,
    });

    const csvData = assigned.map((q) => ({
      'Question ID': q.displayId,
      Subject: SUBJECT_CATALOG[q.subject].marathiLabel,
      'Difficulty (1-5)': q.difficultyLevel,
      Topic: q.topic,
      'Unit Title': q.unitTitle,
      'Theme Color': q.unitColor,
      'Node Title': q.nodeTitle,
      'Node Type': q.nodeType,
      'Lesson Title': q.lessonTitle,
      'Question Text': q.questionText,
      'Option A': q.optionA,
      'Option B': q.optionB,
      'Option C': q.optionC,
      'Option D': q.optionD,
      'Correct Option (A/B/C/D)': q.correctOption,
      Explanation: q.explanation,
      'PYQ Year': q.pyqYear || '',
      District: q.districtTag || '',
    }));

    const csv = Papa.unparse(csvData);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const filename = `prashnix_sorted_${Date.now()}.csv`;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    toast('success', 'CSV Downloaded', `Saved ${assigned.length} sorted questions to ${filename}`);
  };

  const handlePublishWeeklyTestToSupabase = async () => {
    if (extractedQuestions.length < 100) {
      customAlert(
        '100 Questions Required',
        `Weekly Tests require 100 questions (currently ${extractedQuestions.length}). Upload another paper or uncheck Beginner-only filtering.`,
        'warning'
      );
      return;
    }

    const startIdx = weeklyTestSetIndex * 100;
    const questionsToUse = extractedQuestions.slice(startIdx, startIdx + 100);

    const weeklyQuestions: WeeklyTestQuestion[] = questionsToUse.map((q, idx) => ({
      id: q.id || `q_${idx}`,
      displayId: q.displayId,
      questionNumber: idx + 1,
      questionText: q.questionText,
      optionA: q.optionA,
      optionB: q.optionB,
      optionC: q.optionC,
      optionD: q.optionD,
      correctOption: q.correctOption,
      correctAnswer: q.correctAnswer || q.optionA,
      explanation: q.explanation || '',
      subjectTag: q.subject,
      difficultyLevel: q.difficultyLevel,
      pyqYear: q.pyqYear,
      districtTag: q.districtTag,
    }));

    setIsPublishingWeeklyTest(true);
    try {
      const scheduledDateTime = buildIstTimestamp(scheduledDate, scheduledTime);
      const result = await saveWeeklyTest({
        title: testTitle.trim() || 'महाराष्ट्र पोलीस भरती साप्ताहिक महासराव चाचणी',
        exam_type: examType,
        scheduled_date: scheduledDate,
        start_time: scheduledDateTime,
        duration_minutes: durationMinutes,
        total_marks: 100,
        questions: weeklyQuestions,
        is_active: true,
      });

      if (!result.success) {
        throw new Error(result.error || 'Failed to save weekly test to Supabase');
      }

      sessionStorage.setItem('prashnix_pending_weekly_test_questions', JSON.stringify(weeklyQuestions));
      toast('success', 'Weekly Test Scheduled', 'Published 100 questions with clean 6-digit IDs.');
    } catch (err: unknown) {
      customAlert(
        'Failed to Schedule Weekly Test',
        err instanceof Error ? err.message : 'Unknown error',
        'error'
      );
    } finally {
      setIsPublishingWeeklyTest(false);
    }
  };

  const handleSendToWeeklyTestBuilder = () => {
    if (extractedQuestions.length === 0) return;
    const mapped: WeeklyTestQuestion[] = extractedQuestions.slice(0, 200).map((q, idx) => ({
      id: q.id || `q_${idx}`,
      displayId: q.displayId,
      questionNumber: idx + 1,
      questionText: q.questionText,
      optionA: q.optionA,
      optionB: q.optionB,
      optionC: q.optionC,
      optionD: q.optionD,
      correctOption: q.correctOption,
      correctAnswer: q.correctAnswer || q.optionA,
      explanation: q.explanation || '',
      subjectTag: q.subject,
      difficultyLevel: q.difficultyLevel,
      pyqYear: q.pyqYear,
      districtTag: q.districtTag,
    }));
    sessionStorage.setItem('prashnix_pending_weekly_test_questions', JSON.stringify(mapped));
    router.push('/dashboard/weekly-tests');
  };

  const fullLessonsCount = Math.floor(extractedQuestions.length / 25);

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-medium text-slate-900 tracking-tight">
            PDF question extraction &amp; smart sorter
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Extract every MCQ from PDFs, categorize into 4 Bharti subjects, sort Easy → Hard (Levels 1–5), assign unique 6-digit IDs, and generate natural Marathi explanations.
          </p>
        </div>
      </div>

      {/* Model, Usage Monitor & Editable AI Prompt Card */}
      <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
        <div className="p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          {/* Model Selection & Extraction Scope */}
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Gemini AI model ({modelSource === 'live' ? 'synced live' : 'default list'})
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className="bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 rounded-lg px-2.5 py-1.5 focus:border-slate-400 focus:outline-none cursor-pointer"
                >
                  {availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => syncAvailableModels()}
                  disabled={syncingModels}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors"
                  title="Query live models from Gemini API"
                >
                  <RefreshCw size={12} className={syncingModels ? 'animate-spin' : ''} />
                  Sync
                </button>
                <button
                  type="button"
                  onClick={() => setShowApiKeyInput(!showApiKeyInput)}
                  className={`px-2.5 py-1.5 border rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                    customApiKey.trim() || showApiKeyInput
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                  title="Optional custom Gemini API key override"
                >
                  <KeyRound size={12} />
                  Key
                </button>
              </div>
            </div>

            <div>
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Extraction filter</span>
              <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setExtractionScope('all_sorted')}
                  className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                    extractionScope === 'all_sorted'
                      ? 'bg-white text-slate-900 font-medium shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Qs → Sort L1–L5
                </button>
                <button
                  type="button"
                  onClick={() => setExtractionScope('beginner_only')}
                  className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                    extractionScope === 'beginner_only'
                      ? 'bg-white text-slate-900 font-medium shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Easy only (L1–L2)
                </button>
              </div>
            </div>

            <div>
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Paper length</span>
              <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setExtractionDepth('bulk_unlimited')}
                  className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                    extractionDepth === 'bulk_unlimited'
                      ? 'bg-white text-slate-900 font-medium shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Full paper
                </button>
                <button
                  type="button"
                  onClick={() => setExtractionDepth('weekly_test_100')}
                  className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                    extractionDepth === 'weekly_test_100'
                      ? 'bg-white text-slate-900 font-medium shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Weekly test (100 Qs)
                </button>
              </div>
            </div>

            <div>
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Page range (optional)</span>
              <div className="inline-flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  placeholder="From"
                  value={pageRangeStart}
                  onChange={(e) => setPageRangeStart(e.target.value)}
                  className="w-16 px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400"
                />
                <span className="text-xs text-slate-400">–</span>
                <input
                  type="number"
                  min={1}
                  placeholder="To"
                  value={pageRangeEnd}
                  onChange={(e) => setPageRangeEnd(e.target.value)}
                  className="w-16 px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400"
                />
              </div>
            </div>
          </div>

          {/* Honest Live Token & Rate Limit Status */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <div>
              <div className="text-[11px] text-slate-500">Session tokens</div>
              <div className="text-xs font-medium font-mono text-slate-900">
                {sessionTokensUsed.toLocaleString()}
              </div>
            </div>
            <div className="h-6 w-px bg-slate-200" />
            <div>
              <div className="text-[11px] text-slate-500">API calls</div>
              <div className="text-xs font-medium font-mono text-slate-900">
                {sessionRequestsCount}
              </div>
            </div>
            <div className="h-6 w-px bg-slate-200" />
            <div>
              <div className="text-[11px] text-slate-500">Rate status</div>
              <div
                className={`text-xs font-medium flex items-center gap-1.5 ${
                  rateStatus === 'ready'
                    ? 'text-emerald-700'
                    : rateStatus === 'rate_limited'
                    ? 'text-amber-700'
                    : 'text-rose-700'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    rateStatus === 'ready'
                      ? 'bg-emerald-600'
                      : rateStatus === 'rate_limited'
                      ? 'bg-amber-500'
                      : 'bg-rose-600'
                  }`}
                />
                {rateStatus === 'ready'
                  ? 'Ready'
                  : rateStatus === 'rate_limited'
                  ? '429 Backoff'
                  : 'Error'}
              </div>
            </div>
            <a
              href="https://ai.dev/usage?tab=rate-limit"
              target="_blank"
              rel="noreferrer"
              className="text-[11px] text-slate-600 hover:text-slate-900 underline ml-auto"
              title="Gemini REST API reports tokens consumed per request; check credit balance in Google AI Studio."
            >
              AI Studio quota ↗
            </a>
          </div>
        </div>

        {/* Optional Custom API Key Drawer */}
        {showApiKeyInput && (
          <div className="p-4 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Custom Gemini API key {hasEnvKey ? '(optional — .env.local key is active)' : '(required)'}
              </label>
              <input
                type="password"
                value={customApiKey}
                onChange={(e) => setCustomApiKey(e.target.value)}
                placeholder="AIzaSy..."
                className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 focus:border-slate-400 focus:outline-none font-mono"
              />
            </div>
            <button
              type="button"
              onClick={() => syncAvailableModels(customApiKey)}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium self-end"
            >
              Verify &amp; sync models
            </button>
          </div>
        )}

        {/* Editable AI Prompt Drawer */}
        <div className="p-4 bg-slate-50/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders size={15} className="text-slate-600" />
              <span className="text-sm font-medium text-slate-900">AI instructions &amp; explanation prompt</span>
              <span
                className={`text-[11px] px-2 py-0.5 rounded font-medium ${
                  promptSavedState === 'saved'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : promptSavedState === 'custom'
                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                }`}
              >
                {promptSavedState === 'saved'
                  ? 'Saved custom preset'
                  : promptSavedState === 'custom'
                  ? 'Unsaved edits'
                  : 'Default preset'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowPromptEditor(!showPromptEditor)}
              className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              {showPromptEditor ? 'Hide prompt editor' : 'Edit AI prompt'}
              {showPromptEditor ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          </div>

          {showPromptEditor && (
            <div className="mt-3 space-y-2.5">
              <textarea
                rows={7}
                value={customPrompt}
                onChange={(e) => {
                  setCustomPrompt(e.target.value);
                  setPromptSavedState('custom');
                }}
                className="w-full rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-800 font-mono leading-relaxed focus:border-slate-400 focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200">
                    4 Subjects (marathi / gk / maths / reasoning)
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200">
                    Difficulty 1–5
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200">
                    Marathi explanation: 5–50 words (target 20–30)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResetPrompt}
                    className="px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium inline-flex items-center gap-1"
                  >
                    <RotateCcw size={12} />
                    Reset default
                  </button>
                  <button
                    type="button"
                    onClick={handleSavePrompt}
                    className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium"
                  >
                    Save prompt preset
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Upload Dropzone */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-medium text-slate-900 text-sm">Upload PDF exam papers or question banks</h2>
          <span className="text-xs text-slate-400">Any size PDF • Browser auto-slices ≤ 3.2 MB chunks</span>
        </div>

        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFilesSelect}
          accept=".pdf,application/pdf"
          multiple
          className="hidden"
        />

        <div
          onClick={() => fileInputRef.current?.click()}
          className="border border-dashed border-slate-300 hover:border-slate-400 hover:bg-slate-50/50 rounded-xl p-8 flex flex-col items-center justify-center cursor-pointer transition-colors text-center"
        >
          <div className="w-10 h-10 bg-slate-100 text-slate-500 rounded-lg flex items-center justify-center mb-3 border border-slate-200">
            <Upload size={18} />
          </div>
          <div className="text-sm font-medium text-slate-800">Select PDF files to upload</div>
          <div className="text-xs text-slate-500 mt-1 max-w-md">
            Questions are extracted page-by-page, separated into Marathi, GK, Maths, and Reasoning, and sorted Level 1 → Level 5.
          </div>
        </div>

        {pdfFiles.length > 0 && (
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between text-xs font-medium text-slate-700">
              <span>Selected PDFs ({pdfFiles.length})</span>
              <button
                type="button"
                onClick={() => setPdfFiles([])}
                className="text-slate-500 hover:text-rose-600 transition-colors"
              >
                Clear all
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {pdfFiles.map((file, idx) => (
                <div
                  key={`${file.name}_${idx}`}
                  className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 truncate">
                    <div className="p-1.5 bg-slate-200 text-slate-700 rounded-md shrink-0">
                      <FileText size={15} />
                    </div>
                    <div className="truncate">
                      <div className="font-medium text-slate-900 text-xs truncate">{file.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {(file.size / (1024 * 1024)).toFixed(2)} MB
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveFile(idx)}
                    className="p-1 text-slate-400 hover:text-rose-600 rounded transition-colors shrink-0"
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={handleStartBatchExtraction}
                disabled={isExtracting}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors"
              >
                {isExtracting ? (
                  <>
                    <RefreshCw size={15} className="animate-spin" />
                    Extracting &amp; sorting ({progressPercent}%)...
                  </>
                ) : (
                  <>
                    <Sparkles size={15} />
                    Extract &amp; auto-sort ({pdfFiles.length} {pdfFiles.length === 1 ? 'PDF' : 'PDFs'})
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Real-time Detailed Extraction Progress Bar & Pipeline Log */}
      {(isExtracting || pipelineLogs.length > 0) && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-slate-900 flex items-center justify-center text-white shrink-0">
                <Cpu size={16} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-medium text-slate-900 text-sm">
                    {isExtracting ? 'Extraction pipeline running' : 'Last extraction summary'}
                  </h3>
                  <span
                    className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                      pipelineOutcome === 'running'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : pipelineOutcome === 'success'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : pipelineOutcome === 'partial'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                  >
                    {pipelineOutcome === 'running'
                      ? 'Live'
                      : pipelineOutcome === 'success'
                      ? 'Complete'
                      : pipelineOutcome === 'partial'
                      ? 'Incomplete'
                      : 'Failed'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  File {Math.min(currentFileIdx + 1, Math.max(1, pdfFiles.length))} of {Math.max(1, pdfFiles.length)}:{' '}
                  <span className="font-mono text-slate-700 font-medium">
                    {pdfFiles[currentFileIdx]?.name || detectedExamTitle || 'PDF'}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <div className="px-2.5 py-1 bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-mono flex items-center gap-1.5">
                <Clock size={13} className="text-slate-500" />
                <span>
                  {Math.floor(elapsedSeconds / 60)
                    .toString()
                    .padStart(2, '0')}
                  :{(elapsedSeconds % 60).toString().padStart(2, '0')}s
                </span>
              </div>
              <div className="text-xs font-mono font-medium text-slate-900 px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-lg">
                {progressPercent}%
              </div>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-slate-600 px-0.5">
              <span>{processingStatus || 'Ready'}</span>
              <span className="font-mono text-slate-700">{progressPercent}%</span>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  pipelineOutcome === 'failed'
                    ? 'bg-rose-600'
                    : pipelineOutcome === 'partial'
                    ? 'bg-amber-500'
                    : 'bg-slate-900'
                }`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* 6-Step Honest Stepper */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {(
              [
                { id: 1, title: '1. Ingest PDF', desc: 'Read in browser' },
                { id: 2, title: '2. Slice chunks', desc: '2p/batch ≤ 3.2 MB' },
                { id: 3, title: '3. Extract MCQs', desc: 'Gemini OCR' },
                { id: 4, title: '4. Subject split', desc: '4 core pillars' },
                { id: 5, title: '5. Easy → Hard', desc: 'Levels 1–5 + IDs' },
                { id: 6, title: '6. Ready', desc: 'Stage or publish' },
              ] as const
            ).map((step) => {
              const status = stepStates[step.id];
              const cardClass =
                status === 'running'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : status === 'done'
                  ? 'bg-slate-50 border-slate-200 text-slate-800'
                  : status === 'partial'
                  ? 'bg-amber-50/70 border-amber-300 text-amber-950'
                  : status === 'failed'
                  ? 'bg-rose-50/80 border-rose-300 text-rose-950'
                  : 'bg-white border-slate-200 text-slate-400';

              return (
                <div key={step.id} className={`p-2.5 rounded-lg border text-left transition-colors ${cardClass}`}>
                  <div className="text-[11px] font-mono mb-0.5">
                    {status === 'done' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <CheckCircle2 size={11} /> Done
                      </span>
                    ) : status === 'running' ? (
                      <span className="inline-flex items-center gap-1 text-white">
                        <RefreshCw size={11} className="animate-spin" /> Running
                      </span>
                    ) : status === 'partial' ? (
                      <span className="inline-flex items-center gap-1 text-amber-800">
                        <AlertTriangle size={11} /> Incomplete
                      </span>
                    ) : status === 'failed' ? (
                      <span className="inline-flex items-center gap-1 text-rose-700">
                        <XCircle size={11} /> Failed
                      </span>
                    ) : (
                      'Waiting'
                    )}
                  </div>
                  <div className="font-medium text-xs truncate">{step.title}</div>
                  <div
                    className={`text-[10px] truncate ${
                      status === 'running'
                        ? 'text-slate-300'
                        : status === 'failed'
                        ? 'text-rose-700'
                        : status === 'partial'
                        ? 'text-amber-700'
                        : 'text-slate-400'
                    }`}
                  >
                    {step.desc}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pipeline Log Terminal */}
          <div className="bg-slate-950 text-slate-200 rounded-xl p-4 font-mono text-xs border border-slate-800 space-y-2">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800 text-slate-400">
              <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                <Terminal size={13} className="text-slate-400" />
                pipeline.log
              </span>
              <span className="text-[11px] text-slate-500 font-sans">
                {selectedModel} • {sessionTokensUsed.toLocaleString()} tokens used
              </span>
            </div>

            <div className="max-h-36 overflow-y-auto space-y-1.5 pt-1 pr-1 font-mono text-xs">
              {pipelineLogs.map((log, lIdx) => (
                <div key={lIdx} className="flex items-start gap-2 leading-relaxed">
                  <span className="text-slate-500 shrink-0 select-none">[{log.time}]</span>
                  <span
                    className={
                      log.type === 'success'
                        ? 'text-emerald-400 font-medium'
                        : log.type === 'error'
                        ? 'text-rose-400 font-medium'
                        : log.type === 'warn'
                        ? 'text-amber-400'
                        : 'text-slate-200'
                    }
                  >
                    {log.msg}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Results, Routing & Add to Curriculum Action Hub */}
      {extractedQuestions.length > 0 && !isExtracting && (
        <div className="space-y-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-5">
            {/* Metrics & Primary Action Buttons */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="px-3.5 py-2 bg-slate-50 rounded-lg border border-slate-200 min-w-[95px]">
                  <div className="text-[11px] text-slate-500">Extracted</div>
                  <div className="text-base font-medium text-slate-900 font-mono mt-0.5">
                    {extractedQuestions.length} Qs
                  </div>
                </div>
                <div className="px-3.5 py-2 bg-emerald-50/70 rounded-lg border border-emerald-200 min-w-[95px]">
                  <div className="text-[11px] text-emerald-700">L1–L2 Easy</div>
                  <div className="text-base font-medium text-emerald-900 font-mono mt-0.5">
                    {statsSummary.easyCount}
                  </div>
                </div>
                <div className="px-3.5 py-2 bg-amber-50/70 rounded-lg border border-amber-200 min-w-[95px]">
                  <div className="text-[11px] text-amber-800">L3 Medium</div>
                  <div className="text-base font-medium text-amber-900 font-mono mt-0.5">
                    {statsSummary.mediumCount}
                  </div>
                </div>
                <div className="px-3.5 py-2 bg-rose-50/70 rounded-lg border border-rose-200 min-w-[95px]">
                  <div className="text-[11px] text-rose-700">L4–L5 Hard</div>
                  <div className="text-base font-medium text-rose-900 font-mono mt-0.5">
                    {statsSummary.hardCount}
                  </div>
                </div>
                <div className="px-3.5 py-2 bg-slate-50 rounded-lg border border-slate-200 min-w-[95px]">
                  <div className="text-[11px] text-slate-500">25-Q lessons</div>
                  <div className="text-base font-medium text-slate-900 font-mono mt-0.5">
                    {fullLessonsCount}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {failedChunkQueue.length > 0 && (
                  <button
                    type="button"
                    onClick={handleRetryFailedChunks}
                    disabled={isExtracting}
                    className="px-3 py-2 bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <RefreshCw size={13} />
                    Retry Failed Pages ({failedChunkQueue.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowWarmupModal(true)}
                  className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <Sparkles size={13} />
                  + Generate Level-1 Easy Qs
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <Download size={14} />
                  Download CSV
                </button>
                {routingStrategy !== 'weekly_test' && (
                  <button
                    type="button"
                    onClick={handleAddToCurriculum}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors"
                  >
                    <BookOpen size={14} />
                    Add to Curriculum ({sendFilteredOnly ? filteredQuestions.length : extractedQuestions.length}) →
                  </button>
                )}
              </div>
            </div>

            {/* Destination Strategy Selector */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-medium text-slate-900 text-sm">Destination routing</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Each Node packs 5 Lessons (L1 Marathi, L2 GK, L3 Maths, L4 Reasoning, L5 Mixed Boss). Complete nodes unlock in full; Incomplete nodes auto-promote when filled.
                  </p>
                </div>

                {routingStrategy !== 'weekly_test' && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={sendFilteredOnly}
                      onChange={(e) => setSendFilteredOnly(e.target.checked)}
                      className="rounded border-slate-300 text-slate-900 focus:ring-0"
                    />
                    <span>Send only currently filtered questions ({filteredQuestions.length})</span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setRoutingStrategy('smart_difficulty')}
                  className={`p-3.5 rounded-xl border text-left transition-colors ${
                    routingStrategy === 'smart_difficulty'
                      ? 'bg-slate-50 border-slate-900 ring-1 ring-slate-900'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="font-medium text-slate-900 text-xs">
                    Auto-route by difficulty
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                    L1–L2 → Unit 1 (Beginner), L3 → Unit 2 (Medium), L4–L5 → Unit 3 (Exam Mastery).
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setRoutingStrategy('single_unit')}
                  className={`p-3.5 rounded-xl border text-left transition-colors ${
                    routingStrategy === 'single_unit'
                      ? 'bg-slate-50 border-slate-900 ring-1 ring-slate-900'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="font-medium text-slate-900 text-xs">
                    Push into chosen Unit
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                    Places all 4 subject checkpoints inside one specific Unit sorted Easy → Hard.
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setRoutingStrategy('weekly_test')}
                  className={`p-3.5 rounded-xl border text-left transition-colors ${
                    routingStrategy === 'weekly_test'
                      ? 'bg-slate-50 border-slate-900 ring-1 ring-slate-900'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="font-medium text-slate-900 text-xs">
                    Official Weekly Test (100 Qs)
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                    Schedule a 100-question timed exam paper directly in Supabase.
                  </div>
                </button>
              </div>

              {routingStrategy === 'single_unit' && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center gap-3 text-xs">
                  <span className="font-medium text-slate-700 shrink-0">Target Unit title:</span>
                  <input
                    type="text"
                    value={manualUnitTitle}
                    onChange={(e) => setManualUnitTitle(e.target.value)}
                    placeholder="e.g. Unit 1 • Foundation (Beginner)"
                    className="flex-1 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-900 focus:border-slate-400 focus:outline-none"
                  />
                  <span className="text-[11px] text-slate-500 shrink-0">8 Nodes/Unit • 5 Lessons/Node • 25 Qs</span>
                </div>
              )}

              {routingStrategy === 'weekly_test' && (
                <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                    <div className="flex items-center gap-2">
                      <Calendar size={16} className="text-slate-600" />
                      <span className="font-medium text-slate-900 text-sm">
                        Schedule official 100-mark weekly test
                      </span>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded text-xs font-medium ${
                        extractedQuestions.length >= 100
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-rose-100 text-rose-800 border border-rose-200'
                      }`}
                    >
                      {extractedQuestions.length >= 100
                        ? `${extractedQuestions.length} Qs available`
                        : `Need 100 Qs (${extractedQuestions.length}/100)`}
                    </span>
                  </div>

                  {extractedQuestions.length > 100 && (
                    <div className="bg-white p-3 rounded-lg border border-slate-200 flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">100-question set:</span>
                      <select
                        value={weeklyTestSetIndex}
                        onChange={(e) => setWeeklyTestSetIndex(Number(e.target.value))}
                        className="px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-md"
                      >
                        {Array.from({ length: Math.floor(extractedQuestions.length / 100) }).map((_, idx) => (
                          <option key={idx} value={idx}>
                            Set {idx + 1}: Questions {idx * 100 + 1}–{(idx + 1) * 100}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div className="sm:col-span-2">
                      <label className="font-medium text-slate-700 block mb-1">Weekly test title</label>
                      <input
                        type="text"
                        value={testTitle}
                        onChange={(e) => setTestTitle(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-slate-400"
                      />
                    </div>
                    <div>
                      <label className="font-medium text-slate-700 block mb-1">Category</label>
                      <select
                        value={examType}
                        onChange={(e) => setExamType(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                      >
                        {EXAM_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="font-medium text-slate-700 block mb-1 flex items-center gap-1">
                        <CalendarIcon size={13} className="text-slate-500" />
                        Test date
                      </label>
                      <input
                        type="date"
                        value={scheduledDate}
                        onChange={(e) => setScheduledDate(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-900"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="text-xs text-slate-500">
                      Starts {scheduledTime} IST • {durationMinutes} mins • 100 marks
                    </div>
                    <div className="flex items-center gap-2">
                      {extractedQuestions.length > 0 && (
                        <button
                          type="button"
                          onClick={handleSendToWeeklyTestBuilder}
                          className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          Open in Test Builder ({extractedQuestions.length} Qs)
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handlePublishWeeklyTestToSupabase}
                        disabled={isPublishingWeeklyTest || extractedQuestions.length < 100}
                        className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg text-xs font-medium inline-flex items-center gap-2"
                      >
                        {isPublishingWeeklyTest ? 'Publishing...' : 'Publish Weekly Test (100 Qs)'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Categorized & Sorted Preview Panel */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-medium text-slate-900">
                  Categorized &amp; Easy → Hard preview ({filteredQuestions.length} shown)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Verified 6-digit unique IDs, subject tags, Level 1–5 sorting, and 20–30 word Marathi explanations.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowQuestionsList(!showQuestionsList)}
                className="text-xs text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-md"
              >
                <span>{showQuestionsList ? 'Collapse' : 'Expand'}</span>
                {showQuestionsList ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            </div>

            {showQuestionsList && (
              <>
                {/* Subject & Difficulty Filters */}
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSubjectFilter('all')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        subjectFilter === 'all'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      All ({extractedQuestions.length})
                    </button>
                    {SUBJECT_ORDER.map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setSubjectFilter(key)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                          subjectFilter === key
                            ? 'bg-slate-900 text-white'
                            : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {SUBJECT_CATALOG[key].shortLabel} ({statsSummary.bySubject[key]})
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">Level:</span>
                    <select
                      value={difficultyFilter}
                      onChange={(e) =>
                        setDifficultyFilter(e.target.value as 'all' | 'easy' | 'medium' | 'hard')
                      }
                      className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-700 focus:outline-none"
                    >
                      <option value="all">Sorted Level 1 → Level 5</option>
                      <option value="easy">Easy only (L1–L2)</option>
                      <option value="medium">Medium only (L3)</option>
                      <option value="hard">Hard &amp; Boss (L4–L5)</option>
                    </select>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
                  {filteredQuestions.map((q) => {
                    const diffMeta = DIFFICULTY_RUBRIC[q.difficultyLevel];
                    const subjMeta = SUBJECT_CATALOG[q.subject];
                    const expWords = countWords(q.explanation);

                    return (
                      <div key={q.id} className="p-4 hover:bg-slate-50/70 transition-colors space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200">
                              ID: #{q.displayId}
                            </span>
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                              {subjMeta.shortLabel}
                            </span>
                            <span
                              className={`text-[11px] font-medium px-2 py-0.5 rounded border ${getDifficultyBadgeClass(
                                q.difficultyLevel
                              )}`}
                            >
                              {diffMeta.code} • {diffMeta.label}
                            </span>
                            {q.topic && (
                              <span className="text-[11px] text-slate-500">{q.topic}</span>
                            )}
                            {q.isGeneratedWarmup && (
                              <span className="text-[10px] px-2 py-0.5 rounded bg-slate-900 text-white font-medium">
                                AI Warmup
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`text-[11px] ${
                                expWords >= 5 && expWords <= 50 ? 'text-slate-400' : 'text-amber-700 font-medium'
                              }`}
                            >
                              {expWords} words
                            </span>
                            <button
                              type="button"
                              onClick={() => setEditingQuestion(q)}
                              className="p-1 text-slate-400 hover:text-slate-800 rounded hover:bg-slate-100 transition-colors"
                              title="Edit question"
                            >
                              <Edit size={14} />
                            </button>
                          </div>
                        </div>

                        <div className="text-sm font-medium text-slate-900 leading-relaxed">
                          {q.questionText}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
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
                                className={`px-2.5 py-1.5 rounded-lg border ${
                                  isCorrect
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-medium'
                                    : 'bg-white border-slate-200 text-slate-600'
                                }`}
                              >
                                <span className="font-mono mr-1">{letter})</span>
                                {val}
                              </div>
                            );
                          })}
                        </div>

                        {q.explanation && (
                          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
                            <span className="font-medium text-slate-900">स्पष्टीकरण: </span>
                            {q.explanation}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* AI Beginner Warmup Generator Modal */}
      {showWarmupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-slate-900">Generate Beginner Level-1 Questions</h3>
              <button
                type="button"
                onClick={() => setShowWarmupModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X size={15} />
              </button>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Creates simple Level 1–2 Marathi warmup questions with 20–30 word natural explanations and inserts them at the start of the selected subject.
            </p>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Subject</label>
                <select
                  value={warmupSubject}
                  onChange={(e) => setWarmupSubject(e.target.value as SubjectKey)}
                  className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                >
                  {SUBJECT_ORDER.map((k) => (
                    <option key={k} value={k}>
                      {SUBJECT_CATALOG[k].shortLabel} ({statsSummary.bySubject[k]} existing)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Questions count</label>
                <select
                  value={warmupCount}
                  onChange={(e) => setWarmupCount(Number(e.target.value))}
                  className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                >
                  <option value={5}>+5 Warmup Qs</option>
                  <option value={10}>+10 Warmup Qs</option>
                  <option value={15}>+15 Warmup Qs</option>
                  <option value={25}>+25 Warmup Qs (1 full lesson)</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowWarmupModal(false)}
                disabled={isGeneratingWarmup}
                className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleGenerateWarmups}
                disabled={isGeneratingWarmup}
                className="px-3.5 py-1.5 text-xs bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg font-medium inline-flex items-center gap-1.5"
              >
                {isGeneratingWarmup ? (
                  <>
                    <RefreshCw size={12} className="animate-spin" />
                    Generating...
                  </>
                ) : (
                  'Generate & add to start'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Edit Modal */}
      {editingQuestion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
          <div className="bg-white rounded-xl w-full max-w-xl overflow-hidden shadow-xl border border-slate-200 flex flex-col max-h-[90vh]">
            <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <span className="font-medium text-slate-900 text-xs font-mono">
                Edit Question • ID #{editingQuestion.displayId}
              </span>
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X size={15} />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="font-medium text-slate-700 block mb-1">Subject</label>
                  <select
                    value={editingQuestion.subject}
                    onChange={(e) =>
                      setEditingQuestion({
                        ...editingQuestion,
                        subject: normalizeSubject(e.target.value),
                      })
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-900"
                  >
                    {SUBJECT_ORDER.map((k) => (
                      <option key={k} value={k}>
                        {SUBJECT_CATALOG[k].shortLabel}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-medium text-slate-700 block mb-1">Difficulty (1–5)</label>
                  <select
                    value={editingQuestion.difficultyLevel}
                    onChange={(e) =>
                      setEditingQuestion({
                        ...editingQuestion,
                        difficultyLevel: normalizeDifficulty(Number(e.target.value)),
                      })
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-900"
                  >
                    {([1, 2, 3, 4, 5] as DifficultyLevel[]).map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {DIFFICULTY_RUBRIC[lvl].code} • {DIFFICULTY_RUBRIC[lvl].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-medium text-slate-700 block mb-1">Topic</label>
                  <input
                    type="text"
                    value={editingQuestion.topic}
                    onChange={(e) => setEditingQuestion({ ...editingQuestion, topic: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="font-medium text-slate-700 block mb-1">Question text</label>
                <textarea
                  value={editingQuestion.questionText}
                  onChange={(e) =>
                    setEditingQuestion({ ...editingQuestion, questionText: e.target.value })
                  }
                  rows={3}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900 focus:border-slate-400 outline-none"
                />
              </div>

              {(['A', 'B', 'C', 'D'] as const).map((letter) => {
                const key = `option${letter}` as 'optionA' | 'optionB' | 'optionC' | 'optionD';
                const isCorrect = editingQuestion.correctOption === letter;
                return (
                  <div key={letter} className="flex items-center gap-2">
                    <span className="w-5 font-medium text-slate-600">{letter})</span>
                    <input
                      type="text"
                      value={editingQuestion[key]}
                      onChange={(e) => {
                        const updated = { ...editingQuestion, [key]: e.target.value };
                        if (isCorrect) updated.correctAnswer = e.target.value;
                        setEditingQuestion(updated);
                      }}
                      className="flex-1 px-3 py-1.5 border border-slate-200 rounded-lg text-slate-900 focus:border-slate-400 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditingQuestion({
                          ...editingQuestion,
                          correctOption: letter,
                          correctAnswer: editingQuestion[key],
                        })
                      }
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                        isCorrect
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {isCorrect ? 'Correct' : 'Set'}
                    </button>
                  </div>
                );
              })}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium text-slate-700">Explanation (स्पष्टीकरण)</label>
                  <span className="text-[11px] text-slate-400">
                    {countWords(editingQuestion.explanation)} words (rec: 20–30, max: 50)
                  </span>
                </div>
                <textarea
                  value={editingQuestion.explanation}
                  onChange={(e) =>
                    setEditingQuestion({ ...editingQuestion, explanation: e.target.value })
                  }
                  rows={3}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900 focus:border-slate-400 outline-none"
                />
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const updatedList = sortQuestionsEasyToHard(
                    extractedQuestions.map((q) => (q.id === editingQuestion.id ? editingQuestion : q))
                  ).map((q, idx) => ({ ...q, rowIndex: idx + 1 }));
                  setExtractedQuestions(updatedList);
                  setEditingQuestion(null);
                  toast('success', 'Question saved', 'Updated and re-sorted cleanly.');
                }}
                className="px-4 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
