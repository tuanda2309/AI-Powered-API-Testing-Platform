# TÀI LIỆU HỌP NHÓM: KẾ HOẠCH TRIỂN KHAI & PHÂN CÔNG NHIỆM VỤ (`PART 01: TUẦN 1 – TUẦN 4`)

**Dự án:** AI-Powered API Testing Platform  
**Mục đích tài liệu:** Giúp cả 6 thành viên nắm rõ bức tranh toàn cảnh dự án, hiểu luồng hoạt động kỹ thuật, thống nhất quy trình làm việc trên Git/Studio và phân chia rõ 6 gói công việc (Sub-tasks) kèm yêu cầu chụp ảnh bằng chứng đóng ticket.

---

## 1. Tóm Tắt Dễ Hiểu: Nhóm Chúng Ta Đang Xây Dựng Cái Gì?

Hãy hình dung chúng ta đang xây dựng một **ứng dụng Web giống như "Postman tự động có gắn AI"** chạy ngay trên trình duyệt (`http://localhost:5173`).

Hệ thống mà công cụ của nhóm sẽ đem đi kiểm thử là trang bán hàng **MiniShop** do Mentor dựng sẵn tại `https://minishop.ivshcm.com/docs` (gồm **10 API**: xem sản phẩm, tạo/xem khách hàng, tạo/xem/thêm hàng vào giỏ, đặt hàng, xem đơn, hủy đơn).

### Lộ trình 8 tuần chia làm 2 chặng rõ ràng:
* **Chặng 1 — `Part 01 (Tuần 1 – Tuần 4)` *(Làm ngay bây giờ)*:**
  1. Dán link Swagger V1 của MiniShop vào trang Web của nhóm → hệ thống tự đọc hiểu 10 API.
  2. Bấm nút cho AI (`gemini-4-hydrogen` kết hợp bộ đọc quy tắc Schema) tự sinh ra danh sách các bài test: **Test hợp lệ (`Positive`)**, **Test nhập sai / sai trạng thái (`Negative`)**, **Test giá trị biên (`Boundary`)**, cùng 2 nhóm mở rộng **`Stateful`** và **`Security`**.
  3. Bấm nút **Run**: Hệ thống tự động tạo dữ liệu tiền điều kiện (khách mới, giỏ mới, lấy mã sản phẩm thật), tự truyền ID từ bước trước sang bước sau, gọi thật lên server MiniShop V1 và chấm điểm `PASS` / `FAIL` / `SETUP_ERROR`.
  4. Khóa kết quả chuẩn (**Lock V1 Baseline**) và xuất file báo cáo (**`Excel .xlsx` 3 Sheet**, `HTML`, `JSON`, `CSV`, `Markdown`; hỗ trợ song ngữ `EN | VI`) nộp Mentor ở cổng `QG1` (cuối Tuần 2) và `QG2` (cuối Tuần 4).
* **Chặng 2 — `Part 02 (Tuần 5 – Tuần 8)` *(Nâng cấp trực tiếp trên nền Part 01)*:**
  * Tuần 5–6 nhận file Swagger V2 (có 5 thay đổi) → dùng Tab 4 trên chính trang Web này để so sánh V1–V2 và **khóa danh sách dự đoán các bài test bị ảnh hưởng** (`QG3`).
  * Tuần 7 nhận link server V2 thật → đổi địa chỉ server sang V2 rồi bấm chạy lại bộ test để đối chiếu dự đoán với thực tế (`QG4`) → Tuần 8 Demo tổng kết.

---

## 2. Ví Dụ Minh Họa 1 Luồng Chạy Tự Động (Để Cả Nhóm Hiểu Cốt Lõi Kỹ Thuật)

Ví dụ: Muốn test API **`POST /api/v1/orders` (Đặt hàng)**.  
API này yêu cầu truyền vào `cartId` của một giỏ hàng **đang mở (`OPEN`) và đã có sản phẩm**. Nếu điền cứng 1 mã `cartId` cố định thì chỉ chạy lần đầu là giỏ bị thanh toán xong, lần chạy thứ 2 sẽ báo lỗi `409` ngay!

