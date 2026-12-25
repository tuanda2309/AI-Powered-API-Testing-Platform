import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { parseOpenApiSpec } from '../src/services/openapiParser.ts';
import {
  synthesizePrerequisiteRecipes,
  generateSchemaTestCases,
} from '../src/services/testGenerator.ts';
import {
  extractByJsonPath,
  verifyPrerequisiteRecipe,
  executeTestSuite,
} from '../src/services/testRunner.ts';

describe('ST-03: Dynamic Prerequisite Runner, Chain Verifier & Verdict Classifier', () => {
  let server: http.Server;
  let baseUrl = '';
  const cancelledOrders: string[] = [];

  before(async () => {
    const customers = new Map<string, { customerId: string; name: string; email: string }>();
    const emails = new Set<string>();
    const carts = new Map<string, { cartId: string; customerId: string; status: string; items: unknown[]; totalAmount: number }>();
    const orders = new Map<string, { orderId: string; cartId: string; status: string; totalAmount: number; currency: string }>();
    const productId = '11111111-1111-4111-8111-111111111111';

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://localhost');
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const rawBody = Buffer.concat(chunks).toString('utf-8');
      const body = rawBody ? JSON.parse(rawBody) : undefined;

      const send = (status: number, data: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(data));
      };

      const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

      if (req.method === 'GET' && url.pathname === '/api/v1/products') {
        const sku = url.searchParams.get('sku');
        if (sku && sku.length > 40) return send(422, { error: { code: 'VALIDATION', message: 'sku too long', details: [] } });
        return send(200, {
          items: [{ productId, sku: 'MUG-01', name: 'Ceramic Mug', unitPrice: 80000, currency: 'VND' }],
          total: 1,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/customers') {
        if (!body || typeof body.name !== 'string' || typeof body.email !== 'string') {
          return send(422, { error: { code: 'VALIDATION', message: 'Missing fields', details: [] } });
        }
        if (Object.keys(body).some((k) => k !== 'name' && k !== 'email')) {
          return send(422, { error: { code: 'VALIDATION', message: 'Extra property', details: [] } });
        }
        if (body.name.length < 1 || body.name.length > 100 || !body.email.includes('@')) {
          return send(422, { error: { code: 'VALIDATION', message: 'Invalid field', details: [] } });
        }
        if (emails.has(body.email)) {
          return send(409, { error: { code: 'CONFLICT', message: 'Email exists', details: [] } });
        }
        emails.add(body.email);
        const customerId = crypto.randomUUID();
        const c = { customerId, name: body.name, email: body.email };
        customers.set(customerId, c);
        return send(201, c);
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/carts') {
        if (!body || typeof body.customerId !== 'string' || !isUuid(body.customerId) || Object.keys(body).length > 1) {
          return send(422, { error: { code: 'VALIDATION', message: 'Invalid cart body', details: [] } });
        }
        if (!customers.has(body.customerId)) {
          return send(404, { error: { code: 'NOT_FOUND', message: 'Customer not found', details: [] } });
        }
        const cartId = crypto.randomUUID();
        const cart = { cartId, customerId: body.customerId, status: 'OPEN', items: [], totalAmount: 0 };
        carts.set(cartId, cart);
        return send(201, cart);
      }

      const setItemMatch = url.pathname.match(/^\/api\/v1\/carts\/([^/]+)\/items\/([^/]+)$/);
      if (req.method === 'PUT' && setItemMatch) {
        const [, cId, pId] = setItemMatch;
        if (!isUuid(cId) || !isUuid(pId) || !body || typeof body.quantity !== 'number' || Object.keys(body).length > 1) {
          return send(422, { error: { code: 'VALIDATION', message: 'Invalid input', details: [] } });
        }
        if (body.quantity < 1 || body.quantity > 99) {
          return send(422, { error: { code: 'VALIDATION', message: 'Quantity out of range', details: [] } });
        }
        const cart = carts.get(cId);
        if (!cart || pId !== productId) return send(404, { error: { code: 'NOT_FOUND', message: 'Not found', details: [] } });
        if (cart.status !== 'OPEN') return send(409, { error: { code: 'CONFLICT', message: 'Cart checked out', details: [] } });
        cart.items = [{ productId, quantity: body.quantity, unitPrice: 80000, lineTotal: 80000 * body.quantity }];
        cart.totalAmount = 80000 * body.quantity;
        return send(200, cart);
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/orders') {
        if (!body || typeof body.cartId !== 'string' || !isUuid(body.cartId) || Object.keys(body).length > 1) {
          return send(422, { error: { code: 'VALIDATION', message: 'Invalid order body', details: [] } });
        }
        const cart = carts.get(body.cartId);
        if (!cart) return send(404, { error: { code: 'NOT_FOUND', message: 'Cart not found', details: [] } });
        if (cart.status !== 'OPEN' || cart.items.length === 0) {
          return send(409, { error: { code: 'CONFLICT', message: 'Cart empty or checked out', details: [] } });
        }
        cart.status = 'CHECKED_OUT';
        const orderId = crypto.randomUUID();
        const ord = { orderId, cartId: cart.cartId, status: 'PLACED', totalAmount: cart.totalAmount, currency: 'VND' };
        orders.set(orderId, ord);
        return send(201, ord);
      }

      const cancelMatch = url.pathname.match(/^\/api\/v1\/orders\/([^/]+)\/cancel$/);
      if (req.method === 'POST' && cancelMatch) {
        const [, oId] = cancelMatch;
        if (!isUuid(oId)) return send(422, { error: { code: 'VALIDATION', message: 'Invalid orderId', details: [] } });
        const ord = orders.get(oId);
        if (!ord) return send(404, { error: { code: 'NOT_FOUND', message: 'Order not found', details: [] } });
        if (ord.status !== 'PLACED') return send(409, { error: { code: 'CONFLICT', message: 'Already cancelled', details: [] } });
        ord.status = 'CANCELLED';
        cancelledOrders.push(oId);
        return send(200, ord);
      }

      return send(404, { error: 'Unknown route' });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('extracts nested and array properties via JSONPath', () => {
    const sample = { items: [{ productId: 'p-123' }], meta: { code: 'OK' } };
    assert.equal(extractByJsonPath(sample, '$.items[0].productId'), 'p-123');
    assert.equal(extractByJsonPath(sample, '$.meta.code'), 'OK');
  });

  it('verifies createOrder setup chain live and executes full suite with dynamic IDs + teardown + SETUP_ERROR classification', async () => {
    const miniSpec = parseOpenApiSpec(
      {
        openapi: '3.1.0',
        info: { title: 'Mock MiniShop', version: '1.0.0' },
        paths: {
          '/api/v1/products': {
            get: {
              operationId: 'listProducts',
              summary: 'List Products',
              parameters: [{ name: 'sku', in: 'query', schema: { type: 'string', maxLength: 40 } }],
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
                            items: { type: 'object', properties: { productId: { type: 'string', format: 'uuid' } } },
                          },
                        },
                      },
                    },
                  },
                },
                '422': { description: 'Validation' },
              },
            },
          },
          '/api/v1/customers': {
            post: {
              operationId: 'createCustomer',
              summary: 'Create Customer',
              description: 'Create a customer with a unique email.',
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['name', 'email'],
                      properties: {
                        name: { type: 'string', minLength: 1, maxLength: 100 },
                        email: { type: 'string', format: 'email' },
                      },
                    },
                  },
                },
              },
              responses: {
                '201': {
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        required: ['customerId'],
                        properties: { customerId: { type: 'string', format: 'uuid' } },
                      },
                    },
                  },
                },
                '409': { description: 'Duplicate' },
                '422': { description: 'Validation' },
              },
            },
          },
          '/api/v1/carts': {
            post: {
              operationId: 'createCart',
              summary: 'Create Cart',
              description: 'Create an OPEN cart with zero items.',
              requestBody: {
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
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        required: ['cartId', 'status'],
                        properties: {
                          cartId: { type: 'string', format: 'uuid' },
                          status: { type: 'string', enum: ['OPEN', 'CHECKED_OUT'] },
                        },
                      },
                    },
                  },
                },
                '404': { description: 'Not found' },
                '422': { description: 'Validation' },
              },
            },
          },
          '/api/v1/carts/{cartId}/items/{productId}': {
            put: {
              operationId: 'setCartItem',
              summary: 'Set Cart Item',
              description: 'Set item quantity on OPEN cart.',
              parameters: [
                { name: 'cartId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
                { name: 'productId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
              ],
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['quantity'],
                      properties: { quantity: { type: 'integer', minimum: 1, maximum: 99 } },
                    },
                  },
                },
              },
              responses: {
                '200': { content: { 'application/json': { schema: { type: 'object', required: ['cartId'], properties: { cartId: { type: 'string' } } } } } },
                '404': { description: 'Not found' },
                '409': { description: 'Conflict' },
                '422': { description: 'Validation' },
              },
            },
          },
          '/api/v1/orders': {
            post: {
              operationId: 'createOrder',
              summary: 'Create Order',
              description: 'Check out a nonempty OPEN cart and place an order.',
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['cartId'],
                      properties: { cartId: { type: 'string', format: 'uuid' } },
                    },
                  },
                },
              },
              responses: {
                '201': {
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        required: ['orderId', 'status', 'currency', 'totalAmount'],
                        properties: {
                          orderId: { type: 'string', format: 'uuid' },
                          status: { type: 'string', enum: ['PLACED', 'CANCELLED'] },
                          currency: { type: 'string', const: 'VND' },
                          totalAmount: { type: 'integer', exclusiveMinimum: 0 },
                        },
                      },
                    },
                  },
                },
                '404': { description: 'Not found' },
                '409': { description: 'Empty cart' },
                '422': { description: 'Validation' },
              },
            },
          },
          '/api/v1/orders/{orderId}/cancel': {
            post: {
              operationId: 'cancelOrder',
              summary: 'Cancel Order',
              description: 'Cancel a PLACED order.',
              parameters: [
                { name: 'orderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
              ],
              responses: {
                '200': {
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
                '404': { description: 'Not found' },
                '409': { description: 'Already cancelled' },
                '422': { description: 'Validation' },
              },
            },
          },
        },
      },
      { baseUrlOverride: baseUrl },
    );

    const recipes = synthesizePrerequisiteRecipes(miniSpec);
    const orderRecipe = recipes.find((r) => r.operationId === 'createOrder')!;
    const probe = await verifyPrerequisiteRecipe(orderRecipe, baseUrl);
    assert.equal(probe.verified, true);
    assert.ok(probe.extractedVariables.cartId);
    assert.ok(probe.extractedVariables.productId);

    const tests = generateSchemaTestCases(miniSpec, recipes);
    const { run, results } = await executeTestSuite(miniSpec, tests, recipes, { targetBaseUrl: baseUrl });

    assert.equal(run.failed, 0, `Expected 0 failed tests, got: ${JSON.stringify(results.filter((r) => r.verdict !== 'PASS').map((r) => ({ id: r.stableId, verdict: r.verdict, reason: r.failureReason })))}`);
    assert.equal(run.setupErrors, 0);
    assert.equal(run.coverage.operationCoveragePct, 100);
    assert.ok(cancelledOrders.length > 0, 'Expected createOrder positive test teardown to call cancelOrder');

    // Also verify SETUP_ERROR classification when a setup step fails (e.g. broken setup endpoint)
    const brokenTest = {
      ...tests.find((t) => t.operationId === 'createOrder' && t.category === 'POSITIVE')!,
      id: 'tc_broken_setup',
      stableId: 'TC-createOrder-SETUP-ERR',
      useRecipeSetup: false,
      setupSteps: [
        {
          id: 'bad_step',
          label: 'Broken upstream setup',
          method: 'POST' as const,
          path: '/api/v1/customers',
          body: { invalidField: 123 },
          expectedStatus: 201,
          extractions: [{ variableName: 'customerId', jsonPath: '$.customerId' }],
        },
      ],
    };
    const brokenRun = await executeTestSuite(miniSpec, [brokenTest], recipes, { targetBaseUrl: baseUrl });
    assert.equal(brokenRun.results[0].verdict, 'SETUP_ERROR');
  });
});
