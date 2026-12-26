import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { inflateRawSync } from 'node:zlib';
import express from 'express';
import { PlatformStore } from '../src/db/sqlite.ts';
import { createApp } from '../src/app.ts';
import {
  computeOperationSchemaHash,
  generateHybridTestSuite,
  synthesizePrerequisiteRecipes,
  runZeroCostAiStructuredJson,
} from '../src/services/testGenerator.ts';
import { parseOpenApiSpec } from '../src/services/openapiParser.ts';
import { executeTestSuiteWithPlaywright } from '../src/services/playwrightRunner.ts';
import { executeTestSuite } from '../src/services/testRunner.ts';
import { validateTestCaseContract } from '../src/services/contractValidator.ts';
import type { SpecRecord, TestCase } from '../../shared/types.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readWorkbookEntry(zip: Buffer, filename: string): string {
  for (let offset = 0; zip.readUInt32LE(offset) === 0x04034b50;) {
    const compressedSize = zip.readUInt32LE(offset + 18);
    const nameSize = zip.readUInt16LE(offset + 26);
    const extraSize = zip.readUInt16LE(offset + 28);
    const nameOffset = offset + 30;
    const payloadOffset = nameOffset + nameSize + extraSize;
    const nextOffset = payloadOffset + compressedSize;
    if (zip.toString('utf8', nameOffset, nameOffset + nameSize) === filename) {
      return inflateRawSync(zip.subarray(payloadOffset, nextOffset)).toString('utf8');
    }
    offset = nextOffset;
  }
  throw new Error('Workbook entry not found: ' + filename);
}

