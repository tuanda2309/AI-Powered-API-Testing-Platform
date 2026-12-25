import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  parseOpenApiSpec,
  resolveSwaggerSpecUrlFromHtml,
  fetchOpenApiSpecFromUrl,
} from '../src/services/openapiParser.ts';

const MINI_SHOP_FIXTURE = {
  openapi: '3.1.0',
  info: {
    title: 'Mini Shop API Lab',
    version: '1.0.0',
    description: 'Practice API testing.',
  },
  paths: {
    '/api/v1/products': {
      get: {
        operationId: 'listProducts',
        summary: 'List Products',
        description: 'List products sorted by SKU.',
        parameters: [
          {
            name: 'sku',
            in: 'query',
            required: false,
            schema: {
              anyOf: [
                { type: 'string', minLength: 1, maxLength: 40, pattern: '^[^\\x00]+$' },
                { type: 'null' },
              ],
            },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ProductList' },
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
              schema: { $ref: '#/components/schemas/CreateCustomer' },
            },
          },
        },
        responses: {
          '201': {
            description: 'Created',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Customer' },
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
        description: 'Create an OPEN cart with zero items.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateCart' },
            },
          },
        },
        responses: {
          '201': {
            description: 'Created',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Cart' },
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
              schema: { $ref: '#/components/schemas/SetCartItem' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Updated',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Cart' },
              },
            },
          },
          '404': { description: 'Not found' },
          '409': { description: 'Cart checked out' },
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
              schema: { $ref: '#/components/schemas/CreateOrder' },
            },
          },
        },
        responses: {
          '201': {
            description: 'Placed',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Order' },
              },
            },
          },
          '404': { description: 'Cart not found' },
          '409': { description: 'Cart empty or already checked out' },
          '422': { description: 'Validation error' },
        },
      },
    },
  },
  components: {
    schemas: {
      Product: {
        type: 'object',
        required: ['productId', 'sku', 'name', 'unitPrice', 'currency'],
        properties: {
          productId: { type: 'string', format: 'uuid' },
          sku: { type: 'string', minLength: 1, maxLength: 40 },
          name: { type: 'string', minLength: 1, maxLength: 100 },
          unitPrice: { type: 'integer', exclusiveMinimum: 0 },
          currency: { type: 'string', const: 'VND' },
        },
      },
      ProductList: {
        type: 'object',
        required: ['items', 'total'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Product' } },
          total: { type: 'integer', minimum: 0 },
        },
      },
      CreateCustomer: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'email'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100 },
          email: { type: 'string', format: 'email', maxLength: 254 },
        },
      },
      Customer: {
        type: 'object',
        required: ['customerId', 'name', 'email'],
        properties: {
          customerId: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
        },
      },
      CreateCart: {
        type: 'object',
        additionalProperties: false,
        required: ['customerId'],
        properties: {
          customerId: { type: 'string', format: 'uuid' },
        },
      },
      Cart: {
        type: 'object',
        required: ['cartId', 'customerId', 'status'],
        properties: {
          cartId: { type: 'string', format: 'uuid' },
          customerId: { type: 'string', format: 'uuid' },
          status: { type: 'string', enum: ['OPEN', 'CHECKED_OUT'] },
        },
      },
      SetCartItem: {
        type: 'object',
        additionalProperties: false,
        required: ['quantity'],
        properties: {
          quantity: { type: 'integer', minimum: 1, maximum: 99 },
        },
      },
      CreateOrder: {
        type: 'object',
        additionalProperties: false,
        required: ['cartId'],
        properties: {
          cartId: { type: 'string', format: 'uuid' },
        },
      },
      Order: {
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
};

