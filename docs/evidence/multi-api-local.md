# Thử nghiệm TestBench trên ba API cục bộ

Mã nguồn `424a2a4`. Mỗi đặc tả được nhập từ URL JSON qua `POST /api/specs/import`, sau đó sinh test bằng `SCHEMA_ONLY`. Playwright chạy các ca hợp lệ của thao tác được chọn trên máy chủ Express tại 127.0.0.1, với SQLite trong bộ nhớ. Mỗi lượt chỉ thay đổi một hành vi. Nhật ký máy chủ xác nhận cả tám lỗi đã được kích hoạt.

| Đặc tả | URL và thao tác | Lượt chuẩn |
|---|---|---|
| Swagger 2.0 | `/notes-api/v2/notes/{id}` với host và basePath | Đạt. Đăng ký, đăng nhập, tạo ghi chú rồi đọc bằng token và ID vừa nhận. |
| OpenAPI 3.0.3 | `/catalog/v3/search?limit=2` với URL máy chủ tương đối | Ca đầu đạt. Ca thứ hai dùng `limit=SAMPLE` và thất bại. |
| OpenAPI 3.1.0 | `/booking/v1/reservations/{reservationId}` với URL máy chủ tuyệt đối | Đạt. ID từ bước tạo được truyền đúng vào đường dẫn đọc. |

## Lỗi sinh dữ liệu đầu vào

`TC-searchCatalog-POS-002` kỳ vọng HTTP 200 cho `limit=SAMPLE`, dù đặc tả yêu cầu số nguyên từ 1 đến 10. Máy chủ trả 422 đúng quy tắc. Trong bản sao tạm, thay giá trị mặc định bằng `String(synthesizeValidFieldValue(qp))` giúp cả hai ca đạt với `limit=2`. Hai ca lúc này trùng nhau. Nên loại ca trùng theo method, path, query, body và kỳ vọng, hoặc chọn giá trị hợp lệ khác. [Vị trí sinh query](../../server/src/services/testGenerator.ts#L1270)

## Kết quả phát hiện lỗi

Để cô lập lỗi phản hồi, lượt Catalog chỉ dùng ca hợp lệ `TC-searchCatalog-POS-001` với `limit=2`. Các lượt Notes và Booking dùng `TC-get_notes_id-POS-001` và `TC-getReservation-POS-001`.

| API | Thay đổi trên máy chủ | Kết quả | Mã chạy |
|---|---|---|---|
| Notes | Từ chối token hợp lệ với 403 | Phát hiện, mong đợi 200 | run_b820bc9b-9 |
| Catalog | Trả 201 thay cho 200 | Phát hiện qua mã HTTP | run_8e7ca05c-2 |
| Catalog | Bỏ trường bắt buộc `label` | Phát hiện qua kiểm tra trường và Ajv | run_bf1c58b1-3 |
| Catalog | Trả `count` dạng chuỗi | Phát hiện qua Ajv | run_b3298dcf-9 |
| Catalog | Trả `count=11` khi tối đa là 10 | Phát hiện qua Ajv | run_e0a72751-d |
| Catalog | Trả `count=3` khi yêu cầu `limit=2` | Bỏ sót | run_36a6e868-9 |
| Booking | Trả ID lớn hơn ID được yêu cầu một đơn vị | Bỏ sót | run_337ac4e1-7 |
| Booking | Trả tổng 51 khi đơn giá 25 và số lượng 2 | Bỏ sót | run_b0018400-8 |

## Đề xuất sửa

1. Kiểm tra kiểu và giới hạn của query trước khi chạy, dùng chung logic sinh giá trị cho tham số bắt buộc và tùy chọn.
2. Với API đọc tài nguyên theo ID, gợi ý đối chiếu trường ID trong phản hồi với tham số đường dẫn đã thay biến. Cho phép người dùng xác nhận ánh xạ khi tên trường khác nhau.
3. Cho phép khai báo quy tắc theo thao tác, chẳng hạn `response.count <= request.query.limit` hoặc `response.total = response.price × response.units`. Chỉ áp dụng khi hợp đồng hoặc người dùng xác nhận ý nghĩa của các trường. Dùng cùng quy tắc trong cả hai engine và ZIP.

Ba lỗi bị bỏ sót đều trả dữ liệu đúng kiểu và trong giới hạn riêng của từng trường. Kết quả 5/8 chỉ áp dụng cho các tình huống trên.

## Chạy lại sau khi sửa

Đã xuất ZIP cho từng API, giải nén và chạy bằng Playwright CLI với cấu hình cùng helper trong ZIP. Kết quả 3/3 mẫu chuẩn PASS và 8/8 mẫu lỗi FAIL đúng nguyên nhân. Gói Notes cũng cài thành công bằng npm ci từ package-lock xuất kèm. Kiểm tra build thành công và 29/29 test hồi quy đạt.

Ba API mô phỏng trên localhost, sinh test SCHEMA_ONLY từ OpenAPI. Mỗi engine chạy 3 mẫu chuẩn và 8 mẫu có lỗi. Mỗi lỗi được kích hoạt đúng một lần trên mỗi engine. Cả hai đều đạt 3/3 mẫu chuẩn và phát hiện 8/8 lỗi. Catalog sinh đúng một test dương với limit=2.

| Tình huống | Playwright | Runner tích hợp | Mã lượt Playwright |
|---|---|---|---|
| Notes trả 403 | FAIL | FAIL | run_7d26a6a0-8 |
| Catalog trả 201 | FAIL | FAIL | run_3acb422b-0 |
| Thiếu label | FAIL | FAIL | run_055aca79-0 |
| count dạng chuỗi | FAIL | FAIL | run_835007ac-2 |
| count=11 vượt maximum | FAIL | FAIL | run_0d776659-e |
| count=3 vượt limit=2 | FAIL | FAIL | run_74ea268c-0 |
| ID 103 thay cho 102 | FAIL | FAIL | run_6faa6af0-8 |
| Tổng 51 thay cho 50 | FAIL | FAIL | run_db8a28c3-a |

Quy tắc ID tự sinh cho GET có trường ID cùng tên ở cấp gốc. Hai quy tắc nghiệp vụ được khai báo trên từng operation trong OpenAPI của mẫu thử.

```yaml
# GET /search
x-testbench-assertions:
  - {type: QUERY_LTE, target: $.count, expected: limit}
# GET /reservations/{reservationId}
x-testbench-assertions:
  - {type: PRODUCT_EQUALS, target: $.total, expected: [$.price, $.units]}
```
