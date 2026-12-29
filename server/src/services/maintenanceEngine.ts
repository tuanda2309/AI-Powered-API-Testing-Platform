import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PlatformStore } from '../db/sqlite.ts';
import { validatePayloadAgainstSchema, validateSuiteContracts, validateTestCaseContract } from './contractValidator.ts';
import { compileSpecPlaywrightFiles } from './playwrightCompiler.ts';
import {
  buildDependencyFootprint,
  buildValidBody,
  computeOperationSchemaHash,
  generateSchemaTestCases,
  synthesizePrerequisiteRecipes,
  synthesizeValidFieldValue,
} from './testGenerator.ts';
import type {
  FieldConstraint,
  HealSuiteResult,
  ImpactedTestRecord,
  MaintenanceAnalysisReport,
  ModifiedOperationDiff,
  OpenApiDiffReport,
  OperationTouchpoint,
  OperationFieldChange,
  ParsedOperation,
  PrerequisiteRecipe,
  SpecRecord,
  TestCase,
} from '../../../shared/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

type Schema = Record<string, unknown>;

function schemaObject(value: unknown): Schema {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Schema : {};
}

function canonicalValue(value: unknown): string {
  if (Array.isArray(value)) return JSON.stringify(value.map(canonicalValue).sort());
  if (value && typeof value === 'object') {
    return JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonicalValue(item)]));
  }
  return JSON.stringify(value) ?? '';
}

function diffSchema(
  before: Schema,
  after: Schema,
  location: OperationFieldChange['location'],
  field: string,
  responseStatus?: string,
): OperationFieldChange[] {
  const changes: OperationFieldChange[] = [];
  const response = location === 'response';
  const add = (name: string, changeType: OperationFieldChange['changeType'], breaking: boolean, summary: string) => {
    changes.push({ field: name || '$', location, changeType, breaking, summary, responseStatus });
  };

  const lowerBounds = ['minimum', 'exclusiveMinimum', 'minLength', 'minItems', 'minProperties'];
  const upperBounds = ['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems', 'maxProperties'];
  for (const key of ['type', 'enum', 'const', 'pattern', 'format', 'nullable', 'additionalProperties', ...lowerBounds, ...upperBounds]) {
    if (canonicalValue(before[key]) === canonicalValue(after[key])) continue;
    const oldValue = before[key];
    const newValue = after[key];
    let requestBreaking = newValue !== undefined;
    let responseBreaking = oldValue !== undefined;
    if (key === 'nullable') {
      requestBreaking = oldValue === true && newValue !== true;
      responseBreaking = oldValue !== true && newValue === true;
    } else if (key === 'additionalProperties' && [undefined, true, false].includes(oldValue as boolean | undefined)
      && [undefined, true, false].includes(newValue as boolean | undefined)) {
      requestBreaking = oldValue !== false && newValue === false;
      responseBreaking = oldValue === false && newValue !== false;
    } else if (key === 'enum' && Array.isArray(oldValue) && Array.isArray(newValue)) {
      requestBreaking = oldValue.some((v) => !newValue.some((n) => canonicalValue(n) === canonicalValue(v)));
      responseBreaking = newValue.some((v) => !oldValue.some((n) => canonicalValue(n) === canonicalValue(v)));
    } else if (typeof oldValue === 'number' && typeof newValue === 'number') {
      if (lowerBounds.includes(key)) {
        requestBreaking = newValue > oldValue;
        responseBreaking = newValue < oldValue;
      } else if (upperBounds.includes(key)) {
        requestBreaking = newValue < oldValue;
        responseBreaking = newValue > oldValue;
      }
    }
    add(field, 'CONSTRAINT_CHANGED', response ? responseBreaking : requestBreaking,
      `${field || '$'}: ${key} ${JSON.stringify(oldValue) ?? '—'} → ${JSON.stringify(newValue) ?? '—'}`);
  }

  const oldProps = schemaObject(before.properties);
  const newProps = schemaObject(after.properties);
  const oldRequired = new Set(Array.isArray(before.required) ? before.required : []);
  const newRequired = new Set(Array.isArray(after.required) ? after.required : []);
  for (const key of new Set([...Object.keys(oldProps), ...Object.keys(newProps), ...oldRequired, ...newRequired])) {
    if (typeof key !== 'string') continue;
    const path = field ? `${field}.${key}` : key;
    if (!(key in newProps) && key in oldProps) {
      add(path, 'REMOVED', response || after.additionalProperties === false, `Removed ${location} field "${path}"`);
      continue;
    }
    if (!oldRequired.has(key) && newRequired.has(key)) {
      add(path, 'ADDED_REQUIRED', !response || before.additionalProperties === false, `Required ${location} field "${path}"`);
    } else if (oldRequired.has(key) && !newRequired.has(key)) {
      add(path, 'CONSTRAINT_CHANGED', response, `Optional ${location} field "${path}"`);
    } else if (!(key in oldProps)) {
      add(path, 'ADDED_OPTIONAL', response && before.additionalProperties === false, `Added optional ${location} field "${path}"`);
    }
    if (key in oldProps && key in newProps) {
      changes.push(...diffSchema(schemaObject(oldProps[key]), schemaObject(newProps[key]), location, path, responseStatus));
    }
  }
  if (before.items !== undefined && after.items !== undefined) {
    changes.push(...diffSchema(schemaObject(before.items), schemaObject(after.items), location, `${field}[]`, responseStatus));
  } else if (before.items !== after.items) {
    add(`${field}[]`, 'CONSTRAINT_CHANGED', response ? before.items !== undefined : after.items !== undefined, `Changed item schema for "${field || '$'}"`);
  }
  return changes;
}

