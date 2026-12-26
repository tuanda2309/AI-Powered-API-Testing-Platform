# API TestBench

API TestBench is a browser-based OpenAPI and Swagger testing workbench. Import a specification, generate or write cases, validate them with Ajv, run them with Playwright, and track the impact of contract changes in the same application.

---

## 1. Quick Start (Local Development)

### Prerequisites
* **Node.js `>= 22.5`** (tested on **Node.js `v24.15.0`** — uses built-in `node:sqlite`, zero external DB server, Docker, or Chromium browser download required).

### Install & Run
```bash
npm install
npm run dev
```
* **Web UI (React + Vite):** `http://localhost:5173`
* **Backend Engine (Express + SQLite + Playwright):** `http://localhost:3001`

To run locally with Docker, use `docker compose up --build`. Compose binds to localhost and stores SQLite in the `testbench-data` volume.

## Render Free Deployment

The live service is [api-studio-live.onrender.com](https://api-studio-live.onrender.com). Render deploys the `main` branch with `render-live.yaml`; the service uses Render's Free web plan. Members enter the shared `APP_ACCESS_PASSWORD` to open the workspace. API specifications, test cases, and run history are shared between members.

The deployment disables the SECURITY test category with `DISABLE_SECURITY_TESTS` and `VITE_DISABLE_SECURITY_TESTS`. In the Test Runs dashboard, **Xóa Lịch Sử Chạy / Clear Run History** deletes executions for the currently selected API for the whole group; it keeps the API specification, tests, saved baselines, and AI settings.

Render Free sleeps after 15 minutes idle and uses an ephemeral filesystem. SQLite workspace data and AI settings saved to `/tmp/.env` can disappear when the service sleeps, restarts, or deploys. Re-import the OpenAPI spec and re-enter the AI key if those settings are lost. The group password is configured in Render and is not committed to Git.

Hybrid generation validates AI responses before caching, sends up to four operations per request, and retains previous AI tests for failed operations. Playwright ZIP exports include a lockfile for `npm ci`. See the [Hybrid verification report](docs/evidence/hybrid-playwright.md) for the recorded local replay.

### Run Automated Tests, Standalone Playwright CLI & Production Builds
```bash
npm test                 # Unit & end-to-end 4-stage Playwright pipeline tests
npm run build            # TypeScript checks (server + client) & Vite production build
npm run test:playwright  # Direct standalone @playwright/test CLI execution
```

---

## 2. Zero-Cost High-Volume AI Strategy (`$0`)

Configured in `.env` (gitignored — see `.env.example`) or directly in the Web UI **AI Pool Settings** modal:
1. **Free-Tier Multi-Model Auto-Failover:** Prioritizes high-quota free models (`gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-4-hydrogen`) with instant `0.3s` failover (`retries: none`) on `429` / `503`.
2. **Team Multi-Key Pool (`GEMINI_API_KEYS`):** Accepts comma-separated free keys (e.g., 6 teammates' free Google AI Studio keys = `6x` daily quota with automatic key rotation).
3. **0-Token Operation Schema SHA-256 Cache (`ai_generation_cache`):** Caches AI output by per-operation SHA-256 contract fingerprint so unchanged operations reuse cached scenarios in `0ms` / `0 tokens`, while Stage 2 (`Validate`) and Stage 3 (`Playwright Execute`) always run 100% locally at `0 tokens`.
4. **OpenAI-Compatible Local/Free Fallback:** Supports **Local Ollama** (`http://localhost:11434/v1`) or **Groq Free Tier** (`https://api.groq.com/openai/v1`).

---

## 3. Web Modules

1. **API Explorer**
   * Import any Swagger 2.0 or OpenAPI 3.0 / 3.1 spec via Swagger UI URL (`/docs`, `swagger-initializer.js`, `drf-spectacular`, `swagger-ui-express`), OpenAPI JSON/YAML URL, raw paste, or file upload (`EN | VI` interface).
   * Synthesizes **`Prerequisite Recipes`** (Auth chaining `Register → Login → {{authToken}}`, resource IDs, `409` state setup, automated teardown) with a 1-click **`Verify Setup Chain`** live dry-run probe.
2. **Test Suite**
   * **Stage 1 (`GENERATE`):** Deterministic OpenAPI Schema-Rule matrix (`POSITIVE`, `NEGATIVE`, `BOUNDARY`, `STATEFUL`, `SECURITY`) + Zero-Cost Cached Hybrid AI semantic scenarios, carrying immutable `stableId` (`TC-<operationId>-<CAT>-<NNN>`) and **3-Zone `dependencyFootprint`** (`targetTouchpoints`, `setupTouchpoints[]`, `teardownTouchpoints[]`).
   * **Stage 2 (`VALIDATE` — `Ajv` + DAG Quality Gate):** Statically verifies endpoint method/path, declared HTTP response statuses, `Ajv` request JSON Schema compliance, and Prerequisite DAG `{{var}}` bindings *before execution*, automatically attaches full **`JSON_SCHEMA`** response validation assertions, and supports 1-click **`Validate & Auto-Fix`** + **`Approve Validated`** lifecycle locking (`DRAFT` → `VALIDATED` → `APPROVED` → `NEEDS_UPDATE` → `DEPRECATED`).
   * Inspect compiled **`Playwright (.spec.ts)`** code per test (alongside Visual Form & Raw JSON) and download a standalone CI/CD **`Export Playwright (.zip)`** project (includes `playwright.config.ts`, `fixtures.recipes.ts`, `*.api.spec.ts`, and `.github/workflows/playwright-api.yml`).
3. **Test Runs**
   * Compiles validated suites and executes real **`@playwright/test`** specs via Playwright's **`APIRequestContext`** (`{ request }`) with `test.step()`, `expect()`, and full `Ajv` `JSON_SCHEMA` response validation.
   * Captures step-by-step traces (`Setup`, `Target`, `Teardown`, dynamic variables, latency), computes **API Operation Coverage** & **Executable Rate**, freezes immutable baseline snapshots, opens the official **`Playwright HTML Report`** directly from the dashboard, and exports **3-Sheet Formatted QA Excel (`.xlsx`)**, **Playwright Project (`.zip`)**, **Standalone HTML**, **JSON**, **UTF-8 BOM CSV**, and **Markdown** (`EN` / `VI`).
   * In the Excel test suite, **Test Data** shows inputs such as `orderId = invalid-uuid-format`, query values and request bodies. **Test Steps** contains the full HTTP method and request path. You can export a saved run again to get the current format.
4. **Change & Regression**
   * Save a baseline from **Test Runs**. Use a full baseline run when you want the full existing suite represented in the forecast. New baseline runs retain the specification, test cases and recipes used for execution.
   * Import the updated contract and choose the baseline and target in **Change & Regression**. Inspect changes by endpoint or field, check the direct and dependent test IDs, and lock the regression selection.
   * Enter the updated server URL and run the original suite. The probe runs every eligible case in the frozen reference suite so it can reveal cases the forecast missed. Inspect the evidence, preview adaptations, apply the validated changes, and run the updated selection plus tests for added endpoints.
   * Compare the baseline, probe and adapted runs by stable test ID. Precision, recall and F1 use cases with verified impact or verified absence of impact. Cases without conclusive evidence remain visible. Export HTML, JSON or Markdown and open the original Playwright reports from the comparison.
   * The integration test covers five contract changes on two local servers. Acceptance on the challenge backend requires the updated specification and target server URL.

---

## 4. Project Documentation

- [Architecture overview in Vietnamese](docs/03_Project_Architecture_Overview.html)
- [Technical proposal in Vietnamese](docs/01_Tech_Stack_Proposal_Mentor.md)
- [Team plan and responsibilities for weeks 1–4](docs/02_Ke_Hoach_Nhom_Va_Phan_Cong_W1_W4.md)

## 5. Repository Structure & Team Ownership (`ST-01` → `ST-06`)

```text
├── shared/types.ts                            # Shared TypeScript contracts (Test, execution, and regression contracts)
├── playwright-suite/
│   ├── playwright.config.ts                   # Official @playwright/test API configuration (zero browser needed)
│   ├── helpers/apiRuntime.ts                  # Shared APIRequestContext + Ajv JSON Schema + Trace recorder
│   └── specs/<specId>/                        # Compiled fixtures.recipes.ts & <operationId>.api.spec.ts files
├── server/
│   ├── src/
│   │   ├── services/openapiParser.ts          # [ST-01] Universal Swagger 2.0 / OpenAPI 3.x parser & candidate graph
│   │   ├── services/testGenerator.ts          # [ST-02] Zero-Cost AI Pool (Failover/Multi-Key/SHA-256 Cache) & Recipes
│   │   ├── services/contractValidator.ts      # [ST-02] Stage 2: Ajv JSON Schema & Prerequisite DAG Quality Gate
│   │   ├── services/playwrightCompiler.ts     # [ST-03] Stage 3: Playwright .spec.ts compiler & CI/CD ZIP packager
│   │   ├── services/playwrightRunner.ts       # [ST-03] Stage 3: Real @playwright/test CLI execution bridge
│   │   ├── services/testRunner.ts             # [ST-03] Live chain verifier, JSONPath/Ajv assertions & coverage
│   │   ├── services/maintenanceEngine.ts      # [ST-04] OpenAPI diff, impact mapping and adaptation preview
│   │   ├── services/regressionWorkflow.ts     # Forecast snapshots, live probes and comparison reports
│   │   ├── db/sqlite.ts                       # [ST-04] SQLite store for tests, run evidence and forecasts
│   │   ├── services/exporter.ts               # [ST-04] Excel (.xlsx 3-sheet) / HTML / CSV / MD / JSON exporters
│   │   ├── services/xlsxBuilder.ts            # [ST-04] Zero-dependency OpenXML 3-sheet Excel & PKZIP builder
│   │   └── routes/api.ts                      # Express REST API endpoints
│   └── tests/                                 # Automated TDD unit & 4-stage Playwright integration tests
├── client/
│   └── src/components/
│       ├── ApiExplorer.tsx                    # [ST-05] Tab 1: API Explorer & Recipe Verifier
│       ├── TestCaseStudio.tsx                 # [ST-05] Tab 2: Generate, Ajv Validate, Lifecycle & Playwright Code
│       ├── ExecutionDashboard.tsx             # [ST-06] Tab 3: Playwright Execution, HTML Report & 3-Sheet Excel
│       └── ChangeRegression.tsx               # [ST-06] Tab 4: Contract analysis, forecast lock and live comparison
└── docs/                                      # Mentor Tech Stack Proposal, Team Plan & Architecture Overview
```
