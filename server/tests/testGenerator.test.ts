import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpenApiSpec } from '../src/services/openapiParser.ts';
import {
  synthesizePrerequisiteRecipes,
  generateSchemaTestCases,
  generateHybridTestSuite,
  buildDependencyFootprint,
  toTemplatedPath,
  sanitizeAiPathOverride,
} from '../src/services/testGenerator.ts';

const SPEC_JSON = {
  openapi: '3.1.0',
  info: { title: 'Mini Shop API Lab', version: '1.0.0' },
  paths: {
    '/api/v1/products': {
      get: {
        operationId: 'listProducts',
        summary: 'List Products',
        description: 'List products sorted by SKU.',
        parameters: [
          { name: 'sku', in: 'query', required: false, schema: { type: 'string', minLength: 1, maxLength: 40 } },
        ],
        responses: {
          '200': {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['items', 'total'],
                  properties: {
                    items: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['productId', 'sku', 'unitPrice', 'currency'],
                        properties: {
                          productId: { type: 'string', format: 'uuid' },
                          sku: { type: 'string' },
                          unitPrice: { type: 'integer' },
                          currency: { type: 'string', const: 'VND' },
                        },
                      },
                    },
                    total: { type: 'integer', minimum: 0 },
                  },
                },
              },
            },
          },
          '422': { description: 'Validation error' },
        },
      },
    },
    '/api/v1/customers': {
      post: {
        operationId: 'createCustomer',
        summary: 'Create Customer',
        description: 'Create a customer with a unique email.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['name', 'email'],
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 100 },
                  email: { type: 'string', format: 'email', maxLength: 254 },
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
          '409': { description: 'Duplicate email' },
          '422': { description: 'Validation error' },
        },
      },
    },
    '/api/v1/carts': {
      post: {
        operationId: 'createCart',
        summary: 'Create Cart',
        description: 'Create an OPEN cart with zero items and zero total.',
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
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['cartId', 'customerId', 'status', 'items'],
                  properties: {
                    cartId: { type: 'string', format: 'uuid' },
                    customerId: { type: 'string', format: 'uuid' },
                    status: { type: 'string', enum: ['OPEN', 'CHECKED_OUT'] },
                    items: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: { productId: { type: 'string', format: 'uuid' } },
                      },
                    },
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
    '/api/v1/carts/{cartId}/items/{productId}': {
      put: {
        operationId: 'setCartItem',
        summary: 'Set Cart Item',
        description: 'Set an absolute quantity on an OPEN cart.',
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
                properties: { quantity: { type: 'integer', minimum: 1, maximum: 99 } },
              },
            },
          },
        },
        responses: {
          '200': {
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
          '409': { description: 'Checked out' },
          '422': { description: 'Validation error' },
        },
      },
    },
    '/api/v1/orders': {
      post: {
        operationId: 'createOrder',
        summary: 'Create Order',
        description: 'Check out a nonempty OPEN cart and place an order.',
        requestBody: {
          required: true,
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
                  required: ['orderId', 'cartId', 'status', 'currency'],
                  properties: {
                    orderId: { type: 'string', format: 'uuid' },
                    cartId: { type: 'string', format: 'uuid' },
                    status: { type: 'string', enum: ['PLACED', 'CANCELLED'] },
                    currency: { type: 'string', const: 'VND' },
                  },
                },
              },
            },
          },
          '404': { description: 'Not found' },
          '409': { description: 'Empty or checked out' },
          '422': { description: 'Validation error' },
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
          '422': { description: 'Validation error' },
        },
      },
    },
  },
};