describe('ST-01: OpenAPI 3.1 Parser & Structural Candidate Graph', () => {
  it('detects OpenAPI JSON URL inside Swagger UI /docs HTML', () => {
    const html = `<script>const ui = SwaggerUIBundle({ url: '/openapi.json', dom_id: '#swagger-ui' })</script>`;
    const resolved = resolveSwaggerSpecUrlFromHtml(html, 'https://minishop.ivshcm.com/docs');
    assert.equal(resolved, 'https://minishop.ivshcm.com/openapi.json');
  });

  it('detects extensionless schema URLs inside drf-spectacular Swagger UI (e.g. /v4/schema/)', () => {
    const html = `<script>const ui = SwaggerUIBundle({\n  url: "/v4/schema/",\n  dom_id: "#swagger-ui",\n});</script>`;
    const resolved = resolveSwaggerSpecUrlFromHtml(html, 'https://api.spaceflightnewsapi.net/v4/docs/');
    assert.equal(resolved, 'https://api.spaceflightnewsapi.net/v4/schema/');
  });

  it('derives baseUrl from sourceUrl when servers field is absent and parses OpenAPI 3.1 rules', () => {
    const spec = parseOpenApiSpec(JSON.stringify(MINI_SHOP_FIXTURE), {
      sourceUrl: 'https://minishop.ivshcm.com/openapi.json',
      versionLabel: 'V1',
    });

    assert.equal(spec.title, 'Mini Shop API Lab');
    assert.equal(spec.openApiVersion, '3.1.0');
    assert.equal(spec.baseUrl, 'https://minishop.ivshcm.com');
    assert.equal(spec.operations.length, 5);

    const listProducts = spec.operations.find((o) => o.operationId === 'listProducts')!;
    assert.equal(listProducts.queryParams.length, 1);
    assert.equal(listProducts.queryParams[0].name, 'sku');
    assert.equal(listProducts.queryParams[0].nullable, true);
    assert.equal(listProducts.queryParams[0].maxLength, 40);

    const setCartItem = spec.operations.find((o) => o.operationId === 'setCartItem')!;
    assert.equal(setCartItem.disallowAdditionalProperties, true);
    assert.equal(setCartItem.bodyFields[0].minimum, 1);
    assert.equal(setCartItem.bodyFields[0].maximum, 99);
    assert.equal(setCartItem.hasConflict409, true);
  });

  it('builds structural candidate links for both direct IDs and array item IDs plus state hints', () => {
    const spec = parseOpenApiSpec(MINI_SHOP_FIXTURE, {
      sourceUrl: 'https://minishop.ivshcm.com/openapi.json',
    });

    const setCartItem = spec.operations.find((o) => o.operationId === 'setCartItem')!;
    const cartLink = setCartItem.candidateLinks.find((l) => l.paramName === 'cartId');
    const prodLink = setCartItem.candidateLinks.find((l) => l.paramName === 'productId');

    assert.ok(cartLink, 'expected candidate link for cartId');
    assert.equal(cartLink.sourceOperationId, 'createCart');
    assert.equal(cartLink.responseJsonPath, '$.cartId');

    assert.ok(prodLink, 'expected candidate link for productId');
    assert.equal(prodLink.sourceOperationId, 'listProducts');
    assert.equal(prodLink.responseJsonPath, '$.items[0].productId');

    const createOrder = spec.operations.find((o) => o.operationId === 'createOrder')!;
    assert.equal(createOrder.hasConflict409, true);
    assert.ok(createOrder.stateHints.length > 0, 'expected state hints from 409 / description');
  });

  it('discovers spec via swagger-initializer.js (Petstore3 style) and preserves relative server base path (/api/v3)', async () => {
    let port = 0;
    const srv = http.createServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<!DOCTYPE html><html><body><script src="./swagger-initializer.js" charset="UTF-8"></script></body></html>');
        return;
      }
      if (req.url === '/swagger-initializer.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end(`window.onload = function() {
          const defaultDefinitionUrl = "https://petstore.swagger.io/v2/swagger.json";
          const ossServices = \`127.0.0.1:${port}=http://127.0.0.1:${port}/api/v3/openapi.json\`;
        };`);
        return;
      }
      if (req.url === '/api/v3/openapi.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            openapi: '3.0.4',
            info: { title: 'Swagger Petstore - OpenAPI 3.0', version: '1.0.27' },
            servers: [{ url: '/api/v3' }],
            paths: {
              '/pet': {
                post: {
                  operationId: 'addPet',
                  summary: 'Add a pet',
                  responses: {
                    '200': {
                      content: {
                        'application/json': {
                          schema: { type: 'object', properties: { id: { type: 'integer' } } },
                        },
                      },
                    },
                  },
                },
              },
              '/pet/{petId}': {
                get: {
                  operationId: 'getPetById',
                  summary: 'Find pet by ID',
                  parameters: [{ name: 'petId', in: 'path', required: true, schema: { type: 'integer' } }],
                  responses: { '200': { description: 'OK' } },
                },
              },
            },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((r) =>
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (addr && typeof addr === 'object') port = addr.port;
        r();
      }),
    );

    try {
      const fetched = await fetchOpenApiSpecFromUrl(`http://127.0.0.1:${port}/`);
      assert.equal(fetched.resolvedSpecUrl, `http://127.0.0.1:${port}/api/v3/openapi.json`);

      const parsed = parseOpenApiSpec(fetched.rawText, { sourceUrl: fetched.resolvedSpecUrl });
      assert.equal(parsed.baseUrl, `http://127.0.0.1:${port}/api/v3`);
      assert.equal(parsed.operations.length, 2);

      const getPet = parsed.operations.find((o) => o.operationId === 'getPetById')!;
      assert.ok(
        getPet.candidateLinks.some((l) => l.paramName === 'petId' && l.sourceOperationId === 'addPet' && l.responseJsonPath === '$.id'),
        'expected standard REST $.id producer link for petId -> addPet',
      );
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });

  it('supports Swagger 2.0 (host, basePath, definitions, and in:body schema parameters)', () => {
    const swagger2 = {
      swagger: '2.0',
      info: { title: 'Legacy Petstore', version: '2.0.0' },
      host: 'petstore.swagger.io',
      basePath: '/v2',
      schemes: ['https'],
      paths: {
        '/pet': {
          post: {
            operationId: 'addPet',
            summary: 'Add a new pet',
            parameters: [
              {
                in: 'body',
                name: 'body',
                required: true,
                schema: { $ref: '#/definitions/Pet' },
              },
            ],
            responses: { '200': { description: 'OK' } },
          },
        },
      },
      definitions: {
        Pet: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 50 },
          },
        },
      },
    };

    const spec = parseOpenApiSpec(swagger2);
    assert.equal(spec.baseUrl, 'https://petstore.swagger.io/v2');
    assert.equal(spec.operations[0].bodyFields.length, 1);
    assert.equal(spec.operations[0].bodyFields[0].name, 'name');
  });

  it('scopes generic {id} params per resource, supports root-level array responses, and links .NET idBook foreign keys', () => {
    const fakerestLike = {
      openapi: '3.0.1',
      info: { title: 'FakeRESTApi Sample', version: 'v1' },
      paths: {
        '/api/v1/Activities': {
          get: {
            operationId: 'getActivities',
            responses: {
              '200': {
                content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Activity' } } } },
              },
            },
          },
          post: {
            operationId: 'postActivity',
            requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Activity' } } } },
            responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Activity' } } } } },
          },
        },
        '/api/v1/Activities/{id}': {
          get: {
            operationId: 'getActivityById',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
            responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Activity' } } } } },
          },
        },
        '/api/v1/Books': {
          get: {
            operationId: 'getBooks',
            responses: {
              '200': {
                content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Book' } } } },
              },
            },
          },
          post: {
            operationId: 'postBook',
            requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Book' } } } },
            responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Book' } } } } },
          },
        },
        '/api/v1/Authors/authors/books/{idBook}': {
          get: {
            operationId: 'getAuthorsByBook',
            parameters: [{ name: 'idBook', in: 'path', required: true, schema: { type: 'integer' } }],
            responses: { '200': { description: 'OK' } },
          },
        },
        '/api/v1/Users': {
          get: {
            operationId: 'getUsers',
            responses: {
              '200': {
                content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/User' } } } },
              },
            },
          },
          post: {
            operationId: 'postUser',
            requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/User' } } } },
            responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/User' } } } } },
          },
        },
        '/api/v1/Users/{id}': {
          get: {
            operationId: 'getUserById',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
            responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/User' } } } } },
          },
        },
      },
      components: {
        schemas: {
          Activity: {
            type: 'object',
            properties: { id: { type: 'integer' }, title: { type: 'string' }, dueDate: { type: 'string', format: 'date-time' } },
          },
          Book: {
            type: 'object',
            properties: { id: { type: 'integer' }, title: { type: 'string' } },
          },
          User: {
            type: 'object',
            properties: { id: { type: 'integer' }, userName: { type: 'string' } },
          },
        },
      },
    };

    const spec = parseOpenApiSpec(fakerestLike, { sourceUrl: 'https://example.test/swagger/v1/swagger.json' });
    const postAct = spec.operations.find((o) => o.operationId === 'postActivity')!;
    const postUser = spec.operations.find((o) => o.operationId === 'postUser')!;
    assert.equal(postAct.candidateLinks.length, 0, 'POST collection resource must not cross-link its own optional PK "id"');
    assert.equal(postUser.candidateLinks.length, 0, 'POST /Users must not link to POST /Activities');

    const getUser = spec.operations.find((o) => o.operationId === 'getUserById')!;
    assert.equal(getUser.candidateLinks.length, 1);
    assert.equal(getUser.candidateLinks[0].sourceOperationId, 'getUsers');
    assert.equal(getUser.candidateLinks[0].responseJsonPath, '$[0].id');

    const getAuthorsByBook = spec.operations.find((o) => o.operationId === 'getAuthorsByBook')!;
    assert.equal(getAuthorsByBook.candidateLinks.length, 1);
    assert.equal(getAuthorsByBook.candidateLinks[0].paramName, 'idBook');
    assert.equal(getAuthorsByBook.candidateLinks[0].sourceOperationId, 'getBooks');
    assert.equal(getAuthorsByBook.candidateLinks[0].responseJsonPath, '$[0].id');
  });

  it('parses swagger-ui-express quoted "url", Swagger 2.0 formData, nested $.data.id, allOf, and security headers', () => {
    const initJs = `var options = { "customOptions": { "url": "https://practice.expandtesting.com/notes/api/swagger.json" }, "swaggerUrl": {} };`;
    const resolved = resolveSwaggerSpecUrlFromHtml(initJs, 'https://practice.expandtesting.com/notes/api/api-docs/');
    assert.equal(resolved, 'https://practice.expandtesting.com/notes/api/swagger.json');

    const notesSwagger2 = {
      swagger: '2.0',
      info: { title: 'Notes API', version: '1.0.0' },
      host: 'practice.expandtesting.com',
      basePath: '/notes/api',
      schemes: ['https'],
      securityDefinitions: {
        xAuthToken: { type: 'apiKey', name: 'x-auth-token', in: 'header' },
      },
      responses: {
        SuccessOneNote: {
          description: 'OK',
          schema: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } } },
            },
          },
        },
      },
      paths: {
        '/notes': {
          post: {
            security: [{ xAuthToken: [] }],
            parameters: [
              { name: 'title', in: 'formData', required: true, type: 'string' },
              { name: 'category', in: 'formData', required: true, type: 'string', enum: ['Home', 'Work'] },
            ],
            responses: { '200': { $ref: '#/responses/SuccessOneNote' } },
          },
        },
        '/notes/{id}': {
          get: {
            security: [{ xAuthToken: [] }],
            parameters: [{ name: 'id', in: 'path', required: true, type: 'string' }],
            responses: { '200': { $ref: '#/responses/SuccessOneNote' } },
          },
        },
      },
    };

    const parsed = parseOpenApiSpec(notesSwagger2);
    const postNotes = parsed.operations.find((o) => o.path === '/notes')!;
    assert.equal(postNotes.requestContentType, 'application/x-www-form-urlencoded');
    assert.equal(postNotes.bodyFields.length, 2);
    assert.deepEqual(postNotes.authHeader, { headerName: 'x-auth-token', valueTemplate: '{{authToken}}' });

    const getNote = parsed.operations.find((o) => o.path === '/notes/{id}')!;
    assert.equal(getNote.candidateLinks.length, 1);
    assert.equal(getNote.candidateLinks[0].sourceOperationId, postNotes.operationId);
    assert.equal(getNote.candidateLinks[0].responseJsonPath, '$.data.id');
  });
});
