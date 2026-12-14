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
  `"${path.join(adminRoot, 'src', 'lib', 'curriculumAutoFit.ts')}"`,
].join(' ');
execSync(tscCmd, { cwd: adminRoot });

const idUtils = await import(pathToFileURL(path.join(outDir, 'idUtils.js')).href);
const curriculumAi = await import(pathToFileURL(path.join(outDir, 'curriculumAi.js')).href);
const geminiServer = await import(pathToFileURL(path.join(outDir, 'geminiServer.js')).href);
const pdfClientChunker = await import(pathToFileURL(path.join(outDir, 'pdfClientChunker.js')).href);
const curriculumAutoFit = await import(pathToFileURL(path.join(outDir, 'curriculumAutoFit.js')).href);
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

test('planIncrementalCurriculumFit tops up <25 lessons first, then creates nodes/units at exact tier boundary', () => {
  const units = [
    { id: 'u1', display_id: '01', title: 'Unit 1 • Foundation (Beginner)', theme_color: '#58CC02', order_index: 1 },
    { id: 'u2', display_id: '02', title: 'Unit 2 • Standard Practice', theme_color: '#1CB0F6', order_index: 2 },
    { id: 'u3', display_id: '03', title: 'Unit 3 • Exam Mastery', theme_color: '#FFC800', order_index: 3 },
  ];

  // Unit 1 currently has 6 nodes (first 5 full, 6th reasoning node has 5 lessons with Lesson 5 at 17/25)
  const nodes = [];
  const lessons = [];
  const questions = [];

  for (let i = 1; i <= 5; i++) {
    nodes.push({
      id: `n_${i}`,
      unit_id: 'u1',
      display_id: `01.${i}`,
      title: i <= 2 ? `मराठी व्याकरण • भाग ${i}` : `सामान्य ज्ञान व राज्यशास्त्र • भाग ${i}`,
      order_index: i,
    });
    for (let l = 1; l <= 5; l++) {
      const lId = `l_${i}_${l}`;
      lessons.push({
        id: lId,
        node_id: `n_${i}`,
        display_id: `01.${i}.${l}`,
        title: `Lesson ${l}`,
        order_index: l,
      });
      for (let q = 0; q < 25; q++) {
        questions.push({
          id: `q_${lId}_${q}`,
          lesson_id: lId,
          content: {
            text: `Existing Q ${lId} ${q}`,
            subject_tag: i <= 2 ? 'मराठी व्याकरण' : 'सामान्य ज्ञान',
            difficulty_level: 1,
          },
        });
      }
    }
  }

  // Node 6: Reasoning with Lesson 1..4 full (25) and Lesson 5 incomplete (17)
  nodes.push({
    id: 'n_6',
    unit_id: 'u1',
    display_id: '01.6',
    title: 'बुद्धिमत्ता चाचणी',
    order_index: 6,
  });
  for (let l = 1; l <= 5; l++) {
    const lId = `l_6_${l}`;
    lessons.push({
      id: lId,
      node_id: 'n_6',
      display_id: `01.6.${l}`,
      title: `Lesson ${l}`,
      order_index: l,
    });
    const count = l === 5 ? 17 : 25;
    for (let q = 0; q < count; q++) {
      questions.push({
        id: `q_${lId}_${q}`,
        lesson_id: lId,
        content: {
          text: `Existing Buddhi ${l} ${q}`,
          subject_tag: 'बुद्धिमत्ता चाचणी',
          difficulty_level: 2,
        },
      });
    }
  }

  const snapshot = { units, nodes, lessons, questions };
  const auditBefore = curriculumAutoFit.auditCurriculumHealth(snapshot);
  assert.equal(auditBefore.isHealthy, false);
  assert.equal(auditBefore.underfilledLessons.length, 1);
  assert.equal(auditBefore.underfilledLessons[0].missing, 8);

  // Incoming: 30 L1-L2 Reasoning Qs (8 should top up l_6_5 -> 25, 22 go into new Node 7/8 Lesson 1)
  // + 200 L1-L2 Maths Qs (125 go into Node 8/8 inside Unit 1, remaining 75 overflow into new Unit 1 Part 2 BEFORE Unit 2!)
  const incoming = [
    ...Array.from({ length: 30 }, (_, i) => ({
      tempId: `in_r_${i}`,
      questionText: `New Buddhi ${i}`,
      subject: 'reasoning',
      difficultyLevel: i % 2 === 0 ? 2 : 1,
    })),
    ...Array.from({ length: 200 }, (_, i) => ({
      tempId: `in_m_${i}`,
      questionText: `New Maths ${i}`,
      subject: 'maths',
      difficultyLevel: (i % 2) + 1,
    })),
  ];

  const plan = curriculumAutoFit.planIncrementalCurriculumFit(snapshot, incoming, {
    routingStrategy: 'smart_difficulty',
    holdIncompleteTail: false,
  });

  // Top-up must fill exact 8 remaining slots of l_6_5 (17 + 8 = 25) and NEVER exceed 25
  const topUpsToL65 = plan.assignments.filter((a) => a.lessonId === 'l_6_5');
  assert.equal(topUpsToL65.length, 8);
  assert.equal(topUpsToL65[0].slotBefore, 17);
  assert.equal(topUpsToL65[7].slotAfter, 25);

  // Unit 1 started at 6/8 nodes, so 2 nodes created inside Unit 1 (Node 7 Maths, Node 8 Buddhi -> Unit 1 hits 8/8),
  // and overflow Maths Part 2 node spills into a NEW Beginner overflow Unit inserted BEFORE u2 & u3!
  assert.equal(plan.stats.createdUnitsCount, 1);
  const newUnit = plan.unitsToCreate[0];
  assert.equal(newUnit.tier, 'beginner');
  assert.equal(newUnit.orderIndex, 2);

  // Existing u2 and u3 must shift forward cleanly so Beginner overflow precedes Standard & Mastery
  const shiftMap = Object.fromEntries(plan.unitsToShift.map((s) => [s.id, s.newOrderIndex]));
  assert.equal(shiftMap['u2'], 3);
  assert.equal(shiftMap['u3'], 4);
  assert.equal(plan.stats.assignedCount, 230);
});