Do đó, mỗi khi bấm chạy bài test này, hệ thống của nhóm tự động chạy ngầm **6 bước**:
1. **[Setup 1]** Gọi `GET /api/v1/products` → lấy mã sản phẩm đầu tiên cất vào biến `{{productId}}`.
2. **[Setup 2]** Tự sinh email không trùng (vd `test.run105.8f2a@example.com`), gọi `POST /api/v1/customers` → bắt mã khách mới vào biến `{{customerId}}`.
3. **[Setup 3]** Gọi `POST /api/v1/carts` với `{{customerId}}` → bắt mã giỏ mới vào biến `{{cartId}}`.
4. **[Setup 4]** Gọi `PUT /api/v1/carts/{{cartId}}/items/{{productId}}` với `{ "quantity": 2 }`.
5. **[Target Request - Bước Test Chính]** Gọi `POST /api/v1/orders` với `{ "cartId": "{{cartId}}" }` → Kiểm tra: HTTP Status = `201`, `status == "PLACED"`, `currency == "VND"`, `totalAmount > 0`.
6. **[Teardown - Dọn dẹp]** Gọi `POST /api/v1/orders/{{orderId}}/cancel` để hủy đơn nháp vừa tạo.

> **Điểm ăn điểm với Mentor (2 cải tiến kiến trúc quan trọng cả nhóm cần nắm):**
> 1. **Không ép Parser tự đoán hết trạng thái nghiệp vụ & Không hardcode:** Chỉ nhìn vào Swagger thuần túy sẽ không thể tự biết *"phải bỏ hàng vào giỏ trước khi đặt đơn"*. Vì vậy, chuỗi Bước 1–4 ở trên được lưu thành **Công thức tạo dữ liệu (`Prerequisite Recipe`)** trong Database theo từng phiên bản (`V1` / `V2`), cho phép chỉnh sửa và bấm **`Verify Setup Chain`** (chạy thử kiểm chứng) ngay trên giao diện Web.
> 2. **Truy vết đủ cả 3 vùng (`Target` + `Setup` + `Teardown`):** Mỗi bài test lưu rõ mình chạm vào trường dữ liệu nào ở cả bước chuẩn bị lẫn bước test chính (`dependencyFootprint`). Nhờ vậy sang Tuần 5 nếu V2 sửa API đầu nguồn (như bắt nhập thêm `phone` khi tạo khách), hệ thống vừa dự đoán trúng toàn bộ các bài test Đặt hàng bị ảnh hưởng dây chuyền (`Transitive Setup Impact`), vừa chỉ cần cập nhật `phone` ở đúng 1 Công thức Khách hàng V2 là cứu sống toàn bộ các bài test phía sau ở Tuần 7!

---

## 3. Cấu Trúc Thư Mục Dự Án Thống Nhất

```text
W1-W4-antigravity/
├── package.json                       # Chạy đồng thời Server + Web bằng `npm run dev`
├── .env.example                       # Mẫu cấu hình PORT và GEMINI_API_KEY (không đẩy .env thật lên Git)
├── shared/
│   └── types.ts                       # Kiểu dữ liệu dùng chung cho cả Backend & Frontend
├── server/                            # --- BACKEND ENGINE (Express + TypeScript - Port 3001) ---
│   ├── src/
│   │   ├── index.ts                   # Điểm khởi chạy Express server
│   │   ├── routes/                    # REST API nội bộ cho Frontend gọi
│   │   ├── db/sqlite.ts               # Quản lý SQLite local (data/platform.sqlite)
│   │   └── services/
│   │       ├── openapiParser.ts       # [Sub-task 1] Đọc Swagger 2.0 / OpenAPI 3.x, giải $ref, gợi ý nối ID & tín hiệu 409
│   │       ├── testGenerator.ts       # [Sub-task 2] Sinh & tinh chỉnh AI Prerequisite Recipes, Test Hybrid & 3-Zone Footprint
│   │       ├── testRunner.ts          # [Sub-task 3] Chạy Setup/Verify Chain động, gắn {{biến}}, chấm Assertions
│   │       ├── exporter.ts            # [Sub-task 4] Xuất báo cáo Excel (.xlsx 3 Sheet), HTML, JSON, CSV, Markdown
│   │       └── xlsxBuilder.ts         # [Sub-task 4] Bộ dựng OpenXML Excel 3 Sheet không phụ thuộc thư viện ngoài
│   └── tests/                         # Unit & Integration tests kiểm tra Backend
├── client/                            # --- WEB FRONTEND (React + Vite + Tailwind - Port 5173) ---
│   └── src/
│       ├── App.tsx                    # Thanh điều hướng 4 Tab + Cài đặt Gemini API Key
│       └── components/
│           ├── ApiExplorer.tsx        # [Sub-task 5] Màn hình Tab 1: API Explorer
│           ├── TestCaseStudio.tsx     # [Sub-task 5] Màn hình Tab 2: AI Test Case Studio
│           ├── ExecutionDashboard.tsx # [Sub-task 6] Màn hình Tab 3: Execution Dashboard
│           └── ChangeRegression.tsx   # [Sub-task 6] Màn hình Tab 4: Khung V1 Baseline & chờ Part 02
└── docs/                              # Tài liệu báo cáo Mentor & hướng dẫn nhóm
```