function fieldSchema(fields: FieldConstraint[]): Schema {
  return {
    properties: Object.fromEntries(fields.map(({ name, itemsSchema, propertiesSchema, constValue, ...field }) =>
      [name, { ...field, items: itemsSchema, properties: propertiesSchema, const: constValue }])),
    required: fields.filter((field) => field.required).map((field) => field.name),
  };
}

function revisePayload(value: unknown, schema: Schema, sample: unknown): unknown {
  if (Array.isArray(value) && Array.isArray(sample) && sample.length && schema.items) {
    return value.map((item) => revisePayload(item, schemaObject(schema.items), sample[0]));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schemaObject(schema.properties);
    const required = Array.isArray(schema.required) ? schema.required : [];
    const updated = { ...schemaObject(value) };
    const sampleObject = schemaObject(sample);
    for (const key of Object.keys(updated)) {
      if (key in properties) updated[key] = revisePayload(updated[key], schemaObject(properties[key]), sampleObject[key]);
      else if (schema.additionalProperties === false) delete updated[key];
    }
    for (const key of required) {
      if (typeof key === 'string' && !(key in updated) && key in sampleObject) updated[key] = sampleObject[key];
    }
    return updated;
  }
  if (typeof value === 'string' && value.includes('{{')) return value;
  if (sample !== undefined && Object.keys(schema).length > 0 &&
      !validatePayloadAgainstSchema(schema, value).valid && validatePayloadAgainstSchema(schema, sample).valid) {
    return sample;
  }
  return value;
}

