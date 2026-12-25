import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  DependencyFootprint,
  ExecutionStep,
  FieldConstraint,
  HttpMethod,
  OperationTouchpoint,
  ParsedOperation,
  PrerequisiteRecipe,
  SpecRecord,
  TestAssertion,
  TestCase,
  TestCategory,
  VariableExtraction,
} from '../../../shared/types.ts';

const CAT_SHORT: Record<TestCategory, string> = {
  POSITIVE: 'POS',
  NEGATIVE: 'NEG',
  BOUNDARY: 'BND',
  STATEFUL: 'STF',
  SECURITY: 'SEC',
};

export function toTemplatedPath(openApiPath: string): string {
  // Collapse any over-wrapped {{{var}}} to {{var}}, then wrap single-braced OpenAPI {param} only
  return openApiPath
    .replace(/\{\{+\s*([^{}]+?)\s*\}\}+/g, '{{$1}}')
    .replace(/(?<!\{)\{([^{}]+)\}(?!\})/g, '{{$1}}');
}

export function sanitizeAiPathOverride(opPath: string, rawOverride?: string): string {
  const defaultTemplated = toTemplatedPath(opPath);
  if (!rawOverride || typeof rawOverride !== 'string') return defaultTemplated;

  let cleaned = rawOverride.trim();
  if (!cleaned) return defaultTemplated;

  // Strip accidental {{baseUrl}} or scheme://host prefix injected by LLM
  cleaned = cleaned.replace(/^\{\{\s*baseUrl\s*\}\}/i, '');
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const u = new URL(cleaned);
      cleaned = u.pathname + u.search;
    } catch {
      return defaultTemplated;
    }
  }

  const qIdx = cleaned.indexOf('?');
  const pathPart = (qIdx >= 0 ? cleaned.slice(0, qIdx) : cleaned).replace(/["'`]+/g, '');
  const rawQuery = qIdx >= 0 ? cleaned.slice(qIdx) : '';
  const queryPart = rawQuery.replace(/(%22|["'`])/gi, '');

  const expectedSegs = opPath.split('/').filter(Boolean);
  const actualSegs = pathPart.split('/').filter(Boolean);

  // Repair bare single-value ID override (e.g. "1" or "/1" for "/api/v1/Activities/{id}")
  const paramSegIndices = expectedSegs
    .map((seg, idx) => (/^\{[^}]+\}$/.test(seg) ? idx : -1))
    .filter((idx) => idx >= 0);

  if (actualSegs.length === 1 && paramSegIndices.length === 1 && expectedSegs.length > 1) {
    const repaired = [...expectedSegs];
    repaired[paramSegIndices[0]] = actualSegs[0];
    return toTemplatedPath('/' + repaired.join('/') + queryPart);
  }

  if (actualSegs.length !== expectedSegs.length) {
    return defaultTemplated + queryPart;
  }
  for (let i = 0; i < expectedSegs.length; i += 1) {
    const exp = expectedSegs[i];
    if (!/^\{[^}]+\}$/.test(exp) && exp.toLowerCase() !== actualSegs[i].toLowerCase()) {
      return defaultTemplated + queryPart;
    }
  }

  return toTemplatedPath('/' + actualSegs.join('/') + queryPart);
}

function isIdFieldName(name: string, format?: string): boolean {
  return format === 'uuid' || /id$/i.test(name) || /^id[A-Z]/.test(name);
}

function extractPathParamNames(pathTemplate: string): string[] {
  const matches = pathTemplate.matchAll(/\{\{?([a-zA-Z0-9_]+)\}?\}/g);
  return Array.from(new Set(Array.from(matches, (m) => m[1]).filter((n) => !n.startsWith('$'))));
}

function synthesizeFromRawSchema(raw: Record<string, unknown> | undefined, fieldName: string): unknown {
  if (!raw || typeof raw !== 'object') return 'test_val';
  const t =
    typeof raw.type === 'string'
      ? raw.type
      : raw.properties
        ? 'object'
        : raw.items
          ? 'array'
          : 'string';
  const fc: FieldConstraint = {
    name: fieldName,
    in: 'body',
    type: t,
    required: false,
    format: typeof raw.format === 'string' ? raw.format : undefined,
    enum: Array.isArray(raw.enum) ? raw.enum : undefined,
    example: raw.example,
    minimum: typeof raw.minimum === 'number' ? raw.minimum : undefined,
    maximum: typeof raw.maximum === 'number' ? raw.maximum : undefined,
    minLength: typeof raw.minLength === 'number' ? raw.minLength : undefined,
    maxLength: typeof raw.maxLength === 'number' ? raw.maxLength : undefined,
    itemsSchema:
      t === 'array' && raw.items && typeof raw.items === 'object'
        ? (raw.items as Record<string, unknown>)
        : undefined,
    propertiesSchema:
      t === 'object' && raw.properties && typeof raw.properties === 'object'
        ? (raw.properties as Record<string, Record<string, unknown>>)
        : undefined,
  };
  return synthesizeTypedLiteral(fc);
}

function synthesizeTypedLiteral(field?: FieldConstraint): unknown {
  if (!field) return 1;
  if (field.constValue !== undefined) return field.constValue;
  if (Array.isArray(field.enum) && field.enum.length > 0) return field.enum[0];
  const lower = field.name.toLowerCase();
  if (
    field.example !== undefined &&
    field.example !== null &&
    field.format !== 'email' &&
    !lower.includes('email') &&
    !isIdFieldName(field.name, field.format)
  ) {
    return field.example;
  }
  if (field.type === 'array') {
    const singularName = field.name.replace(/s$/i, '') || 'item';
    return [synthesizeFromRawSchema(field.itemsSchema, singularName)];
  }
  if (field.type === 'object') {
    const out: Record<string, unknown> = {};
    if (field.propertiesSchema) {
      for (const [k, s] of Object.entries(field.propertiesSchema).slice(0, 3)) {
        out[k] = synthesizeFromRawSchema(s, k);
      }
    }
    return out;
  }
  if (field.format === 'uuid') return '{{$randomUuid}}';
  if (field.format === 'email' || lower.includes('email')) return '{{$uniqueEmail}}';
  if (field.format === 'date-time') return '2026-12-12T12:00:00Z';
  if (field.format === 'date') return '2026-12-12';
  if (field.format === 'uri' || field.format === 'url' || lower.includes('url') || lower.includes('uri')) {
    return 'https://example.com/resource';
  }
  if (field.type === 'integer' || field.type === 'number') {
    const min =
      field.minimum !== undefined
        ? field.minimum
        : field.exclusiveMinimum !== undefined
          ? Math.floor(field.exclusiveMinimum) + 1
          : 1;
    const max = field.maximum !== undefined ? field.maximum : min + 10;
    const candidate = min <= 2 && max >= 2 ? 2 : min;
    return field.type === 'integer' ? Math.trunc(candidate) : candidate;
  }
  if (field.type === 'boolean') return true;
  if (lower.includes('username')) return 'user_{{$runId}}';
  if (lower.includes('name')) return 'Test User {{$runId}}';
  if (lower.includes('phone')) return '0901234567';

  const minLen = field.minLength ?? 1;
  const base = 'test_val';
  if (base.length >= minLen && (!field.maxLength || base.length <= field.maxLength)) {
    return base;
  }
  return 'a'.repeat(Math.max(1, minLen));
}

export function synthesizeValidFieldValue(field: FieldConstraint): unknown {
  if (field.constValue !== undefined) return field.constValue;
  if (Array.isArray(field.enum) && field.enum.length > 0) return field.enum[0];
  if (field.type === 'array' || field.type === 'object') {
    return synthesizeTypedLiteral(field);
  }
  if (field.format === 'uuid' || isIdFieldName(field.name)) {
    return `{{${field.name}}}`;
  }
  return synthesizeTypedLiteral(field);
}

function buildDefaultHeaders(op: ParsedOperation): Record<string, string> | undefined {
  if (op.requestContentType && !op.requestContentType.includes('json')) {
    return { 'Content-Type': op.requestContentType };
  }
  return undefined;
}

export function buildValidBody(
  op: ParsedOperation,
): Record<string, unknown> | unknown[] | string | undefined {
  if (
    op.requestContentType &&
    !op.requestContentType.includes('json') &&
    !op.requestContentType.includes('x-www-form-urlencoded')
  ) {
    return 'BINARY_TEST_PAYLOAD';
  }
  const isCollectionPost = op.method === 'POST' && op.pathParams.length === 0;
  const has201 = op.responseStatuses.includes('201');
  const linkedFieldNames = new Set(op.candidateLinks.map((l) => l.paramName.toLowerCase()));

  if (op.bodyFields.length === 0) {
    if (op.requestBodySchema?.type === 'array') {
      const items = op.requestBodySchema.items as Record<string, unknown> | undefined;
      const itemProps = (items?.properties ?? {}) as Record<string, Record<string, unknown>>;
      if (Object.keys(itemProps).length > 0) {
        const sampleItem: Record<string, unknown> = {};
        for (const [k, s] of Object.entries(itemProps).slice(0, 4)) {
          sampleItem[k] = k.toLowerCase() === 'id' ? 1 : synthesizeFromRawSchema(s, k);
        }
        return [sampleItem];
      }
      return [];
    }
    return undefined;
  }
  const body: Record<string, unknown> = {};
  const hasAnyRequired = op.bodyFields.some((f) => f.required);
  for (const field of op.bodyFields) {
    const lowerName = field.name.toLowerCase();
    const isSelfPrimaryKey = isCollectionPost && lowerName === 'id';
    if (isSelfPrimaryKey) {
      if (!has201 && (field.type === 'integer' || field.type === 'number')) {
        body[field.name] = '{{$randomInt}}';
      } else if (field.required) {
        body[field.name] = synthesizeTypedLiteral(field);
      }
      continue;
    }

    const isLinked = linkedFieldNames.has(lowerName);
    if (field.required || isLinked || (!hasAnyRequired && Object.keys(body).length < 4) || op.bodyFields.length <= 3) {
      body[field.name] = synthesizeValidFieldValue(field);
    }
  }
  return body;
}

function inferExtractionsForOperation(op: ParsedOperation): VariableExtraction[] {
  const extractions: VariableExtraction[] = [];
  const isCollectionPost = op.method === 'POST' && op.pathParams.length === 0;
  const inputParamNames = new Set(
    [...op.pathParams.map((p) => p.name), ...op.bodyFields.map((f) => f.name)].map((n) =>
      n.toLowerCase(),
    ),
  );

  for (const status of ['201', '200']) {
    const schema = op.responseSchemas[status];
    if (!schema) continue;

    if (schema.type === 'array' && schema.items && typeof schema.items === 'object') {
      const itemProps = ((schema.items as Record<string, unknown>).properties ?? {}) as Record<string, unknown>;
      for (const itemKey of Object.keys(itemProps)) {
        if (isIdFieldName(itemKey)) {
          extractions.push({ variableName: itemKey, jsonPath: `$[0].${itemKey}` });
        }
      }
      if (extractions.length > 0) break;
    }

    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    const topLevelIds = Object.keys(props).filter((k) => isIdFieldName(k));

    if (topLevelIds.length > 0) {
      // Extract newly produced entity IDs (also allow collection POSTs whose DTO includes optional "id")
      for (const key of topLevelIds) {
        if (!inputParamNames.has(key.toLowerCase()) || (isCollectionPost && key.toLowerCase() === 'id')) {
          extractions.push({ variableName: key, jsonPath: `$.${key}` });
        }
      }
      if (extractions.length > 0) break;
    }

    // Pure collection list wrapper (no top-level entity ID, e.g. ProductList { items: [...], total })
    for (const [wrapKey, wrapVal] of Object.entries(props)) {
      if (wrapVal?.type === 'array' && wrapVal.items && typeof wrapVal.items === 'object') {
        const itemProps = ((wrapVal.items as Record<string, unknown>).properties ?? {}) as Record<string, unknown>;
        for (const itemKey of Object.keys(itemProps)) {
          if (isIdFieldName(itemKey)) {
            extractions.push({ variableName: itemKey, jsonPath: `$.${wrapKey}[0].${itemKey}` });
          }
        }
      }
    }
    if (extractions.length > 0) break;
  }
  return extractions;
}

function makeStepFromOperation(op: ParsedOperation, labelPrefix = 'Setup'): ExecutionStep {
  const expectedStatus = op.responseStatuses.includes('201') ? 201 : 200;
  return {
    id: `step_${op.operationId}_${crypto.randomUUID().slice(0, 6)}`,
    label: `${labelPrefix}: ${op.summary || op.operationId}`,
    operationId: op.operationId,
    method: op.method,
    path: toTemplatedPath(op.path),
    headers: buildDefaultHeaders(op),
    body: buildValidBody(op),
    expectedStatus,
    extractions: inferExtractionsForOperation(op),
  };
}

function findCleanupOperation(
  entityIdName: string,
  creatorPath: string,
  allOps: ParsedOperation[],
): ParsedOperation | undefined {
  const cleanCreator = creatorPath.replace(/\/+$/, '').toLowerCase();
  return allOps.find((candidate) => {
    const p = candidate.path.toLowerCase();
    if (!p.startsWith(cleanCreator + '/')) return false;
    const hasParam = candidate.pathParams.some((pp) => pp.name.toLowerCase() === entityIdName.toLowerCase());
    if (!hasParam) return false;
    return candidate.method === 'DELETE' || (candidate.method === 'POST' && p.endsWith('/cancel'));
  });
}

export function synthesizePrerequisiteRecipes(spec: SpecRecord): PrerequisiteRecipe[] {
  const opMap = new Map<string, ParsedOperation>(spec.operations.map((o) => [o.operationId, o]));

  function resolveStepsForOp(
    targetOp: ParsedOperation,
    visited = new Set<string>(),
  ): ExecutionStep[] {
    if (visited.has(targetOp.operationId)) return [];
    const nextVisited = new Set(visited);
    nextVisited.add(targetOp.operationId);

    const orderedOps: ParsedOperation[] = [];
    const addedIds = new Set<string>();
    const requestedExtractions = new Map<string, VariableExtraction[]>();

    const registerExtraction = (opId: string, ext: VariableExtraction) => {
      const list = requestedExtractions.get(opId) ?? [];
      if (!list.some((e) => e.variableName === ext.variableName)) {
        list.push(ext);
        requestedExtractions.set(opId, list);
      }
    };

    const pushUniqueOp = (opToAdd: ParsedOperation) => {
      if (addedIds.has(opToAdd.operationId) || opToAdd.operationId === targetOp.operationId) return;
      for (const preStep of resolveStepsForOp(opToAdd, nextVisited)) {
        const preOp = preStep.operationId ? opMap.get(preStep.operationId) : undefined;
        if (preOp) {
          for (const ex of preStep.extractions) registerExtraction(preOp.operationId, ex);
          if (!addedIds.has(preOp.operationId)) {
            addedIds.add(preOp.operationId);
            orderedOps.push(preOp);
          }
        }
      }
      if (!addedIds.has(opToAdd.operationId)) {
        addedIds.add(opToAdd.operationId);
        orderedOps.push(opToAdd);
      }
    };

    for (const link of targetOp.candidateLinks) {
      const producer = opMap.get(link.sourceOperationId);
      if (!producer) continue;
      registerExtraction(producer.operationId, {
        variableName: link.paramName,
        jsonPath: link.responseJsonPath,
      });
      pushUniqueOp(producer);

      // General state-transition rule: if producer creates an empty container (e.g. "zero items" / "empty")
      // and targetOp description requires "nonempty" / "items" or mentions a sub-resource mutator on producer.path,
      // include the sub-resource PUT/POST mutator (and its own prerequisites).
      const needsPopulatedState =
        /\b(nonempty|non-empty|items)\b/i.test(targetOp.description) ||
        /\b(zero items|empty)\b/i.test(producer.description);

      if (needsPopulatedState && targetOp.hasConflict409) {
        const basePrefix = producer.path.replace(/\/+$/, '') + `/`;
        const mutator = spec.operations.find(
          (cand) =>
            cand.operationId !== targetOp.operationId &&
            cand.operationId !== producer.operationId &&
            (cand.method === 'PUT' || cand.method === 'POST') &&
            cand.path.startsWith(basePrefix) &&
            !cand.path.endsWith('/cancel'),
        );
        if (mutator) {
          pushUniqueOp(mutator);
        }
      }
    }

    return orderedOps.map((o) => {
      const step = makeStepFromOperation(o, 'Setup');
      const requiredExts = requestedExtractions.get(o.operationId) ?? [];
      for (const reqExt of requiredExts) {
        if (!step.extractions.some((e) => e.variableName === reqExt.variableName)) {
          step.extractions.push(reqExt);
        }
      }
      return step;
    });
  }

  return spec.operations.map((op) => {
    const steps = resolveStepsForOp(op);
    const teardownSteps: ExecutionStep[] = [];

    // Discover cleanup operations for entities created either in setup or by target op itself
    const producedEntities: { varName: string; creatorPath: string }[] = [];
    for (const st of steps) {
      const stOp = st.operationId ? opMap.get(st.operationId) : undefined;
      if (stOp && stOp.method === 'POST') {
        for (const ex of st.extractions) {
          producedEntities.push({ varName: ex.variableName, creatorPath: stOp.path });
        }
      }
    }
    if (op.method === 'POST' && !op.path.endsWith('/cancel')) {
      for (const ex of inferExtractionsForOperation(op)) {
        producedEntities.push({ varName: ex.variableName, creatorPath: op.path });
      }
    }

    const addedCleanups = new Set<string>();
    for (const ent of producedEntities) {
      const cleanupOp = findCleanupOperation(ent.varName, ent.creatorPath, spec.operations);
      if (cleanupOp && cleanupOp.operationId !== op.operationId && !addedCleanups.has(cleanupOp.operationId)) {
        addedCleanups.add(cleanupOp.operationId);
        teardownSteps.push({
          ...makeStepFromOperation(cleanupOp, 'Teardown'),
          extractions: [],
        });
      }
    }

    return {
      id: `rcp_${spec.id}_${op.operationId}`,
      specId: spec.id,
      operationId: op.operationId,
      versionLabel: spec.versionLabel,
      name: `${op.operationId} (${spec.versionLabel} Setup Recipe)`,
      description:
        steps.length === 0
          ? 'No upstream prerequisites required.'
          : `Auto-synthesized ${steps.length}-step state-aware setup chain: ${steps.map((s) => s.operationId).join(' -> ')}`,
      steps,
      teardownSteps,
      source: 'SCHEMA',
      verifiedStatus: 'UNVERIFIED',
    };
  });
}

async function runGeminiStructuredJson(
  apiKey: string,
  model: string,
  prompt: string,
  schema: Record<string, unknown>,
  timeoutMs = 25000,
): Promise<string> {
  const ai = new GoogleGenAI({ apiKey });
  const attemptOnce = async (): Promise<string> => {
    const interaction = await ai.interactions.create(
      {
        model,
        input: prompt,
        generation_config: { seed: 42 },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
      },
      {
        retries: { strategy: 'none' },
        timeout_ms: timeoutMs,
      },
    );
    return interaction.output_text || '[]';
  };

  try {
    return await attemptOnce();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Retry once on transient 503 overload; never retry 429 quota limits so Free Tier daily budget is preserved.
    if (!/429|quota|rate limit|too_many_requests/i.test(msg) && /503|high demand|service_unavailable/i.test(msg)) {
      await new Promise((r) => setTimeout(r, 1500));
      return await attemptOnce();
    }
    throw err;
  }
}

export async function refineRecipesWithAi(
  spec: SpecRecord,
  baseRecipes: PrerequisiteRecipe[],
  options: { apiKey?: string; model?: string; timeoutMs?: number } = {},
): Promise<{ recipes: PrerequisiteRecipe[]; usedAi: boolean; note?: string }> {
  const apiKey = options.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim() || '';
  const model = 'gemini-4-hydrogen';
  const statefulOps = spec.operations.filter((o) => o.hasConflict409 || o.stateHints.length > 0);
  if (!apiKey || statefulOps.length === 0) {
    return { recipes: baseRecipes, usedAi: false };
  }

  try {
    const opMap = new Map(spec.operations.map((o) => [o.operationId, o]));
    const summaryInput = statefulOps.map((o) => ({
      operationId: o.operationId,
      method: o.method,
      path: o.path,
      description: o.description,
      stateHints: o.stateHints,
      currentSetupOps:
        baseRecipes.find((r) => r.operationId === o.operationId)?.steps.map((s) => s.operationId) ?? [],
    }));
    const allOpsCatalog = spec.operations.map((o) => ({
      operationId: o.operationId,
      method: o.method,
      path: o.path,
      summary: o.summary,
    }));

    const prompt = `You are an OpenAPI Stateful Precondition Analyzer.
Review stateful operations (with 409 state hints) and their currentSetupOps.
Only if an operation requires an additional existing mutator operation from allOpsCatalog before execution (for example populating an empty container before checkout) that is missing from currentSetupOps, return it in missingSetupOpIds. If currentSetupOps is already complete, return an empty array for missingSetupOpIds.
Stateful Operations: ${JSON.stringify(summaryInput)}
All Operations Catalog: ${JSON.stringify(allOpsCatalog)}`;

    const raw = await runGeminiStructuredJson(
      apiKey,
      model,
      prompt,
      {
        type: 'array',
        items: {
          type: 'object',
          required: ['operationId', 'missingSetupOpIds'],
          properties: {
            operationId: { type: 'string' },
            missingSetupOpIds: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      options.timeoutMs ?? 18000,
    );

    const parsed = JSON.parse(raw) as Array<{ operationId: string; missingSetupOpIds: string[] }>;
    const patchMap = new Map(parsed.map((p) => [p.operationId, p.missingSetupOpIds || []]));

    const refined = baseRecipes.map((rcp) => {
      const additions = patchMap.get(rcp.operationId) || [];
      const validNewOps = additions
        .map((id) => opMap.get(id))
        .filter(
          (op): op is ParsedOperation =>
            Boolean(op) &&
            op!.operationId !== rcp.operationId &&
            !rcp.steps.some((s) => s.operationId === op!.operationId),
        );
      if (validNewOps.length === 0) {
        return statefulOps.some((o) => o.operationId === rcp.operationId)
          ? { ...rcp, source: 'HYBRID' as const }
          : rcp;
      }
      const extraSteps = validNewOps.map((op) => makeStepFromOperation(op, 'AI Setup'));
      const mergedSteps = [...rcp.steps, ...extraSteps];
      return {
        ...rcp,
        steps: mergedSteps,
        description: `Hybrid AI + Schema (${mergedSteps.length}-step state-aware setup): ${mergedSteps.map((s) => s.operationId).join(' -> ')}`,
        source: 'HYBRID' as const,
      };
    });

    return {
      recipes: refined,
      usedAi: true,
      note: `Verified stateful Prerequisite Recipes with Gemini (${model}).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      recipes: baseRecipes,
      usedAi: false,
      note: `AI recipe check skipped (${msg}); using deterministic Schema Prerequisite Recipes.`,
    };
  }
}

export function buildDependencyFootprint(
  tc: Pick<TestCase, 'operationId' | 'setupSteps' | 'request' | 'assertions' | 'teardownSteps'>,
  spec?: SpecRecord,
): DependencyFootprint {
  const safeAssertions = Array.isArray(tc.assertions) ? tc.assertions : [];
  const safeSetup = Array.isArray(tc.setupSteps) ? tc.setupSteps : [];
  const safeTeardown = Array.isArray(tc.teardownSteps) ? tc.teardownSteps : [];
  const assertedFields = safeAssertions
    .map((a) => a.target)
    .filter((t): t is string => Boolean(t));

  const expectedStatuses: number[] = [];
  for (const a of safeAssertions) {
    if (a.type === 'STATUS_CODE' && typeof a.expected === 'number') {
      expectedStatuses.push(a.expected);
    } else if (a.type === 'STATUS_IN' && Array.isArray(a.expected)) {
      for (const code of a.expected) {
        if (typeof code === 'number') expectedStatuses.push(code);
      }
    }
  }

  const targetBodyKeys =
    tc.request.body && typeof tc.request.body === 'object' && !Array.isArray(tc.request.body)
      ? Object.keys(tc.request.body as Record<string, unknown>)
      : [];
  const targetParams = [
    ...extractPathParamNames(tc.request.path),
    ...Object.keys(tc.request.query ?? {}),
  ];

  const targetTouchpoints: OperationTouchpoint = {
    operationId: tc.operationId,
    method: tc.request.method,
    path: spec?.operations.find((o) => o.operationId === tc.operationId)?.path || tc.request.path,
    sentFields: targetBodyKeys,
    params: Array.from(new Set(targetParams)),
    assertedResponseFields: Array.from(new Set(assertedFields)),
    expectedStatuses: Array.from(new Set(expectedStatuses)),
  };

  const mapStepToTouchpoint = (step: ExecutionStep): OperationTouchpoint => {
    const bodyKeys =
      step.body && typeof step.body === 'object' && !Array.isArray(step.body)
        ? Object.keys(step.body as Record<string, unknown>)
        : [];
    const params = [
      ...extractPathParamNames(step.path),
      ...Object.keys(step.query ?? {}),
    ];
    return {
      operationId: step.operationId || `${step.method}_${step.path}`,
      method: step.method,
      path: step.path,
      sentFields: bodyKeys,
      params: Array.from(new Set(params)),
      extractedPaths: step.extractions.map((e) => e.jsonPath),
    };
  };

  return {
    targetTouchpoints,
    setupTouchpoints: safeSetup.map(mapStepToTouchpoint),
    teardownTouchpoints: safeTeardown.map(mapStepToTouchpoint),
  };
}

function buildPositiveAssertions(op: ParsedOperation): TestAssertion[] {
  const successStatus = op.responseStatuses.includes('201') ? 201 : 200;
  const assertions: TestAssertion[] = [
    {
      id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
      type: 'STATUS_CODE',
      expected: successStatus,
      description: `HTTP status equals ${successStatus}`,
    },
  ];

  const schema = op.responseSchemas[String(successStatus)];
  if (schema && typeof schema === 'object') {
    const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;

    for (const reqField of required.slice(0, 6)) {
      assertions.push({
        id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
        type: 'JSON_PATH_EXISTS',
        target: `$.${reqField}`,
        description: `Response includes required field "${reqField}"`,
      });
    }

    for (const [pName, pSchema] of Object.entries(props)) {
      if (pSchema?.const !== undefined) {
        assertions.push({
          id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
          type: 'JSON_PATH_EQUALS',
          target: `$.${pName}`,
          expected: pSchema.const,
          description: `Field "${pName}" matches constant "${String(pSchema.const)}"`,
        });
      }
      if (pName === 'status' && Array.isArray(pSchema?.enum)) {
        if (op.path.endsWith('/cancel') && pSchema.enum.includes('CANCELLED')) {
          assertions.push({
            id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
            type: 'JSON_PATH_EQUALS',
            target: '$.status',
            expected: 'CANCELLED',
            description: 'Cancelled resource transitions to CANCELLED status',
          });
        } else if (op.method === 'POST' && required.includes('status') && pSchema.enum.length > 0) {
          assertions.push({
            id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
            type: 'JSON_PATH_EQUALS',
            target: '$.status',
            expected: pSchema.enum[0],
            description: `Newly created resource starts in "${String(pSchema.enum[0])}" status`,
          });
        }
      }
      if (pName === 'totalAmount' && pSchema?.exclusiveMinimum === 0) {
        assertions.push({
          id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
          type: 'JSON_PATH_GT',
          target: '$.totalAmount',
          expected: 0,
          description: 'totalAmount is strictly greater than 0',
        });
      }
    }
  }

  assertions.push({
    id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
    type: 'RESPONSE_TIME_MS_LT',
    expected: 10000,
    description: 'Response time under 10,000 ms',
  });
  return assertions;
}

function makeValidationErrorAssertion(expectedCodes: number[] = [400, 422]): TestAssertion[] {
  return [
    {
      id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
      type: 'STATUS_IN',
      expected: expectedCodes,
      description: `Validation rejected with HTTP ${expectedCodes.join(' or ')}`,
    },
  ];
}

const RUNTIME_BUILTINS = new Set(['$runId', '$uniqueEmail', '$freshEmail', '$randomUuid', '$randomInt', '$timestamp']);

function fillOrphanPlaceholders(
  node: unknown,
  providedVars: Set<string>,
  op: ParsedOperation,
): unknown {
  const resolveMissing = (key: string): unknown => {
    if (op.exampleParams && op.exampleParams[key] !== undefined) {
      return op.exampleParams[key];
    }
    const field =
      op.pathParams.find((p) => p.name === key) ??
      op.queryParams.find((q) => q.name === key) ??
      op.bodyFields.find((b) => b.name === key);
    return synthesizeTypedLiteral(field);
  };

  if (typeof node === 'string') {
    const exactMatch = node.match(/^\{\{([^}]+)\}\}$/);
    if (exactMatch) {
      const key = exactMatch[1].trim();
      if (RUNTIME_BUILTINS.has(key) || providedVars.has(key)) return node;
      return resolveMissing(key);
    }
    return node.replace(/\{\{([^}]+)\}\}/g, (raw, rawKey: string) => {
      const key = rawKey.trim();
      if (RUNTIME_BUILTINS.has(key) || providedVars.has(key)) return raw;
      return String(resolveMissing(key));
    });
  }
  if (Array.isArray(node)) {
    return node.map((item) => fillOrphanPlaceholders(item, providedVars, op));
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = fillOrphanPlaceholders(v, providedVars, op);
    }
    return out;
  }
  return node;
}

export function generateSchemaTestCases(
  spec: SpecRecord,
  recipes: PrerequisiteRecipe[],
  filterOperationIds?: string[],
): TestCase[] {
  const recipeMap = new Map<string, PrerequisiteRecipe>(recipes.map((r) => [r.operationId, r]));
  const now = new Date().toISOString();
  const generated: TestCase[] = [];

  const targetOps = filterOperationIds?.length
    ? spec.operations.filter((o) => filterOperationIds.includes(o.operationId))
    : spec.operations;

  for (const op of targetOps) {
    const recipe = recipeMap.get(op.operationId);
    const baseSetup = recipe ? recipe.steps : [];
    const baseTeardown = recipe ? recipe.teardownSteps : [];
    const templatedPath = toTemplatedPath(op.path);
    const defaultHeaders = buildDefaultHeaders(op);
    const rawValidBody = buildValidBody(op);
    const baseBody =
      rawValidBody && typeof rawValidBody === 'object' && !Array.isArray(rawValidBody)
        ? (rawValidBody as Record<string, unknown>)
        : undefined;
    const successCode = op.responseStatuses.includes('201') ? 201 : 200;

    const requiredQuery: Record<string, string> = {};
    for (const qp of op.queryParams.filter((q) => q.required)) {
      const val =
        op.exampleParams?.[qp.name] !== undefined
          ? op.exampleParams[qp.name]
          : qp.enum?.[0] !== undefined
            ? qp.enum[0]
            : synthesizeValidFieldValue(qp);
      requiredQuery[qp.name] = String(val);
    }

    const counters: Record<TestCategory, number> = {
      POSITIVE: 0,
      NEGATIVE: 0,
      BOUNDARY: 0,
      STATEFUL: 0,
      SECURITY: 0,
    };
    const pushCase = (
      partial: Omit<
        TestCase,
        'id' | 'specId' | 'stableId' | 'variant' | 'enabled' | 'dependencyFootprint' | 'createdAt' | 'updatedAt'
      >,
    ) => {
      // Only fall back when NO setup step extracts a referenced {{var}} (preserves real setup-chain assertions for Part 02)
      const providedVars = new Set<string>();
      for (const s of partial.setupSteps) {
        for (const ext of s.extractions) providedVars.add(ext.variableName);
      }
      const sanitizedRequest: TestCase['request'] = {
        ...partial.request,
        path: String(fillOrphanPlaceholders(partial.request.path, providedVars, op)),
        query: partial.request.query
          ? (fillOrphanPlaceholders(partial.request.query, providedVars, op) as Record<string, string>)
          : undefined,
        body:
          partial.request.body !== undefined
            ? fillOrphanPlaceholders(partial.request.body, providedVars, op)
            : undefined,
      };
      const cleanPartial = { ...partial, request: sanitizedRequest };

      counters[partial.category] += 1;
      const seq = String(counters[partial.category]).padStart(3, '0');
      const stableId = `TC-${op.operationId}-${CAT_SHORT[partial.category]}-${seq}`;
      const tc: TestCase = {
        ...cleanPartial,
        id: `tc_${crypto.randomUUID().slice(0, 10)}`,
        specId: spec.id,
        stableId,
        variant: 'V1_ORIGINAL',
        enabled: true,
        dependencyFootprint: buildDependencyFootprint(cleanPartial, spec),
        createdAt: now,
        updatedAt: now,
      };
      generated.push(tc);
    };

    // 1. POSITIVE happy path
    pushCase({
      operationId: op.operationId,
      recipeId: recipe?.id,
      useRecipeSetup: true,
      title: `${op.summary || op.operationId} — Valid Happy Path`,
      description: `Verify ${op.method} ${op.path} succeeds (${successCode}) with dynamically provisioned prerequisites.`,
      category: 'POSITIVE',
      setupSteps: baseSetup,
      request: {
        method: op.method,
        path: templatedPath,
        query: Object.keys(requiredQuery).length > 0 ? requiredQuery : undefined,
        headers: defaultHeaders,
        body: rawValidBody,
      },
      assertions: buildPositiveAssertions(op),
      teardownSteps: baseTeardown,
      source: 'SCHEMA',
    });

    // Optional query parameter positive filter test (e.g., listProducts?sku=...)
    for (const qp of op.queryParams) {
      const sampleVal =
        op.exampleParams?.[qp.name] !== undefined
          ? String(op.exampleParams[qp.name])
          : qp.enum?.[0] !== undefined
            ? String(qp.enum[0])
            : 'SAMPLE';
      pushCase({
        operationId: op.operationId,
        recipeId: recipe?.id,
        useRecipeSetup: true,
        title: `${op.summary} — With Query Param "${qp.name}"`,
        description: `Verify ${op.method} ${op.path} accepts valid query filter ${qp.name}=${sampleVal}.`,
        category: 'POSITIVE',
        setupSteps: baseSetup,
        request: {
          method: op.method,
          path: templatedPath,
          query: { ...requiredQuery, [qp.name]: sampleVal },
          headers: defaultHeaders,
          body: rawValidBody,
        },
        assertions: [
          {
            id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
            type: 'STATUS_CODE',
            expected: successCode,
            description: `HTTP status equals ${successCode}`,
          },
        ],
        teardownSteps: baseTeardown,
        source: 'SCHEMA',
      });
    }

    // 2. BOUNDARY tests from numeric & string constraints
    for (const bf of op.bodyFields) {
      if ((bf.type === 'integer' || bf.type === 'number') && baseBody) {
        if (bf.minimum !== undefined) {
          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: true,
            title: `${op.summary} — Boundary Minimum ${bf.name}=${bf.minimum}`,
            description: `Boundary check at minimum allowed value (${bf.name} = ${bf.minimum}).`,
            category: 'BOUNDARY',
            setupSteps: baseSetup,
            request: {
              method: op.method,
              path: templatedPath,
              body: { ...baseBody, [bf.name]: bf.minimum },
            },
            assertions: [
              {
                id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
                type: 'STATUS_CODE',
                expected: successCode,
                description: `Minimum value ${bf.minimum} accepted (${successCode})`,
              },
            ],
            teardownSteps: baseTeardown,
            source: 'SCHEMA',
          });

          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: true,
            title: `${op.summary} — Boundary Below Minimum ${bf.name}=${bf.minimum - 1}`,
            description: `Boundary check below minimum (${bf.name} = ${bf.minimum - 1}) must be rejected.`,
            category: 'BOUNDARY',
            setupSteps: baseSetup,
            request: {
              method: op.method,
              path: templatedPath,
              body: { ...baseBody, [bf.name]: bf.minimum - 1 },
            },
            assertions: makeValidationErrorAssertion(),
            teardownSteps: [],
            source: 'SCHEMA',
          });
        }

        if (bf.maximum !== undefined) {
          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: true,
            title: `${op.summary} — Boundary Maximum ${bf.name}=${bf.maximum}`,
            description: `Boundary check at maximum allowed value (${bf.name} = ${bf.maximum}).`,
            category: 'BOUNDARY',
            setupSteps: baseSetup,
            request: {
              method: op.method,
              path: templatedPath,
              body: { ...baseBody, [bf.name]: bf.maximum },
            },
            assertions: [
              {
                id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
                type: 'STATUS_CODE',
                expected: successCode,
                description: `Maximum value ${bf.maximum} accepted (${successCode})`,
              },
            ],
            teardownSteps: baseTeardown,
            source: 'SCHEMA',
          });

          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: true,
            title: `${op.summary} — Boundary Above Maximum ${bf.name}=${bf.maximum + 1}`,
            description: `Boundary check above maximum (${bf.name} = ${bf.maximum + 1}) must be rejected.`,
            category: 'BOUNDARY',
            setupSteps: baseSetup,
            request: {
              method: op.method,
              path: templatedPath,
              body: { ...baseBody, [bf.name]: bf.maximum + 1 },
            },
            assertions: makeValidationErrorAssertion(),
            teardownSteps: [],
            source: 'SCHEMA',
          });
        }
      }

      if (bf.type === 'string' && bf.format !== 'uuid' && bf.format !== 'email' && baseBody) {
        if (bf.minLength !== undefined && bf.minLength >= 1) {
          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: true,
            title: `${op.summary} — Boundary Empty String ${bf.name} (len < ${bf.minLength})`,
            description: `Empty string violates minLength=${bf.minLength} on "${bf.name}".`,
            category: 'BOUNDARY',
            setupSteps: baseSetup,
            request: {
              method: op.method,
              path: templatedPath,
              body: { ...baseBody, [bf.name]: '' },
            },
            assertions: makeValidationErrorAssertion(),
            teardownSteps: [],
            source: 'SCHEMA',
          });
        }
        if (bf.maxLength !== undefined && bf.maxLength <= 500) {
          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: true,
            title: `${op.summary} — Boundary Exceeds MaxLength ${bf.name} (${bf.maxLength + 1} chars)`,
            description: `String of length ${bf.maxLength + 1} violates maxLength=${bf.maxLength} on "${bf.name}".`,
            category: 'BOUNDARY',
            setupSteps: baseSetup,
            request: {
              method: op.method,
              path: templatedPath,
              body: { ...baseBody, [bf.name]: 'X'.repeat(bf.maxLength + 1) },
            },
            assertions: makeValidationErrorAssertion(),
            teardownSteps: [],
            source: 'SCHEMA',
          });
        }
      }
    }

    for (const qp of op.queryParams) {
      if (qp.type === 'string' && qp.maxLength !== undefined && qp.maxLength <= 500) {
        pushCase({
          operationId: op.operationId,
          recipeId: recipe?.id,
          useRecipeSetup: true,
          title: `${op.summary} — Query "${qp.name}" Exceeds MaxLength (${qp.maxLength + 1})`,
          description: `Query parameter "${qp.name}" exceeding maxLength=${qp.maxLength} is rejected.`,
          category: 'BOUNDARY',
          setupSteps: baseSetup,
          request: {
            method: op.method,
            path: templatedPath,
            query: { [qp.name]: 'Q'.repeat(qp.maxLength + 1) },
          },
          assertions: makeValidationErrorAssertion(),
          teardownSteps: [],
          source: 'SCHEMA',
        });
      }
    }

    // 3. NEGATIVE tests
    // 3a. Missing required body fields
    if (baseBody) {
      for (const bf of op.bodyFields.filter((f) => f.required)) {
        const omitBody = { ...baseBody };
        delete omitBody[bf.name];
        pushCase({
          operationId: op.operationId,
          recipeId: recipe?.id,
          useRecipeSetup: true,
          title: `${op.summary} — Missing Required Field "${bf.name}"`,
          description: `Omitting required field "${bf.name}" returns validation error.`,
          category: 'NEGATIVE',
          setupSteps: baseSetup,
          request: {
            method: op.method,
            path: templatedPath,
            body: omitBody,
          },
          assertions: makeValidationErrorAssertion(),
          teardownSteps: [],
          source: 'SCHEMA',
        });
      }

      // 3b. Additional properties forbidden
      if (op.disallowAdditionalProperties) {
        pushCase({
          operationId: op.operationId,
          recipeId: recipe?.id,
          useRecipeSetup: true,
          title: `${op.summary} — Reject Unexpected Extra Property`,
          description: `Schema sets additionalProperties=false; extra field must be rejected.`,
          category: 'NEGATIVE',
          setupSteps: baseSetup,
          request: {
            method: op.method,
            path: templatedPath,
            body: { ...baseBody, __unexpectedExtraField: 'forbidden' },
          },
          assertions: makeValidationErrorAssertion(),
          teardownSteps: [],
          source: 'SCHEMA',
        });
      }

      // 3c. Invalid format in body (email or uuid)
      for (const bf of op.bodyFields) {
        if (bf.format === 'email') {
          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: true,
            title: `${op.summary} — Malformed Email Format`,
            description: `Invalid email string on "${bf.name}" returns 422.`,
            category: 'NEGATIVE',
            setupSteps: baseSetup,
            request: {
              method: op.method,
              path: templatedPath,
              body: { ...baseBody, [bf.name]: 'not-a-valid-email' },
            },
            assertions: makeValidationErrorAssertion(),
            teardownSteps: [],
            source: 'SCHEMA',
          });
        } else if (bf.format === 'uuid') {
          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: true,
            title: `${op.summary} — Malformed UUID in "${bf.name}"`,
            description: `Invalid UUID format in body field "${bf.name}" returns 422.`,
            category: 'NEGATIVE',
            setupSteps: [],
            request: {
              method: op.method,
              path: templatedPath,
              body: { ...baseBody, [bf.name]: 'not-a-uuid' },
            },
            assertions: makeValidationErrorAssertion(),
            teardownSteps: [],
            source: 'SCHEMA',
          });

          if (op.responseStatuses.includes('404')) {
            pushCase({
              operationId: op.operationId,
              recipeId: recipe?.id,
              useRecipeSetup: false,
              title: `${op.summary} — Non-existent "${bf.name}" Returns 404`,
              description: `Valid random UUID that does not exist returns HTTP 404.`,
              category: 'NEGATIVE',
              setupSteps: [],
              request: {
                method: op.method,
                path: templatedPath,
                body: { ...baseBody, [bf.name]: '{{$randomUuid}}' },
              },
              assertions: [
                {
                  id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
                  type: 'STATUS_CODE',
                  expected: 404,
                  description: 'Returns HTTP 404 Not Found',
                },
              ],
              teardownSteps: [],
              source: 'SCHEMA',
            });
          }
        }
      }
    }

    // 3d. Path parameter malformed UUID & 404 non-existent UUID
    if (op.pathParams.length > 0) {
      const firstUuidParam = op.pathParams.find((p) => p.format === 'uuid');
      if (firstUuidParam) {
        const badPath = templatedPath.replace(`{{${firstUuidParam.name}}}`, 'invalid-uuid-format');
        pushCase({
          operationId: op.operationId,
          recipeId: recipe?.id,
          useRecipeSetup: true,
          title: `${op.summary} — Malformed Path UUID "${firstUuidParam.name}"`,
          description: `Non-UUID value in path parameter "${firstUuidParam.name}" returns 422.`,
          category: 'NEGATIVE',
          setupSteps: baseSetup,
          request: {
            method: op.method,
            path: badPath,
            body: baseBody,
          },
          assertions: makeValidationErrorAssertion(),
          teardownSteps: [],
          source: 'SCHEMA',
        });

        if (op.responseStatuses.includes('404')) {
          const notFoundPath = templatedPath.replace(`{{${firstUuidParam.name}}}`, '{{$randomUuid}}');
          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: true,
            title: `${op.summary} — Non-existent "${firstUuidParam.name}" Returns 404`,
            description: `Random unprovisioned UUID for "${firstUuidParam.name}" returns HTTP 404.`,
            category: 'NEGATIVE',
            setupSteps: baseSetup,
            request: {
              method: op.method,
              path: notFoundPath,
              body: baseBody,
            },
            assertions: [
              {
                id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
                type: 'STATUS_CODE',
                expected: 404,
                description: 'Returns HTTP 404 Not Found',
              },
            ],
            teardownSteps: [],
            source: 'SCHEMA',
          });
        }
      }
    }

    // 3e. Stateful 409 Conflict negative tests inferred from operation semantics
    if (op.hasConflict409) {
      // Case 1: Unique email/identifier duplicate on creation
      if (op.method === 'POST' && /\bunique\b/i.test(op.description) && baseBody) {
        pushCase({
          operationId: op.operationId,
          recipeId: recipe?.id,
          useRecipeSetup: false,
          title: `${op.summary} — Duplicate Unique Field Conflict (409)`,
          description: `Creating the same unique record twice in the same run triggers HTTP 409 Conflict.`,
          category: 'NEGATIVE',
          setupSteps: [makeStepFromOperation(op, 'Seed Duplicate')],
          request: {
            method: op.method,
            path: templatedPath,
            body: baseBody,
          },
          assertions: [
            {
              id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
              type: 'STATUS_CODE',
              expected: 409,
              description: 'Duplicate resource rejected with HTTP 409 Conflict',
            },
          ],
          teardownSteps: [],
          source: 'SCHEMA',
        });
      }

      // Case 2: Empty container checkout conflict (e.g., createOrder without sub-resource mutator)
      if (/\b(nonempty|non-empty)\b/i.test(op.description) && baseSetup.length >= 2) {
        const withoutMutator = baseSetup.filter((s) => s.method === 'POST');
        if (withoutMutator.length < baseSetup.length) {
          pushCase({
            operationId: op.operationId,
            recipeId: recipe?.id,
            useRecipeSetup: false,
            title: `${op.summary} — Empty Container State Conflict (409)`,
            description: `Invoking ${op.operationId} before populating items triggers HTTP 409 Conflict.`,
            category: 'NEGATIVE',
            setupSteps: withoutMutator,
            request: {
              method: op.method,
              path: templatedPath,
              body: baseBody,
            },
            assertions: [
              {
                id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
                type: 'STATUS_CODE',
                expected: 409,
                description: 'Empty state rejected with HTTP 409 Conflict',
              },
            ],
            teardownSteps: [],
            source: 'SCHEMA',
          });
        }
      }

      // Case 3: Double state transition (e.g. cancelling an already-cancelled resource)
      if (op.method === 'POST' && op.path.endsWith('/cancel')) {
        pushCase({
          operationId: op.operationId,
          recipeId: recipe?.id,
          useRecipeSetup: false,
          title: `${op.summary} — Repeat Cancellation State Conflict (409)`,
          description: `Repeating ${op.operationId} on an already-transitioned resource returns HTTP 409.`,
          category: 'NEGATIVE',
          setupSteps: [...baseSetup, { ...makeStepFromOperation(op, 'First Transition'), extractions: [] }],
          request: {
            method: op.method,
            path: templatedPath,
          },
          assertions: [
            {
              id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
              type: 'STATUS_CODE',
              expected: 409,
              description: 'Second cancellation rejected with HTTP 409 Conflict',
            },
          ],
          teardownSteps: [],
          source: 'SCHEMA',
        });
      }
    }

    // 4. STATEFUL tests (Idempotency & Workflow Invariants)
    if (op.method === 'PUT' && baseBody) {
      pushCase({
        operationId: op.operationId,
        recipeId: recipe?.id,
        useRecipeSetup: false,
        title: `${op.summary} — Idempotency Check (Resend Same PUT Request)`,
        description: `Sending the exact same PUT payload twice keeps the resource state consistent without duplicating lines.`,
        category: 'STATEFUL',
        setupSteps: [...baseSetup, { ...makeStepFromOperation(op, 'First PUT'), extractions: [] }],
        request: {
          method: op.method,
          path: templatedPath,
          body: baseBody,
        },
        assertions: [
          {
            id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
            type: 'STATUS_CODE',
            expected: successCode,
            description: `Repeated PUT succeeds idempotently with HTTP ${successCode}`,
          },
        ],
        teardownSteps: baseTeardown,
        source: 'SCHEMA',
      });
    }

    if (process.env.DISABLE_SECURITY_TESTS !== 'true') {
    // 5. SECURITY tests (Injection / Null-Byte Input Sanitization)
    const nullByteField = op.bodyFields.find(
      (f) => f.type === 'string' && f.pattern && f.pattern.includes('x00'),
    );
    if (nullByteField && baseBody) {
      pushCase({
        operationId: op.operationId,
        recipeId: recipe?.id,
        useRecipeSetup: true,
        title: `${op.summary} — Reject Null-Byte Injection in "${nullByteField.name}"`,
        description: `Null-byte payload (\\u0000) in "${nullByteField.name}" must be rejected safely (422, not 500).`,
        category: 'SECURITY',
        setupSteps: baseSetup,
        request: {
          method: op.method,
          path: templatedPath,
          body: { ...baseBody, [nullByteField.name]: 'Admin\u0000Inject' },
        },
        assertions: makeValidationErrorAssertion(),
        teardownSteps: [],
        source: 'SCHEMA',
      });
    }

    const uuidParamForSqli = op.pathParams.find((p) => p.format === 'uuid');
    if (uuidParamForSqli) {
      const sqliPath = templatedPath
        .replace(`{{${uuidParamForSqli.name}}}`, encodeURIComponent("' OR '1'='1"))
        .replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, '{{$randomUuid}}');
      pushCase({
        operationId: op.operationId,
        recipeId: recipe?.id,
        useRecipeSetup: false,
        title: `${op.summary} — Reject SQLi Probe in Path "${uuidParamForSqli.name}"`,
        description: `SQL injection probe in UUID path parameter "${uuidParamForSqli.name}" must be rejected cleanly with 400/422 (never 500).`,
        category: 'SECURITY',
        setupSteps: [],
        request: {
          method: op.method,
          path: sqliPath,
          body: baseBody,
        },
        assertions: makeValidationErrorAssertion(),
        teardownSteps: [],
        source: 'SCHEMA',
      });
    }
    }
  }

  return generated;
}

export interface HybridGenerationOptions {
  apiKey?: string;
  model?: string;
  mode?: 'HYBRID' | 'AI_ONLY' | 'SCHEMA_ONLY';
  operationIds?: string[];
}

export async function generateHybridTestSuite(
  spec: SpecRecord,
  recipes: PrerequisiteRecipe[],
  options: HybridGenerationOptions = {},
): Promise<{
  testCases: TestCase[];
  usedAi: boolean;
  aiNote?: string;
}> {
  const mode = options.mode || 'HYBRID';
  const apiKey = options.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim() || '';
  const model = options.model?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';

  const schemaTests =
    mode === 'AI_ONLY' && apiKey
      ? []
      : generateSchemaTestCases(spec, recipes, options.operationIds);

  if (mode === 'SCHEMA_ONLY' || !apiKey) {
    return {
      testCases: schemaTests,
      usedAi: false,
      aiNote: !apiKey
        ? 'Generated via Built-in OpenAPI 3.1 Schema-Rule Engine (configure GEMINI_API_KEY in Settings to add Gemini AI scenarios).'
        : 'Generated via Built-in Schema-Rule Engine.',
    };
  }

  try {
    const targetOps = options.operationIds?.length
      ? spec.operations.filter((o) => options.operationIds!.includes(o.operationId))
      : spec.operations;
    if (targetOps.length === 0) {
      return { testCases: schemaTests, usedAi: false };
    }

    const compactOps = targetOps.map((o) => ({
      operationId: o.operationId,
      method: o.method,
      path: o.path,
      summary: o.summary,
      description: o.description,
      pathParams: o.pathParams,
      queryParams: o.queryParams,
      bodyFields: o.bodyFields,
      disallowAdditionalProperties: o.disallowAdditionalProperties,
      responseStatuses: o.responseStatuses,
    }));

    const prompt = `You are a Senior API Contract Test Architect.
Generate concise, high-value semantic API test cases across POSITIVE, NEGATIVE, and BOUNDARY categories for the following OpenAPI operations (1 to 2 test cases per operation, ensuring all three categories POSITIVE, NEGATIVE, and BOUNDARY are represented across the suite).
Rules:
1. If you supply "pathOverride", it MUST include the FULL endpoint path starting with "/" (matching op.path structure, e.g. "/api/v1/products?sku=MUG-01" or "/api/v1/orders/{{$randomUuid}}"). NEVER return bare IDs like "1" and NEVER include "{{baseUrl}}" or "https://...".
2. Use template placeholders matching setup variables: {{productId}}, {{customerId}}, {{cartId}}, {{orderId}}, {{id}}, {{idBook}}, {{petId}}, {{$uniqueEmail}}, {{$randomUuid}}, {{$runId}}.
3. For POSITIVE tests (and valid BOUNDARY tests at exact min/max limits), expectedStatus MUST be chosen from that operation's 2xx responseStatuses list (201 if listed, else 200).
4. For invalid NEGATIVE or out-of-range BOUNDARY tests (missing required field, malformed format, value < minimum or > maximum), set expectedStatus to 422 (or 400); for non-existent resource lookup using {{$randomUuid}}, set expectedStatus to 404 ONLY if "404" is in responseStatuses.
5. Keep JSON array fields (such as photoUrls or array request bodies) strictly as JSON arrays, never strings; for non-201 POST endpoints with an integer id property, include a positive integer id.
6. Only generate POSITIVE, NEGATIVE, or BOUNDARY categories.
7. Because each AI test executes a single target HTTP call on top of the operation's standard happy-path setup recipe, do NOT generate multi-step 409 state-conflict scenarios (like duplicate email, empty cart checkout, or double cancellation) that require altered setup histories.
Operations JSON:
${JSON.stringify(compactOps)}`;

    const rawText = await runGeminiStructuredJson(apiKey, model, prompt, {
      type: 'array',
      items: {
        type: 'object',
        required: ['operationId', 'title', 'description', 'category', 'expectedStatus'],
        properties: {
          operationId: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          category: { type: 'string', enum: ['POSITIVE', 'NEGATIVE', 'BOUNDARY'] },
          pathOverride: { type: 'string' },
          bodyJson: { type: 'string' },
          expectedStatus: { type: 'integer' },
        },
      },
    });
    const parsedAi = JSON.parse(rawText) as Array<{
      operationId: string;
      title: string;
      description: string;
      category: TestCategory;
      pathOverride?: string;
      bodyJson?: string;
      expectedStatus: number;
    }>;

    const recipeMap = new Map(recipes.map((r) => [r.operationId, r]));
    const opMap = new Map(spec.operations.map((o) => [o.operationId, o]));
    const now = new Date().toISOString();
    const merged = [...schemaTests];

    for (const item of parsedAi) {
      const op = opMap.get(item.operationId);
      if (!op) continue;
      const recipe = recipeMap.get(op.operationId);
      const cat: TestCategory = ['POSITIVE', 'NEGATIVE', 'BOUNDARY'].includes(item.category)
        ? item.category
        : 'POSITIVE';

      const existingCount = merged.filter(
        (t) => t.operationId === op.operationId && t.category === cat,
      ).length;
      const stableId = `TC-${op.operationId}-${CAT_SHORT[cat]}-${String(existingCount + 1).padStart(3, '0')}`;

      let parsedBody: unknown = buildValidBody(op);
      if (item.bodyJson) {
        try {
          parsedBody = JSON.parse(item.bodyJson);
        } catch {
          // fallback to synthesized valid body
        }
      }

      const normalizedPath = item.pathOverride
        ? sanitizeAiPathOverride(op.path, item.pathOverride)
        : toTemplatedPath(op.path);

      const recipeSteps = recipe ? recipe.steps : [];
      const extractedNames = new Set(
        recipeSteps.flatMap((s) => s.extractions.map((e) => e.variableName)),
      );
      const requestBlob = JSON.stringify({ p: normalizedPath, b: parsedBody });
      const usesSetupVars = Array.from(requestBlob.matchAll(/\{\{([^}]+)\}\}/g)).some((m) =>
        extractedNames.has(m[1].trim()),
      );
      const activeSetup = cat === 'POSITIVE' || usesSetupVars ? recipeSteps : [];
      const providedVars = new Set<string>(
        activeSetup.flatMap((s) => s.extractions.map((e) => e.variableName)),
      );

      const cleanPath = String(fillOrphanPlaceholders(normalizedPath, providedVars, op));
      const hasBodySchema = op.bodyFields.length > 0 || Boolean(op.requestBodySchema) || Boolean(op.requestContentType);
      const cleanBody =
        hasBodySchema && parsedBody !== undefined
          ? fillOrphanPlaceholders(parsedBody, providedVars, op)
          : undefined;

      const expects2xx = item.expectedStatus >= 200 && item.expectedStatus < 300;
      const resolvedExpectedStatus = expects2xx
        ? op.responseStatuses.includes(String(item.expectedStatus))
          ? item.expectedStatus
          : op.responseStatuses.includes('201')
            ? 201
            : 200
        : item.expectedStatus;

      const aiAssertions: TestAssertion[] =
        resolvedExpectedStatus === 400 || resolvedExpectedStatus === 422
          ? makeValidationErrorAssertion([400, 422])
          : [
              {
                id: `asrt_${crypto.randomUUID().slice(0, 6)}`,
                type: 'STATUS_CODE' as const,
                expected: resolvedExpectedStatus,
                description: `AI expected HTTP ${resolvedExpectedStatus}`,
              },
            ];

      const partial = {
        operationId: op.operationId,
        recipeId: recipe?.id,
        useRecipeSetup: activeSetup.length > 0,
        title: `[AI] ${item.title}`,
        description: item.description,
        category: cat,
        setupSteps: activeSetup,
        request: {
          method: op.method,
          path: cleanPath,
          headers: buildDefaultHeaders(op),
          body: cleanBody,
        },
        assertions: aiAssertions,
        teardownSteps: expects2xx && recipe ? recipe.teardownSteps : [],
        source: (mode === 'HYBRID' ? 'HYBRID' : 'AI') as TestCase['source'],
      };

      merged.push({
        ...partial,
        id: `tc_${crypto.randomUUID().slice(0, 10)}`,
        specId: spec.id,
        stableId,
        variant: 'V1_ORIGINAL',
        enabled: true,
        dependencyFootprint: buildDependencyFootprint(partial, spec),
        createdAt: now,
        updatedAt: now,
      });
    }

    return {
      testCases: merged,
      usedAi: true,
      aiNote: `Generated ${schemaTests.length} schema-rule tests + ${merged.length - schemaTests.length} Gemini (${model}) semantic tests.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (mode === 'AI_ONLY') throw err;
    return {
      testCases: schemaTests,
      usedAi: false,
      aiNote: `Gemini call failed (${msg}); fell back cleanly to ${schemaTests.length} Schema-Rule tests.`,
    };
  }
}