function buildMockOpenApiSpec(version: 'v1' | 'v2', baseUrl: string): Record<string, unknown> {
  const isV2 = version === 'v2';
  const customerProps: Record<string, unknown> = {
    name: { type: 'string', minLength: 2, maxLength: 80 },
    email: { type: 'string', format: 'email' },
    ...(isV2 ? { phone: { type: 'string', minLength: 9, maxLength: 15 } } : {}),
  };
  const customerReq = isV2 ? ['name', 'email', 'phone'] : ['name', 'email'];

  const orderProps: Record<string, unknown> = {
    cartId: { type: 'string', format: 'uuid' },
    shippingAddress: { type: 'string', minLength: 5, maxLength: 150 },
    ...(isV2 ? { paymentMethod: { type: 'string', enum: ['CARD', 'COD', 'WALLET'] } } : {}),
  };
  const orderReq = isV2 ? ['cartId', 'shippingAddress', 'paymentMethod'] : ['cartId', 'shippingAddress'];

  const paths: Record<string, unknown> = {
    '/products': {
      get: {
        operationId: 'listProducts',
        summary: 'List Products',
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['items'],
                  properties: {
                    items: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['productId', 'name', 'price'],
                        properties: {
                          productId: { type: 'string', format: 'uuid' },
                          name: { type: 'string' },
                          price: { type: 'integer' },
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
    },
    '/customers': {
      post: {
        operationId: 'createCustomer',
        summary: 'Create Customer',
        description: 'Creates a customer with unique email.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: customerReq,
                properties: customerProps,
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['customerId', 'name', 'email'],
                  properties: {
                    customerId: { type: 'string', format: 'uuid' },
                    name: { type: 'string' },
                    email: { type: 'string', format: 'email' },
                  },
                },
              },
            },
          },
          '409': { description: 'Duplicate unique email conflict' },
          '422': { description: 'Validation error' },
        },
      },
    },
    '/carts': {
      post: {
        operationId: 'createCart',
        summary: 'Create Cart',
        description: 'Creates an empty OPEN cart for customerId.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['customerId'],
                properties: { customerId: { type: 'string', format: 'uuid' } },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['cartId', 'customerId', 'status', 'items'],
                  properties: {
                    cartId: { type: 'string', format: 'uuid' },
                    customerId: { type: 'string', format: 'uuid' },
                    status: { type: 'string', enum: ['OPEN', 'CHECKED_OUT'] },
                    items: { type: 'array', items: { type: 'object' } },
                  },
                },
              },
            },
          },
          '404': { description: 'Customer not found' },
          '422': { description: 'Validation error' },
        },
      },
    },
    '/carts/{cartId}/items/{productId}': {
      put: {
        operationId: 'setCartItem',
        summary: 'Set Cart Item Quantity',
        description: 'Sets item quantity in an OPEN cart.',
        parameters: [
          { name: 'cartId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'productId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['quantity'],
                properties: { quantity: { type: 'integer', minimum: 1, maximum: 20 } },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Updated',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['cartId', 'status', 'items'],
                  properties: {
                    cartId: { type: 'string', format: 'uuid' },
                    status: { type: 'string', enum: ['OPEN', 'CHECKED_OUT'] },
                    items: { type: 'array', items: { type: 'object' } },
                  },
                },
              },
            },
          },
          '404': { description: 'Not found' },
          '409': { description: 'Cart conflict' },
          '422': { description: 'Validation error' },
        },
      },
    },
    '/orders': {
      post: {
        operationId: 'createOrder',
        summary: 'Create Order from Non-Empty Cart',
        description: 'Places an order from an OPEN nonempty cart.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: orderReq,
                properties: orderProps,
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Placed',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['orderId', 'cartId', 'status', 'totalAmount'],
                  properties: {
                    orderId: { type: 'string', format: 'uuid' },
                    cartId: { type: 'string', format: 'uuid' },
                    status: { type: 'string', enum: ['PLACED', 'CANCELLED'] },
                    totalAmount: { type: 'integer', exclusiveMinimum: 0 },
                  },
                },
              },
            },
          },
          '404': { description: 'Cart not found' },
          '409': { description: 'Cart empty conflict' },
          '422': { description: 'Validation error' },
        },
      },
    },
    '/orders/{orderId}/cancel': {
      post: {
        operationId: 'cancelOrder',
        summary: 'Cancel Placed Order',
        description: 'Cancels a PLACED order. Cannot cancel twice.',
        parameters: [
          { name: 'orderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Cancelled',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['orderId', 'status'],
                  properties: {
                    orderId: { type: 'string', format: 'uuid' },
                    status: { type: 'string', enum: ['PLACED', 'CANCELLED'] },
                  },
                },
              },
            },
          },
          '404': { description: 'Order not found' },
          '409': { description: 'Already cancelled' },
          '422': { description: 'Validation error' },
        },
      },
    },
  };

  if (isV2) {
    paths['/coupons'] = {
      post: {
        operationId: 'createCoupon',
        summary: 'Create Coupon (V2)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['code', 'discountPct'],
                properties: {
                  code: { type: 'string', minLength: 3, maxLength: 32 },
                  discountPct: { type: 'integer', minimum: 1, maximum: 50 },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['code', 'discountPct', 'active'],
                  properties: {
                    code: { type: 'string' },
                    discountPct: { type: 'integer' },
                    active: { type: 'boolean', const: true },
                  },
                },
              },
            },
          },
          '422': { description: 'Validation error' },
        },
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: { title: `Ephemeral Commerce Mock ${version.toUpperCase()}`, version: isV2 ? '2.0.0' : '1.0.0' },
    servers: [{ url: `${baseUrl}/${version}` }],
    paths,
  };
}

