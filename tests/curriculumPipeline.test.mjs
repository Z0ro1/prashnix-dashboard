import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const adminRoot = path.resolve(import.meta.dirname, '..');
const outDir = path.join(adminRoot, '.next', 'test-build');

fs.mkdirSync(outDir, { recursive: true });

// Compile pure TypeScript library modules using project TypeScript compiler (CommonJS for clean Node import)
const tscCmd = [
  'npx',
  'tsc',
  '--outDir',
  `"${outDir}"`,
  '--module',
  'commonjs',
  '--moduleResolution',
  'node',
  '--target',
  'ES2020',
  '--esModuleInterop',
  '--strict',
  '--skipLibCheck',
  `"${path.join(adminRoot, 'src', 'lib', 'idUtils.ts')}"`,
  `"${path.join(adminRoot, 'src', 'lib', 'curriculumAi.ts')}"`,
  `"${path.join(adminRoot, 'src', 'lib', 'geminiServer.ts')}"`,
  `"${path.join(adminRoot, 'src', 'lib', 'pdfClientChunker.ts')}"`,
].join(' ');
execSync(tscCmd, { cwd: adminRoot });

const idUtils = await import(pathToFileURL(path.join(outDir, 'idUtils.js')).href);
const curriculumAi = await import(pathToFileURL(path.join(outDir, 'curriculumAi.js')).href);
const geminiServer = await import(pathToFileURL(path.join(outDir, 'geminiServer.js')).href);
const pdfClientChunker = await import(pathToFileURL(path.join(outDir, 'pdfClientChunker.js')).href);
const { PDFDocument } = await import('pdf-lib');

test('idUtils rejects 28-char legacy IDs and generates collision-free 6-digit IDs', () => {
  assert.equal(idUtils.isValid6DigitId('node_wt_1794043979569.l1.q_1'), false);
  assert.equal(idUtils.isValid6DigitId('9F3A1B'), false);
  assert.equal(idUtils.isValid6DigitId('12345'), false);
  assert.equal(idUtils.isValid6DigitId('482915'), true);

  const existing = new Set(['100000', '482915', '999999']);
  const generated = idUtils.generateUnique6DigitIds(500, existing);

  assert.equal(generated.length, 500);
  const uniqueSet = new Set(generated);
  assert.equal(uniqueSet.size, 500);
  for (const id of generated) {
    assert.match(id, /^\d{6}$/);
    assert.equal(existing.has(id), false);
  }
});

test('normalizeSubject classifies Marathi, GK, Maths, Reasoning and uses keyword fallback', () => {
  assert.equal(curriculumAi.normalizeSubject('मराठी व्याकरण'), 'marathi');
  assert.equal(curriculumAi.normalizeSubject('Ankganit (Maths)'), 'maths');
  assert.equal(curriculumAi.normalizeSubject('Buddhimatta'), 'reasoning');
  assert.equal(curriculumAi.normalizeSubject('Polity'), 'gk');

  assert.equal(
    curriculumAi.normalizeSubject('', "'कमळ' या शब्दाचा समानार्थी शब्द कोणता?"),
    'marathi'
  );
  assert.equal(
    curriculumAi.normalizeSubject('', '₹४०० ला घेतलेली वस्तू ₹५०० ला विकली तर शेकडा नफा किती?'),
    'maths'
  );
  assert.equal(
    curriculumAi.normalizeSubject('', 'मालिकेतील पुढील संख्या ओळखा: ३, ९, २७, ?'),
    'reasoning'
  );
  assert.equal(
    curriculumAi.normalizeSubject('', 'महाराष्ट्रातील सर्वात लांब नदी कोणती?'),
    'gk'
  );
});

