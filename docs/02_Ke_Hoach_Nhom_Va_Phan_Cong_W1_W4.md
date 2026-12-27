# TÀI LIỆU HỌP NHÓM: KẾ HOẠCH TRIỂN KHAI & PHÂN CÔNG NHIỆM VỤ (`4-STAGE PLAYWRIGHT PLATFORM`)

**Dự án:** AI-Powered API Testing Platform (`Generate → Validate → Execute → Maintain`)  
**Công nghệ lõi** React 19 + Express + TypeScript + **`@playwright/test` (`APIRequestContext`)** + **`Ajv`** + SQLite (9 bảng) + **Hybrid AI**
**Ngày cập nhật:** 18/12/2026

> Hồ sơ phân công W1–W4. Quy trình đang dùng xem trong [README](../README.md) và [Tổng quan kiến trúc](03_Project_Architecture_Overview.html).

---

## 1. Bức Tranh Tổng Quan Sau Khi Tiếp Thu Góp Ý Mentor

Hệ thống của nhóm là một **ứng dụng Web chạy trực tiếp trên trình duyệt (`http://localhost:5173`)** đóng vai trò *trung tâm điều phối* cho lõi kiểm thử tự động **`@playwright/test`** thật ở Backend (`http://localhost:3001`), vận hành theo **chu trình 4 bước đáng tin cậy**:

1. **Bước 1 — `GENERATE` (Tab 1 & Tab 2):** Nhập OpenAPI hoặc Swagger, tạo công thức chuẩn bị dữ liệu và sinh test theo schema. Chế độ Hybrid bổ sung tình huống do AI đề xuất theo nhóm tối đa 4 thao tác. Mỗi nhóm nhận danh sách biến trích xuất từ công thức của từng thao tác.
2. **Bước 2 — `VALIDATE` (Tab 2 — Trạm kiểm định `Ajv` & DAG):** Kiểm tra tĩnh Method/Path, chặn AI bịa mã HTTP, kiểm chứng Request JSON Schema bằng `Ajv`, kiểm tra tĩnh mọi biến động `{{var}}` trong chuỗi Setup DAG, tự động gắn kiểm chứng **Full Response `JSON_SCHEMA`**, và khóa bài đạt sang trạng thái `APPROVED` (không bị ghi đè khi sinh lại).
3. **Bước 3 — `EXECUTE` (Tab 3 — Lõi `@playwright/test` thật):** Biên dịch bộ test thành file `.api.spec.ts` chuẩn Playwright (`APIRequestContext`, `test.step`, `expect`, `Ajv`), thực thi trực tiếp qua `Playwright CLI`, đổ log về Dashboard, mở được **Playwright HTML Report** chính thức, xuất **Excel 3 Sheet chuẩn QA (`.xlsx`)** và xuất trọn gói **Playwright Project (`.zip`)** chạy độc lập trên Terminal / GitHub Actions.
4. **Bước 4 — `MAINTAIN` (Tab 4):** So sánh V1 và V2, khóa dự báo, chạy bộ test gốc trên đích V2 rồi xem trước đề xuất cập nhật bằng **Preview adaptations**. Dùng **Apply preview** để áp dụng, chạy lại tập đã chọn và đối chiếu kết quả thực tế.

---

## 2. Cấu Trúc Thư Mục Dự Án Cập Nhật

