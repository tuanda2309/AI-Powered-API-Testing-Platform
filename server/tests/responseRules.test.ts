import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateResponseRule, ruleError } from '../../playwright-suite/helpers/responseRules.ts';

const trace = {
  resolvedRequest: { url: 'http://localhost/v2/items/a%20b/details?limit=2' },
  response: { body: { id: 'a b', count: 2, total: 6, price: 3, units: 2, items: [{ amount: 6 }] } },
};

function check(type: string, target: string, expected: unknown) {
  return evaluateResponseRule({ type, target, expected }, trace,
    (body, path) => (body as Record<string, unknown>)[path.slice(2)]).passed;
}

test('response rules compare resolved inputs and reject missing or mismatched values', () => {
  assert.equal(check('PATH_ID_EQUALS', '$.id', 2), true);
  assert.equal(check('PATH_ID_EQUALS', '$.id', 1), false);
  assert.equal(check('QUERY_LTE', '$.count', 'limit'), true);
  assert.equal(check('QUERY_LTE', '$.total', 'limit'), false);
  assert.equal(check('QUERY_LTE', '$.count', 'missing'), false);
  assert.equal(check('PRODUCT_EQUALS', '$.total', ['$.price', '$.units']), true);
  assert.equal(check('PRODUCT_EQUALS', '$.total', ['$.price', '$.missing']), false);
  assert.equal(check('SUM_EQUALS', '$.total', ['$.items', '$.amount']), true);
  assert.equal(check('SUM_EQUALS', '$.total', ['$.items', '$.missing']), false);
  assert.ok(ruleError({ type: 'PRODUCT_EQUALS', target: '$.total', expected: ['$.price'] }));
});
