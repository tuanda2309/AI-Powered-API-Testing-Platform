# ĐỀ XUẤT GIẢI PHÁP CÔNG NGHỆ & KIẾN TRÚC HỆ THỐNG (TECH STACK PROPOSAL)

**Đề tài:** AI-Powered API Testing Platform & Dynamic Test Data Generation  
**Chương trình:** AI for Testing — Industry x University (8-Week Challenge)  
**Hệ thống kiểm thử mục tiêu (Target System V1):** Mini Shop API Lab (`https://minishop.ivshcm.com/docs`)  
**Ngày lập báo cáo:** 11/12/2026  

---

## 1. Thông Tin Nhóm Thực Hiện

| STT | Họ và Tên | Vai trò dự kiến trong Giai đoạn Part 01 (`W1–W4`) |
| :-: | :--- | :--- |
| 1 | **Nguyễn Tấn Phát** | Backend — OpenAPI 3.1 Parser, Structural Candidate Graph & State-Signal Extractor |
| 2 | **Thôi Đại Phát** | Backend — Hybrid AI (`@google/genai`), Prerequisite Recipe Synthesizer & Test Generator |
| 3 | **Đặng Duy Khánh** | Backend — Dynamic Prerequisite Runner, Variable Resolver & Verdict Classifier |
| 4 | **Đoàn Anh Tuấn** | Backend — SQLite Persistence, Coverage Calculator, Baseline Lock & Report Exporter |
| 5 | **Nguyen Thu** | Frontend — Web UI: `API Explorer` & `AI Test Case Studio` (Visual Form + JSON Editor) |
| 6 | **Tạ Minh Đức** | Frontend — Web UI: `Execution Dashboard` & `Change & Regression` Shell |

*(Lưu ý: Việc phân chia module độc lập giúp từng thành viên sở hữu trọn vẹn sub-task trên Studio và cung cấp ảnh chụp màn hình bằng chứng rõ ràng khi hoàn thành).*

---

## 2. Mục Tiêu & Chiến Lược Triển Khai Theo 2 Giai Đoạn

Nhóm xây dựng một **ứng dụng Web chạy trực tiếp trên trình duyệt** (không phải bộ script chạy đơn lẻ trong IDE và không phải giao diện tĩnh bọc JSON mẫu), tích hợp đầy đủ **4 mô-đun bắt buộc**:
1. **`API Explorer`** — Nhập đặc tả OpenAPI/Swagger, phân tích thao tác (operations), quy tắc dữ liệu (schema constraints) và sơ đồ phụ thuộc tài nguyên.
2. **`AI Test Case Studio`** — Sinh kịch bản kiểm thử tự động (*Positive / Negative / Boundary* cùng 2 nhóm mở rộng *Stateful / Security*), hỗ trợ chế độ giữ ổn định bài test AI (`Keep existing AI tests`), quản lý mã định danh ổn định (`Stable Test ID`), chỉnh sửa trực quan / JSON và chia sẻ bộ test.
3. **`Execution Dashboard`** — Tự động khởi tạo dữ liệu tiền điều kiện với ID động mỗi lượt chạy, thực thi HTTP thật lên Target Backend, ghi nhận bằng chứng (*request / response / latency / assertions / coverage*), đóng băng `V1 Baseline` và xuất báo cáo đa định dạng (**Excel `.xlsx` 3 Sheet**, HTML, JSON, CSV, Markdown; hỗ trợ song ngữ `EN | VI`).
4. **`Change & Regression`** — Quản lý mốc `V1 Baseline`, sẵn sàng cho giai đoạn so sánh `Swagger V1 → V2`, khóa dự báo tác động (`W6`) và kiểm thử hồi quy trực tiếp trên `Backend V2` (`W7`).