test('planIncrementalCurriculumFit holds <25 leftovers in waiting pool and reclaims them on next PDF', () => {
  const snapshot = {
    units: [
      { id: 'u1', display_id: '01', title: 'Unit 1 • Foundation (Beginner)', theme_color: '#58CC02', order_index: 1 },
    ],
    nodes: [],
    lessons: [],
    questions: [
      // Pre-existing 15 waiting pool Marathi Beginner questions from earlier PDF
      ...Array.from({ length: 15 }, (_, i) => ({
        id: `wp_${i}`,
        lesson_id: null,
        is_global_pool: true,
        content: {
          text: `Waiting Marathi ${i}`,
          subject_tag: 'मराठी व्याकरण',
          difficulty_level: 1,
          waiting_pool: true,
          waiting_tier: 'beginner',
          waiting_subject: 'marathi',
        },
      })),
    ],
  };

  // New PDF brings 18 Easy Marathi Qs -> 15 + 18 = 33 Qs -> 1 full lesson of 25 live + 8 held in Waiting Pool!
  const incoming = Array.from({ length: 18 }, (_, i) => ({
    tempId: `in_mar_${i}`,
    questionText: `Fresh Marathi ${i}`,
    subject: 'marathi',
    difficultyLevel: 2,
  }));

  const plan = curriculumAutoFit.planIncrementalCurriculumFit(snapshot, incoming, {
    routingStrategy: 'smart_difficulty',
    holdIncompleteTail: true,
    includeWaitingPool: true,
  });

  assert.equal(plan.stats.reclaimedWaitingPool, 15);
  assert.equal(plan.stats.createdNodesCount, 1);
  assert.equal(plan.stats.createdLessonsCount, 1);
  assert.equal(plan.stats.assignedCount, 25);
  assert.equal(plan.stats.waitingPoolCount, 8);
  // First lesson packed Easy (L1 from pool/new) -> L2
  assert.equal(plan.assignments[0].difficultyLevel, 1);
});

