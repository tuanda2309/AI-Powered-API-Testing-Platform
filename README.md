# AI-Powered API Testing Platform — Part 01 (`W1–W4`)

Browser-based **AI-Powered API Testing Platform** built for the 8-Week *AI for Testing (Industry x University)* Challenge.  
Implements **Part 01 (`QG1: Foundation` & `QG2: Live V1 Baseline`)** end-to-end against **Mini Shop API Lab V1** (`https://minishop.ivshcm.com/docs`), pre-wired with versioned `Prerequisite Recipes`, immutable `stableId` traceability, and 3-Zone `dependencyFootprint` hooks for **Part 02 (`W5–W8`: Swagger V1→V2 Diff, W6 Impact Forecast & W7 Live Regression)**.

---

## 1. Quick Start (Local Development)

### Prerequisites
* **Node.js `>= 22.18.0`** (tested on **Node.js `v24.15.0`** — uses built-in `node:sqlite` and native TypeScript support, so no external DB setup or Docker is required).

### Install & Run
```bash
npm install
npm run dev
```
* **Web UI (React + Vite):** `http://localhost:5173`
* **Backend API Engine (Express + SQLite):** `http://localhost:3001`

### Run Automated Tests & Type Checks
```bash
npm test
npm run build
```

## 2. Deploy a Shared Workspace on Render

The live Render configuration is `render-live.yaml`. Create a new Blueprint from this repository, select the `main` branch, and set the Blueprint path to `render-live.yaml`. Render builds the original React interface and Express API together. The free deployment stores shared SQLite data in the service's temporary filesystem.

Choose a team password when Render asks for `APP_ACCESS_PASSWORD`. Share that password with the group so members can sign in to the same workspace. Everyone with the password can view and change the shared API specifications, test cases, run history, and AI settings. The current app has one shared workspace rather than separate accounts for each person.

In the Execution Dashboard, **Clear Run History** removes all saved executions and their detailed results for the currently selected API from the shared workspace. The dialog confirms the action before it runs. API specifications, test cases, saved baselines, and the Gemini key are kept.

The Render deployment pauses SECURITY-category test generation and hides that option in the live interface. Other OpenAPI import, test generation, test execution, and report features remain available.

This service uses Render's Free web plan and has no monthly service charge. Free instances sleep after 15 minutes without traffic and can take about a minute to wake. SQLite data, the Gemini key, and settings saved to the service filesystem are lost whenever the instance sleeps, restarts, or redeploys. This makes the free version suitable for trying the real API features, but shared changes are temporary.

The static demo remains available from the existing `render.yaml` Blueprint.

---

## 3. Four Mandatory Web Modules

1. **`1. API Explorer`**
   * Import Swagger 2.0 and OpenAPI 3.0 / 3.1 directly from any Swagger UI URL (`/docs`, `swagger-initializer.js`, `/openapi.json`), raw JSON/YAML paste, or file upload (bilingual `EN | VI` interface).
   * Resolves `$ref`, extracts validation constraints (`min/max`, `minLength/maxLength`, `format: uuid/email/date-time/uri`, `const`, `enum`, `example`, `additionalProperties: false`), resource-scoped `*Id` / `id*` candidate links, and `409 Conflict` state hints.
   * **Interactive Version-Specific `Prerequisite Recipes`** (synthesized deterministically and optionally refined via `gemini-4-hydrogen` on stateful operations) with a 1-click **`Verify Setup Chain`** live dry-run probe.
2. **`2. AI Test Case Studio`**
   * **Hybrid Test Generator:** Combines official Google Gemini SDK `@google/genai` (`gemini-4-hydrogen` Structured JSON Output, auto-loaded from `.env` and changeable anytime via the UI Settings modal) with a deterministic **OpenAPI Schema-Rule Engine** that works 100% offline.
   * Generates core **`POSITIVE`, `NEGATIVE`, `BOUNDARY`** tests plus extended **`STATEFUL`** (idempotency) and **`SECURITY`** (null-byte / SQLi sanitization) tests with immutable `stableId` (`TC-<operationId>-<CAT>-<NNN>`) and **3-Zone `dependencyFootprint`** (`targetTouchpoints`, `setupTouchpoints[]`, `teardownTouchpoints[]`).
   * Includes a **`Keep existing AI tests`** protection toggle and overwrite confirmation so approved AI scenarios remain reproducible across runs; edit tests via **Visual Form** or **Raw JSON Editor**, and share/merge suites via **`Export Suite JSON` / `Import Suite JSON`**.
3. **`3. Execution Dashboard`**
   * Dynamically self-provisions prerequisites per test run (`{{$runId}}`, `{{$uniqueEmail}}`, `{{$randomUuid}}`, `{{$randomInt}}`, JSONPath extractions `{{productId}}`, `{{customerId}}`, `{{cartId}}`, `{{orderId}}`) and runs automated teardown cleanup (`DELETE` / `cancelOrder`).
   * Classifies outcomes into **`PASS`**, **`FAIL`** (*Unexpected API Failure*), **`SETUP_ERROR`** (*Prerequisite/Transport Failure*), and reserves **`INTENTIONAL_INCOMPATIBILITY`** for Part 02 (`W5–W8`).
   * Computes **API Operation Coverage (`10/10`)**, **Executable Test Rate (%)**, **Observed HTTP Status Codes**, freezes immutable **`V1 Baselines`**, and exports **3-Sheet Formatted Excel (`.xlsx`)**, **Standalone HTML**, **JSON**, **UTF-8 BOM CSV**, and **Markdown** evidence reports (`EN` / `VI`).
4. **`4. Change & Regression (Part 02 Ready)`**
   * Displays frozen `QG2` V1 Baselines (with explicit `Schema` vs. `AI` test counts and transitive setup footprints) and clearly scopes the Part 02 upgrade hooks (`W5–W8`: Swagger V1→V2 Diff, W6 Impact Forecast Lock, `INTENTIONAL_INCOMPATIBILITY`, and Live V2 Compare).

---

## 4. Repository Structure & Team Ownership (`ST-01` → `ST-06`)

```text
├── shared/types.ts                        # Shared TypeScript contracts (Part 01 & Part 02)
├── server/
│   ├── src/
│   │   ├── services/openapiParser.ts      # [ST-01] OpenAPI 3.1 importer & candidate graph
│   │   ├── services/testGenerator.ts      # [ST-02] Prerequisite recipes, Hybrid AI & 3-Zone footprint
│   │   ├── services/testRunner.ts         # [ST-03] Dynamic prerequisite runner & chain verifier
│   │   ├── db/sqlite.ts                   # [ST-04] 6-table SQLite persistence & baseline freeze
│   │   ├── services/exporter.ts           # [ST-04] Excel (.xlsx 3-sheet) / HTML / CSV / MD / JSON exporters
│   │   ├── services/xlsxBuilder.ts        # [ST-04] Zero-dependency OpenXML 3-sheet formatted Excel builder
│   │   └── routes/api.ts                  # Express REST endpoints
│   └── tests/                             # Automated TDD unit & integration test suites
├── client/
│   └── src/components/
│       ├── ApiExplorer.tsx                # [ST-05] Module 1: API Explorer & Recipe Verifier
│       ├── TestCaseStudio.tsx             # [ST-05] Module 2: AI Test Case Studio
│       ├── ExecutionDashboard.tsx         # [ST-06] Module 3: Execution Dashboard & Evidence Inspector
│       └── ChangeRegression.tsx           # [ST-06] Module 4: V1 Baselines & Part 02 Upgrade Slot
└── docs/                                  # Mentor Tech Stack Proposal & Team Sub-task Plans
```