### Chiến lược phân kỳ (`Part 01` trước → Nâng cấp liền mạch lên `Part 02`)
* **Giai đoạn hiện tại — `Part 01 (Tuần 1 – Tuần 4 | QG1 & QG2)`:** Tập trung hoàn thiện trọn vẹn luồng `Import Swagger V1 → Hybrid AI Sinh Test → Tự tạo dữ liệu tiền điều kiện & bắt ID động → Chạy thật trên Backend V1 → Khóa V1 Baseline & Xuất báo cáo`.
* **Thiết kế "Khớp nối chờ sẵn" cho `Part 02 (Tuần 5 – Tuần 8 | QG3 & QG4)`:** Ngay từ `Part 01`, cơ sở dữ liệu và cấu trúc Test Case đã lưu cố định:
  1. **`stableId` bất biến** (ví dụ: `TC-createOrder-POS-001`) và nhãn `variant` (`V1_ORIGINAL` vs `V2_ADJUSTED`).
  2. **Cấu trúc truy vết 3 vùng `dependencyFootprint`** (thay cho mảng phẳng đơn lẻ): tách bạch rõ **`targetTouchpoints`** (trường/tham số của API đang test → bắt **`Direct Contract Impact`**), **`setupTouchpoints[]`** (toàn bộ API & trường dữ liệu dùng trong `setupSteps` → bắt **`Transitive Setup Impact`** gãy dây chuyền `SETUP_ERROR`), và **`teardownTouchpoints[]`** (dọn dẹp). Thiết kế này bảo toàn đồng thời cả **Impact Recall** lẫn **Impact Precision** ở Tuần 6.
  3. **Công thức khởi tạo theo phiên bản (`Version-Specific Prerequisite Recipes`)**: lưu cấu hình chuỗi tạo dữ liệu gắn theo từng `spec_id` (`V1` / `V2`), cho phép chỉnh sửa & chạy thử (`Verify Setup Chain`) trên UI, giúp ở Tuần 7 cập nhật setup cho V2 tại một nơi duy nhất mà không làm "chết chùm" các bài test phía sau.
  4. **Bốn nhãn phân loại kết quả (`Verdict`)**: `PASS`, `FAIL` (*Unexpected Failure*), `SETUP_ERROR` (*Lỗi tạo tiền điều kiện/mạng*), và `INTENTIONAL_INCOMPATIBILITY` (*Bất tương thích do thay đổi hợp đồng có chủ đích ở V2*).

---

## 3. Khảo Sát Thực Tế Hệ Thống Đích V1 (`Mini Shop API Lab`)

Nhóm đã khảo sát trực tiếp đặc tả tại `https://minishop.ivshcm.com/openapi.json` (**OpenAPI 3.1.0**, phiên bản `1.0.0`, đơn vị tiền tệ `VND` kiểu số nguyên, gồm **10 API operations** và **16 schemas**):