function diffResponseSchemas(baseOp: ParsedOperation, targetOp: ParsedOperation): OperationFieldChange[] {
  const changes: OperationFieldChange[] = [];
  for (const status of new Set([...baseOp.responseStatuses, ...targetOp.responseStatuses])) {
    const existed = baseOp.responseStatuses.includes(status);
    const exists = targetOp.responseStatuses.includes(status);
    if (existed !== exists) {
      changes.push({
        field: status,
        location: 'status',
        responseStatus: status,
        changeType: exists ? 'ADDED_OPTIONAL' : 'REMOVED',
        breaking: !exists,
        summary: `${exists ? 'Added' : 'Removed'} HTTP response ${status}`,
      });
      continue;
    }
    const before = baseOp.responseSchemas[status];
    const after = targetOp.responseSchemas[status];
    if (before && after) changes.push(...diffSchema(before, after, 'response', '', status));
    else if (before || after) {
      changes.push({
        field: '$', location: 'response', responseStatus: status,
        changeType: 'CONSTRAINT_CHANGED', breaking: Boolean(before),
        summary: `Changed response schema for HTTP ${status}`,
      });
    }
  }
  const removed = baseOp.responseStatuses.filter((status) => !targetOp.responseStatuses.includes(status));
  const added = targetOp.responseStatuses.filter((status) => !baseOp.responseStatuses.includes(status));
  if (removed.length === 1 && added.length === 1 && removed[0][0] === added[0][0]) {
    const before = baseOp.responseSchemas[removed[0]];
    const after = targetOp.responseSchemas[added[0]];
    if (before && after) changes.push(...diffSchema(before, after, 'response', '', removed[0]));
  }
  return changes;
}

export function diffOpenApiSpecs(baseSpec: SpecRecord, targetSpec: SpecRecord): OpenApiDiffReport {
  const baseBySig = new Map(baseSpec.operations.map((o) => [`${o.method} ${o.path}`, o]));
  const targetBySig = new Map(targetSpec.operations.map((o) => [`${o.method} ${o.path}`, o]));

  const addedOperations: OpenApiDiffReport['addedOperations'] = [];
  const removedOperations: OpenApiDiffReport['removedOperations'] = [];
  const modifiedOperations: ModifiedOperationDiff[] = [];

  for (const tOp of targetSpec.operations) {
    const bOp = baseBySig.get(`${tOp.method} ${tOp.path}`);
    if (!bOp) {
      addedOperations.push({
        operationId: tOp.operationId,
        method: tOp.method,
        path: tOp.path,
        summary: tOp.summary || tOp.operationId,
      });
      continue;
    }

    const changes: OperationFieldChange[] = [
      ...diffSchema(fieldSchema(bOp.pathParams), fieldSchema(tOp.pathParams), 'path', ''),
      ...diffSchema(fieldSchema(bOp.queryParams), fieldSchema(tOp.queryParams), 'query', ''),
      ...diffSchema(bOp.requestBodySchema ?? fieldSchema(bOp.bodyFields),
        tOp.requestBodySchema ?? fieldSchema(tOp.bodyFields), 'body', ''),
      ...diffResponseSchemas(bOp, tOp),
    ];

    for (const [key, location] of [['authHeader', 'auth'], ['requestContentType', 'requestContentType']] as const) {
      if (canonicalValue(bOp[key]) === canonicalValue(tOp[key])) continue;
      changes.push({
        field: key, location, changeType: 'CONSTRAINT_CHANGED', breaking: tOp[key] !== undefined,
        summary: `Changed ${location === 'auth' ? 'authentication' : 'request content type'}`,
      });
    }

    if (changes.length > 0) {
      modifiedOperations.push({
        operationId: tOp.operationId,
        baseOperationId: bOp.operationId,
        method: tOp.method,
        path: tOp.path,
        breaking: changes.some((c) => c.breaking),
        changes,
      });
    }
  }

  for (const bOp of baseSpec.operations) {
    if (!targetBySig.has(`${bOp.method} ${bOp.path}`)) {
      removedOperations.push({
        operationId: bOp.operationId,
        method: bOp.method,
        path: bOp.path,
      });
    }
  }

  const breakingCount =
    removedOperations.length + modifiedOperations.filter((m) => m.breaking).length;
  const nonBreakingCount =
    addedOperations.length + modifiedOperations.filter((m) => !m.breaking).length;

  return {
    baseSpecId: baseSpec.id,
    targetSpecId: targetSpec.id,
    addedOperations,
    removedOperations,
    modifiedOperations,
    breakingCount,
    nonBreakingCount,
  };
}