function startEphemeralMockTarget(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const mockApp = express();
  mockApp.use(express.json());
  const seededProductId = '22222222-2222-4222-8222-222222222201';
  const customers = new Map<string, { customerId: string; email: string }>();
  const emails = new Set<string>();
  const carts = new Map<string, { cartId: string; customerId: string; status: 'OPEN' | 'CHECKED_OUT'; items: Array<{ productId: string; quantity: number }> }>();
  const orders = new Map<string, { orderId: string; cartId: string; status: 'PLACED' | 'CANCELLED'; totalAmount: number }>();

  for (const version of ['v1', 'v2'] as const) {
    const isV2 = version === 'v2';
    const r = express.Router();
    r.get('/openapi.json', (req, res) => {
      const origin = `${req.protocol}://${req.get('host')}`;
      res.json(buildMockOpenApiSpec(version, origin));
    });
    r.get('/products', (_req, res) => {
      res.json({ items: [{ productId: seededProductId, name: 'Test Mug', price: 50000 }] });
    });
    r.post('/customers', (req, res) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const allowed = isV2 ? ['name', 'email', 'phone'] : ['name', 'email'];
      if (Object.keys(b).some((k) => !allowed.includes(k))) {
        res.status(422).json({ error: 'extra property' });
        return;
      }
      if (typeof b.name !== 'string' || b.name.length < 2 || b.name.length > 80 || typeof b.email !== 'string' || !EMAIL_RE.test(b.email)) {
        res.status(422).json({ error: 'invalid customer' });
        return;
      }
      if (isV2 && (typeof b.phone !== 'string' || b.phone.length < 9 || b.phone.length > 15)) {
        res.status(422).json({ error: 'missing phone in v2' });
        return;
      }
      const norm = b.email.toLowerCase();
      if (emails.has(norm)) {
        res.status(409).json({ error: 'duplicate email' });
        return;
      }
      emails.add(norm);
      const customer = { customerId: crypto.randomUUID(), name: b.name, email: norm };
      customers.set(customer.customerId, customer);
      res.status(201).json(customer);
    });
    r.post('/carts', (req, res) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      if (Object.keys(b).some((k) => k !== 'customerId') || typeof b.customerId !== 'string' || !UUID_RE.test(b.customerId)) {
        res.status(422).json({ error: 'invalid customerId' });
        return;
      }
      if (!customers.has(b.customerId)) {
        res.status(404).json({ error: 'customer not found' });
        return;
      }
      const cart = { cartId: crypto.randomUUID(), customerId: b.customerId, status: 'OPEN' as const, items: [] };
      carts.set(cart.cartId, cart);
      res.status(201).json(cart);
    });
    r.put('/carts/:cartId/items/:productId', (req, res) => {
      const { cartId, productId } = req.params;
      const b = (req.body ?? {}) as Record<string, unknown>;
      if (!UUID_RE.test(cartId) || !UUID_RE.test(productId) || Object.keys(b).some((k) => k !== 'quantity') || typeof b.quantity !== 'number' || !Number.isInteger(b.quantity) || b.quantity < 1 || b.quantity > 20) {
        res.status(422).json({ error: 'invalid cart item' });
        return;
      }
      const cart = carts.get(cartId);
      if (!cart || productId !== seededProductId) {
        res.status(404).json({ error: 'not found' });
        return;
      }
      cart.items = [{ productId, quantity: b.quantity }];
      res.json(cart);
    });
    r.post('/orders', (req, res) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const allowed = isV2 ? ['cartId', 'shippingAddress', 'paymentMethod'] : ['cartId', 'shippingAddress'];
      if (Object.keys(b).some((k) => !allowed.includes(k)) || typeof b.cartId !== 'string' || !UUID_RE.test(b.cartId) || typeof b.shippingAddress !== 'string' || b.shippingAddress.length < 5 || b.shippingAddress.length > 150) {
        res.status(422).json({ error: 'invalid order' });
        return;
      }
      if (isV2 && (typeof b.paymentMethod !== 'string' || !['CARD', 'COD', 'WALLET'].includes(b.paymentMethod))) {
        res.status(422).json({ error: 'missing paymentMethod in v2' });
        return;
      }
      const cart = carts.get(b.cartId);
      if (!cart) {
        res.status(404).json({ error: 'cart not found' });
        return;
      }
      if (cart.status !== 'OPEN' || cart.items.length === 0) {
        res.status(409).json({ error: 'empty cart' });
        return;
      }
      cart.status = 'CHECKED_OUT';
      const order = { orderId: crypto.randomUUID(), cartId: cart.cartId, status: 'PLACED' as const, totalAmount: 100000 };
      orders.set(order.orderId, order);
      res.status(201).json(order);
    });
    r.post('/orders/:orderId/cancel', (req, res) => {
      const { orderId } = req.params;
      if (!UUID_RE.test(orderId)) {
        res.status(422).json({ error: 'invalid orderId' });
        return;
      }
      const order = orders.get(orderId);
      if (!order) {
        res.status(404).json({ error: 'order not found' });
        return;
      }
      if (order.status === 'CANCELLED') {
        res.status(409).json({ error: 'already cancelled' });
        return;
      }
      order.status = 'CANCELLED';
      res.json({ orderId: order.orderId, status: 'CANCELLED' });
    });
    if (isV2) {
      r.post('/coupons', (req, res) => {
        const b = (req.body ?? {}) as Record<string, unknown>;
        if (Object.keys(b).some((k) => !['code', 'discountPct'].includes(k)) || typeof b.code !== 'string' || b.code.length < 3 || b.code.length > 32 || typeof b.discountPct !== 'number' || !Number.isInteger(b.discountPct) || b.discountPct < 1 || b.discountPct > 50) {
          res.status(422).json({ error: 'invalid coupon' });
          return;
        }
        res.status(201).json({ code: b.code, discountPct: b.discountPct, active: true });
      });
    }
    mockApp.use(`/${version}`, r);
  }

  const server = http.createServer(mockApp);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((res, rej) => server.close((e) => (e ? rej(e) : res()))),
      });
    });
  });
}