| Nhóm | Method & Path | `operationId` | Ràng buộc Schema & Trạng thái chính | Tiền điều kiện (Prerequisites) |
| :--- | :--- | :--- | :--- | :--- |
| **Products** | `GET /api/v1/products` | `listProducts` | Query `sku` (`1..40` ký tự, tùy chọn) → `200`, `422` | Không (API gốc lấy `productId` động) |
| **Products** | `GET /api/v1/products/{productId}` | `getProduct` | `productId` chuẩn `uuid` → `200`, `404`, `422` | `listProducts` → trích xuất `$.items[0].productId` |
| **Customers** | `POST /api/v1/customers` | `createCustomer` | `name` (`1..100`), `email` (`email`, unique), `additionalProperties: false` → `201`, `409`, `422` | Sinh `{{$uniqueEmail}}` mới theo mỗi lượt chạy |
| **Customers** | `GET /api/v1/customers/{customerId}` | `getCustomer` | `customerId` chuẩn `uuid` → `200`, `404`, `422` | `createCustomer` → trích xuất `$.customerId` |
| **Carts** | `POST /api/v1/carts` | `createCart` | `customerId` (`uuid`), `additionalProperties: false` → `201` (`OPEN`, 0 items), `404`, `422` | `createCustomer` → `{{customerId}}` |
| **Carts** | `GET /api/v1/carts/{cartId}` | `getCart` | `cartId` (`uuid`) → `200`, `404`, `422` | `createCart` → `{{cartId}}` |
| **Carts** | `PUT /api/v1/carts/{cartId}/items/{productId}` | `setCartItem` | `quantity` (`integer`, `1..99`), giỏ phải đang `OPEN` → `200`, `404`, `409`, `422` | `createCart` (`{{cartId}}`) + `listProducts` (`{{productId}}`) |
| **Orders** | `POST /api/v1/orders` | `createOrder` | `cartId` (`uuid`), giỏ phải `OPEN` và **không rỗng** → `201` (`PLACED`), `404`, `409`, `422` | `createCustomer` → `createCart` → `setCartItem` |
| **Orders** | `GET /api/v1/orders/{orderId}` | `getOrder` | `orderId` (`uuid`) → `200`, `404`, `422` | Chuỗi tạo đơn → `createOrder` (`{{orderId}}`) |
| **Orders** | `POST /api/v1/orders/{orderId}/cancel` | `cancelOrder` | `orderId` (`uuid`), đơn phải đang `PLACED` → `200` (`CANCELLED`), `404`, `409`, `422` | Chuỗi tạo đơn → `createOrder` (`{{orderId}}`) |

### Quyết định kỹ thuật rút ra từ khảo sát thực tế:
1. **Tự động nhận diện URL & Base Server:** Đặc tả `/openapi.json` của MiniShop không khai báo khóa `servers`; bộ Importer của nhóm sẽ tự động chuyển đổi nếu người dùng dán link giao diện `/docs` sang `/openapi.json` và tự suy ra `baseUrl = https://minishop.ivshcm.com` (cho phép đổi sang URL V2 ở Tuần 7).
2. **Cô lập dữ liệu 100% qua tầng REST API (Không phụ thuộc DB đích):** Vì MiniShop không có API `DELETE` và ở Tuần 7 hệ thống V2 chạy trên DB cô lập do Mentor quản lý, công cụ của nhóm **không can thiệp trực tiếp vào DB Postgres của MiniShop** và **không dùng các UUID mẫu cố định** trong tài liệu. Thay vào đó, mỗi bài test tự tạo `Customer` với email duy nhất theo `runId`, tạo `Cart` và `Order` mới, lấy `productId` động từ `GET /api/v1/products`, và tự động gọi `cancelOrder` ở bước dọn dẹp (`teardown`). Cách này đảm bảo chạy lặp lại vô hạn lần (*100% Reproducibility*) trên cả V1 lẫn V2.
3. **Giải quyết bài toán Chuyển trạng thái Nghiệp vụ bằng Cơ chế Prerequisite Resolution 3 Lớp (Không phụ thuộc DAG thuần Schema & Không Hardcode):**
   * *Vấn đề thực tế:* OpenAPI 3.1 chỉ mô tả kiểu dữ liệu chứ không mô tả hết máy trạng thái nghiệp vụ. Ví dụ: `POST /api/v1/orders` chỉ yêu cầu `{ "cartId": "uuid" }`; nếu chỉ nối khóa dữ liệu thuần túy, parser sẽ nối thẳng `createCart → createOrder` và bỏ sót bước `PUT /api/v1/carts/{cartId}/items/{productId}` (làm giỏ hết rỗng), dẫn tới lỗi `409`. Ngược lại, nếu hardcode cứng 10 API MiniShop V1 vào parser thì sang V2 sẽ dễ gãy.
   * *Giải pháp 3 lớp của nhóm:*
     1. **Lớp 1 — Structural Candidate Graph (`openapiParser.ts`):** Tự động rút trích các cặp gợi ý Producer → Consumer theo định danh (`*Id`) kết hợp trích xuất văn bản `description` và tín hiệu mã `409 Conflict` (dấu hiệu có tiền điều kiện trạng thái).
     2. **Lớp 2 — Data-Driven Prerequisite Recipes (`testGenerator.ts` + SQLite):** Bộ tổng hợp quy tắc trạng thái (`synthesizePrerequisiteRecipes`) kết hợp bước tinh chỉnh bằng mô hình `gemini-4-hydrogen` (`refineRecipesWithAi` đọc đồ thị gợi ý và tín hiệu trạng thái `stateHints` / `409`, tự động fallback an toàn về quy tắc Schema khi chạy offline hoặc API quá tải) để tạo thành **Công thức khởi tạo (`Prerequisite Recipes`)** lưu dưới dạng dữ liệu cấu hình JSON theo từng `spec_id`, hoàn toàn không hardcode tên API MiniShop vào mã nguồn parser.
     3. **Lớp 3 — Editable Recipe & Live Dry-Run Probe trên UI:** Người dùng xem/chỉnh sửa trực tiếp chuỗi Recipe trên giao diện và bấm **`Verify Setup Chain`** (chạy thử riêng chuỗi khởi tạo lên Backend thật) trước khi áp dụng cho bộ test. Sang V2 nếu quy trình tạo dữ liệu thay đổi, nhóm chỉ cần cập nhật cấu hình Recipe của `spec V2`.

