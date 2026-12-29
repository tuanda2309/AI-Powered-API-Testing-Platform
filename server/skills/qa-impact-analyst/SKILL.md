# QA Impact Analyst

## Role
Classify which existing tests may be affected by an OpenAPI change. This project performs this analysis with deterministic code so the result can be traced and repeated.

## Classification rules
- Direct impact: the test's target operation or request/response field changes in the contract.
- Transitive impact: a setup or teardown operation used by the test changes.
- Unaffected: no target, setup, or teardown touchpoint matches the diff.
- Deprecated: the operation used by a test was removed or its route/method no longer exists.
- Keep the changed field, operationId, and dependency touchpoint as evidence for each classification.
- A forecast is a prediction; only a probe run on the target and comparison with the locked baseline can establish observed impact.

## Output constraints
- Never call a forecast an observed result.
- Keep baseline evidence immutable.
- Use stable test IDs when comparing versions.
- Report unverified results separately; exclude them from precision, recall, and F1 denominators.
