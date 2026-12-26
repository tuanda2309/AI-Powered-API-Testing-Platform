import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PlatformStore } from '../src/db/sqlite.ts';
import { createApp } from '../src/app.ts';

it('keeps AI settings in memory and preserves the environment file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-settings-'));
  const env = path.join(dir, '.env');
  const original = 'SQLITE_PATH=custom.db\nOTHER=keep\n';
  fs.writeFileSync(env, original);
  const store = new PlatformStore(path.join(dir, 'custom.db'));
  try {
    store.setAiSettings({ apiKeys: 'fake-a,fake-b' });
    assert.equal(store.getAiSettings().keyPoolSize, 2);
    store.setAiSettings({ clearKey: true });
    assert.deepEqual(store.getRawGeminiConfig().apiKeys, []);
    assert.equal(fs.readFileSync(env, 'utf8'), original);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const SAMPLE_SPEC = {
  openapi: '3.1.0',
  info: { title: 'Sample Store V1', version: '1.0.0' },
  paths: {
    '/api/v1/items': {
      get: {
        operationId: 'listItems',
        summary: 'List Items',
        responses: {
          '200': {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['items'],
                  properties: {
                    items: {
                      type: 'array',
                      items: { type: 'object', properties: { itemId: { type: 'string', format: 'uuid' } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

describe('ST-04: SQLite Store, Baseline Lock, Exporters & Express API', () => {
  let targetMock: http.Server;
  let targetUrl = '';
  let apiServer: http.Server;
  let apiUrl = '';
  let store: PlatformStore;

  before(async () => {
    targetMock = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ items: [{ itemId: '00000000-0000-4000-8000-000000000001' }] }));
    });
    await new Promise<void>((r) =>
      targetMock.listen(0, '127.0.0.1', () => {
        const addr = targetMock.address();
        if (addr && typeof addr === 'object') targetUrl = `http://127.0.0.1:${addr.port}`;
        r();
      }),
    );

    store = new PlatformStore(':memory:');
    const app = createApp(store);
    apiServer = http.createServer(app);
    await new Promise<void>((r) =>
      apiServer.listen(0, '127.0.0.1', () => {
        const addr = apiServer.address();
        if (addr && typeof addr === 'object') apiUrl = `http://127.0.0.1:${addr.port}`;
        r();
      }),
    );
  });

  after(async () => {
    await new Promise<void>((r) => apiServer.close(() => r()));
    await new Promise<void>((r) => targetMock.close(() => r()));
    store.close();
  });

  it('imports spec, generates tests, exports/imports JSON suite, runs live, locks V1 baseline, and exports HTML/CSV/MD reports', async () => {
    // 1. Import spec
    const impResp = await fetch(`${apiUrl}/api/specs/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawContent: JSON.stringify(SAMPLE_SPEC),
        baseUrlOverride: targetUrl,
        versionLabel: 'V1',
      }),
    });
    assert.equal(impResp.status, 200);
    const { spec, recipes } = (await impResp.json()) as { spec: { id: string }; recipes: unknown[] };
    assert.ok(spec.id);
    assert.equal(recipes.length, 1);

    // 1b. Updating spec baseUrl via PATCH must NOT cascade-delete prerequisite recipes
    const patchResp = await fetch(`${apiUrl}/api/specs/${spec.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: targetUrl }),
    });
    assert.equal(patchResp.status, 200);
    const rcpCheck = await fetch(`${apiUrl}/api/specs/${spec.id}/recipes`);
    const rcpData = (await rcpCheck.json()) as { recipes: unknown[] };
    assert.equal(rcpData.recipes.length, 1, 'PATCH spec must preserve prerequisite recipes (no ON DELETE CASCADE)');

    // 2. Generate tests
    const genResp = await fetch(`${apiUrl}/api/specs/${spec.id}/tests/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'SCHEMA_ONLY' }),
    });
    assert.equal(genResp.status, 200);
    const genData = (await genResp.json()) as { testCases: Array<{ id: string; stableId: string }> };
    assert.ok(genData.testCases.length >= 1);

    // 3. Export & re-import JSON suite (Git collaboration workflow)
    const expSuiteResp = await fetch(`${apiUrl}/api/specs/${spec.id}/tests/export`);
    assert.equal(expSuiteResp.status, 200);
    const suiteBundle = (await expSuiteResp.json()) as { testCases: unknown[] };
    assert.equal(suiteBundle.testCases.length, genData.testCases.length);

    const impSuiteResp = await fetch(`${apiUrl}/api/specs/${spec.id}/tests/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ testCases: suiteBundle.testCases }),
    });
    assert.equal(impSuiteResp.status, 200);

    // 4. Execute suite
    const runResp = await fetch(`${apiUrl}/api/specs/${spec.id}/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetBaseUrl: targetUrl }),
    });
    assert.equal(runResp.status, 200);
    const { run } = (await runResp.json()) as { run: { id: string; passed: number; coverage: { operationCoveragePct: number } } };
    assert.ok(run.passed >= 1);
    assert.equal(run.coverage.operationCoveragePct, 100);

    // 5. Lock V1 Baseline
    const blResp = await fetch(`${apiUrl}/api/baselines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        specId: spec.id,
        runId: run.id,
        name: 'QG2 Official V1 Baseline',
        notes: 'Locked for W5-W8 comparison',
      }),
    });
    assert.equal(blResp.status, 200);
    const { baseline } = (await blResp.json()) as { baseline: { id: string; name: string } };
    assert.equal(baseline.name, 'QG2 Official V1 Baseline');

    // 6. Export HTML, CSV (EN + VI with UTF-8 BOM), 3-Sheet Excel (.xlsx), Markdown reports
    for (const fmt of ['html', 'csv', 'xlsx', 'md', 'json']) {
      const r = await fetch(`${apiUrl}/api/runs/${run.id}/export/${fmt}?lang=vi`);
      assert.equal(r.status, 200, `Expected 200 for export/${fmt}, got ${r.status}`);
      const rawBuf = Buffer.from(await r.arrayBuffer());
      const text = rawBuf.toString('utf-8');
      assert.ok(rawBuf.length > 50, `Expected non-empty ${fmt} export`);
      if (fmt === 'html') assert.ok(text.includes('<!DOCTYPE html>'));
      if (fmt === 'csv') {
        assert.deepEqual([...rawBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'CSV wire bytes must start with UTF-8 BOM for Excel');
        assert.ok(text.includes('TỔNG QUAN BÁO CÁO'), 'Vietnamese CSV should contain localized executive summary');
      }
      if (fmt === 'xlsx') {
        assert.ok(
          (r.headers.get('content-type') || '').includes('spreadsheetml.sheet'),
          'Expected official Excel OOXML MIME type',
        );
        assert.deepEqual([...rawBuf.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04], 'XLSX must be a valid PKZIP archive');
        assert.ok(rawBuf.includes(Buffer.from('xl/worksheets/sheet3.xml')), 'XLSX must include Sheet 3');
      }
    }

    // 7. Saving AI model without an API key must be rejected (400), and unsupported paid models normalize to gemini-3.5-flash-lite
    const badSettings = await fetch(`${apiUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-4-neon' }),
    });
    assert.equal(badSettings.status, 400);

    const okSettings = await fetch(`${apiUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: 'test-dummy-key-1234', model: 'gemini-4-carbon' }),
    });
    assert.equal(okSettings.status, 200);
    const savedCfg = (await okSettings.json()) as { hasApiKey: boolean; model: string };
    assert.equal(savedCfg.hasApiKey, true);
    assert.equal(savedCfg.model, 'gemini-3.5-flash-lite', 'unsupported paid models normalize to primary free-tier gemini-3.5-flash-lite');

    // 8. preserveExistingAi keeps existing AI/HYBRID tests untouched when regenerating schema tests
    const importAiResp = await fetch(`${apiUrl}/api/specs/${spec.id}/tests/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        testCases: [
          {
            stableId: 'TC-listItems-POS-099',
            operationId: 'listItems',
            title: '[AI] Preserved semantic item check',
            description: 'Must survive schema refresh when preserveExistingAi=true',
            category: 'POSITIVE',
            request: { method: 'GET', path: '/api/v1/items' },
            assertions: [{ id: 'a1', type: 'STATUS_CODE', expected: 200, description: 'HTTP 200' }],
            source: 'HYBRID',
          },
        ],
      }),
    });
    assert.equal(importAiResp.status, 200);

    const keepGenResp = await fetch(`${apiUrl}/api/specs/${spec.id}/tests/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'SCHEMA_ONLY', preserveExistingAi: true }),
    });
    assert.equal(keepGenResp.status, 200);
    const keepGenData = (await keepGenResp.json()) as { testCases: Array<{ stableId: string; source: string }> };
    assert.ok(
      keepGenData.testCases.some((t) => t.stableId === 'TC-listItems-POS-099'),
      'preserveExistingAi=true must keep existing AI/HYBRID tests intact',
    );
  });
});