function touchesField(field: string, path: string): boolean {
  const normalize = (value: string) => value.replace(/^\$\.?/, '').replace(/\[\d*\]/g, '[]');
  const a = normalize(field);
  const b = normalize(path);
  return a === b || a.startsWith(b + '.') || b.startsWith(a + '.') ||
    a.startsWith(b + '[]') || b.startsWith(a + '[]');
}

function touchesChange(
  point: OperationTouchpoint,
  change: OperationFieldChange,
  test?: TestCase,
): boolean {
  switch (change.location) {
    case 'body':
      return change.field === '$' || change.changeType === 'ADDED_REQUIRED' ||
        point.sentFields.some((field) => touchesField(change.field, field));
    case 'path':
    case 'query':
      return change.changeType === 'ADDED_REQUIRED' || point.params.includes(change.field);
    case 'response':
      return (point.assertedResponseFields ?? point.extractedPaths ?? [])
        .some((field) => touchesField(change.field, field)) ||
        Boolean(test?.assertions.some((assertion) =>
          assertion.type === 'JSON_SCHEMA' &&
          (!point.expectedStatuses?.length || point.expectedStatuses.map(String).includes(change.responseStatus ?? ''))));
    case 'status':
      return change.changeType === 'REMOVED' &&
        (!point.expectedStatuses?.length || point.expectedStatuses.map(String).includes(change.field));
    default:
      return true;
  }
}

/**
 * Rule-based QA Expert analysis (see server/skills/qa-impact-analyst/SKILL.md).
 * Kept deterministic so direct, setup/teardown, unaffected and removed-operation findings can be explained.
 */
export function analyzeMaintenanceImpact(
  baseSpec: SpecRecord,
  targetSpec: SpecRecord,
  baseTests: TestCase[],
): MaintenanceAnalysisReport {
  const diff = diffOpenApiSpecs(baseSpec, targetSpec);
  const removed = new Set(diff.removedOperations.map((operation) => operation.operationId));
  const changeImpacts: MaintenanceAnalysisReport['changeImpacts'] = [];
  const reasonsById = new Map(baseTests.map((test) => [test.id, { direct: [] as string[], dependent: [] as string[] }]));
  for (const [operationId, changes] of [
    ...diff.modifiedOperations.map((operation) => [operation.baseOperationId ?? operation.operationId, operation.changes] as const),
    ...diff.removedOperations.map((operation) => [operation.operationId, [undefined]] as const),
    ...diff.addedOperations.map((operation) => [operation.operationId, []] as const),
  ]) {
    if (changes.length === 0) {
      changeImpacts.push({ operationId, field: '—', location: 'endpoint', summary: 'Added endpoint',
        direct: [], setup: [], teardown: [] });
    }
    for (const change of changes) {
      const summary = change?.summary ?? 'Removed endpoint';
      const row: MaintenanceAnalysisReport['changeImpacts'][number] = {
        operationId, field: change?.field ?? '—', location: change?.location ?? 'endpoint',
        summary, direct: [], setup: [], teardown: [],
      };
      for (const test of baseTests) {
        const footprint = test.dependencyFootprint ?? buildDependencyFootprint(test, baseSpec);
        const matches = (point: typeof footprint.targetTouchpoints, target = false) =>
          point.operationId === operationId && (!change || touchesChange(point, change, target ? test : undefined));
        const reasons = reasonsById.get(test.id)!;
        if (matches(footprint.targetTouchpoints, true)) {
          row.direct.push(test.stableId);
          if (!change || change.breaking) reasons.direct.push(summary);
        }
        if (footprint.setupTouchpoints.some((point) => matches(point))) {
          row.setup.push(test.stableId);
          if (!change || change.breaking) reasons.dependent.push(`Setup ${operationId}: ${summary}`);
        }
        if (footprint.teardownTouchpoints.some((point) => matches(point))) {
          row.teardown.push(test.stableId);
          if (!change || change.breaking) reasons.dependent.push(`Teardown ${operationId}: ${summary}`);
        }
      }
      changeImpacts.push(row);
    }
  }

  const impacts: ImpactedTestRecord[] = baseTests.map((test) => {
    const { direct, dependent } = reasonsById.get(test.id)!;
    const classification = removed.has(test.operationId) ? 'DEPRECATED_ENDPOINT'
      : direct.length > 0 ? 'DIRECT_CONTRACT_IMPACT'
      : dependent.length > 0 ? 'TRANSITIVE_SETUP_IMPACT'
      : 'UNAFFECTED';
    const actions = {
      DEPRECATED_ENDPOINT: 'Review endpoint retirement.',
      DIRECT_CONTRACT_IMPACT: 'Review the test against the target contract.',
      TRANSITIVE_SETUP_IMPACT: 'Review shared setup or teardown.',
      UNAFFECTED: 'Keep as a regression check.',
    };
    return {
      testCaseId: test.id, stableId: test.stableId, operationId: test.operationId,
      title: test.title, category: test.category, classification,
      reasons: [...direct, ...dependent], recommendedAction: actions[classification],
    };
  });
  return {
    diff, impacts, changeImpacts,
    summary: {
      totalBaseTests: baseTests.length,
      unaffected: impacts.filter((i) => i.classification === 'UNAFFECTED').length,
      directImpact: impacts.filter((i) => i.classification === 'DIRECT_CONTRACT_IMPACT').length,
      transitiveSetupImpact: impacts.filter((i) => i.classification === 'TRANSITIVE_SETUP_IMPACT').length,
      deprecated: impacts.filter((i) => i.classification === 'DEPRECATED_ENDPOINT').length,
    },
  };
}

