import crypto from 'node:crypto';
import YAML from 'yaml';
import type {
  CandidateLink,
  FieldConstraint,
  HttpMethod,
  ParsedOperation,
  SpecRecord,
} from '../../../shared/types.ts';

const HTTP_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const DEFAULT_UA = 'AI-API-Testing-Platform/1.0 Mozilla/5.0';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isLikelyOpenApiText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('<')) return false;
  return /["']?(?:openapi|swagger)["']?\s*:/i.test(trimmed.slice(0, 4000));
}

export function resolveSwaggerSpecUrlFromHtml(htmlOrJs: string, pageUrl: string): string | null {
  try {
    const parsed = new URL(pageUrl);
    const queryUrl = parsed.searchParams.get('url');
    if (queryUrl) {
      return new URL(queryUrl, pageUrl).toString();
    }

    // Match host-mapped definitions used by Swagger hosted UIs (e.g. petstore3.swagger.io=https://.../openapi.json)
    const hostEsc = escapeRegex(parsed.host);
    const hostMapRe = new RegExp(`${hostEsc}\\s*=\\s*([^\\s,"'\`\\]]+)`, 'i');
    const hostMatch = htmlOrJs.match(hostMapRe);
    if (hostMatch?.[1]) {
      return new URL(hostMatch[1], pageUrl).toString();
    }
  } catch {
    // ignore invalid URL parse
  }

  let pageHost = '';
  try {
    pageHost = new URL(pageUrl).host.toLowerCase();
  } catch {
    // ignore
  }

  const patterns = [
    /SwaggerUI(?:Bundle)?\s*\(\s*\{[\s\S]*?["']?\burl\b["']?\s*:\s*["']([^"']+)["']/i,
    /["']?\burl\b["']?\s*:\s*["']([^"']+\.(?:json|ya?ml)[^"']*)["']/i,
    /["']?\burl\b["']?\s*:\s*["']([^"']*(?:openapi|swagger|api-docs|schema)[^"']*)["']/i,
    /spec-url\s*=\s*["']([^"']+)["']/i,
    /["']?\burls\b["']?\s*:\s*\[\s*\{[^}]*["']?\burl\b["']?\s*:\s*["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const match = htmlOrJs.match(re);
    if (match?.[1]) {
      const resolved = new URL(match[1], pageUrl);
      if (resolved.host.toLowerCase() === 'petstore.swagger.io' && pageHost && pageHost !== 'petstore.swagger.io') {
        continue;
      }
      return resolved.toString();
    }
  }
  return null;
}

function extractEmbeddedSwaggerDoc(jsText: string): string | null {
  const m = jsText.match(/["']?swaggerDoc["']?\s*:\s*\{/);
  if (!m || m.index === undefined) return null;
  const start = jsText.indexOf('{', m.index);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < jsText.length; i += 1) {
    const ch = jsText[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const candidate = jsText.slice(start, i + 1);
        return isLikelyOpenApiText(candidate) ? candidate : null;
      }
    }
  }
  return null;
}

async function tryFetchOpenApi(candidateUrl: string): Promise<{ rawText: string; resolvedSpecUrl: string } | null> {
  try {
    const resp = await fetch(candidateUrl, {
      headers: {
        Accept: 'application/json, application/yaml, text/yaml, */*',
        'User-Agent': DEFAULT_UA,
      },
    });
    if (!resp.ok) return null;
    const text = await resp.text();
    if (!isLikelyOpenApiText(text)) return null;
    return { rawText: text, resolvedSpecUrl: candidateUrl };
  } catch {
    return null;
  }
}

export async function fetchOpenApiSpecFromUrl(inputUrl: string): Promise<{
  rawText: string;
  resolvedSpecUrl: string;
}> {
  // Check explicit ?url=... query param on Swagger UI links first
  try {
    const directParam = new URL(inputUrl).searchParams.get('url');
    if (directParam) {
      const resolved = new URL(directParam, inputUrl).toString();
      const found = await tryFetchOpenApi(resolved);
      if (found) return found;
    }
  } catch {
    // continue normal fetch
  }

  const resp = await fetch(inputUrl, {
    headers: {
      Accept: 'application/json, application/yaml, text/html, */*',
      'User-Agent': DEFAULT_UA,
    },
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch spec from ${inputUrl} (HTTP ${resp.status})`);
  }
  const contentType = resp.headers.get('content-type') || '';
  const text = await resp.text();
  const trimmed = text.trim();

  if (
    contentType.includes('text/html') ||
    trimmed.toLowerCase().startsWith('<!doctype html') ||
    trimmed.toLowerCase().startsWith('<html')
  ) {
    const triedUrls: string[] = [];

    // 1. Check inline HTML SwaggerUIBundle({ url: ... })
    const inlineDiscovered = resolveSwaggerSpecUrlFromHtml(text, inputUrl);
    if (inlineDiscovered) {
      triedUrls.push(inlineDiscovered);
      const found = await tryFetchOpenApi(inlineDiscovered);
      if (found) return found;
    }

    // 2. Check external Swagger UI initializer scripts (e.g. ./swagger-initializer.js, swagger-ui-init.js)
    const scriptSrcMatches = Array.from(text.matchAll(/<script[^>]+src=["']([^"']+)["']/gi), (m) => m[1]);
    const initScripts = scriptSrcMatches.filter((s) => /(swagger-initializer|swagger-ui-init|swagger.*init).*\.js/i.test(s));
    for (const src of initScripts) {
      try {
        const scriptUrl = new URL(src, inputUrl).toString();
        const jsResp = await fetch(scriptUrl, { headers: { 'User-Agent': DEFAULT_UA } });
        if (!jsResp.ok) continue;
        const jsText = await jsResp.text();

        const jsDiscovered = resolveSwaggerSpecUrlFromHtml(jsText, inputUrl);
        if (jsDiscovered && !triedUrls.includes(jsDiscovered)) {
          triedUrls.push(jsDiscovered);
          const found = await tryFetchOpenApi(jsDiscovered);
          if (found) return found;
        }

        const embeddedDoc = extractEmbeddedSwaggerDoc(jsText);
        if (embeddedDoc) {
          return { rawText: embeddedDoc, resolvedSpecUrl: inputUrl };
        }

        // Check Springdoc / NestJS configUrl JSON
        const cfgMatch = jsText.match(/\bconfigUrl\s*:\s*["']([^"']+)["']/i);
        if (cfgMatch?.[1]) {
          const cfgUrl = new URL(cfgMatch[1], scriptUrl).toString();
          const cfgResp = await fetch(cfgUrl, { headers: { Accept: 'application/json', 'User-Agent': DEFAULT_UA } });
          if (cfgResp.ok) {
            const cfgJson = (await cfgResp.json()) as { url?: string; urls?: Array<{ url?: string }> };
            const target = cfgJson.url || cfgJson.urls?.[0]?.url;
            if (target) {
              const resolvedTarget = new URL(target, cfgUrl).toString();
              triedUrls.push(resolvedTarget);
              const found = await tryFetchOpenApi(resolvedTarget);
              if (found) return found;
            }
          }
        }
      } catch {
        // continue probing
      }
    }

    // 3. Well-known OpenAPI / Swagger endpoint fallback probe
    const wellKnownPaths = [
      '../schema/',
      '../swagger.json',
      '../openapi.json',
      './swagger.json',
      './openapi.json',
      '/openapi.json',
      '/schema/',
      '/api/v3/openapi.json',
      '/api/v31/openapi.json',
      '/v3/api-docs',
      '/swagger/v1/swagger.json',
      '/v2/swagger.json',
      '/swagger.json',
      '/api-docs',
      '/openapi.yaml',
    ];
    for (const relPath of wellKnownPaths) {
      const candidate = new URL(relPath, inputUrl).toString();
      if (triedUrls.includes(candidate)) continue;
      triedUrls.push(candidate);
      const found = await tryFetchOpenApi(candidate);
      if (found) return found;
    }

    throw new Error(
      `Swagger UI detected at ${inputUrl}, but no OpenAPI/Swagger spec could be loaded (tried: ${triedUrls.slice(0, 5).join(', ')}). Paste the direct OpenAPI JSON/YAML URL instead.`,
    );
  }

  return { rawText: text, resolvedSpecUrl: inputUrl };
}

function resolveRef(
  node: unknown,
  rootDoc: Record<string, unknown>,
  seen = new Set<string>(),
): Record<string, unknown> {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    return {};
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.$ref === 'string') {
    const refPath = obj.$ref;
    if (seen.has(refPath)) return {};
    const nextSeen = new Set(seen);
    nextSeen.add(refPath);
    if (refPath.startsWith('#/')) {
      const parts = refPath
        .slice(2)
        .split('/')
        .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
      let cur: unknown = rootDoc;
      for (const part of parts) {
        if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
          cur = (cur as Record<string, unknown>)[part];
        } else {
          cur = undefined;
          break;
        }
      }
      return resolveRef(cur, rootDoc, nextSeen);
    }
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) {
      out[k] = v.map((item) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? resolveRef(item, rootDoc, seen)
          : item,
      );
    } else if (v && typeof v === 'object') {
      out[k] = resolveRef(v, rootDoc, seen);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function flattenAllOfSchema(schema: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(schema.allOf)) return schema;
  const mergedProps: Record<string, unknown> = {
    ...((schema.properties as Record<string, unknown> | undefined) ?? {}),
  };
  const mergedReq = new Set<string>(
    Array.isArray(schema.required) ? (schema.required as string[]) : [],
  );
  let disallowExtra = schema.additionalProperties === false;
  for (const part of schema.allOf) {
    if (!part || typeof part !== 'object') continue;
    const flatPart = flattenAllOfSchema(part as Record<string, unknown>);
    if (flatPart.properties && typeof flatPart.properties === 'object') {
      Object.assign(mergedProps, flatPart.properties);
    }
    if (Array.isArray(flatPart.required)) {
      for (const r of flatPart.required as string[]) mergedReq.add(r);
    }
    if (flatPart.additionalProperties === false) disallowExtra = true;
  }
  const { allOf: _omit, ...rest } = schema;
  return {
    ...rest,
    type: rest.type ?? (Object.keys(mergedProps).length > 0 ? 'object' : undefined),
    properties: mergedProps,
    required: Array.from(mergedReq),
    ...(disallowExtra ? { additionalProperties: false } : {}),
  };
}

function normalizeSchemaVariant(rawSchema: Record<string, unknown>): {
  effective: Record<string, unknown>;
  nullable: boolean;
} {
  const schema = flattenAllOfSchema(rawSchema);
  let nullable = Boolean(schema.nullable);
  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((t) => t !== 'null');
    if (schema.type.includes('null')) nullable = true;
    return {
      effective: { ...schema, type: types[0] ?? 'string' },
      nullable,
    };
  }
  const union = (schema.anyOf ?? schema.oneOf) as unknown[] | undefined;
  if (Array.isArray(union)) {
    const nonNull = union.filter(
      (u): u is Record<string, unknown> =>
        Boolean(u && typeof u === 'object' && (u as Record<string, unknown>).type !== 'null'),
    );
    if (union.some((u) => u && typeof u === 'object' && (u as Record<string, unknown>).type === 'null')) {
      nullable = true;
    }
    if (nonNull.length > 0) {
      return {
        effective: { ...schema, ...nonNull[0] },
        nullable,
      };
    }
  }
  return { effective: schema, nullable };
}

function buildFieldConstraint(
  name: string,
  location: FieldConstraint['in'],
  rawSchema: Record<string, unknown>,
  required: boolean,
  description?: string,
): FieldConstraint {
  const { effective, nullable } = normalizeSchemaVariant(rawSchema);
  const inferredType =
    typeof effective.type === 'string'
      ? effective.type
      : effective.properties
        ? 'object'
        : effective.items
          ? 'array'
          : effective.const !== undefined
            ? typeof effective.const
            : 'string';
  const c: FieldConstraint = {
    name,
    in: location,
    type: inferredType,
    required,
  };
  if (nullable) c.nullable = true;
  if (typeof effective.format === 'string') c.format = effective.format;
  if (typeof effective.minLength === 'number') c.minLength = effective.minLength;
  if (typeof effective.maxLength === 'number') c.maxLength = effective.maxLength;
  if (typeof effective.minimum === 'number') c.minimum = effective.minimum;
  if (typeof effective.maximum === 'number') c.maximum = effective.maximum;
  if (typeof effective.exclusiveMinimum === 'number') c.exclusiveMinimum = effective.exclusiveMinimum;
  if (typeof effective.exclusiveMaximum === 'number') c.exclusiveMaximum = effective.exclusiveMaximum;
  if (typeof effective.pattern === 'string') c.pattern = effective.pattern;
  if (Array.isArray(effective.enum)) c.enum = effective.enum;
  if (effective.const !== undefined) c.constValue = effective.const;
  if (effective.example !== undefined) c.example = effective.example;
  else if (rawSchema.example !== undefined) c.example = rawSchema.example;
  if (description || typeof effective.description === 'string') {
    c.description = description || (effective.description as string);
  }
  if (inferredType === 'array' && effective.items && typeof effective.items === 'object') {
    c.itemsSchema = effective.items as Record<string, unknown>;
  }
  if (inferredType === 'object' && effective.properties && typeof effective.properties === 'object') {
    c.propertiesSchema = effective.properties as Record<string, Record<string, unknown>>;
  }
  return c;
}

function extractExampleFromMediaOrParam(obj: Record<string, unknown>): unknown {
  if (obj.example !== undefined) return obj.example;
  if (obj.examples && typeof obj.examples === 'object') {
    const first = Object.values(obj.examples as Record<string, Record<string, unknown>>)[0];
    if (first && typeof first === 'object' && 'value' in first) {
      return first.value;
    }
  }
  return undefined;
}

function extractStateHints(description: string, has409: boolean, response409Desc?: string): string[] {
  const hints: string[] = [];
  if (has409) {
    hints.push(
      response409Desc
        ? `HTTP 409 state conflict possible: ${response409Desc}`
        : 'HTTP 409 Conflict indicates business state precondition',
    );
  }
  const stateRegex = /\b(OPEN|CHECKED_OUT|PLACED|CANCELLED|nonempty|non-empty|unique|must be|before|cannot)\b/i;
  for (const sentence of description.split(/(?<=[.!?])\s+/)) {
    if (stateRegex.test(sentence)) {
      hints.push(sentence.trim());
    }
  }
  return Array.from(new Set(hints));
}

interface ProducerEntry {
  fieldName: string;
  operationId: string;
  method: HttpMethod;
  path: string;
  jsonPath: string;
  pathParamCount: number;
  requiredInputCount: number;
  has201: boolean;
  requiresAuth: boolean;
  collectionStem: string;
}

function isIdFieldName(name: string, format?: string): boolean {
  return format === 'uuid' || /id$/i.test(name) || /^id[A-Z]/.test(name);
}

function singularizeToken(word: string): string {
  const lower = word.toLowerCase();
  if (lower.length > 4 && lower.endsWith('ies')) return `${lower.slice(0, -3)}y`;
  if (lower.length > 4 && /(ses|xes|zes|ches|shes)$/.test(lower)) return lower.slice(0, -2);
  if (lower.length > 2 && lower.endsWith('s') && !lower.endsWith('ss')) return lower.slice(0, -1);
  return lower;
}

function extractResourceStemFromPath(opPath: string, stopBeforeParam?: string): string {
  const rawSegs = opPath.split('/').filter(Boolean);
  let candidateSegs = rawSegs;
  if (stopBeforeParam) {
    const paramIdx = rawSegs.findIndex(
      (s) => s.replace(/^\{|\}$/g, '').toLowerCase() === stopBeforeParam.toLowerCase(),
    );
    if (paramIdx > 0) candidateSegs = rawSegs.slice(0, paramIdx);
  }
  const staticSegs = candidateSegs.filter(
    (s) => !s.startsWith('{') && !/^v\d+$/i.test(s) && s.toLowerCase() !== 'api',
  );
  const nonVerbSegs = staticSegs.filter((s) => !/^(find|search|get|list)/i.test(s));
  const picked = nonVerbSegs[nonVerbSegs.length - 1] ?? staticSegs[staticSegs.length - 1] ?? '';
  return picked ? singularizeToken(picked) : '';
}

function extractInputStem(fieldName: string, consumerPath: string): string {
  const stripped = fieldName.replace(/Id$/i, '').replace(/^id(?=[A-Z])/i, '');
  if (stripped && stripped.toLowerCase() !== fieldName.toLowerCase()) {
    return singularizeToken(stripped);
  }
  if (fieldName.toLowerCase() === 'id') {
    return extractResourceStemFromPath(consumerPath, fieldName);
  }
  return '';
}

function capitalizeWord(word: string): string {
  return word ? word[0].toUpperCase() + word.slice(1) : '';
}

function collectProducers(operations: ParsedOperation[]): ProducerEntry[] {
  const producers: ProducerEntry[] = [];
  for (const op of operations) {
    if (op.method !== 'POST' && op.method !== 'GET') continue;
    const collectionStem = extractResourceStemFromPath(op.path);
    const has201 = op.responseStatuses.includes('201');
    const reqCount =
      op.pathParams.length +
      op.queryParams.filter((q) => q.required).length +
      op.bodyFields.filter((f) => f.required).length;

    const pushProducer = (fieldName: string, jsonPath: string) => {
      producers.push({
        fieldName,
        operationId: op.operationId,
        method: op.method,
        path: op.path,
        jsonPath,
        pathParamCount: op.pathParams.length,
        requiredInputCount: reqCount,
        has201,
        requiresAuth: Boolean(op.authHeader),
        collectionStem,
      });
    };

    const emitAliasesForBareId = (jsonPath: string, existingKeys: string[]) => {
      if (op.pathParams.length !== 0 || !collectionStem) return;
      const cap = capitalizeWord(collectionStem);
      for (const alias of [`${collectionStem}Id`, `id${cap}`]) {
        if (!existingKeys.some((k) => k.toLowerCase() === alias.toLowerCase())) {
          pushProducer(alias, jsonPath);
        }
      }
    };

    for (const status of ['201', '200']) {
      const schema = op.responseSchemas[status];
      if (!schema) continue;

      // Root-level JSON array response (e.g. GET /api/v1/Books -> Book[])
      if (schema.type === 'array' && schema.items && typeof schema.items === 'object') {
        const itemProps = ((schema.items as Record<string, unknown>).properties ?? {}) as Record<string, unknown>;
        const itemIds = Object.keys(itemProps).filter((k) => isIdFieldName(k));
        for (const itemKey of itemIds) {
          pushProducer(itemKey, `$[0].${itemKey}`);
        }
        if (itemIds.some((k) => k.toLowerCase() === 'id')) {
          emitAliasesForBareId('$[0].id', itemIds);
        }
        continue;
      }

      const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
      const topLevelIds = Object.keys(props).filter((propName) => isIdFieldName(propName));
      for (const propName of topLevelIds) {
        pushProducer(propName, `$.${propName}`);
      }
      if (topLevelIds.some((k) => k.toLowerCase() === 'id')) {
        emitAliasesForBareId('$.id', topLevelIds);
      }

      // Collection list or single-entity envelope wrapper (e.g. { items: [...] } or { data: { id: "..." } })
      if (topLevelIds.length === 0) {
        for (const [wrapKey, wrapSchema] of Object.entries(props)) {
          if (wrapSchema?.type === 'array' && wrapSchema.items && typeof wrapSchema.items === 'object') {
            const itemProps = ((wrapSchema.items as Record<string, unknown>).properties ?? {}) as Record<string, unknown>;
            const itemIds = Object.keys(itemProps).filter((k) => isIdFieldName(k));
            for (const itemPropName of itemIds) {
              pushProducer(itemPropName, `$.${wrapKey}[0].${itemPropName}`);
            }
            if (itemIds.some((k) => k.toLowerCase() === 'id')) {
              emitAliasesForBareId(`$.${wrapKey}[0].id`, itemIds);
            }
          } else if (
            (wrapSchema?.type === 'object' || wrapSchema?.properties) &&
            wrapSchema.properties &&
            typeof wrapSchema.properties === 'object'
          ) {
            const subProps = wrapSchema.properties as Record<string, unknown>;
            const subIds = Object.keys(subProps).filter((k) => isIdFieldName(k));
            for (const subPropName of subIds) {
              pushProducer(subPropName, `$.${wrapKey}.${subPropName}`);
            }
            if (subIds.some((k) => k.toLowerCase() === 'id')) {
              emitAliasesForBareId(`$.${wrapKey}.id`, subIds);
            }
          }
        }
      }
    }
  }
  return producers;
}

function rankProducerForField(fieldName: string, p: ProducerEntry, consumerPath: string): number {
  const stem = extractInputStem(fieldName, consumerPath);
  const cleanPath = p.path.toLowerCase().replace(/\/+$/, '');
  const pathHasStem = Boolean(stem) && (p.collectionStem === stem || cleanPath.includes(`/${stem}`));

  // Require resource stem compatibility so generic "id" never cross-links unrelated resources (e.g. Users -> Activities)
  if (stem && !pathHasStem) {
    return -9999;
  }

  let score = 0;
  if (stem && p.collectionStem === stem) score += 120;
  else if (pathHasStem) score += 60;

  if (p.method === 'POST' && p.pathParamCount === 0) {
    score += p.has201 || p.requiresAuth ? 85 : 45;
  } else if (p.method === 'GET' && p.pathParamCount === 0) {
    score += p.requiredInputCount === 0 ? 55 : 35;
  }

  score -= p.requiredInputCount * 5;
  score -= p.pathParamCount * 30;
  return score;
}

export interface ParseSpecOptions {
  sourceUrl?: string;
  baseUrlOverride?: string;
  versionLabel?: string;
  id?: string;
}

export function parseOpenApiSpec(
  rawInput: string | Record<string, unknown>,
  options: ParseSpecOptions = {},
): SpecRecord {
  let doc: Record<string, unknown>;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    doc = trimmed.startsWith('{')
      ? JSON.parse(trimmed)
      : (YAML.parse(trimmed, { maxAliasCount: -1 }) as Record<string, unknown>);
  } else {
    doc = rawInput;
  }

  if (!doc || typeof doc !== 'object' || (!doc.openapi && !doc.swagger)) {
    throw new Error('Invalid OpenAPI/Swagger specification: missing "openapi" or "swagger" field.');
  }

  const info = (doc.info ?? {}) as Record<string, unknown>;
  const servers = Array.isArray(doc.servers) ? (doc.servers as Record<string, unknown>[]) : [];
  let baseUrl = options.baseUrlOverride?.trim() || '';

  if (!baseUrl && servers.length > 0 && typeof servers[0].url === 'string') {
    const sUrl = servers[0].url.trim();
    if (sUrl.startsWith('http://') || sUrl.startsWith('https://')) {
      baseUrl = sUrl;
    } else if (options.sourceUrl) {
      baseUrl = new URL(sUrl, options.sourceUrl).toString().replace(/\/+$/, '');
    }
  }
  // Swagger 2.0 host + basePath support
  if (!baseUrl && typeof doc.host === 'string' && doc.host.trim()) {
    const schemes = Array.isArray(doc.schemes) ? (doc.schemes as string[]) : [];
    const proto =
      schemes[0] ||
      (options.sourceUrl ? new URL(options.sourceUrl).protocol.replace(':', '') : 'https');
    const basePath = typeof doc.basePath === 'string' ? doc.basePath : '';
    baseUrl = `${proto}://${doc.host.trim()}${basePath}`;
  }
  if (!baseUrl && options.sourceUrl) {
    baseUrl = new URL(options.sourceUrl).origin;
  }
  if (!baseUrl) {
    baseUrl = 'http://localhost:3000';
  }
  baseUrl = baseUrl.replace(/\/+$/, '');

  const rawSecuritySchemes = (
    doc.securityDefinitions ??
    ((doc.components as Record<string, unknown> | undefined)?.securitySchemes as Record<string, unknown> | undefined) ??
    {}
  ) as Record<string, Record<string, unknown>>;

  const resolveAuthHeader = (secList: unknown): ParsedOperation['authHeader'] => {
    if (!Array.isArray(secList) || secList.length === 0) return undefined;
    let fallbackApiKeyHeader: ParsedOperation['authHeader'];
    for (const secReq of secList) {
      if (!secReq || typeof secReq !== 'object') continue;
      for (const schemeName of Object.keys(secReq as Record<string, unknown>)) {
        const scheme = resolveRef(rawSecuritySchemes[schemeName], doc);
        const sType = String(scheme.type || '').toLowerCase();
        if (sType === 'http' && String(scheme.scheme || '').toLowerCase() === 'bearer') {
          return { headerName: 'Authorization', valueTemplate: 'Bearer {{authToken}}' };
        }
        if (sType === 'apikey' && String(scheme.in || '').toLowerCase() === 'header' && typeof scheme.name === 'string') {
          const hName = scheme.name;
          const isBearer = hName.toLowerCase() === 'authorization' && /bearer/i.test(String(scheme.description || ''));
          fallbackApiKeyHeader = {
            headerName: hName,
            valueTemplate: isBearer ? 'Bearer {{authToken}}' : '{{authToken}}',
          };
        }
      }
    }
    return fallbackApiKeyHeader;
  };

  const paths = (doc.paths ?? {}) as Record<string, Record<string, unknown>>;
  const operations: ParsedOperation[] = [];

  for (const [pathStr, pathItem] of Object.entries(paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    const pathLevelParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

    for (const methodLower of ['get', 'post', 'put', 'patch', 'delete']) {
      const rawOp = pathItem[methodLower];
      if (!rawOp || typeof rawOp !== 'object') continue;
      const op = rawOp as Record<string, unknown>;
      const method = methodLower.toUpperCase() as HttpMethod;
      if (!HTTP_METHODS.includes(method)) continue;

      const operationId =
        typeof op.operationId === 'string' && op.operationId.trim()
          ? op.operationId.trim()
          : `${methodLower}_${pathStr.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`;

      const mergedParams = [...pathLevelParams, ...(Array.isArray(op.parameters) ? op.parameters : [])];
      const pathParams: FieldConstraint[] = [];
      const queryParams: FieldConstraint[] = [];
      const exampleParams: Record<string, unknown> = {};

      let requestContentType: string | undefined;
      let requestBodySchema: Record<string, unknown> | undefined;
      const bodyFields: FieldConstraint[] = [];
      let disallowAdditionalProperties = false;
      let exampleBody: unknown;

      for (const rawP of mergedParams) {
        const p = resolveRef(rawP, doc);
        const name = String(p.name || '');
        const rawLoc = String(p.in || 'query');
        // Swagger 2.0 formData parameter support
        if (rawLoc === 'formData') {
          if (String(p.type || '').toLowerCase() === 'file') continue;
          if (!requestContentType) requestContentType = 'application/x-www-form-urlencoded';
          const pSchema = resolveRef(p.schema ?? p, doc);
          bodyFields.push(
            buildFieldConstraint(
              name,
              'body',
              pSchema,
              Boolean(p.required),
              typeof p.description === 'string' ? p.description : undefined,
            ),
          );
          continue;
        }
        const loc = rawLoc as FieldConstraint['in'];
        // Swagger 2.0 body parameter support
        if (loc === 'body') {
          if (!requestBodySchema && p.schema) {
            requestBodySchema = flattenAllOfSchema(resolveRef(p.schema, doc));
            if (requestBodySchema.additionalProperties === false) {
              disallowAdditionalProperties = true;
            }
            const reqSet = new Set<string>(
              Array.isArray(requestBodySchema.required) ? (requestBodySchema.required as string[]) : [],
            );
            const props = (requestBodySchema.properties ?? {}) as Record<string, Record<string, unknown>>;
            for (const [fName, fSchema] of Object.entries(props)) {
              bodyFields.push(buildFieldConstraint(fName, 'body', fSchema, reqSet.has(fName)));
            }
          }
          continue;
        }
        const pSchema = resolveRef(p.schema ?? p, doc);
        const ex = extractExampleFromMediaOrParam(p);
        if (ex !== undefined) exampleParams[name] = ex;
        const constraint = buildFieldConstraint(
          name,
          loc,
          pSchema,
          Boolean(p.required || loc === 'path'),
          typeof p.description === 'string' ? p.description : undefined,
        );
        if (loc === 'path') pathParams.push(constraint);
        else if (loc === 'query') queryParams.push(constraint);
      }

      if (op.requestBody) {
        const rb = resolveRef(op.requestBody, doc);
        const content = (rb.content ?? {}) as Record<string, Record<string, unknown>>;
        requestContentType = 'application/json' in content ? 'application/json' : Object.keys(content)[0];
        const jsonMedia = content['application/json'] ?? Object.values(content)[0];
        if (jsonMedia && typeof jsonMedia === 'object') {
          exampleBody = extractExampleFromMediaOrParam(jsonMedia);
          requestBodySchema = flattenAllOfSchema(resolveRef(jsonMedia.schema ?? {}, doc));
          if (requestBodySchema.additionalProperties === false) {
            disallowAdditionalProperties = true;
          }
          const reqSet = new Set<string>(
            Array.isArray(requestBodySchema.required) ? (requestBodySchema.required as string[]) : [],
          );
          const props = (requestBodySchema.properties ?? {}) as Record<string, Record<string, unknown>>;
          for (const [fName, fSchema] of Object.entries(props)) {
            bodyFields.push(buildFieldConstraint(fName, 'body', fSchema, reqSet.has(fName)));
          }
        }
      }

      const rawResponses = (op.responses ?? {}) as Record<string, unknown>;
      const responseStatuses = Object.keys(rawResponses).sort();
      const responseSchemas: Record<string, Record<string, unknown>> = {};
      let response409Desc: string | undefined;

      for (const [status, rawResp] of Object.entries(rawResponses)) {
        const r = resolveRef(rawResp, doc);
        if (status === '409' && typeof r.description === 'string') {
          response409Desc = r.description;
        }
        const rContent = (r.content ?? {}) as Record<string, Record<string, unknown>>;
        const rJson = rContent['application/json'] ?? Object.values(rContent)[0];
        if (rJson && typeof rJson === 'object' && rJson.schema) {
          responseSchemas[status] = resolveRef(rJson.schema, doc);
        } else if (r.schema && typeof r.schema === 'object') {
          responseSchemas[status] = resolveRef(r.schema, doc);
        }
      }

      const description = typeof op.description === 'string' ? op.description : '';
      const hasConflict409 = responseStatuses.includes('409');
      const effectiveSecurity = Array.isArray(op.security) ? op.security : doc.security;
      const authHeader = resolveAuthHeader(effectiveSecurity);

      operations.push({
        operationId,
        method,
        path: pathStr,
        tags: Array.isArray(op.tags) ? (op.tags as string[]) : [pathStr.split('/')[3] || 'default'],
        summary: typeof op.summary === 'string' ? op.summary : operationId,
        description,
        pathParams,
        queryParams,
        requestContentType,
        requestBodySchema,
        bodyFields,
        disallowAdditionalProperties,
        responseStatuses,
        responseSchemas,
        hasConflict409,
        stateHints: extractStateHints(description, hasConflict409, response409Desc),
        candidateLinks: [],
        authHeader,
        exampleBody,
        exampleParams: Object.keys(exampleParams).length > 0 ? exampleParams : undefined,
      });
    }
  }

  // Build Layer 1 Structural Candidate Graph
  const producers = collectProducers(operations);
  for (const op of operations) {
    const bodyIdInputs = op.bodyFields
      .filter((f) => {
        if (!isIdFieldName(f.name, f.format)) return false;
        // Collection POSTs do not need an upstream step to supply their own entity primary-key "id"
        if (op.method === 'POST' && op.pathParams.length === 0 && f.name.toLowerCase() === 'id') {
          return false;
        }
        return true;
      })
      .map((f) => f.name);

    const idInputs = [...op.pathParams.map((p) => p.name), ...bodyIdInputs];
    for (const inputName of Array.from(new Set(idInputs))) {
      const matching = producers
        .filter((p) => p.fieldName.toLowerCase() === inputName.toLowerCase() && p.operationId !== op.operationId)
        .filter((p) => rankProducerForField(inputName, p, op.path) > 0)
        .sort((a, b) => rankProducerForField(inputName, b, op.path) - rankProducerForField(inputName, a, op.path));

      if (matching.length > 0) {
        const best = matching[0];
        const bestScore = rankProducerForField(inputName, best, op.path);
        op.candidateLinks.push({
          paramName: inputName,
          sourceOperationId: best.operationId,
          sourceMethod: best.method,
          sourcePath: best.path,
          responseJsonPath: best.jsonPath,
          confidence: bestScore >= 120 ? 'HIGH' : 'MEDIUM',
          reason: `Matched input "${inputName}" with ${best.method} ${best.path} (${best.jsonPath})`,
        });
      }
    }
  }

  return {
    id: options.id || `spec_${crypto.randomUUID().slice(0, 8)}`,
    title: typeof info.title === 'string' ? info.title : 'Imported OpenAPI Spec',
    versionLabel: options.versionLabel || (typeof info.version === 'string' ? info.version : '1.0.0'),
    openApiVersion: String(doc.openapi || doc.swagger || '3.0.0'),
    specVersion: typeof info.version === 'string' ? info.version : '1.0.0',
    baseUrl,
    sourceUrl: options.sourceUrl,
    operations,
    rawSpec: doc,
    importedAt: new Date().toISOString(),
  };
}