describe('ST-02: Prerequisite Recipes & Hybrid Schema/AI Test Generator', () => {
  it('keeps successful AI batches and rejects invalid responses before caching', async (t) => {
    const spec = parseOpenApiSpec(SPEC_JSON, { sourceUrl: 'http://localhost/openapi.json' });
    const recipes = synthesizePrerequisiteRecipes(spec);
    const prompts: string[] = [];
    const saved: string[] = [];
    t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      const prompt = JSON.parse(String(init.body)).messages[1].content;
      prompts.push(prompt);
      const items = [{ operationId: 'listProducts', title: 'List', description: 'List products', category: 'POSITIVE', expectedStatus: 200 }];
      const content = prompts.length === 1 ? JSON.stringify({ items }) : '[';
      return Response.json({ choices: [{ message: { content } }] });
    });
    const options = {
      provider: 'openai-compatible' as const,
      openAiBaseUrl: 'http://localhost/v1',
      apiKeys: [],
      cacheSave: (key: string) => saved.push(key),
    };
    const result = await generateHybridTestSuite(spec, recipes, options);
    assert.ok(prompts.length > 1);
    assert.equal(saved.length, 1);
    assert.equal(result.usedAi, true);
    assert.equal(result.testCases.filter(tc => tc.source === 'HYBRID').length, 1);
    assert.ok(result.failedOperationIds?.length);
    const ops = prompts.flatMap(prompt => JSON.parse(prompt.split('Operations JSON:\n')[1]));
    assert.equal(ops.length, spec.operations.length);
    const order = ops.find(op => op.operationId === 'createOrder');
    assert.ok(order.setupVariables.includes('cartId'));
    assert.ok(!prompts[0].includes('{{idBook}}'));
    const fallback = await generateHybridTestSuite(spec, recipes, options);
    assert.equal(fallback.usedAi, false);
    assert.ok(fallback.testCases.every(tc => tc.source === 'SCHEMA'));
    await assert.rejects(generateHybridTestSuite(spec, recipes, {
      mode: 'AI_ONLY', apiKeys: [], openAiBaseUrl: '',
    }), /requires an AI provider/);
  });

  it('uses the created customer ID and distinguishes malformed UUIDs from missing resources', async () => {
    const spec = parseOpenApiSpec(SPEC_JSON);
    const recipes = synthesizePrerequisiteRecipes(spec);
    const responseJson = JSON.stringify([
      { operationId: 'createCart', title: 'Create cart', description: 'Valid customer', category: 'POSITIVE',
        bodyJson: '{"customerId":"{{$randomUuid}}"}', expectedStatus: 201 },
      { operationId: 'cancelOrder', title: 'Invalid ID', description: 'Malformed UUID', category: 'BOUNDARY',
        pathOverride: '/api/v1/orders/invalid-uuid-format/cancel', expectedStatus: 404 },
      { operationId: 'cancelOrder', title: 'Missing', description: 'Unknown UUID', category: 'NEGATIVE',
        pathOverride: '/api/v1/orders/{{$randomUuid}}/cancel', expectedStatus: 404 },
    ]);
    const result = await generateHybridTestSuite(spec, recipes, {
      mode: 'AI_ONLY', apiKeys: ['offline'], operationIds: ['createCart', 'cancelOrder'],
      cacheLookup: () => ({ responseJson, modelUsed: 'fixture' }),
    });
    const [cart, malformed, missing] = result.testCases;
    assert.deepEqual(cart.request.body, { customerId: '{{customerId}}' });
    assert.deepEqual(malformed.assertions[0].expected, [400, 422]);
    assert.equal(missing.assertions[0].expected, 404);
  });

  it('synthesizes state-aware PrerequisiteRecipe for createOrder including setCartItem and cancelOrder teardown', () => {
    const spec = parseOpenApiSpec(SPEC_JSON, { sourceUrl: 'https://minishop.ivshcm.com/openapi.json' });
    const recipes = synthesizePrerequisiteRecipes(spec);

    const orderRecipe = recipes.find((r) => r.operationId === 'createOrder');
    assert.ok(orderRecipe, 'expected recipe for createOrder');

    const stepOpIds = orderRecipe.steps.map((s) => s.operationId);
    assert.ok(stepOpIds.includes('listProducts'), 'must fetch dynamic productId');
    assert.ok(stepOpIds.includes('createCustomer'), 'must create fresh customer');
    assert.ok(stepOpIds.includes('createCart'), 'must create fresh cart');
    assert.ok(stepOpIds.includes('setCartItem'), 'must populate cart via setCartItem before checkout');

    const createCartStep = orderRecipe.steps.find((s) => s.operationId === 'createCart')!;
    assert.ok(
      !createCartStep.extractions.some((e) => e.variableName === 'productId'),
      'createCart returns an empty items[] array and must NOT attempt to extract $.items[0].productId',
    );

    assert.equal(orderRecipe.teardownSteps.length, 1);
    assert.equal(orderRecipe.teardownSteps[0].operationId, 'cancelOrder');
  });

  it('generates POSITIVE, NEGATIVE, and BOUNDARY tests with stableIds and 3-zone dependencyFootprint', () => {
    const spec = parseOpenApiSpec(SPEC_JSON, { sourceUrl: 'https://minishop.ivshcm.com/openapi.json' });
    const recipes = synthesizePrerequisiteRecipes(spec);
    const tests = generateSchemaTestCases(spec, recipes);

    assert.ok(tests.some((t) => t.category === 'POSITIVE'));
    assert.ok(tests.some((t) => t.category === 'NEGATIVE'));
    assert.ok(tests.some((t) => t.category === 'BOUNDARY'));

    // Check stableId convention and boundary values on setCartItem quantity (1..99)
    const setItemTests = tests.filter((t) => t.operationId === 'setCartItem');
    const quantities = setItemTests
      .filter((t) => t.category === 'BOUNDARY')
      .map((t) => (t.request.body as Record<string, unknown>)?.quantity);
    assert.ok(quantities.includes(1), 'expected boundary quantity=1');
    assert.ok(quantities.includes(99), 'expected boundary quantity=99');
    assert.ok(quantities.includes(0), 'expected below-min boundary quantity=0');
    assert.ok(quantities.includes(100), 'expected above-max boundary quantity=100');

    // Check 3-zone dependencyFootprint on createOrder positive test
    const orderPos = tests.find((t) => t.operationId === 'createOrder' && t.category === 'POSITIVE')!;
    assert.ok(orderPos.stableId.startsWith('TC-createOrder-POS-'));
    const fp = buildDependencyFootprint(orderPos, spec);

    assert.equal(fp.targetTouchpoints.operationId, 'createOrder');
    assert.deepEqual(fp.targetTouchpoints.sentFields, ['cartId']);

    const setupOps = fp.setupTouchpoints.map((s) => s.operationId);
    assert.ok(setupOps.includes('createCustomer'), 'setupTouchpoints must record createCustomer');
    const custSetup = fp.setupTouchpoints.find((s) => s.operationId === 'createCustomer')!;
    assert.ok(custSetup.sentFields.includes('email') && custSetup.sentFields.includes('name'));

    assert.equal(fp.teardownTouchpoints.length, 1);
    assert.equal(fp.teardownTouchpoints[0].operationId, 'cancelOrder');
  });

  it('does not double-wrap already templated {{var}} paths returned by Gemini AI', () => {
    assert.equal(toTemplatedPath('/api/v1/orders/{orderId}/cancel'), '/api/v1/orders/{{orderId}}/cancel');
    assert.equal(toTemplatedPath('/api/v1/orders/{{orderId}}/cancel'), '/api/v1/orders/{{orderId}}/cancel');
    assert.equal(toTemplatedPath('/api/v1/orders/{{{orderId}}}/cancel'), '/api/v1/orders/{{orderId}}/cancel');
  });

  it('also generates STATEFUL (idempotency) and SECURITY (null-byte / error envelope) test cases', () => {
    const spec = parseOpenApiSpec(SPEC_JSON, { sourceUrl: 'https://minishop.ivshcm.com/openapi.json' });
    const recipes = synthesizePrerequisiteRecipes(spec);
    const tests = generateSchemaTestCases(spec, recipes);

    assert.ok(tests.some((t) => t.category === 'STATEFUL'), 'expected STATEFUL test cases');
    assert.ok(tests.some((t) => t.category === 'SECURITY'), 'expected SECURITY test cases');
  });

  it('extracts matched consumer variable names (idBook / petId) in recipes and eliminates orphan unresolved {{var}} placeholders', () => {
    const mixedSpec = parseOpenApiSpec({
      openapi: '3.0.1',
      info: { title: 'Books & Users', version: '1.0' },
      paths: {
        '/api/v1/Books': {
          get: {
            operationId: 'getBooks',
            responses: {
              '200': {
                content: {
                  'application/json': {
                    schema: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' } } } },
                  },
                },
              },
            },
          },
        },
        '/api/v1/Authors/authors/books/{idBook}': {
          get: {
            operationId: 'getAuthorsByBook',
            parameters: [{ name: 'idBook', in: 'path', required: true, schema: { type: 'integer' } }],
            responses: { '200': { description: 'OK' } },
          },
        },
        '/api/v1/standalone/{username}': {
          get: {
            operationId: 'getByUsername',
            parameters: [{ name: 'username', in: 'path', required: true, schema: { type: 'string' } }],
            responses: { '200': { description: 'OK' } },
          },
        },
      },
    });

    const recipes = synthesizePrerequisiteRecipes(mixedSpec);
    const booksRecipe = recipes.find((r) => r.operationId === 'getAuthorsByBook')!;
    assert.equal(booksRecipe.steps.length, 1);
    assert.equal(booksRecipe.steps[0].operationId, 'getBooks');
    assert.ok(
      booksRecipe.steps[0].extractions.some((e) => e.variableName === 'idBook' && e.jsonPath === '$[0].id'),
      'setup step must extract idBook from $[0].id',
    );

    const tests = generateSchemaTestCases(mixedSpec, recipes);
    const standaloneTest = tests.find((t) => t.operationId === 'getByUsername' && t.category === 'POSITIVE')!;
    assert.ok(
      !standaloneTest.request.path.includes('{{username}}'),
      'endpoint without upstream producer must substitute typed fallback instead of failing with unresolved {{username}}',
    );
  });

  it('normalizes malformed AI pathOverride strings ("1", "{{baseUrl}}/...") back to valid endpoint paths', () => {
    assert.equal(sanitizeAiPathOverride('/api/v1/Activities/{id}', '1'), '/api/v1/Activities/1');
    assert.equal(sanitizeAiPathOverride('/api/v1/Activities/{id}', '/1'), '/api/v1/Activities/1');
    assert.equal(
      sanitizeAiPathOverride('/api/v1/products', '{{baseUrl}}/api/v1/products?sku=MUG-01'),
      '/api/v1/products?sku=MUG-01',
    );
    assert.equal(
      sanitizeAiPathOverride('/api/v1/orders/{orderId}/cancel', 'totally-bogus/path/here'),
      '/api/v1/orders/{{orderId}}/cancel',
    );
    assert.equal(
      sanitizeAiPathOverride('/pet/findByStatus', '/pet/findByStatus?status=available"'),
      '/pet/findByStatus?status=available',
    );
  });

  it('synthesizes nested array/object fields (photoUrls[]), integer PK on non-201 POST, linked id on PUT /pet, and binary upload payload', () => {
    const petstoreLike = parseOpenApiSpec({
      openapi: '3.0.4',
      info: { title: 'Petstore Subset', version: '1.0.0' },
      paths: {
        '/pet': {
          post: {
            operationId: 'addPet',
            requestBody: {
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Pet' },
                },
              },
            },
            responses: {
              '200': {
                content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } },
              },
            },
          },
          put: {
            operationId: 'updatePet',
            requestBody: {
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Pet' },
                },
              },
            },
            responses: {
              '200': {
                content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } },
              },
            },
          },
        },
        '/pet/{petId}/uploadImage': {
          post: {
            operationId: 'uploadFile',
            parameters: [{ name: 'petId', in: 'path', required: true, schema: { type: 'integer' } }],
            requestBody: {
              content: {
                'application/octet-stream': {
                  schema: { type: 'string', format: 'binary' },
                },
              },
            },
            responses: { '200': { description: 'OK' } },
          },
        },
      },
      components: {
        schemas: {
          Pet: {
            type: 'object',
            required: ['name', 'photoUrls'],
            properties: {
              id: { type: 'integer', format: 'int64' },
              name: { type: 'string' },
              category: {
                type: 'object',
                properties: { id: { type: 'integer' }, name: { type: 'string' } },
              },
              photoUrls: { type: 'array', items: { type: 'string' } },
              status: { type: 'string', enum: ['available', 'pending', 'sold'] },
            },
          },
        },
      },
    });

    const recipes = synthesizePrerequisiteRecipes(petstoreLike);
    const tests = generateSchemaTestCases(petstoreLike, recipes);

    const addPetPos = tests.find((t) => t.operationId === 'addPet' && t.category === 'POSITIVE')!;
    const addBody = addPetPos.request.body as Record<string, unknown>;
    assert.ok(Array.isArray(addBody.photoUrls), 'photoUrls must be synthesized as a JSON array, not a string');
    assert.equal(addBody.id, '{{$randomInt}}', 'non-201 POST with optional integer PK must supply {{$randomInt}}');
    assert.ok(
      !addPetPos.assertions.some((a) => a.target === '$.status'),
      'must not assert optional $.status when status is not in schema.required',
    );

    const updatePetPos = tests.find((t) => t.operationId === 'updatePet' && t.category === 'POSITIVE')!;
    const updateBody = updatePetPos.request.body as Record<string, unknown>;
    assert.equal(updateBody.id, '{{id}}', 'PUT /pet must include linked id from setup recipe');
    assert.ok(Array.isArray(updateBody.photoUrls), 'PUT /pet photoUrls must also be an array');

    const uploadPos = tests.find((t) => t.operationId === 'uploadFile' && t.category === 'POSITIVE')!;
    assert.equal(uploadPos.request.headers?.['Content-Type'], 'application/octet-stream');
    assert.equal(typeof uploadPos.request.body, 'string');
  });

  it('prefers Swagger schema example values and preserves object payloads for application/x-www-form-urlencoded', () => {
    const formSpec = parseOpenApiSpec({
      openapi: '3.0.3',
      info: { title: 'Form & Example API', version: '1.0' },
      paths: {
        '/user/{username}': {
          get: {
            operationId: 'getUser',
            parameters: [
              { name: 'username', in: 'path', required: true, schema: { type: 'string', example: 'user1' } },
            ],
            responses: { '200': { description: 'OK' } },
          },
        },
        '/form-submit': {
          post: {
            operationId: 'submitForm',
            requestBody: {
              content: {
                'application/x-www-form-urlencoded': {
                  schema: {
                    type: 'object',
                    required: ['nickname'],
                    properties: { nickname: { type: 'string', example: 'neo' } },
                  },
                },
              },
            },
            responses: { '200': { description: 'OK' } },
          },
        },
      },
    });

    const recipes = synthesizePrerequisiteRecipes(formSpec);
    const tests = generateSchemaTestCases(formSpec, recipes);

    const getUserPos = tests.find((t) => t.operationId === 'getUser' && t.category === 'POSITIVE')!;
    assert.equal(getUserPos.request.path, '/user/user1');

    const formPos = tests.find((t) => t.operationId === 'submitForm' && t.category === 'POSITIVE')!;
    assert.equal(formPos.request.headers?.['Content-Type'], 'application/x-www-form-urlencoded');
    assert.deepEqual(formPos.request.body, { nickname: 'neo' });
  });

  it('auto-chains Register -> Login -> {{authToken}} header and CRUD $.data.id setup + teardown', () => {
    const authCrudSpec = parseOpenApiSpec({
      swagger: '2.0',
      info: { title: 'Auth Notes CRUD', version: '1.0.0' },
      securityDefinitions: {
        xAuthToken: { type: 'apiKey', name: 'x-auth-token', in: 'header' },
      },
      paths: {
        '/users/register': {
          post: {
            parameters: [
              { name: 'name', in: 'formData', required: true, type: 'string' },
              { name: 'email', in: 'formData', required: true, type: 'string' },
              { name: 'password', in: 'formData', required: true, type: 'string' },
            ],
            responses: { '201': { description: 'Created' } },
          },
        },
        '/users/login': {
          post: {
            parameters: [
              { name: 'email', in: 'formData', required: true, type: 'string' },
              { name: 'password', in: 'formData', required: true, type: 'string' },
            ],
            responses: {
              '200': {
                schema: {
                  type: 'object',
                  properties: { data: { type: 'object', properties: { token: { type: 'string' } } } },
                },
              },
            },
          },
        },
        '/notes': {
          post: {
            security: [{ xAuthToken: [] }],
            parameters: [
              { name: 'title', in: 'formData', required: true, type: 'string' },
              { name: 'description', in: 'formData', required: true, type: 'string' },
              { name: 'category', in: 'formData', required: true, type: 'string', enum: ['Home', 'Work'] },
            ],
            responses: {
              '200': {
                schema: {
                  type: 'object',
                  properties: { data: { type: 'object', properties: { id: { type: 'string' } } } },
                },
              },
            },
          },
        },
        '/notes/{id}': {
          get: {
            security: [{ xAuthToken: [] }],
            parameters: [{ name: 'id', in: 'path', required: true, type: 'string' }],
            responses: { '200': { description: 'OK' } },
          },
          delete: {
            security: [{ xAuthToken: [] }],
            parameters: [{ name: 'id', in: 'path', required: true, type: 'string' }],
            responses: { '200': { description: 'Deleted' } },
          },
        },
      },
    });

    const recipes = synthesizePrerequisiteRecipes(authCrudSpec);
    const getNoteRecipe = recipes.find((r) => r.operationId === 'get_notes_id')!;
    assert.deepEqual(
      getNoteRecipe.steps.map((s) => s.operationId),
      ['post_users_register', 'post_users_login', 'post_notes'],
    );
    assert.ok(
      getNoteRecipe.steps[1].extractions.some((e) => e.variableName === 'authToken' && e.jsonPath === '$.data.token'),
    );
    assert.equal(getNoteRecipe.steps[2].headers?.['x-auth-token'], '{{authToken}}');
    assert.ok(
      getNoteRecipe.steps[2].extractions.some((e) => e.variableName === 'id' && e.jsonPath === '$.data.id'),
    );
    assert.equal(getNoteRecipe.teardownSteps[0]?.operationId, 'delete_notes_id');
    assert.equal(getNoteRecipe.teardownSteps[0]?.headers?.['x-auth-token'], '{{authToken}}');

    const tests = generateSchemaTestCases(authCrudSpec, recipes);
    const getNotePos = tests.find((t) => t.operationId === 'get_notes_id' && t.category === 'POSITIVE')!;
    assert.equal(getNotePos.request.headers?.['x-auth-token'], '{{authToken}}');
    assert.equal(getNotePos.request.path, '/notes/{{id}}');
  });
});