export function proposeSuiteAdaptation(
  baseSpec: SpecRecord,
  targetSpec: SpecRecord,
  baseTests: TestCase[],
  targetRecipes = synthesizePrerequisiteRecipes(targetSpec),
  preserveTestIntent = false,
): HealSuiteResult {
  const analysis = analyzeMaintenanceImpact(baseSpec, targetSpec, baseTests);
  const impactMap = new Map(analysis.impacts.map((i) => [i.testCaseId, i]));
  const targetByRoute = new Map(targetSpec.operations.map((op) => [op.method + ' ' + op.path, op]));
  const targetOpMap = new Map(baseSpec.operations.map((op) => [
    op.operationId, targetByRoute.get(op.method + ' ' + op.path),
  ]));
  const targetRecipeMap = new Map(targetRecipes.map((recipe) => [recipe.operationId, recipe]));

  const now = new Date().toISOString();
  const healedList: TestCase[] = [];
  let migratedCount = 0;
  let autoHealedDirectCount = 0;
  let autoHealedSetupCount = 0;
  let deprecatedSkippedCount = 0;

  for (const tc of baseTests) {
    const imp = impactMap.get(tc.id);
    if (!imp) continue;
    if (imp.classification === 'DEPRECATED_ENDPOINT') {
      deprecatedSkippedCount += 1;
      continue;
    }
    const targetOp = targetOpMap.get(tc.operationId);
    if (!targetOp) continue;
    const targetRecipe = targetRecipeMap.get(targetOp.operationId);
    const targetSetup = targetRecipe?.steps ?? [];
    const targetTeardown = targetRecipe?.teardownSteps ?? [];

    // Rebuild custom setup steps against V2 operations when useRecipeSetup is false (e.g. duplicate 409 / empty cart 409)
    const rebuildCustomSetup = () => {
      if (tc.useRecipeSetup) return targetSetup;
      if (preserveTestIntent && ['NEGATIVE', 'BOUNDARY', 'SECURITY'].includes(tc.category)) return tc.setupSteps;
      if (tc.setupSteps.length === 0) return [];
      // Map each step in tc.setupSteps to the updated V2 payload if its operation changed
      return tc.setupSteps.map((st) => {
        const stOp = st.operationId ? targetOpMap.get(st.operationId) : undefined;
        if (!stOp) return st;
        if (preserveTestIntent) {
          const schema = stOp.requestBodySchema;
          const replacement = schema && st.body !== undefined
            ? revisePayload(st.body, schema, buildValidBody(stOp)) : st.body;
          const success = stOp.responseStatuses.filter((status) => /^2\d\d$/.test(status));
          const expectedStatus = st.expectedStatus && st.expectedStatus >= 200 && st.expectedStatus < 300 &&
            success.length === 1 && !success.includes(String(st.expectedStatus)) ? Number(success[0]) : st.expectedStatus;
          return { ...st, operationId: stOp.operationId, body: replacement, expectedStatus };
        }
        const freshBody = buildValidBody(stOp);
        const mergedBody =
          freshBody && typeof freshBody === 'object' && !Array.isArray(freshBody) &&
          st.body && typeof st.body === 'object' && !Array.isArray(st.body)
            ? { ...(freshBody as Record<string, unknown>), ...(st.body as Record<string, unknown>) }
            : st.body;
        return { ...st, body: mergedBody };
      });
    };

    const nextSetup = tc.useRecipeSetup ? targetSetup : rebuildCustomSetup();
    const nextTeardown = tc.useRecipeSetup ? targetTeardown : tc.teardownSteps;
    let nextBody = tc.request.body;
    let nextQuery = tc.request.query ? { ...tc.request.query } : undefined;
    let nextVariant = tc.variant;

    const preserveInput = preserveTestIntent && ['NEGATIVE', 'BOUNDARY', 'SECURITY'].includes(tc.category);
    if (imp.classification === 'DIRECT_CONTRACT_IMPACT' && !preserveInput) {
      autoHealedDirectCount += 1;
      nextVariant = 'V2_ADJUSTED';
      const replacementBody = buildValidBody(targetOp);
      // Inject newly added required V2 fields into body for POSITIVE/STATEFUL/BOUNDARY and non-missing-field tests
      if (preserveTestIntent && targetOp.requestBodySchema && nextBody !== undefined) {
        nextBody = revisePayload(nextBody, targetOp.requestBodySchema, replacementBody);
      } else if (
        replacementBody &&
        typeof replacementBody === 'object' &&
        !Array.isArray(replacementBody) &&
        nextBody &&
        typeof nextBody === 'object' &&
        !Array.isArray(nextBody)
      ) {
        const existingBody = { ...(nextBody as Record<string, unknown>) };
        const mod = analysis.diff.modifiedOperations.find((m) => m.operationId === targetOp.operationId);
        for (const ch of mod?.changes ?? []) {
          if (ch.location === 'body' && ch.changeType === 'ADDED_REQUIRED') {
            if (!(ch.field in existingBody)) {
              const fieldMeta = targetOp.bodyFields.find((f) => f.name === ch.field);
              existingBody[ch.field] = fieldMeta
                ? synthesizeValidFieldValue(fieldMeta)
                : (replacementBody as Record<string, unknown>)[ch.field];
            }
          } else if (ch.location === 'body' && ch.changeType === 'REMOVED') {
            delete existingBody[ch.field];
          }
        }
        nextBody = existingBody;
      }

      for (const qp of targetOp.queryParams.filter((q) => q.required)) {
        nextQuery = nextQuery ?? {};
        if (!(qp.name in nextQuery)) {
          nextQuery[qp.name] = String(synthesizeValidFieldValue(qp));
        }
      }
    } else if (imp.classification === 'TRANSITIVE_SETUP_IMPACT') {
      autoHealedSetupCount += 1;
      nextVariant = 'V2_ADJUSTED';
    } else {
      migratedCount += 1;
    }

    const nextRequest = {
      ...tc.request,
      query: nextQuery,
      body: nextBody,
    };

    const nextAssertions = preserveInput ? tc.assertions : tc.assertions.filter((a) => a.type !== 'JSON_SCHEMA');
    const partial: TestCase = {
      ...tc,
      id: `tc_${crypto.randomUUID().slice(0, 10)}`,
      specId: targetSpec.id,
      operationId: targetOp.operationId,
      recipeId: targetRecipe?.id,
      setupSteps: nextSetup,
      teardownSteps: nextTeardown,
      request: nextRequest,
      assertions: nextAssertions,
      variant: nextVariant,
      lifecycleStatus: 'VALIDATED',
      operationSchemaHash: computeOperationSchemaHash(targetOp),
      dependencyFootprint: buildDependencyFootprint(
        {
          operationId: targetOp.operationId,
          setupSteps: nextSetup,
          request: nextRequest,
          assertions: nextAssertions,
          teardownSteps: nextTeardown,
        },
        targetSpec,
      ),
      createdAt: now,
      updatedAt: now,
    };
    healedList.push(partial);
  }

  // Generate fresh deterministic contract tests for newly added V2 operations (e.g., createCoupon, getCoupon)
  const addedOpIds = analysis.diff.addedOperations.map((a) => a.operationId);
  let newOperationsTestsCount = 0;
  if (addedOpIds.length > 0) {
    const existingStable = new Set(healedList.map((t) => t.stableId));
    const freshAdded = generateSchemaTestCases(targetSpec, targetRecipes, addedOpIds).filter(
      (t) => !existingStable.has(t.stableId),
    );
    newOperationsTestsCount = freshAdded.length;
    healedList.push(...freshAdded);
  }

  // Stage 2 Validation Gate on the complete healed V2 suite
  const validated = validateSuiteContracts(healedList, targetSpec, targetRecipes, {
    autoFix: true,
    attachSchemaAssertions: true,
  });
  const originals = new Map(baseTests.map((test) => [test.stableId, test]));
  const testCases = validated.testCases.map((test) => {
    const original = originals.get(test.stableId);
    if (!preserveTestIntent || !original || !['NEGATIVE', 'BOUNDARY', 'SECURITY'].includes(test.category)) return test;
    const unchanged = healedList.find((item) => item.id === test.id)!;
    return validateTestCaseContract(unchanged, targetSpec,
      targetRecipeMap.get(unchanged.operationId), { autoFix: false, attachSchemaAssertions: false }).testCase;
  });

  return {
    targetSpecId: targetSpec.id,
    migratedCount,
    autoHealedDirectCount,
    autoHealedSetupCount,
    newOperationsTestsCount,
    deprecatedSkippedCount,
    validatedCount: testCases.filter((test) => test.validation?.valid).length,
    testCases,
    recipes: targetRecipes,
  };
}

