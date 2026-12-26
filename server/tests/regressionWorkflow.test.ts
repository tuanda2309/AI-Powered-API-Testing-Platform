import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';
import type { Express } from 'express';
import { createApp } from '../src/app.ts';
import { PlatformStore } from '../src/db/sqlite.ts';
import type { ImpactForecast, MaintenanceAnalysisReport, RegressionComparison, TestCase } from '../../shared/types.ts';

async function listen(app: Express) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return {
    url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

const json = (schema: object) => ({ 'application/json': { schema } });
const object = (properties: Record<string, unknown>) => ({
  type: 'object', required: Object.keys(properties), properties,
});
const text = { type: 'string', minLength: 1 };

function mockApi(updated: boolean) {
  const app = express();
  app.use(express.json());
  const shipments = object({ address: object(updated ? { city: text, postalCode: text } : { city: text }) });
  const boxes = object({ items: { type: 'array', minItems: 1,
    items: object({ quantity: { type: 'integer', minimum: 1, maximum: updated ? 5 : 10 } }) } });
  const accounts = object(updated ? { name: text, phone: text } : { name: text });
  const account = object({ accountId: { type: 'integer' } });
  const profile = object(updated ? { label: text } : { name: text });
  const marker = object({ ok: { const: true } });
  const response = (schema: object) => ({ description: 'Success', content: json(schema) });
  const write = (operationId: string, schema: object, output: object) => ({
    operationId,
    requestBody: { required: true, content: json(schema) },
    responses: { 201: response(output), 422: { description: 'Invalid payload' } },
  });

  app.get('/openapi.json', (req, res) => res.json({
    openapi: '3.1.0', info: { title: 'Commerce contract', version: updated ? '2.3.0' : '2.2.0' },
    servers: [{ url: req.protocol + '://' + req.get('host') }],
    paths: {
      '/shipments': { post: write('createShipment', shipments, marker) },
      '/boxes': { post: write('createBox', boxes, marker) },
      '/accounts': { post: write('createAccount', accounts, account) },
      '/accounts/{accountId}': { get: {
        operationId: 'getAccount',
        parameters: [{ name: 'accountId', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { 200: response(account) },
      } },
      '/profile': { get: { operationId: 'getProfile',
        responses: updated ? { 202: response(profile) } : { 200: response(profile) } } },
      '/health': { get: { operationId: 'health', responses: { 200: response(marker) } } },
      '/unstable': { get: { operationId: 'unstable', responses: { 200: response(marker) } } },
      ...(updated && { '/ping': { get: { operationId: 'ping', responses: { 200: response(marker) } } } }),
    },
  }));
  app.post('/shipments', (req, res) => {
    if (!req.body.address?.city || (updated && !req.body.address.postalCode)) {
      res.status(422).json({ error: 'Address incomplete' });
      return;
    }
    res.status(201).json({ ok: true });
  });
  app.post('/boxes', (req, res) => {
    if (!req.body.items?.length || req.body.items.some(({ quantity }: { quantity: number }) =>
      !Number.isInteger(quantity) || quantity < 1 || quantity > (updated ? 5 : 10))) {
      res.status(422).json({ error: 'Quantity exceeds the supported bounds' });
      return;
    }
    res.status(201).json({ ok: true });
  });
  app.post('/accounts', (req, res) => {
    if (!req.body.name || (updated && !req.body.phone)) {
      res.status(422).json({ error: 'Contact details incomplete' });
      return;
    }
    res.status(201).json({ accountId: 42 });
  });
  app.get('/accounts/:accountId', (_req, res) => res.json({ accountId: 42 }));
  app.get('/profile', (_req, res) => res.status(updated ? 202 : 200).json(updated ? { label: 'Test' } : { name: 'Test' }));
  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.get('/unstable', (_req, res) => res.status(updated ? 500 : 200).json({ ok: !updated }));
  if (updated) app.get('/ping', (_req, res) => res.json({ ok: true }));
  return app;
}

test('Locks a snapshot, verifies five contract changes and compares actual Playwright evidence', async () => {
  const store = new PlatformStore(':memory:');
  const base = await listen(mockApi(false));
  const target = await listen(mockApi(true));
  const platform = await listen(createApp(store));

  async function jsonApi<T>(path: string, body?: object, expected = 200, method = 'POST'): Promise<T> {
    const result = await fetch(platform.url + '/api' + path, body === undefined ? undefined : {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(result.status, expected, result.ok ? path : path + ' ' + await result.clone().text());
    return result.json() as Promise<T>;
  }

  try {
    const reference = (await jsonApi<{ spec: { id: string; versionLabel: string } }>(
      '/specs/import', { url: base.url + '/openapi.json' })).spec;
    const updated = (await jsonApi<{ spec: { id: string; versionLabel: string } }>(
      '/specs/import', { url: target.url + '/openapi.json' })).spec;
    assert.equal(reference.versionLabel, '2.2.0');
    assert.equal(updated.versionLabel, '2.3.0');

    const source = '/specs/' + reference.id;
    const cases = [
      { stableId: 'shipment-required', operationId: 'createShipment', method: 'POST', path: '/shipments',
        body: { address: { city: 'HCM' } }, status: 201 },
      { stableId: 'box-upper', operationId: 'createBox', method: 'POST', path: '/boxes',
        body: { items: [{ quantity: 10 }] }, status: 201 },
      { stableId: 'box-within', operationId: 'createBox', method: 'POST', path: '/boxes',
        body: { items: [{ quantity: 1 }] }, status: 201 },
      { stableId: 'account-dependency', operationId: 'getAccount', method: 'GET', path: '/accounts/{{accountId}}',
        status: 200, setupSteps: [{ id: 'provision-account', label: 'Create account',
          operationId: 'createAccount', method: 'POST', path: '/accounts', body: { name: 'Test' },
          expectedStatus: 201, extractions: [{ variableName: 'accountId', jsonPath: '$.accountId' }] }] },
      { stableId: 'profile-status', operationId: 'getProfile', method: 'GET', path: '/profile', status: 200 },
      { stableId: 'health-stable', operationId: 'health', method: 'GET', path: '/health', status: 200 },
      { stableId: 'backend-regression', operationId: 'unstable', method: 'GET', path: '/unstable', status: 200 },
    ];
    const tests = [];
    for (const item of cases) {
      const { testCase } = await jsonApi<{ testCase: TestCase }>(source + '/tests', {
        stableId: item.stableId, operationId: item.operationId, title: item.stableId,
        setupSteps: item.setupSteps, request: { method: item.method, path: item.path, body: item.body },
        assertions: [{ id: 'status', type: 'STATUS_CODE', description: 'Expected HTTP status', expected: item.status }],
      });
      tests.push(testCase);
    }

    const { run } = await jsonApi<{ run: { id: string; passed: number } }>(source + '/runs', {
      targetBaseUrl: base.url, engine: 'PLAYWRIGHT',
    });
    assert.equal(run.passed, tests.length);
    const { baseline } = await jsonApi<{ baseline: { id: string } }>('/baselines', {
      specId: reference.id, runId: run.id, name: 'Reference evidence',
    });
    const options = { baselineId: baseline.id, targetSpecId: updated.id };
    const analysis = await jsonApi<MaintenanceAnalysisReport>('/maintain/forecast-analysis', options);
    assert.ok(analysis.changeImpacts.some((item) => item.field === 'address.postalCode' && item.direct.includes('shipment-required')));
    assert.ok(analysis.changeImpacts.some((item) => item.field === 'items[].quantity' && item.direct.includes('box-upper')));
    assert.ok(analysis.changeImpacts.some((item) => item.field === '200' && item.direct.includes('profile-status')));
    assert.ok(analysis.changeImpacts.some((item) => item.field === 'phone' && item.setup.includes('account-dependency')));
    assert.ok(analysis.diff.addedOperations.some((item) => item.operationId === 'ping'));

    const forecastPath = '/maintain/forecasts';
    await jsonApi(forecastPath, { ...options, selectedTestIds: [] }, 400);
    await jsonApi(forecastPath, { ...options, selectedTestIds: ['missing'] }, 400);
    const { forecast } = await jsonApi<{ forecast: ImpactForecast }>(forecastPath, {
      ...options,
      selectedTestIds: tests.filter((item) => ['shipment-required', 'account-dependency', 'profile-status'].includes(item.stableId))
        .map((item) => item.id),
    }, 201);
    assert.equal(forecast.baselineInputsRecorded, true);
    const path = forecastPath + '/' + forecast.id;
    assert.equal(forecast.probeTestCount, 7);

    const shipment = tests.find((item) => item.stableId === 'shipment-required')!;
    store.upsertTestCase({ ...shipment, enabled: false });
    await jsonApi(path + '/preview', {}, 409);
    const { comparison } = await jsonApi<{ comparison: RegressionComparison }>(path + '/probe', { targetBaseUrl: target.url });
    const rows = new Map(comparison.rows.map((row) => [row.stableId, row]));
    for (const id of ['shipment-required', 'box-upper', 'account-dependency', 'profile-status']) {
      assert.equal(rows.get(id)?.outcome, 'INTENTIONAL_BREAKING', id);
    }
    assert.equal(rows.get('account-dependency')?.probeVerdict, 'SETUP_ERROR');
    assert.equal(rows.get('box-upper')?.selected, false);
    assert.equal(rows.get('backend-regression')?.outcome, 'TRUE_REGRESSION');
    assert.equal(rows.get('box-within')?.observedImpact, false);
    assert.equal(rows.get('health-stable')?.outcome, 'UNCHANGED_PASS');
    assert.equal(comparison.accuracy.truePositives, 4);
    assert.equal(comparison.accuracy.falsePositives, 1);
    assert.equal(comparison.accuracy.precision, 0.8);
    assert.equal(comparison.accuracy.recall, 1);

    const { preview } = await jsonApi<{ preview: { id: string; plan: { testCases: TestCase[] } } }>(path + '/preview', {});
    assert.equal(store.listTestCases(updated.id).length, 0);
    assert.ok(preview.plan.testCases.some((item) => item.stableId === 'shipment-required' &&
      Boolean((item.request.body as { address?: { postalCode?: string } })?.address?.postalCode)));
    await jsonApi(path + '/run', {}, 409);
    await jsonApi(path + '/apply', { previewId: preview.id });
    await jsonApi(path + '/apply', { previewId: preview.id });
    assert.equal(store.listTestCases(updated.id).length, preview.plan.testCases.length);
    assert.deepEqual(store.getTestCase(shipment.id)?.request, shipment.request);

    const { comparison: final } = await jsonApi<{ comparison: RegressionComparison }>(path + '/run', {});
    assert.ok(final.adaptedRunId);
    assert.ok(final.rows.some((row) => row.stableId === shipment.stableId && row.outcome === 'HEALED_PASS'));
    assert.ok(final.rows.some((row) => row.stableId === 'account-dependency' && row.outcome === 'HEALED_PASS'));
    assert.ok(final.rows.some((row) => row.stableId === 'profile-status' && row.outcome === 'HEALED_PASS'));
    assert.ok(final.rows.some((row) => row.outcome === 'NEW_ENDPOINT_PASS'));
    assert.deepEqual(final.accuracy, comparison.accuracy);
    const restored = await jsonApi<{ comparison: RegressionComparison; applied: boolean }>(path);
    assert.equal(restored.comparison.adaptedRunId, final.adaptedRunId);
    assert.equal(restored.applied, true);
    for (const format of ['json', 'md', 'html']) {
      const report = await fetch(platform.url + '/api' + path + '/report?format=' + format);
      assert.equal(report.status, 200);
      assert.match(await report.text(), /shipment-required/);
    }
    for (const id of [comparison.probeRunId, final.adaptedRunId]) {
      const report = await fetch(platform.url + '/api/runs/' + id + '/playwright-report/index.html');
      assert.equal(report.status, 200);
      await report.arrayBuffer();
    }
  } finally {
    await Promise.all([platform.close(), target.close(), base.close()]);
    store.close();
  }
});