function startPlatformServer(store: PlatformStore): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApp(store);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((res, rej) => server.close((e) => (e ? rej(e) : res()))),
      });
    });
  });
}

test('Stage 1 Zero-Cost AI Pool: SHA-256 cache serves 0-token hits cleanly', async () => {
  const store = new PlatformStore(':memory:');
  try {
    store.setAiSettings({
      apiKeys: 'key_alpha_1111, key_beta_2222, key_gamma_3333',
      model: 'gemini-3.5-flash-lite',
    });
    const settings = store.getAiSettings();
    assert.equal(settings.keyPoolSize, 3);
    assert.equal(settings.model, 'gemini-3.5-flash-lite');

    store.setAiCache('unit_cache_key', 'hash_abc123', '[{"ok":true}]', 'gemini-3.5-flash-lite');
    const cachedRes = await runZeroCostAiStructuredJson(
      'ignored prompt on cache hit',
      { type: 'array' },
      {
        apiKeys: ['invalid_key_never_called'],
        cacheKey: 'unit_cache_key',
        operationHash: 'hash_abc123',
        cacheLookup: (k) => store.getAiCache(k),
        cacheSave: (k, h, j, m) => store.setAiCache(k, h, j, m),
      },
    );
    assert.equal(cachedRes.cached, true);
    assert.equal(cachedRes.text, '[{"ok":true}]');
    assert.equal(cachedRes.modelUsed, 'gemini-3.5-flash-lite');
  } finally {
    store.close();
  }
});

test('Hybrid suite replays Gemini responses and matches three Playwright runs on the same target', async (t) => {
  const target = await startEphemeralMockTarget();
  try {
    const spec = parseOpenApiSpec(buildMockOpenApiSpec('v1', target.baseUrl));
    const recipes = synthesizePrerequisiteRecipes(spec);
    const responses = JSON.parse(fs.readFileSync(new URL('./gemini-hybrid.fixture.json', import.meta.url), 'utf8'));
    const noNetwork = t.mock.method(globalThis, 'fetch', () => {
      throw new Error('Unexpected network call during replay');
    });
    const result = await generateHybridTestSuite(spec, recipes, {
      apiKeys: ['offline-fixture'],
      openAiBaseUrl: '',
      model: 'gemini-3.5-flash-lite',
      cacheLookup: () => ({ responseJson: JSON.stringify(responses.shift()), modelUsed: 'gemini-3.5-flash-lite' }),
    });
    noNetwork.mock.restore();
    assert.equal(noNetwork.mock.callCount(), 0);
    assert.equal(responses.length, 0);
    assert.equal(result.testCases.length, 54);
    const hybrid = result.testCases.filter(tc => tc.source === 'HYBRID');
    assert.equal(hybrid.length, 15);
    assert.deepEqual([...new Set(hybrid.map(tc => tc.category))].sort(), ['BOUNDARY', 'NEGATIVE', 'POSITIVE']);
    const direct = await executeTestSuite(spec, result.testCases, recipes);
    assert.equal(direct.run.passed, 54);
    for (let i = 0; i < 3; i++) {
      const run = await executeTestSuiteWithPlaywright(spec, result.testCases, recipes, { persistCompiled: false });
      assert.equal(run.run.passed, 54);
      assert.deepEqual(run.results.map(r => [r.stableId, r.verdict]), direct.results.map(r => [r.stableId, r.verdict]));
    }
  } finally {
    await target.close();
  }
});