```text
W1-W4/
├── package.json                            # npm run dev | npm test | npm run build | npm run test:playwright
├── .env.example                            # Mẫu cấu hình GEMINI_API_KEYS (Multi-Key Pool), GEMINI_MODEL & Ollama/Groq
├── shared/types.ts                         # Hợp đồng kiểu dữ liệu cho cả 4 giai đoạn
├── playwright-suite/
│   ├── playwright.config.ts                # Cấu hình @playwright/test chính thức (APIRequestContext, không cần Chromium)
│   ├── helpers/apiRuntime.ts               # Runtime chuẩn Playwright + Ajv JSON Schema + ghi nhận Trace
│   └── specs/<specId>/                     # Các file fixtures.recipes.ts & <operationId>.api.spec.ts được biên dịch
├── server/
│   ├── src/
│   │   ├── app.ts / index.ts               # Express Server (Port 3001)
│   │   ├── routes/api.ts                   # REST API đầy đủ cho Generate, Validate, Playwright Execute & Maintain
│   │   ├── db/sqlite.ts                    # SQLite 9 bảng, gồm impact_forecasts và regression_comparisons
│   │   └── services/
│   │       ├── openapiParser.ts            # [ST-01] Parser Swagger 2.0 / OpenAPI 3.0-3.1 & đồ thị nối ID
│   │       ├── testGenerator.ts            # [ST-02] AI Pool (Failover/Multi-Key/Cache) & Recipe Synthesizer
│   │       ├── contractValidator.ts        # [ST-02] Stage 2: Cổng kiểm định Ajv JSON Schema & DAG tĩnh
│   │       ├── playwrightCompiler.ts       # [ST-03] Stage 3: Trình biên dịch .api.spec.ts & đóng gói ZIP CI/CD
│   │       ├── playwrightRunner.ts         # [ST-03] Stage 3: Bộ chạy @playwright/test CLI + Playwright HTML Report
│   │       ├── testRunner.ts               # [ST-03] Chain Verifier, JSONPath/Ajv assertions & Coverage
│   │       ├── maintenanceEngine.ts        # [ST-04] So sánh đặc tả và phân tích tác động
│   │       ├── regressionWorkflow.ts      # [ST-04] Khóa dự báo, chạy thử, Preview → Apply và đối chiếu
│   │       ├── exporter.ts / xlsxBuilder.ts# [ST-04] Xuất Excel 3 Sheet (.xlsx), HTML, JSON, CSV, MD & PKZIP
│   └── tests/                              # Unit & 4-stage Playwright integration tests
├── client/src/
│   ├── App.tsx                             # 4 Tab + Cấu hình AI Pool 0 đồng (Multi-Model/Key/Ollama/Groq)
│   └── components/
│       ├── ApiExplorer.tsx                 # [ST-05] Tab 1: Khám phá API & Verify Setup Chain
│       ├── TestCaseStudio.tsx              # [ST-05] Tab 2: Sinh test, Kiểm định Ajv, Duyệt khóa & Xem code Playwright
│       ├── ExecutionDashboard.tsx          # [ST-06] Tab 3: Thực thi Playwright, mở HTML Report & Xuất Excel 3 Sheet
│       └── ChangeRegression.tsx            # [ST-06] Tab 4: Dự báo, Preview → Apply và đối chiếu hồi quy
└── docs/                                   # Tài liệu báo cáo Mentor & phân công nhóm
```

---

## 3. Bảng Phân Công 6 Sub-Tasks & Bằng Chứng Đóng Ticket Trên Studio