---

## 4. Đề Xuất Công Nghệ (Proposed Tech Stack)

| Tầng hệ thống | Công nghệ lựa chọn | Lý do lựa chọn & Lợi thế kỹ thuật |
| :--- | :--- | :--- |
| **Frontend (Web UI)** | **React 19 + TypeScript + Vite + Tailwind CSS** | Giao diện phản hồi nhanh, hỗ trợ trình soạn thảo Form + JSON Editor, bảng log chi tiết, ma trận độ phủ và chuyển đổi song ngữ tức thì (`EN \| VI`). |
| **Backend Engine** | **Node.js (`v22.18+` / `v24 LTS`) + Express + TypeScript** | Chạy local server riêng (port `3001`) giúp **loại bỏ triệt để lỗi chặn CORS** của trình duyệt khi gọi tới Target Backend; nạp tự động `GEMINI_API_KEY` từ `.env` ở phía server (cho phép đổi key ngay trên UI); đo chính xác thời gian phản hồi HTTP (`ms`). |
| **Local Storage** | **SQLite tích hợp sẵn (`node:sqlite`)** | Có sẵn trực tiếp trong nhân Node.js 24, **không cần cài đặt DB server rời hay Docker**, không lỗi biên dịch C++ trên Windows/macOS. Toàn bộ kho test, lịch sử chạy và bản khóa Baseline lưu gọn trong file `data/platform.sqlite`. |
| **AI Integration** | **Hybrid Engine:** Google Gemini SDK `@google/genai` (`gemini-4-hydrogen`) + **Schema-Rule Engine** | Sử dụng duy nhất model chuẩn `gemini-4-hydrogen` với *Structured JSON Output* + lớp hậu kiểm hợp đồng để sinh kịch bản `Positive / Negative / Boundary` sâu về nghiệp vụ. Song song đó, bộ *Deterministic Schema-Rule Engine* đảm bảo độ phủ quy tắc OpenAPI (Swagger 2.0 / OpenAPI 3.0 / 3.1) và tính tái lập 100% kể cả khi chạy offline. |
| **HTTP & Testing** | **Native `fetch` + JSONPath Extractor + Node Test Runner (`node:test`)** | Tối giản thư viện ngoài (`0` lỗ hổng bảo mật `npm audit`), hỗ trợ JSON / `x-www-form-urlencoded` / binary payload và tự kiểm thử (unit/integration tests) cho toàn bộ lõi xử lý. |
| **Report Export** | **3-Sheet Excel (`.xlsx`) + Standalone HTML + JSON Snapshot + CSV / Markdown** | Bộ dựng OpenXML `.xlsx` thuần TypeScript chia 3 sheet chuẩn định dạng (*Tổng Quan, Độ Phủ API, Chi Tiết Test*), kèm báo cáo HTML độc lập và JSON Snapshot lưu mốc đối chiếu cho giai đoạn hồi quy V2. |