test('Stage 2 VALIDATE (Ajv + DAG Gate): catches hallucinated status, schema violation & unresolved {{var}} and auto-fixes', async () => {
  const store = new PlatformStore(':memory:');
  const platform = await startPlatformServer(store);
  const target = await startEphemeralMockTarget();
  try {
    const importResp = await fetch(`${platform.baseUrl}/api/specs/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `${target.baseUrl}/v1/openapi.json`, versionLabel: 'V1' }),
    });
    assert.equal(importResp.status, 200);
    const { spec, recipes } = (await importResp.json()) as {
      spec: SpecRecord;
      recipes: Array<{ id: string; operationId: string }>;
    };
    assert.equal(spec.operations.length, 6);

    const createOrderOp = spec.operations.find((o) => o.operationId === 'createOrder')!;
    assert.ok(computeOperationSchemaHash(createOrderOp).length === 16);
    const fullSpec = store.getSpec(spec.id)!;
    const orderRecipe = store.listRecipes(spec.id).find((r) => r.operationId === 'createOrder')!;

    const badAiTest: TestCase = {
      id: 'tc_bad_1',
      specId: spec.id,
      stableId: 'TC-createOrder-POS-999',
      operationId: 'createOrder',
      useRecipeSetup: false,
      title: '[AI] Broken order test',
      description: 'Intentionally invalid contract test',
      category: 'POSITIVE',
      variant: 'V1_ORIGINAL',
      enabled: true,
      setupSteps: [],
      request: {
        method: 'POST',
        path: '/orders',
        body: { cartId: '{{cartId}}' },
      },
      assertions: [
        { id: 'a1', type: 'STATUS_CODE', expected: 200, description: 'Hallucinated 200 instead of 201' },
      ],
      teardownSteps: [],
      dependencyFootprint: {
        targetTouchpoints: { operationId: 'createOrder', method: 'POST', path: '/orders', sentFields: ['cartId'], params: [] },
        setupTouchpoints: [],
        teardownTouchpoints: [],
      },
      source: 'AI',
      lifecycleStatus: 'DRAFT',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const strictCheck = validateTestCaseContract(badAiTest, fullSpec, orderRecipe, {
      autoFix: false,
      attachSchemaAssertions: false,
    });
    assert.equal(strictCheck.report.valid, false);
    const codes = strictCheck.report.issues.map((i) => i.code);
    assert.ok(codes.includes('UNDECLARED_SUCCESS_STATUS'));
    assert.ok(codes.includes('POSITIVE_PAYLOAD_SCHEMA_VIOLATION'));
    assert.ok(codes.includes('UNRESOLVED_DAG_VARIABLE'));

    const repairable: TestCase = {
      ...badAiTest,
      request: {
        ...badAiTest.request,
        body: { cartId: '{{cartId}}', shippingAddress: '123 Le Loi, HCMC' },
      },
    };
    const fixedCheck = validateTestCaseContract(repairable, fullSpec, orderRecipe, {
      autoFix: true,
      attachSchemaAssertions: true,
    });
    assert.equal(fixedCheck.report.valid, true);
    assert.equal(fixedCheck.testCase.useRecipeSetup, true);
    assert.equal(fixedCheck.testCase.assertions.find((a) => a.type === 'STATUS_CODE')?.expected, 201);
    assert.ok(fixedCheck.testCase.assertions.some((a) => a.type === 'JSON_SCHEMA'));
    assert.equal(recipes.length, 6);
  } finally {
    await target.close();
    await platform.close();
    store.close();
  }
});

test('Full 4-Stage Pipeline (Generate -> Validate -> Playwright Execute -> Maintain V1->V2 Self-Heal & Re-Execute)', async () => {
  const store = new PlatformStore(':memory:');
  const platform = await startPlatformServer(store);
  const target = await startEphemeralMockTarget();
  try {
    // 1. Import V1 OpenAPI spec
    const impV1 = await fetch(`${platform.baseUrl}/api/specs/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `${target.baseUrl}/v1/openapi.json`, versionLabel: 'V1' }),
    });
    assert.equal(impV1.status, 200);
    const v1Data = (await impV1.json()) as { spec: SpecRecord };
    assert.equal(v1Data.spec.operations.length, 6);

    // 2. Stage 1 & 2: Generate & Validate suite on V1
    const genV1 = await fetch(`${platform.baseUrl}/api/specs/${v1Data.spec.id}/tests/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'SCHEMA_ONLY' }),
    });
    assert.equal(genV1.status, 200);
    const { testCases: v1Tests } = (await genV1.json()) as { testCases: TestCase[] };
    assert.ok(v1Tests.length >= 20);
    assert.ok(v1Tests.every((tc) => tc.validation?.valid === true));

    // Approve 1 test
    const approveResp = await fetch(`${platform.baseUrl}/api/specs/${v1Data.spec.id}/tests/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ testCaseIds: [v1Tests[0].id] }),
    });
    assert.equal(approveResp.status, 200);
    const approvedData = (await approveResp.json()) as { approvedCount: number };
    assert.equal(approvedData.approvedCount, 1);

    // Preview compiled Playwright code & ZIP export
    const pwCodeResp = await fetch(`${platform.baseUrl}/api/tests/${v1Tests[0].id}/playwright-code`);
    assert.equal(pwCodeResp.status, 200);
    const pwCodeData = (await pwCodeResp.json()) as { code: string };
    assert.ok(pwCodeData.code.includes("import { test } from '@playwright/test';"));

    const pwZipResp = await fetch(`${platform.baseUrl}/api/specs/${v1Data.spec.id}/playwright/export`);
    assert.equal(pwZipResp.status, 200);
    const zipBuf = Buffer.from(await pwZipResp.arrayBuffer());
    assert.equal(zipBuf.subarray(0, 2).toString('utf-8'), 'PK');
    const zipPackage = JSON.parse(readWorkbookEntry(zipBuf, 'package.json'));
    const zipLock = JSON.parse(readWorkbookEntry(zipBuf, 'package-lock.json'));
    const rootLock = JSON.parse(fs.readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
    for (const name of ['@playwright/test', 'ajv', 'ajv-formats']) {
      const key = `node_modules/${name}`;
      assert.equal(zipPackage.devDependencies[name], rootLock.packages[key].version);
      assert.equal(zipLock.packages[key].version, rootLock.packages[key].version);
    }

    // 3. Stage 3: Execute real @playwright/test runner on V1
    const runV1Resp = await fetch(`${platform.baseUrl}/api/specs/${v1Data.spec.id}/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetBaseUrl: `${target.baseUrl}/v1`,
        engine: 'PLAYWRIGHT',
      }),
    });
    assert.equal(runV1Resp.status, 200);
    const runV1Data = (await runV1Resp.json()) as {
      run: {
        id: string;
        total: number;
        passed: number;
        executionEngine: string;
        playwrightReportAvailable: boolean;
      };
      results: Array<{ stableId: string; verdict: string; failureReason?: string }>;
    };
    assert.equal(runV1Data.run.executionEngine, 'PLAYWRIGHT');
    assert.equal(runV1Data.run.playwrightReportAvailable, true);
    const v1NonPass = runV1Data.results.filter((r) => r.verdict !== 'PASS');
    assert.equal(v1NonPass.length, 0, `Expected 100% PASS on V1 via Playwright, got: ${JSON.stringify(v1NonPass)}`);

    // Verify Playwright HTML report & 3-Sheet Excel export
    const htmlRepResp = await fetch(
      `${platform.baseUrl}/api/runs/${runV1Data.run.id}/playwright-report/index.html`,
    );
    assert.equal(htmlRepResp.status, 200);
    assert.ok((await htmlRepResp.text()).toLowerCase().includes('<html'));

    const xlsxResp = await fetch(`${platform.baseUrl}/api/runs/${runV1Data.run.id}/export/xlsx?lang=vi`);
    assert.equal(xlsxResp.status, 200);
    const workbook = Buffer.from(await xlsxResp.arrayBuffer());
    const worksheet = readWorkbookEntry(workbook, 'xl/worksheets/sheet3.xml');
    const invalidOrderRow = worksheet.match(/<c r="F(\d+)"[^>]*><is><t[^>]*>orderId = invalid-uuid-format<\/t>/);
    assert.ok(invalidOrderRow, 'Test Data should show the malformed path parameter by name');
    const rowPattern = '<c r="G' + invalidOrderRow[1] + '"[^>]*><is><t[^>]*>[^<]*POST /v1/orders/invalid-uuid-format/cancel';
    assert.match(worksheet, new RegExp(rowPattern), 'Test Steps should contain the complete request path');
    assert.match(worksheet, /<c r="F\d+"[^>]*><is><t[^>]*>Body: /, 'Test Data retains request body inputs');

    // 4. Stage 4 MAINTAIN: Import V2 (createCustomer adds required phone, createOrder adds paymentMethod, adds createCoupon)
    const impV2 = await fetch(`${platform.baseUrl}/api/specs/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `${target.baseUrl}/v2/openapi.json`, versionLabel: 'V2' }),
    });
    assert.equal(impV2.status, 200);
    const v2Data = (await impV2.json()) as { spec: SpecRecord };
    assert.equal(v2Data.spec.operations.length, 7);

    const diffResp = await fetch(`${platform.baseUrl}/api/maintain/analyze-diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseSpecId: v1Data.spec.id, targetSpecId: v2Data.spec.id }),
    });
    assert.equal(diffResp.status, 200);
    const analysis = (await diffResp.json()) as {
      diff: { addedOperations: Array<{ operationId: string }> };
      impacts: Array<{ operationId: string; classification: string }>;
      summary: { directImpact: number; transitiveSetupImpact: number };
    };
    assert.ok(analysis.diff.addedOperations.some((a) => a.operationId === 'createCoupon'));
    assert.ok(analysis.summary.directImpact > 0);
    assert.ok(analysis.summary.transitiveSetupImpact > 0);
    assert.ok(
      analysis.impacts.some(
        (i) => i.operationId === 'cancelOrder' && i.classification === 'TRANSITIVE_SETUP_IMPACT',
      ),
    );

    const healResp = await fetch(`${platform.baseUrl}/api/maintain/heal-to-target`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseSpecId: v1Data.spec.id, targetSpecId: v2Data.spec.id }),
    });
    assert.equal(healResp.status, 200);
    const healed = (await healResp.json()) as {
      autoHealedDirectCount: number;
      autoHealedSetupCount: number;
      newOperationsTestsCount: number;
      validatedCount: number;
      testCases: TestCase[];
    };
    assert.ok(healed.autoHealedDirectCount > 0);
    assert.ok(healed.autoHealedSetupCount > 0);
    assert.ok(healed.newOperationsTestsCount >= 1);
    assert.equal(healed.validatedCount, healed.testCases.length);

    // Run healed V2 suite via Playwright against V2 target!
    const runV2Resp = await fetch(`${platform.baseUrl}/api/specs/${v2Data.spec.id}/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetBaseUrl: `${target.baseUrl}/v2`,
        operationIds: ['createCustomer', 'createOrder', 'cancelOrder', 'createCoupon'],
        engine: 'PLAYWRIGHT',
      }),
    });
    assert.equal(runV2Resp.status, 200);
    const runV2Data = (await runV2Resp.json()) as {
      results: Array<{ stableId: string; verdict: string; failureReason?: string }>;
    };
    const v2NonPass = runV2Data.results.filter((r) => r.verdict !== 'PASS');
    assert.equal(v2NonPass.length, 0, `Expected 100% PASS on healed V2 via Playwright, got: ${JSON.stringify(v2NonPass)}`);
  } finally {
    await target.close();
    await platform.close();
    store.close();
  }
});