| Mã Ticket | Tên Sub-task trên Studio | Thành viên phụ trách | File / Module sở hữu chính | Đầu việc cụ thể đã hoàn thiện / cập nhật | Bằng chứng chụp màn hình đóng Ticket |
| :-: | :--- | :--- | :--- | :--- | :--- |
| **ST-01** | **Spec Importer & Candidate Graph Extractor** | **Nguyễn Tấn Phát** | `openapiParser.ts` | Nhập mọi Swagger 2.0 / OpenAPI 3.x (URL/YAML/JSON), tự động trích Auth, ID Graph & tín hiệu `409`. | Ảnh chụp Tab 1 nạp thành công MiniShop V1 (10 API) + pass unit tests. |
| **ST-02** | **AI Pool, Recipes & Stage 2 Ajv Validator** | **Thôi Đại Phát** | `testGenerator.ts`, `contractValidator.ts` | Sinh test theo nhóm, kiểm tra JSON trước khi lưu cache và dùng biến từ công thức chuẩn bị; xây cổng **Stage 2 Validate (`Ajv` + DAG Checker)** tự gắn `JSON_SCHEMA` & tự sửa lỗi hợp đồng. | Ảnh chụp Tab 2 hiển thị bộ test gắn nhãn xanh `VALIDATED` / `APPROVED` cùng log Cache 0-token. |
| **ST-03** | **Stage 3 Playwright Compiler, Runner & Chain Verifier** | **Đặng Duy Khánh** | `playwrightCompiler.ts`, `playwrightRunner.ts`, `apiRuntime.ts`, `testRunner.ts` | Biên dịch bài test sang `.api.spec.ts` chuẩn `@playwright/test` (`APIRequestContext`), thực thi thật qua Playwright CLI, xuất gói Playwright `.zip` CI/CD & chạy thử `Verify Setup Chain`. | Ảnh chụp Tab 2 xem code Playwright `.spec.ts`, kết quả `npm test` và **Playwright HTML Report**. |
| **ST-04** | **SQLite (9 bảng), Stage 4 Maintain Engine & Exporters** | **Đoàn Anh Tuấn** | `sqlite.ts`, `maintenanceEngine.ts`, `regressionWorkflow.ts`, `exporter.ts`, `xlsxBuilder.ts` | Mở rộng SQLite 9 bảng (thêm `ai_generation_cache`, lifecycle, Playwright report); xây **OpenAPI V1↔V2 Diff + 3-Zone Impact + Preview → Apply**; xuất **Excel 3 Sheet chuẩn QA** & khóa Baseline. | Ảnh chụp file Excel 3 Sheet (có biểu đồ & công thức sống) + kết quả Diff & Preview → Apply V1→V2. |
| **ST-05** | **UI: API Explorer & Generate/Validate Studio** | **Nguyen Thu** | `ApiExplorer.tsx`, `TestCaseStudio.tsx`, `App.tsx` | Giao diện Tab 1 (nhập Swagger, Recipe Verifier), Tab 2 (nút Kiểm định & Duyệt khóa, tab xem code Playwright `.spec.ts`, nút Xuất Playwright `.zip`) & modal cấu hình AI Pool. | Ảnh chụp Tab 1, Modal AI Pool đa Key/Model và Tab 2 đang mở tab `Playwright (.spec.ts)`. |
| **ST-06** | **UI: Playwright Execution & Maintain Workbench** | **Tạ Minh Đức** | `ExecutionDashboard.tsx`, `ChangeRegression.tsx` | Giao diện Tab 3 (huy hiệu `@playwright/test`, nút mở **Playwright HTML Report**, Export đa định dạng) và Tab 4 (**Màn hình Diff V1↔V2, thẻ KPI Direct vs Transitive Impact, nút Preview → Apply & chạy V2**). | Ảnh chụp Tab 3 mở Playwright HTML Report và Tab 4 phân tích Diff & Preview → Apply V1→V2. |

---

## 4. Kết quả QG2 trên Mini Shop V1

Nhóm chạy cùng bộ Hybrid bằng Playwright ba lần trên máy chủ V1 của mentor. Mỗi lượt tạo dữ liệu mới, đạt **72/72 test**, phủ đủ 10/10 thao tác và có 11 phản hồi HTTP 404 đúng kỳ vọng. Cả ba lượt đều có 0 lỗi thiết lập và 0 test thất bại.

Trong 72 test có 55 ca theo schema và 17 ca do Gemini 3.5 Flash-Lite sinh (7 hợp lệ, 7 âm, 3 biên). Hai thao tác `getOrder` và `cancelOrder` dùng test theo schema do lỗi sinh AI. [Bằng chứng QG2](evidence/minishop-v1.md) · [Nhật ký từng bước](evidence/minishop-v1.jsonl) · [Slide 23](API_TestBench_Bao_Cao.pptx)

## 5. Quy Tắc Môi Trường & Bảo Mật Khi Làm Việc Nhóm

1. **Môi trường** Yêu cầu **Node.js `>= 22.5`** (khuyến nghị `v24 LTS`). Không cần cài Docker, Database ngoài hay tải trình duyệt Chromium của Playwright (vì toàn bộ bài test chạy qua `APIRequestContext`).
2. **Cấu hình AI** dùng khóa được cấp cho môi trường chạy. Khai báo trong `.env` để dùng khi khởi động. Cấu hình nhập trên giao diện chỉ có hiệu lực trong phiên máy chủ.
3. **Bảo mật Git** Tuyệt đối không commit file `.env` (đã được `.gitignore` bảo vệ cùng `data/*.sqlite` và `playwright-report/`).
