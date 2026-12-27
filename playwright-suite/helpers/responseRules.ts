interface Rule {
  type: string;
  target?: string;
  expected?: unknown;
}

const pathPattern = /^\$(?:\.[\w-]+|\[\d+\])*$/;
const isPath = (value: unknown): value is string => typeof value === 'string' && pathPattern.test(value);

export function ruleError(rule: Rule): string | undefined {
  const { type, target, expected } = rule;
  if (!['PATH_ID_EQUALS', 'QUERY_LTE', 'PRODUCT_EQUALS', 'SUM_EQUALS'].includes(type)) return;
  if (!isPath(target)) return 'Expected a response JSON path such as $.total.';
  if (type === 'PATH_ID_EQUALS' && !(typeof expected === 'number' && Number.isSafeInteger(expected) && expected > 0)) {
    return 'Expected a positive path position counted from the end.';
  }
  if (type === 'QUERY_LTE' && !(typeof expected === 'string' && expected.trim())) {
    return 'Expected a query parameter name.';
  }
  if (type === 'PRODUCT_EQUALS' && !(Array.isArray(expected) && expected.length === 2 && expected.every(isPath))) {
    return 'Expected two JSON paths in an array.';
  }
  if (type === 'SUM_EQUALS' && !(Array.isArray(expected) && expected.length === 2 && expected.every(isPath))) {
    return 'Expected the array path and the item value path.';
  }
}

export function evaluateResponseRule(
  rule: Rule,
  trace: { resolvedRequest: { url: string }; response?: { body: unknown } },
  read: (body: unknown, path: string) => unknown,
) {
  const error = ruleError(rule);
  if (error) return { passed: false, message: error };
  const body = trace.response?.body;
  const actual = read(body, rule.target!);
  const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
  let expected: unknown;
  let passed = false;
  if (rule.type === 'PATH_ID_EQUALS') {
    const segments = new URL(trace.resolvedRequest.url).pathname.split('/').filter(Boolean);
    const segment = segments.at(-(rule.expected as number));
    try {
      expected = segment === undefined ? undefined : decodeURIComponent(segment);
    } catch {
      return { passed: false, message: 'Invalid URL encoding in path ID.' };
    }
    passed = expected !== undefined && (typeof actual === 'string' || finite(actual)) && String(actual) === expected;
  } else if (rule.type === 'QUERY_LTE') {
    const query = new URL(trace.resolvedRequest.url).searchParams.getAll(rule.expected as string);
    expected = query.length === 1 && query[0].trim() ? Number(query[0]) : undefined;
    passed = finite(actual) && finite(expected) && actual <= expected;
  } else {
    const [left, right] = rule.expected as string[];
    const first = read(body, left);
    if (rule.type === 'PRODUCT_EQUALS') {
      const second = read(body, right);
      if (finite(first) && finite(second)) expected = first * second;
    } else if (Array.isArray(first)) {
      const values = first.map(item => read(item, right));
      if (values.every(finite)) expected = values.reduce((sum, value) => sum + value, 0);
    }
    passed = finite(actual) && finite(expected) && actual === expected;
  }
  return {
    actual, expected, passed,
    message: `${rule.target} ${rule.type}: expected ${String(expected)}, received ${String(actual)}`,
  };
}