---

## 4. Bảng Phân Công 6 Sub-Tasks & Bằng Chứng Đóng Ticket Trên Studio

Theo quy định quản lý công việc của môn học: **Mỗi nhiệm vụ phải tạo thành Sub-task trên Studio, gán (`assign`) cho đúng cá nhân phụ trách, và bắt buộc đính kèm ảnh chụp màn hình bằng chứng hoàn thành trước khi đóng ticket.**

*(Trưởng nhóm có thể điều chỉnh hoán đổi tên thành viên cho phù hợp sở trường từng bạn trong buổi họp nhóm)*:

| Mã Ticket | Tên Sub-task trên Studio | Thành viên phụ trách (Đề xuất) | File / Module sở hữu chính | Đầu việc cụ thể cần hoàn thành | Ảnh chụp màn hình Bằng chứng (Bắt buộc khi đóng Ticket) |
| :-: | :--- | :--- | :--- | :--- | :--- |
| **ST-01** | **Spec Importer & Candidate Graph Extractor** | **Nguyễn Tấn Phát** | `server/src/services/openapiParser.ts` | Nhập Swagger từ URL (`/docs` hoặc `/openapi.json`) & file JSON; giải toàn bộ `$ref`; trích xuất ràng buộc OpenAPI 3.1, lập đồ thị gợi ý các cặp khóa `*Id` kèm văn bản `description` và tín hiệu trạng thái `409` (không hardcode cứng tên API MiniShop vào parser). | Ảnh chụp 10 API MiniShop được parse thành công kèm danh sách gợi ý khóa ID, tín hiệu trạng thái & kết quả pass unit test của parser. |
| **ST-02** | **Recipe Synthesizer & Hybrid Test Generator** | **Thôi Đại Phát** | `server/src/services/testGenerator.ts` | Tổng hợp `Prerequisite Recipes` lưu dạng dữ liệu theo `spec_id` (kết hợp quy tắc trạng thái + tinh chỉnh bằng `gemini-4-hydrogen` `refineRecipesWithAi` + fallback offline); sinh bộ test Hybrid `POS/NEG/BND` (+ `STF/SEC`) có `stableId` và dấu vết 3 vùng `dependencyFootprint`. | Ảnh chụp bộ `Prerequisite Recipes` và test cases Hybrid (có cả bài `SCHEMA` và `[AI]`) kèm `dependencyFootprint` 3 vùng. |
| **ST-03** | **Dynamic Prerequisite Runner & Chain Verifier** | **Đặng Duy Khánh** | `server/src/services/testRunner.ts` | Xây dựng `RunContext` thực thi `Prerequisite Recipes` và chế độ chạy thử `Verify Setup Chain`; sinh biến động (`{{$uniqueEmail}}`), bắt ID động (`{{customerId}}`, `{{cartId}}`, `{{productId}}`, `{{orderId}}`), chấm assertions, chạy `cancelOrder` cleanup và phân loại `PASS` / `FAIL` / `SETUP_ERROR`. | Ảnh chụp kết quả bấm `Verify Setup Chain` thành công và log thực thi thật chuỗi tạo & hủy Đơn hàng trả về `PASS` với UUID động. |
| **ST-04** | **SQLite Storage (6 Bảng), Baseline & Exporter** | **Đoàn Anh Tuấn** | `server/src/db/sqlite.ts`, `exporter.ts`, `xlsxBuilder.ts` | Thiết kế 6 bảng `node:sqlite`, tính `API Coverage` (`10/10`), chức năng `Lock V1 Baseline`, và xuất báo cáo `Excel (.xlsx 3 Sheet)`, `HTML`, `JSON Snapshot`, `CSV/Markdown` song ngữ `EN/VI`. | Ảnh chụp file báo cáo `Excel 3 Sheet` & `HTML` hiển thị đầy đủ bảng kết quả + bản `V1 Baseline` đã khóa. |
| **ST-05** | **UI: API Explorer (Recipe Editor) & Test Studio** | **Nguyen Thu** | `client/src/components/ApiExplorer.tsx`, `TestCaseStudio.tsx` | Xây dựng Tab 1 (nhập URL Swagger, xem 10 endpoints, chỉnh sửa & bấm `Verify Setup Chain` cho `Prerequisite Recipe`) và Tab 2 (nút sinh test AI/Schema, Form + JSON Editor chỉnh sửa test, Import/Export JSON). | Ảnh chụp trình duyệt ở Tab 1 (hiển thị `Prerequisite Recipe` đã Verify xanh) và Tab 2 (đang mở Form/JSON Editor chỉnh sửa 1 test case). |
| **ST-06** | **UI: Execution Dashboard & Regression Shell** | **Tạ Minh Đức** | `client/src/components/ExecutionDashboard.tsx`, `ChangeRegression.tsx` | Xây dựng giao diện Tab 3 (chạy lẻ/chạy Full Suite, thẻ KPI Coverage, khung soi chi tiết Request/Response từng bước Setup, nút Export/Lock Baseline) và Tab 4 (hiển thị trạng thái V1 Baseline sẵn sàng cho Part 02). | Ảnh chụp trình duyệt ở Tab 3 hiển thị `10/10 Operations Covered`, chi tiết Request/Response thật từ `minishop.ivshcm.com` và Tab 4 đã nhận Baseline. |

