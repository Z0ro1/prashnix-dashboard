'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  FileText,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  BookOpen,
  Download,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import {
  DEFAULT_EXTRACTION_PROMPT,
  DifficultyLevel,
  DIFFICULTY_RUBRIC,
  ExtractionScope,
  sortQuestionsEasyToHard,
  SUBJECT_CATALOG,
  SubjectKey,
} from '@/lib/curriculumAi';
import { generateUnique6DigitId, isValid6DigitId } from '@/lib/idUtils';
import { safeParseJsonResponse } from '@/lib/pdfClientChunker';
import {
  extractPdfTextLocally,
  LocalPdfTextScanResult,
  TextQuestionBatch,
} from '@/lib/pdfTextExtractor';
import { fetchExistingQuestionDisplayIds } from '@/lib/supabaseDisplayIds';
import { useFeedback } from '@/components/FeedbackDialog';
import Papa from 'papaparse';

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
  pyqYear?: number | null;
  districtTag?: string | null;
}

interface ModelOption {
  id: string;
  label: string;
}

const DEFAULT_MODELS: ModelOption[] = [
  { id: 'gemini-flash-latest', label: 'Gemini Flash Latest (Recommended)' },
  { id: 'gemini-flash-lite-latest', label: 'Gemini Flash Lite Latest (Fastest / High RPM)' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
];

export default function FastTextExtractorPage() {
  const router = useRouter();
  const { toast } = useFeedback();

  // File & Local Scan State
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pageFrom, setPageFrom] = useState<string>('');
  const [pageTo, setPageTo] = useState<string>('');
  const [isScanningLocal, setIsScanningLocal] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<string>('');
  const [scanResult, setScanResult] = useState<LocalPdfTextScanResult | null>(null);
  const [showRawPreview, setShowRawPreview] = useState<boolean>(false);

  // AI Config State
  const [availableModels, setAvailableModels] = useState<ModelOption[]>(DEFAULT_MODELS);
  const [selectedModel, setSelectedModel] = useState<string>('gemini-flash-latest');
  const [extractionScope, setExtractionScope] = useState<ExtractionScope>('all_sorted');
  const [customApiKey, setCustomApiKey] = useState<string>('');
  const [customPrompt, setCustomPrompt] = useState<string>(DEFAULT_EXTRACTION_PROMPT);
  const [showAdvancedConfig, setShowAdvancedConfig] = useState<boolean>(false);

  // AI Batch Execution State
  const [isFormattingAi, setIsFormattingAi] = useState<boolean>(false);
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [logs, setLogs] = useState<{ time: string; msg: string; type: 'info' | 'success' | 'warn' | 'error' }[]>([]);
  const [failedBatches, setFailedBatches] = useState<TextQuestionBatch[]>([]);
  const [tokensUsed, setTokensUsed] = useState<number>(0);

  // Results & Filters
  const [extractedQuestions, setExtractedQuestions] = useState<ExtractedQuestion[]>([]);
  const [subjectFilter, setSubjectFilter] = useState<SubjectKey | 'all'>('all');
  const [showQuestions, setShowQuestions] = useState<boolean>(true);

  useEffect(() => {
    fetch('/api/ai/models')
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.models) && data.models.length > 0) {
          setAvailableModels(data.models);
        }
      })
      .catch(() => {});
  }, []);

  const addLog = (msg: string, type: 'info' | 'success' | 'warn' | 'error' = 'info') => {
    const time = new Date().toLocaleTimeString('en-IN', { hour12: false });
    setLogs((prev) => [...prev.slice(-80), { time, msg, type }]);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      toast('warning', 'Invalid file', 'Please select a PDF file.');
      return;
    }
    setPdfFile(file);
    setScanResult(null);
    setExtractedQuestions([]);
    setFailedBatches([]);
    setLogs([]);
    setProgressPercent(0);
    setStatusMessage('');
  };

  const handleScanLocally = async () => {
    if (!pdfFile) {
      toast('warning', 'Select a PDF first', 'Choose a PDF file to scan locally.');
      return;
    }

    setIsScanningLocal(true);
    setScanResult(null);
    setScanProgress('Reading PDF locally in browser...');
    try {
      const bytes = await pdfFile.arrayBuffer();
      const startP = parseInt(pageFrom, 10);
      const endP = parseInt(pageTo, 10);

      const res = await extractPdfTextLocally(bytes, {
        startPage: !Number.isNaN(startP) && startP >= 1 ? startP : undefined,
        endPage: !Number.isNaN(endP) && endP >= 1 ? endP : undefined,
        onPageProgress: (cur, total) => {
          setScanProgress(`Scanning page ${cur} of ${total} locally (0 AI tokens)...`);
        },
      });

      setScanResult(res);
      if (res.batches.length === 0) {
        toast(
          'warning',
          'No readable Unicode text found',
          'This PDF looks scanned or uses a legacy font. Use the standard PDF Extractor instead.'
        );
      } else {
        toast(
          'success',
          'Local Scan Complete',
          `Prepared ${res.batches.length} text batches from ${res.readablePagesCount} readable page(s).`
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to read PDF locally.';
      toast('error', 'Local Scan Failed', msg);
    } finally {
      setIsScanningLocal(false);
      setScanProgress('');
    }
  };

  const runBatches = async (batchesToRun: TextQuestionBatch[], appendToExisting: boolean) => {
    if (batchesToRun.length === 0) return;

    setIsFormattingAi(true);
    setProgressPercent(5);

    if (!appendToExisting) {
      setExtractedQuestions([]);
      setLogs([]);
      setTokensUsed(0);
    }
    setFailedBatches([]);

    addLog(
      `${appendToExisting ? 'Retrying' : 'Starting'} ${batchesToRun.length} text batch(es) using ${selectedModel}...`,
      'info'
    );

    const usedDisplayIds = await fetchExistingQuestionDisplayIds().catch(() => new Set<string>());
    const seenTexts = new Set<string>();
    const collected: ExtractedQuestion[] = appendToExisting ? [...extractedQuestions] : [];

    for (const q of collected) {
      seenTexts.add(q.questionText.trim().toLowerCase());
      if (q.displayId) usedDisplayIds.add(q.displayId);
    }

    const queue = [...batchesToRun];
    const retryCountMap = new Map<number, number>();
    const newFailed: TextQuestionBatch[] = [];
    let processed = 0;

    while (queue.length > 0) {
      const batch = queue.shift()!;
      const totalApprox = processed + queue.length + 1;
      const label = `Batch ${batch.batchIndex} (Pages ${batch.startPage}–${batch.endPage})`;
      setStatusMessage(`Formatting ${label}... (${collected.length} Qs ready)`);
      setProgressPercent(Math.min(95, Math.round(((processed + 0.3) / totalApprox) * 90 + 5)));

      try {
        const res = await fetch('/api/ai/extract-text-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            textBatch: batch.text,
            model: selectedModel,
            extractionScope,
            customPrompt,
            excludeDisplayIds: Array.from(usedDisplayIds).slice(0, 500),
            apiKey: customApiKey.trim() || undefined,
            batchLabel: label,
          }),
        });

        const parsed = await safeParseJsonResponse<{
          questions?: ExtractedQuestion[];
          usage?: { totalTokenCount?: number };
          error?: string;
        }>(res);

        if (parsed.data?.usage?.totalTokenCount) {
          setTokensUsed((prev) => prev + (parsed.data?.usage?.totalTokenCount || 0));
        }

        if (!parsed.ok || !parsed.data) {
          const errMsg = parsed.errorMessage || 'Server error';
          const isTransient =
            parsed.status === 503 ||
            parsed.status === 429 ||
            /high demand|overloaded|unavailable|rate limit|quota/i.test(errMsg);
          const prevRetries = retryCountMap.get(batch.batchIndex) || 0;

          if (isTransient && prevRetries < 2) {
            const nextRetry = prevRetries + 1;
            retryCountMap.set(batch.batchIndex, nextRetry);
            const waitSec = nextRetry * 5;
            addLog(`${label}: Gemini busy — waiting ${waitSec}s (retry ${nextRetry}/2)...`, 'warn');
            await new Promise((r) => setTimeout(r, waitSec * 1000));
            queue.unshift(batch);
            continue;
          }

          newFailed.push(batch);
          processed++;
          addLog(`${label} failed: ${errMsg}`, 'error');
          continue;
        }

        let added = 0;
        for (const q of parsed.data.questions || []) {
          const norm = q.questionText.trim().toLowerCase();
          if (!seenTexts.has(norm)) {
            seenTexts.add(norm);
            const safeId =
              isValid6DigitId(q.displayId) && !usedDisplayIds.has(q.displayId)
                ? q.displayId
                : generateUnique6DigitId(usedDisplayIds);
            usedDisplayIds.add(safeId);
            collected.push({ ...q, displayId: safeId });
            added++;
          }
        }

        const sortedLive = sortQuestionsEasyToHard(collected).map((q, idx) => ({
          ...q,
          rowIndex: idx + 1,
        }));
        setExtractedQuestions(sortedLive);

        processed++;
        addLog(`${label}: +${added} Qs (Total: ${sortedLive.length})`, 'success');
      } catch (err: unknown) {
        newFailed.push(batch);
        processed++;
        addLog(`${label} error: ${err instanceof Error ? err.message : 'Request failed'}`, 'error');
      }

      if (queue.length > 0) {
        await new Promise((r) => setTimeout(r, 800));
      }
    }

    setFailedBatches(newFailed);
    setProgressPercent(100);
    setIsFormattingAi(false);

    if (newFailed.length === 0) {
      setStatusMessage(`Done: ${collected.length} questions formatted & sorted Easy → Hard.`);
      toast('success', 'Formatting Complete', `Extracted ${collected.length} questions.`);
    } else {
      setStatusMessage(
        `Finished with ${collected.length} questions (${newFailed.length} batch(es) failed — use Retry Failed Batches).`
      );
      toast('warning', 'Partial Complete', `${newFailed.length} batch(es) failed.`);
    }
  };

  const filteredQuestions = useMemo(() => {
    if (subjectFilter === 'all') return extractedQuestions;
    return extractedQuestions.filter((q) => q.subject === subjectFilter);
  }, [extractedQuestions, subjectFilter]);

  const subjectCounts = useMemo(() => {
    const counts: Record<SubjectKey, number> = { marathi: 0, gk: 0, maths: 0, reasoning: 0 };
    for (const q of extractedQuestions) {
      counts[q.subject] = (counts[q.subject] || 0) + 1;
    }
    return counts;
  }, [extractedQuestions]);

  const handleDownloadCsv = () => {
    if (extractedQuestions.length === 0) return;
    const rows = extractedQuestions.map((q) => ({
      question_id: q.displayId,
      subject: SUBJECT_CATALOG[q.subject].marathiLabel,
      difficulty_level: q.difficultyLevel,
      question_text: q.questionText,
      option_a: q.optionA,
      option_b: q.optionB,
      option_c: q.optionC,
      option_d: q.optionD,
      correct_option: q.correctOption,
      explanation: q.explanation,
    }));
    const csv = Papa.unparse(rows);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fast_extracted_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSendToCurriculum = () => {
    if (extractedQuestions.length === 0) return;
    const stagedPayload = extractedQuestions.map((q) => ({
      unitTitle: q.unitTitle,
      nodeTitle: q.nodeTitle,
      nodeType: q.nodeType || 'learning',
      lessonTitle: q.lessonTitle || 'Lesson 1',
      subject: q.subject,
      difficulty: q.difficultyLevel,
      difficultyLabel: DIFFICULTY_RUBRIC[q.difficultyLevel].label,
      topic: q.topic,
      questionText: q.questionText,
      options: q.options,
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      pyqYear: q.pyqYear ?? null,
      districtTag: q.districtTag ?? null,
      displayId: q.displayId,
    }));

    sessionStorage.setItem('prashnix_staged_questions', JSON.stringify(stagedPayload));
    sessionStorage.setItem('prashnix_staged_mode', 'auto_fit');
    router.push('/dashboard/curriculum?import=staged');
  };

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Fast Text PDF Extractor</h1>
          <p className="text-xs text-slate-500 mt-1">
            Reads selectable Marathi Unicode text locally in your browser (0 AI tokens), then uses AI only to structure MCQs and write explanations.
          </p>
        </div>
        <div className="text-xs text-slate-500 bg-white border border-slate-200 px-3 py-1.5 rounded-lg">
          Best for digital text PDFs · Existing PDF Extractor stays untouched
        </div>
      </div>

      {/* Step 1: Select PDF & Local Scan */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">1. Scan PDF text locally (0 AI tokens)</h2>
          {pdfFile && (
            <span className="text-xs text-slate-500 font-mono">
              {pdfFile.name} ({(pdfFile.size / (1024 * 1024)).toFixed(2)} MB)
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-6">
            <label className="block text-[11px] font-medium text-slate-500 mb-1.5">PDF file</label>
            <label className="flex items-center gap-2.5 px-3.5 py-2.5 border border-dashed border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 cursor-pointer transition-colors">
              <Upload size={16} className="text-slate-500 shrink-0" />
              <span className="text-xs text-slate-700 truncate">
                {pdfFile ? pdfFile.name : 'Choose a PDF file from your computer...'}
              </span>
              <input type="file" accept=".pdf,application/pdf" onChange={handleFileChange} className="hidden" />
            </label>
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-medium text-slate-500 mb-1.5">Page range (optional)</label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                placeholder="From"
                value={pageFrom}
                onChange={(e) => setPageFrom(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900"
              />
              <span className="text-xs text-slate-400">–</span>
              <input
                type="number"
                min={1}
                placeholder="To"
                value={pageTo}
                onChange={(e) => setPageTo(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900"
              />
            </div>
          </div>

          <div className="md:col-span-3">
            <button
              type="button"
              onClick={handleScanLocally}
              disabled={!pdfFile || isScanningLocal || isFormattingAi}
              className="w-full px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              {isScanningLocal ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
              {isScanningLocal ? 'Scanning...' : 'Scan PDF Locally'}
            </button>
          </div>
        </div>

        {scanProgress && <p className="text-xs text-slate-500">{scanProgress}</p>}

        {/* Scan Results Summary */}
        {scanResult && (
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-[11px] text-slate-500">Pages scanned</div>
                <div className="text-base font-semibold text-slate-900 font-mono mt-0.5">
                  {scanResult.scannedPagesCount} / {scanResult.totalPages}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-[11px] text-slate-500">Readable text pages</div>
                <div className="text-base font-semibold text-emerald-700 font-mono mt-0.5">
                  {scanResult.readablePagesCount}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-[11px] text-slate-500">Scanned / legacy font</div>
                <div
                  className={`text-base font-semibold font-mono mt-0.5 ${
                    scanResult.scannedOrLegacyPageNumbers.length > 0 ? 'text-amber-700' : 'text-slate-900'
                  }`}
                >
                  {scanResult.scannedOrLegacyPageNumbers.length}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-[11px] text-slate-500">Text batches ready</div>
                <div className="text-base font-semibold text-slate-900 font-mono mt-0.5">
                  {scanResult.batches.length}
                </div>
              </div>
            </div>

            {scanResult.scannedOrLegacyPageNumbers.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-700" />
                <div>
                  <span className="font-medium">
                    Pages with little/no readable Marathi Unicode ({scanResult.scannedOrLegacyPageNumbers.length}):
                  </span>{' '}
                  {scanResult.scannedOrLegacyPageNumbers.slice(0, 20).join(', ')}
                  {scanResult.scannedOrLegacyPageNumbers.length > 20 ? '...' : ''}. These pages may be scanned images or legacy Kruti Dev fonts — use the standard{' '}
                  <span className="font-medium">PDF extractor</span> for those pages.
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowRawPreview((v) => !v)}
                className="text-xs text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 font-medium"
              >
                {showRawPreview ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                {showRawPreview ? 'Hide raw extracted text' : 'Preview raw extracted text (verify Marathi Unicode)'}
              </button>
              <span className="text-[11px] text-slate-400 font-mono">
                {scanResult.totalMarathiChars.toLocaleString()} Marathi chars
              </span>
            </div>

            {showRawPreview && scanResult.batches.length > 0 && (
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 max-h-48 overflow-y-auto whitespace-pre-wrap font-sans">
                {scanResult.batches[0].text.slice(0, 2000)}
              </pre>
            )}
          </div>
        )}
      </div>

      {/* Step 2: AI Formatting & Explanations */}
      {scanResult && scanResult.batches.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                2. Structure MCQs, add Marathi explanations &amp; sort Easy → Hard
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Sends lightweight plain-text batches (~15 Qs each) instead of heavy PDF pages.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAdvancedConfig((v) => !v)}
              className="text-xs text-slate-600 hover:text-slate-900 inline-flex items-center gap-1.5 border border-slate-200 px-2.5 py-1.5 rounded-lg bg-slate-50"
            >
              <SlidersHorizontal size={13} />
              {showAdvancedConfig ? 'Hide options' : 'Prompt & API key'}
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[230px] flex-1">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Gemini model</label>
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                disabled={isFormattingAi}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900"
              >
                {availableModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Difficulty scope</label>
              <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setExtractionScope('all_sorted')}
                  className={`px-2.5 py-1.5 text-xs rounded-md ${
                    extractionScope === 'all_sorted'
                      ? 'bg-white text-slate-900 font-medium shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  All + Sort L1–L5
                </button>
                <button
                  type="button"
                  onClick={() => setExtractionScope('beginner_only')}
                  className={`px-2.5 py-1.5 text-xs rounded-md ${
                    extractionScope === 'beginner_only'
                      ? 'bg-white text-slate-900 font-medium shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Easy only (L1–L2)
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => runBatches(scanResult.batches, false)}
              disabled={isFormattingAi}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-50"
            >
              {isFormattingAi ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              {isFormattingAi
                ? `Formatting (${progressPercent}%)...`
                : `Format ${scanResult.batches.length} Batch(es) with AI`}
            </button>
          </div>

          {showAdvancedConfig && (
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Optional Gemini API key override
                </label>
                <input
                  type="password"
                  placeholder="Leave blank to use server GEMINI_API_KEY"
                  value={customApiKey}
                  onChange={(e) => setCustomApiKey(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">AI prompt instructions</label>
                <textarea
                  rows={4}
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 font-mono"
                />
              </div>
            </div>
          )}

          {/* Progress & Logs */}
          {(isFormattingAi || logs.length > 0) && (
            <div className="space-y-2.5 pt-2">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>{statusMessage || 'Ready'}</span>
                <span className="font-mono text-slate-500">
                  {tokensUsed.toLocaleString()} tokens · {progressPercent}%
                </span>
              </div>
              <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-slate-900 transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <div className="bg-slate-950 text-slate-200 rounded-lg p-3 font-mono text-[11px] max-h-44 overflow-y-auto space-y-1">
                {logs.map((l, idx) => (
                  <div key={idx} className="flex gap-2">
                    <span className="text-slate-500 shrink-0">[{l.time}]</span>
                    <span
                      className={
                        l.type === 'error'
                          ? 'text-rose-400'
                          : l.type === 'warn'
                          ? 'text-amber-400'
                          : l.type === 'success'
                          ? 'text-emerald-400'
                          : 'text-slate-200'
                      }
                    >
                      {l.msg}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Results & Stage to Curriculum */}
      {(extractedQuestions.length > 0 || failedBatches.length > 0) && !isFormattingAi && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="flex flex-wrap items-center gap-2">
              <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                <span className="text-slate-500">Total: </span>
                <span className="font-semibold text-slate-900 font-mono">{extractedQuestions.length} Qs</span>
              </div>
              {(['marathi', 'gk', 'maths', 'reasoning'] as SubjectKey[]).map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => setSubjectFilter((prev) => (prev === sub ? 'all' : sub))}
                  className={`px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                    subjectFilter === sub
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {SUBJECT_CATALOG[sub].shortLabel} ({subjectCounts[sub]})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {failedBatches.length > 0 && (
                <button
                  type="button"
                  onClick={() => runBatches(failedBatches, true)}
                  className="px-3 py-2 bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <RefreshCw size={13} />
                  Retry Failed Batches ({failedBatches.length})
                </button>
              )}
              {extractedQuestions.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleDownloadCsv}
                    className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Download size={14} />
                    Download CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleSendToCurriculum}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium inline-flex items-center gap-2"
                  >
                    <BookOpen size={14} />
                    Add to Curriculum ({extractedQuestions.length}) →
                  </button>
                </>
              )}
            </div>
          </div>

          {extractedQuestions.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">
                  Showing {filteredQuestions.length} question(s)
                </span>
                <button
                  type="button"
                  onClick={() => setShowQuestions((v) => !v)}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  {showQuestions ? 'Collapse list' : 'Expand list'}
                </button>
              </div>

              {showQuestions && (
                <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                  {filteredQuestions.map((q) => (
                    <div key={q.id} className="p-3.5 bg-slate-50/60 border border-slate-200 rounded-xl space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-slate-500">#{q.displayId}</span>
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-medium">
                            {SUBJECT_CATALOG[q.subject].shortLabel}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                            L{q.difficultyLevel} · {DIFFICULTY_RUBRIC[q.difficultyLevel].label}
                          </span>
                        </div>
                        <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                          <CheckCircle2 size={12} /> Ans: {q.correctOption}
                        </span>
                      </div>
                      <div className="text-sm font-medium text-slate-900">{q.questionText}</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-700">
                        {(['A', 'B', 'C', 'D'] as const).map((opt, idx) => (
                          <div
                            key={opt}
                            className={`px-2.5 py-1.5 rounded-lg border ${
                              q.correctOption === opt
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-medium'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            <span className="font-mono mr-1.5">{opt}.</span>
                            {q.options[idx]}
                          </div>
                        ))}
                      </div>
                      <div className="text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                        <span className="font-medium text-slate-700">Explanation: </span>
                        {q.explanation}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