export function healSuiteToTargetSpec(
  store: PlatformStore,
  baseSpec: SpecRecord,
  targetSpec: SpecRecord,
): HealSuiteResult {
  const sources = store.listTestCases(baseSpec.id);
  const plan = proposeSuiteAdaptation(baseSpec, targetSpec, sources);
  const { impacts } = analyzeMaintenanceImpact(baseSpec, targetSpec, sources);
  store.saveRecipes(plan.recipes);
  const impactById = new Map(impacts.map((impact) => [impact.testCaseId, impact.classification]));
  for (const test of sources) {
    const impact = impactById.get(test.id);
    if (!impact || impact === 'UNAFFECTED') continue;
    const lifecycleStatus = impact === 'DEPRECATED_ENDPOINT' ? 'DEPRECATED' : 'NEEDS_UPDATE';
    store.upsertTestCase({ ...test, lifecycleStatus, updatedAt: new Date().toISOString() });
  }
  store.replaceGeneratedTests(targetSpec.id, plan.testCases);
  const testCases = store.listTestCases(targetSpec.id);
  const slug = targetSpec.id.replace(/[^a-zA-Z0-9_-]+/g, '_');
  compileSpecPlaywrightFiles(targetSpec, testCases, plan.recipes,
    path.resolve(REPO_ROOT, 'playwright-suite/specs', slug), '../../helpers/apiRuntime');
  return { ...plan, testCases };
}