---

## 5. Kế Hoạch Kiểm Soát Tiến Độ 4 Tuần Đầu (`Part 01`)

* **Trước cuối ngày Thứ Ba (Tuần 1):** Họp nhóm chốt phân công 6 Sub-tasks, nộp tài liệu `01_Tech_Stack_Proposal_Mentor` cho Mentor, tạo đủ 6 tickets trên Studio.
* **Tuần 1 – Tuần 2 (Chốt cổng `QG1 – Foundation`):**
  * Hoàn thiện `ST-01`, `ST-02`, `ST-05` và khung cơ sở dữ liệu cơ bản của `ST-04`.
  * Demo được trên trình duyệt: Nhập link `https://minishop.ivshcm.com/docs` → Hiển thị đủ 10 API → Sinh được bộ test `Positive / Negative / Boundary` có mã `stableId` → Chạy thử nghiệm thành công các bài test mẫu.
* **Tuần 3 – Tuần 4 (Chốt cổng `QG2 – V1 Baseline`):**
  * Hoàn thiện toàn bộ `ST-03`, `ST-04`, `ST-06`.
  * Chạy Full Suite trực tiếp trên `https://minishop.ivshcm.com` phủ kín `10/10` API không dùng bất kỳ UUID cố định nào; kiểm tra tính ổn định khi chạy lặp lại nhiều lần liên tiếp.
  * Bấm **Lock V1 Baseline**, xuất bộ báo cáo bằng chứng (`HTML` + `JSON Baseline Snapshot` + `CSV`), đính kèm đầy đủ ảnh chụp màn hình vào 6 tickets trên Studio.

---

## 6. Quy Tắc Môi Trường & Bảo Mật Cả Nhóm Cần Nhớ

1. **Phiên bản Node.js:** Cài đặt **Node.js `v22.18` trở lên** (khuyến nghị **Node.js `v24 LTS`**) để sử dụng trực tiếp module `node:sqlite` và hỗ trợ chạy TypeScript bằng Node tích hợp sẵn mà không cần cài thêm phần mềm cơ sở dữ liệu ngoài.
2. **Bảo mật thông tin nhạy cảm:**
   * Tuyệt đối **không commit** file `.env` chứa `GEMINI_API_KEY` cá nhân hoặc chuỗi kết nối/mật khẩu Database trong slide phụ lục lên GitHub công khai.
   * Không chạy lệnh xóa/sửa trực tiếp vào Database Supabase của MiniShop V1 để tránh làm hỏng dữ liệu dùng chung của lớp.
3. **Chia sẻ & Gộp kịch bản kiểm thử:** Ngoài việc gộp code qua Git, các thành viên có thể dùng tính năng **`Export Suite JSON` / `Import Suite JSON`** ngay trên Tab 2 (`AI Test Case Studio`) để xuất bộ test mình đã tinh chỉnh gửi cho nhóm gộp vào bản Baseline chính thức.