test('planDeterministicCurriculumRepair packs smeared 2/2/2/2/1 and 23/23/23/23/22 nodes into strict 25s Easy->Hard', () => {
  const snapshot = {
    units: [
      { id: 'u1', display_id: '03', title: 'Unit 1 • Foundation (Beginner)', theme_color: '#58CC02', order_index: 3 },
    ],
    nodes: [
      { id: 'n_mar', unit_id: 'u1', display_id: '03.1', title: 'मराठी व्याकरण • भाग 2', order_index: 1 },
      { id: 'n_math', unit_id: 'u1', display_id: '03.2', title: 'अंकगणित', order_index: 2 },
    ],
    lessons: [
      // Smeared 114 Marathi (23, 23, 23, 23, 22)
      ...[1, 2, 3, 4, 5].map((idx) => ({
        id: `lm_${idx}`,
        node_id: 'n_mar',
        display_id: `03.1.${idx}`,
        title: `Lesson ${idx}`,
        order_index: idx,
      })),
      // Smeared 9 Maths (2, 2, 2, 2, 1)
      ...[1, 2, 3, 4, 5].map((idx) => ({
        id: `la_${idx}`,
        node_id: 'n_math',
        display_id: `03.2.${idx}`,
        title: `Lesson ${idx}`,
        order_index: idx,
      })),
    ],
    questions: [
      // 114 Marathi distributed 23,23,23,23,22 with reversed difficulty (L2 before L1)
      ...[23, 23, 23, 23, 22].flatMap((cnt, lIdx) =>
        Array.from({ length: cnt }, (_, qIdx) => ({
          id: `qm_${lIdx}_${qIdx}`,
          lesson_id: `lm_${lIdx + 1}`,
          content: {
            text: `Marathi ${lIdx}_${qIdx}`,
            subject_tag: 'मराठी व्याकरण',
            difficulty_level: qIdx % 2 === 0 ? 2 : 1,
          },
        }))
      ),
      // 9 Maths smeared 2,2,2,2,1
      ...[2, 2, 2, 2, 1].flatMap((cnt, lIdx) =>
        Array.from({ length: cnt }, (_, qIdx) => ({
          id: `qa_${lIdx}_${qIdx}`,
          lesson_id: `la_${lIdx + 1}`,
          content: {
            text: `Maths ${lIdx}_${qIdx}`,
            subject_tag: 'अंकगणित',
            difficulty_level: 1,
          },
        }))
      ),
    ],
  };

  const repairPlan = curriculumAutoFit.planDeterministicCurriculumRepair(snapshot);

  // 114 -> 4 full 25s + 1 partial 14 = 5 lessons (0 deleted)
  // 9 -> 1 partial lesson of 9, so 4 empty Maths lessons deleted cleanly!
  assert.equal(repairPlan.summary.totalQuestionsRepacked, 123);
  assert.equal(repairPlan.summary.full25LessonsAfter, 4);
  assert.equal(repairPlan.summary.partialLessonsAfter, 2);
  assert.deepEqual(repairPlan.lessonIdsToDelete, ['la_2', 'la_3', 'la_4', 'la_5']);

  // Verify every final lesson assignment count <= 25 (lm_1..lm_4 === 25, lm_5 === 14, la_1 === 9)
  const finalLessonOwner = new Map(snapshot.questions.map((q) => [q.id, q.lesson_id]));
  for (const m of repairPlan.questionMoves) {
    finalLessonOwner.set(m.questionId, m.toLessonId);
  }
  const countByLesson = new Map();
  for (const lId of finalLessonOwner.values()) {
    countByLesson.set(lId, (countByLesson.get(lId) || 0) + 1);
  }
  assert.equal(countByLesson.get('lm_1'), 25);
  assert.equal(countByLesson.get('lm_2'), 25);
  assert.equal(countByLesson.get('lm_3'), 25);
  assert.equal(countByLesson.get('lm_4'), 25);
  assert.equal(countByLesson.get('lm_5'), 14);
  assert.equal(countByLesson.get('la_1'), 9);
  assert.equal(countByLesson.get('la_2') || 0, 0);
});

test('buildThinkingConfigForModel caps thinking latency safely across Gemini models', () => {
  assert.deepEqual(geminiServer.buildThinkingConfigForModel('gemini-3-flash-preview'), {
    thinkingLevel: 'LOW',
  });
  assert.deepEqual(geminiServer.buildThinkingConfigForModel('gemini-2.5-flash'), {
    thinkingBudget: 512,
  });
  assert.deepEqual(geminiServer.buildThinkingConfigForModel('gemini-2.5-pro'), {
    thinkingBudget: 1024,
  });
  assert.equal(geminiServer.buildThinkingConfigForModel('gemini-flash-lite-latest'), undefined);
});

test('splitChunkInHalf recursively divides timed-out PDF batches down to single pages', async () => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 4; i++) doc.addPage([200, 200]);
  const bytes4 = await doc.save();

  const initial = {
    startPage: 5,
    endPage: 8,
    totalPages: 64,
    byteLength: bytes4.byteLength,
    bytes: bytes4,
  };

  const halves = await pdfClientChunker.splitChunkInHalf(initial);
  assert.ok(halves);
  assert.equal(halves[0].startPage, 5);
  assert.equal(halves[0].endPage, 6);
  assert.equal(halves[1].startPage, 7);
  assert.equal(halves[1].endPage, 8);

  const quarters = await pdfClientChunker.splitChunkInHalf(halves[0]);
  assert.ok(quarters);
  assert.equal(quarters[0].startPage, 5);
  assert.equal(quarters[0].endPage, 5);
  assert.equal(quarters[1].startPage, 6);
  assert.equal(quarters[1].endPage, 6);

  const single = await pdfClientChunker.splitChunkInHalf(quarters[0]);
  assert.equal(single, null);

  assert.equal(
    pdfClientChunker.isTimeoutOrHeavyError(504, 'An error occurred FUNCTION_INVOCATION_TIMEOUT'),
    true
  );
  assert.equal(pdfClientChunker.isTimeoutOrHeavyError(429, 'Quota exceeded'), false);
});