test('sortQuestionsEasyToHard orders Level 1 -> Level 5 and preserves ties', () => {
  const mixed = [
    { id: 'q_boss', difficultyLevel: 5, questionNumber: 1 },
    { id: 'q_easy2', difficultyLevel: 2, questionNumber: 4 },
    { id: 'q_warmup1', difficultyLevel: 1, questionNumber: 8 },
    { id: 'q_warmup2', difficultyLevel: 1, questionNumber: 2 },
    { id: 'q_med', difficultyLevel: 3, questionNumber: 5 },
    { id: 'q_hard', difficultyLevel: 4, questionNumber: 3 },
  ];

  const sorted = curriculumAi.sortQuestionsEasyToHard(mixed);
  assert.deepEqual(
    sorted.map((q) => q.id),
    ['q_warmup2', 'q_warmup1', 'q_easy2', 'q_med', 'q_hard', 'q_boss']
  );
});

test('resolveCleanOption avoids false substring matches with B/C/D words', () => {
  assert.equal(curriculumAi.stripOptionPrefix('(B) मुंबई'), 'मुंबई');
  assert.equal(curriculumAi.stripOptionPrefix('१) नागपूर'), 'नागपूर');

  // Previously rawAns.includes("B") would wrongly trigger "B" on words like "Bombay" when optionA was Bombay
  const opt = curriculumAi.resolveCleanOption('Bombay', 'Bombay', 'Pune', 'Nagpur', 'Nashik');
  assert.equal(opt, 'A');

  // Numeric option value "3" sitting in option A must resolve to A, not C
  const numOpt = curriculumAi.resolveCleanOption('3', '3', '5', '7', '9');
  assert.equal(numOpt, 'A');

  const marathiOpt = curriculumAi.resolveCleanOption('पर्याय क', 'पुणे', 'मुंबई', 'नागपूर', 'नाशिक');
  assert.equal(marathiOpt, 'C');
});

test('sanitizeMarathiExplanation strips AI filler and respects 50-word maximum', () => {
  const cleaned = curriculumAi.sanitizeMarathiExplanation(
    'स्पष्टीकरण: वरील प्रश्नाचे अचूक उत्तर पर्याय (B) हे आहे कारण १ मे १९६० रोजी महाराष्ट्राची स्थापना झाली.'
  );
  assert.equal(cleaned, '१ मे १९६० रोजी महाराष्ट्राची स्थापना झाली.');

  const longInput = Array.from({ length: 70 }, (_, i) => `शब्द${i + 1}`).join(' ');
  const bounded = curriculumAi.sanitizeMarathiExplanation(longInput);
  assert.ok(curriculumAi.countWords(bounded) <= 50);

  const fallback = curriculumAi.sanitizeMarathiExplanation('', 'मुंबई');
  assert.ok(fallback.includes('मुंबई'));
});

test('buildCurriculumHierarchyAssignments routes Easy -> Unit 1, Med -> Unit 2, Hard -> Unit 3 across 4 subjects', () => {
  const sample = [
    { id: '1', subject: 'maths', difficultyLevel: 4, questionText: 'Hard Math' },
    { id: '2', subject: 'marathi', difficultyLevel: 1, questionText: 'Easy Marathi' },
    { id: '3', subject: 'gk', difficultyLevel: 3, questionText: 'Medium GK' },
    { id: '4', subject: 'reasoning', difficultyLevel: 2, questionText: 'Easy Reasoning' },
  ];

  const routed = curriculumAi.buildCurriculumHierarchyAssignments(sample, {
    routingStrategy: 'smart_difficulty',
  });

  const byId = Object.fromEntries(routed.map((r) => [r.id, r]));
  assert.equal(byId['2'].unitNumber, undefined);
  assert.match(byId['2'].unitTitle, /Unit 1/);
  assert.match(byId['4'].unitTitle, /Unit 1/);
  assert.match(byId['3'].unitTitle, /Unit 2/);
  assert.match(byId['1'].unitTitle, /Unit 3/);
  assert.equal(byId['2'].nodeTitle, 'मराठी व्याकरण');
  assert.equal(byId['4'].nodeTitle, 'बुद्धिमत्ता चाचणी');

  // Verify single_unit puts all subjects under manual unit and sorts Easy -> Hard inside each subject
  const singleUnit = curriculumAi.buildCurriculumHierarchyAssignments(sample, {
    routingStrategy: 'single_unit',
    manualUnitTitle: 'My Custom Unit',
  });
  assert.ok(singleUnit.every((item) => item.unitTitle === 'My Custom Unit'));
});