---

## 5. Kiến Trúc Hệ Thống 3 Lớp & Luồng Dữ Liệu

```text
[Trình duyệt Người dùng: React Web UI (localhost:5173)]
   |-- Tab 1: API Explorer         (Nhập Swagger, xem Schema, chỉnh & Verify Prerequisite Recipes)
   |-- Tab 2: AI Test Case Studio  (Sinh test Hybrid AI, sửa Form/JSON, Import/Export JSON)
   |-- Tab 3: Execution Dashboard  (Chạy test thật, xem Step Trace, Coverage, Khóa Baseline)
   +-- Tab 4: Change & Regression  (Quản lý V1 Baseline & Khung mở rộng sang Part 02 V2)
                     |
                     v  (REST API nội bộ)
[Máy chủ Điều phối: Express + TypeScript Engine (localhost:3001)]
   |-- 1. OpenAPI Parser & Candidate Graph ($ref resolver + ID hints + 409/description signals)
   |-- 2. Hybrid Generator & Recipe Synthesizer (@google/genai + Schema Rules + 3-Zone Footprint)
   |-- 3. Dynamic Prerequisite & Execution Runner (Versioned Recipes, {{var}} binding, Teardown)
   +-- 4. Assertion Classifier & Report Exporter (PASS / FAIL / SETUP_ERROR + HTML/JSON/CSV)
          |                                |                                 |
          v                                v                                 v
[SQLite Nội Bộ]                  [Google Gemini API]               [Target API Server]
data/platform.sqlite             gemini-4-hydrogen                 V1: minishop.ivshcm.com
(6 bảng chuẩn hóa)               (Structured JSON)                 (W7: Isolated V2 Server)
```

### Mô hình 6 bảng dữ liệu trong SQLite (`data/platform.sqlite`)
1. **`specs`**: Lưu đặc tả OpenAPI đã nhập (`V1`, và sau này là `V2`), `base_url`, danh sách operations và đồ thị gợi ý ban đầu.
2. **`prerequisite_recipes`**: Lưu công thức chuỗi tạo dữ liệu tiền điều kiện gắn theo `spec_id` (`operation_id`, `steps_json`, `verified_status`) — hỗ trợ *version-specific setup* tách biệt giữa V1 và V2.
3. **`test_cases`**: Lưu `stable_id`, `operation_id`, `recipe_id`, `category` (`POSITIVE` / `NEGATIVE` / `BOUNDARY` / `STATEFUL` / `SECURITY`), `variant` (`V1_ORIGINAL` / `V2_ADJUSTED`), `setup_steps_json`, `request_json`, `assertions_json`, `teardown_steps_json`, và **`dependency_footprint_json`** (tách 3 vùng: `targetTouchpoints`, `setupTouchpoints[]`, `teardownTouchpoints[]`).
4. **`test_runs`**: Thống kê tổng hợp của mỗi đợt thực thi (`target_base_url`, số lượng từng loại verdict, `coverage_json`, thời gian bắt đầu/kết thúc).
5. **`test_results`**: Lưu toàn bộ bằng chứng thực tế của từng test case (`setup_trace_json`, `actual_request_json`, `actual_response_json`, `assertion_details_json`, `latency_ms`, `verdict`).
6. **`baselines`**: Lưu bản đóng băng kết quả V1 bất biến (`frozen_snapshot_json`, `locked_at`) phục vụ nghiệm thu `QG2` và đối chiếu ở `QG3–QG4`.

---

## 6. Giải Quyết 4 Thách Thức Kỹ Thuật & Tiêu Chí Đo Lường (Definition of Done)

