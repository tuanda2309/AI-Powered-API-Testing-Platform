import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compileSpecPlaywrightFiles } from './playwrightCompiler.ts';
import { computeCoverageMetrics, normalizeTargetBaseUrl } from './testRunner.ts';
import type {
  PrerequisiteRecipe,
  SpecRecord,
  TestCase,
  TestResultRecord,
  TestRunRecord,
} from '../../../shared/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

function sanitizeSlug(val: string): string {
  return val.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'spec';
}

function runPlaywrightCli(params: {
  configPath: string;
  testDir: string;
  baseUrl: string;
  runId: string;
  evidenceFile: string;
  htmlReportDir: string;
}): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const cliPath = path.resolve(REPO_ROOT, 'node_modules/@playwright/test/cli.js');
  if (!fs.existsSync(cliPath)) {
    throw new Error(`Playwright CLI not found at ${cliPath}. Run "npm install" at repo root.`);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [cliPath, 'test', '--config', params.configPath],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          PLAYWRIGHT_TEST_DIR: params.testDir,
          PLAYWRIGHT_TEST_OUTPUT_DIR: path.join(params.testDir, 'test-results'),
          PLAYWRIGHT_BASE_URL: params.baseUrl,
          PLAYWRIGHT_RUN_ID: params.runId,
          PLAYWRIGHT_EVIDENCE_FILE: params.evidenceFile,
          PLAYWRIGHT_HTML_OUTPUT_DIR: params.htmlReportDir,
          FORCE_COLOR: '0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      resolve({ exitCode: code ?? 1, stdout, stderr });
    });
  });
}

export async function executeTestSuiteWithPlaywright(
  spec: SpecRecord,
  testCases: TestCase[],
  recipes: PrerequisiteRecipe[],
  options: { targetBaseUrl?: string; runId?: string; persistCompiled?: boolean } = {},
): Promise<{ run: TestRunRecord; results: TestResultRecord[]; htmlReportDir?: string }> {
  const targetBaseUrl = normalizeTargetBaseUrl(options.targetBaseUrl?.trim() || spec.baseUrl);
  const runId = options.runId || `run_${crypto.randomUUID().slice(0, 10)}`;
  const startedAt = new Date().toISOString();
  const enabledTests = testCases.filter((tc) => tc.enabled !== false);

  // Always keep compiled Playwright .spec.ts files synced under playwright-suite/specs/<specId>
  const persistentSpecDir = path.resolve(
    REPO_ROOT,
    'playwright-suite/specs',
    sanitizeSlug(spec.id),
  );
  if (options.persistCompiled !== false) {
    compileSpecPlaywrightFiles(spec, enabledTests, recipes, persistentSpecDir, '../../helpers/apiRuntime');
  }

  if (enabledTests.length === 0) {
    const finishedAt = new Date().toISOString();
    const coverage = computeCoverageMetrics(spec, []);
    return {
      run: {
        id: runId,
        specId: spec.id,
        targetBaseUrl,
        total: 0,
        passed: 0,
        failed: 0,
        setupErrors: 0,
        intentionalIncompatibilities: 0,
        coverage,
        executionEngine: 'PLAYWRIGHT',
        playwrightReportAvailable: false,
        startedAt,
        finishedAt,
      },
      results: [],
    };
  }

  // Isolated run directory so subset runs and concurrent executions never collide
  const tmpRunDir = path.resolve(REPO_ROOT, 'playwright-suite/.tmp-runs', runId);
  const evidenceFile = path.join(tmpRunDir, 'evidence.jsonl');
  const htmlReportDir = path.resolve(REPO_ROOT, 'data/playwright-reports', runId);
  const configPath = path.resolve(REPO_ROOT, 'playwright-suite/playwright.config.ts');

  fs.mkdirSync(tmpRunDir, { recursive: true });
  fs.mkdirSync(htmlReportDir, { recursive: true });
  fs.writeFileSync(evidenceFile, '', 'utf-8');

  compileSpecPlaywrightFiles(spec, enabledTests, recipes, tmpRunDir, '../../helpers/apiRuntime');

  let results: TestResultRecord[] = [];
  const orderIndex = new Map(enabledTests.map((t, idx) => [t.id, idx]));
  try {
    const cliResult = await runPlaywrightCli({
      configPath,
      testDir: tmpRunDir,
      baseUrl: targetBaseUrl,
      runId,
      evidenceFile,
      htmlReportDir,
    });

    if (fs.existsSync(evidenceFile)) {
      const lines = fs
        .readFileSync(evidenceFile, 'utf-8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const parsed: TestResultRecord[] = [];
      for (const line of lines) {
        try {
          parsed.push(JSON.parse(line) as TestResultRecord);
        } catch {
          // ignore partial line
        }
      }

      // Preserve exact order of enabledTests
      parsed.sort(
        (a, b) => (orderIndex.get(a.testCaseId) ?? 99999) - (orderIndex.get(b.testCaseId) ?? 99999),
      );
      const latestByTest = new Map(parsed.map((result) => [result.testCaseId, result]));
      results = [...latestByTest.values()];
    }

    if (results.length !== enabledTests.length || results.some(result => !orderIndex.has(result.testCaseId))) {
      throw new Error(
        `Playwright returned ${results.length}/${enabledTests.length} expected results (exit ${cliResult.exitCode}). ${cliResult.stderr || cliResult.stdout}`.slice(
          0,
          600,
        ),
      );
    }
  } finally {
    fs.rmSync(tmpRunDir, { recursive: true, force: true });
  }

  const finishedAt = new Date().toISOString();
  const coverage = computeCoverageMetrics(spec, results);
  const reportExists = fs.existsSync(path.join(htmlReportDir, 'index.html'));

  const run: TestRunRecord = {
    id: runId,
    specId: spec.id,
    targetBaseUrl,
    total: results.length,
    passed: results.filter((r) => r.verdict === 'PASS').length,
    failed: results.filter((r) => r.verdict === 'FAIL').length,
    setupErrors: results.filter((r) => r.verdict === 'SETUP_ERROR').length,
    intentionalIncompatibilities: results.filter((r) => r.verdict === 'INTENTIONAL_INCOMPATIBILITY').length,
    coverage,
    executionEngine: 'PLAYWRIGHT',
    playwrightReportAvailable: reportExists,
    startedAt,
    finishedAt,
  };

  return { run, results, htmlReportDir: reportExists ? htmlReportDir : undefined };
}