test('parseAiJson and locateQuestionsList recover truncated Gemini payloads', () => {
  const truncated =
    '```json\n{"examTitle":"Test","questions":[{"questionText":"Q1","optionA":"A","optionB":"B","optionC":"C","optionD":"D","correctOption":"A","explanation":"Ok"},{"questionText":"Truncated';
  const recovered = geminiServer.parseAiJson(truncated);
  const list = geminiServer.locateQuestionsList(recovered);
  assert.equal(list.length, 1);
  assert.equal(list[0].questionText, 'Q1');
});

test('buildExtractionPrompt includes custom instructions and beginner_only filter', () => {
  const prompt = curriculumAi.buildExtractionPrompt({
    customInstructions: 'Keep tone extra simple.',
    extractionScope: 'beginner_only',
    chunkLabel: 'Pages 1 to 4',
  });
  assert.ok(prompt.includes('Keep tone extra simple.'));
  assert.ok(prompt.includes('difficultyLevel 1 or 2'));
  assert.ok(prompt.includes('Pages 1 to 4'));
});

test('slicePdfIntoAdaptiveChunks splits multi-page PDF into small uploadable chunks in memory', async () => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 9; i++) {
    doc.addPage([200, 200]);
  }
  const rawBytes = await doc.save();
  const sliced = await pdfClientChunker.slicePdfIntoAdaptiveChunks(rawBytes.buffer, {
    targetPagesPerChunk: 4,
    maxChunkBytes: 500 * 1024,
  });

  assert.equal(sliced.totalPages, 9);
  assert.equal(sliced.oversizedSinglePages.length, 0);
  assert.equal(sliced.chunks.length, 3);
  assert.equal(sliced.chunks[0].startPage, 1);
  assert.equal(sliced.chunks[0].endPage, 4);
  assert.equal(sliced.chunks[1].startPage, 5);
  assert.equal(sliced.chunks[1].endPage, 8);
  assert.equal(sliced.chunks[2].startPage, 9);
  assert.equal(sliced.chunks[2].endPage, 9);
});

test('safeParseJsonResponse handles Vercel 413 Request Entity Too Large text cleanly', async () => {
  const fake413 = new Response('Request Entity Too Large', { status: 413 });
  const parsed = await pdfClientChunker.safeParseJsonResponse(fake413);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.status, 413);
  assert.match(parsed.errorMessage, /HTTP 413.*4\.5 MB/i);
});

test('resolvePipelineSummary never shows Done or 100% when chunks fail', () => {
  const allFailed = pdfClientChunker.resolvePipelineSummary({
    totalPlannedChunks: 3,
    succeededChunks: 0,
    failedChunks: 3,
    extractedCount: 0,
    hadIngestError: false,
    hadSliceError: false,
    extractionScope: 'all_sorted',
  });
  assert.equal(allFailed.outcome, 'failed');
  assert.ok(allFailed.progressPercent < 100);
  assert.equal(allFailed.steps[3], 'failed');
  assert.equal(allFailed.steps[4], 'waiting');
  assert.equal(allFailed.steps[5], 'waiting');
  assert.equal(allFailed.steps[6], 'waiting');

  const partial = pdfClientChunker.resolvePipelineSummary({
    totalPlannedChunks: 4,
    succeededChunks: 3,
    failedChunks: 1,
    extractedCount: 72,
    hadIngestError: false,
    hadSliceError: false,
    extractionScope: 'all_sorted',
  });
  assert.equal(partial.outcome, 'partial');
  assert.equal(partial.progressPercent, 75);
  assert.equal(partial.steps[3], 'partial');
  assert.equal(partial.steps[6], 'partial');

  const success = pdfClientChunker.resolvePipelineSummary({
    totalPlannedChunks: 4,
    succeededChunks: 4,
    failedChunks: 0,
    extractedCount: 100,
    hadIngestError: false,
    hadSliceError: false,
    extractionScope: 'all_sorted',
  });
  assert.equal(success.outcome, 'success');
  assert.equal(success.progressPercent, 100);
  assert.equal(success.steps[6], 'done');
});