1. **Self-provisioning Test Data & Version-Specific Setup:** Bộ `RunContext` thực thi chuỗi `setupSteps` từ `Prerequisite Recipes` theo từng phiên bản (`V1` / `V2`), sinh biến động (`{{$uniqueEmail}}`, `{{$randomUuid}}`), bắt giá trị qua JSONPath (`$.customerId`, `$.cartId`, `$.items[0].productId`, `$.orderId`) và hỗ trợ kiểm chứng nhanh bằng nút `Verify Setup Chain`. Ở Tuần 7, nếu một API đầu nguồn (như `createCustomer`) đổi hợp đồng trên V2, nhóm vừa phát hiện được lỗi dây chuyền trên bản V1 gốc, vừa chỉ cần cập nhật `Recipe V2` tại một điểm duy nhất để mở đường kiểm thử sâu toàn bộ các API đặt hàng phía sau.
2. **Stable Intent & Multi-Zone Traceability (Bảo vệ cả Impact Precision & Recall):** Khóa mã `stableId` theo cấu trúc `TC-<operationId>-<CAT>-<NNN>` và lưu vết `dependencyFootprint` trên cả 3 pha (`Target`, `Setup`, `Teardown`). Nhờ đó ở Tuần 6 (`QG3`), hệ thống dự báo tách bạch chính xác nhóm test bị **`Direct Contract Impact`** và nhóm test bị **`Transitive Setup Impact`** — không bỏ sót test gãy dây chuyền (giữ **Recall** cao) mà vẫn không làm nhiễu danh sách test hợp đồng trực tiếp (giữ **Precision** cao).
3. **Explainable Results (Kết quả giải thích được trên UI):** Ở Part 01, tách bạch rõ lỗi ở tầng khởi tạo tiền điều kiện (`SETUP_ERROR`) khỏi lỗi logic/hợp đồng của API đích (`FAIL`); cấu trúc dữ liệu cũng đã khai báo sẵn nhãn `INTENTIONAL_INCOMPATIBILITY` để kích hoạt bộ phân loại thay đổi có chủ đích ở Part 02 (`W5–W8`).
4. **Đo lường minh bạch (KPIs):** Hệ thống tự động tính toán trên Dashboard và trong file báo cáo xuất ra:
   * **Executable Test Rate (%)** = Số test thực thi hoàn tất (không bị `SETUP_ERROR`) / Tổng số test.
   * **Operation Coverage (%)** = Số API endpoints được kiểm thử thực tế / Tổng số API trong Swagger (`10/10 = 100%`).
   * **Status Code & Category Coverage** = Phân bố kiểm thử qua các mã `200`, `201`, `404`, `409`, `422` và 3 nhóm `Positive / Negative / Boundary`.
   * **Reproducibility (%)** = Khả năng chạy lặp lại nhiều lần liên tiếp trên cùng môi trường cho kết quả nhất quán mà không xung đột dữ liệu.

---

## 7. Lộ Trình Bàn Giao Giai Đoạn Part 01 (`W1–W4`)

* **Tuần 1 – Tuần 2 (`QG1 – Foundation`):** Hoàn thành `API Explorer` & `AI Test Case Studio`; import thành công MiniShop Swagger V1; sinh bộ kịch bản kiểm thử đầy đủ cho 10/10 operations có `stableId` và ánh xạ trường dữ liệu; chạy thử nghiệm chứng minh tính khả thi trên trình duyệt.
* **Tuần 3 – Tuần 4 (`QG2 – V1 Baseline`):** Hoàn thành bộ `Dynamic Prerequisite Runner` & `Execution Dashboard`; thực thi toàn bộ suite Hybrid (`Schema + Gemini AI`) trên `https://minishop.ivshcm.com` với dữ liệu tạo mới mỗi lượt chạy; đạt độ phủ `10/10` operations; khóa bản chụp `V1 Baseline` và xuất bộ báo cáo bằng chứng (`Excel .xlsx 3 Sheet` + `HTML` + `JSON` + `CSV/Markdown`).
