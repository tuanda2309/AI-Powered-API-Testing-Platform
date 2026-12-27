# QG2 Mini Shop V1

Đích chạy https://minishop.ivshcm.com · Đặc tả lưu trong dự án `spec_ab283a32` · Playwright 1.66.0 · Mã nguồn `13cacb6`.

Bộ test cố định gồm 55 ca theo schema và 17 ca Hybrid do Gemini 3.5 Flash-Lite sinh trực tiếp. Hai thao tác getOrder và cancelOrder gặp lỗi ở bước sinh AI nên dùng các ca theo schema. Các lượt chạy dùng cùng bộ test và công thức chuẩn bị, với dữ liệu động mới cho mỗi lượt.

Phản hồi AI gồm 7 ca POSITIVE, 7 ca NEGATIVE và 3 ca BOUNDARY. Mã SHA-256 của bộ test trước khi chạy là `02a4c50466024441652c0f8e5b30dc5e4058f47f6056c97119911b9e72f6dd4f`.

| Lượt | Mã chạy | Thời điểm UTC | Đạt | FAIL | SETUP_ERROR | Độ phủ | HTTP 404 ở đích |
|---|---|---|---|---|---|---|---|
| 1 | run_6019223a-4 | 2026-12-26T07:54:09.357Z | 72/72 | 0 | 0 | 10/10 | 11 |
| 2 | run_7225fb66-3 | 2026-12-26T07:56:02.878Z | 72/72 | 0 | 0 | 10/10 | 11 |
| 3 | run_b90a52cf-3 | 2026-12-26T07:57:59.803Z | 72/72 | 0 | 0 | 10/10 | 11 |

Tệp [nhật ký theo từng bước](minishop-v1.jsonl) ghi mã HTTP, thời gian và kết quả từng assertion. Nội dung request, response và giá trị biến động đã được lược bỏ.

| Mã test | Nguồn | Lượt 1 | Lượt 2 | Lượt 3 |
|---|---|---|---|---|
| TC-listProducts-POS-001 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-listProducts-POS-002 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-listProducts-BND-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-getProduct-POS-001 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-getProduct-NEG-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-getProduct-NEG-002 | SCHEMA | PASS 404 | PASS 404 | PASS 404 |
| TC-getProduct-SEC-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCustomer-POS-001 | SCHEMA | PASS 201 | PASS 201 | PASS 201 |
| TC-createCustomer-BND-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCustomer-BND-002 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCustomer-NEG-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCustomer-NEG-002 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCustomer-NEG-003 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCustomer-NEG-004 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCustomer-NEG-005 | SCHEMA | PASS 409 | PASS 409 | PASS 409 |
| TC-createCustomer-SEC-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-getCustomer-POS-001 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-getCustomer-NEG-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-getCustomer-NEG-002 | SCHEMA | PASS 404 | PASS 404 | PASS 404 |
| TC-getCustomer-SEC-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCart-POS-001 | SCHEMA | PASS 201 | PASS 201 | PASS 201 |
| TC-createCart-NEG-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCart-NEG-002 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCart-NEG-003 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createCart-NEG-004 | SCHEMA | PASS 404 | PASS 404 | PASS 404 |
| TC-getCart-POS-001 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-getCart-NEG-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-getCart-NEG-002 | SCHEMA | PASS 404 | PASS 404 | PASS 404 |
| TC-getCart-SEC-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-setCartItem-POS-001 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-setCartItem-BND-001 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-setCartItem-BND-002 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-setCartItem-BND-003 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-setCartItem-BND-004 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-setCartItem-NEG-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-setCartItem-NEG-002 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-setCartItem-NEG-003 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-setCartItem-NEG-004 | SCHEMA | PASS 404 | PASS 404 | PASS 404 |
| TC-setCartItem-STF-001 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-setCartItem-SEC-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createOrder-POS-001 | SCHEMA | PASS 201 | PASS 201 | PASS 201 |
| TC-createOrder-NEG-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createOrder-NEG-002 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createOrder-NEG-003 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-createOrder-NEG-004 | SCHEMA | PASS 404 | PASS 404 | PASS 404 |
| TC-createOrder-NEG-005 | SCHEMA | PASS 409 | PASS 409 | PASS 409 |
| TC-getOrder-POS-001 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-getOrder-NEG-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-getOrder-NEG-002 | SCHEMA | PASS 404 | PASS 404 | PASS 404 |
| TC-getOrder-SEC-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-cancelOrder-POS-001 | SCHEMA | PASS 200 | PASS 200 | PASS 200 |
| TC-cancelOrder-NEG-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-cancelOrder-NEG-002 | SCHEMA | PASS 404 | PASS 404 | PASS 404 |
| TC-cancelOrder-NEG-003 | SCHEMA | PASS 409 | PASS 409 | PASS 409 |
| TC-cancelOrder-SEC-001 | SCHEMA | PASS 422 | PASS 422 | PASS 422 |
| TC-listProducts-POS-003 | HYBRID | PASS 200 | PASS 200 | PASS 200 |
| TC-listProducts-NEG-001 | HYBRID | PASS 422 | PASS 422 | PASS 422 |
| TC-getProduct-POS-002 | HYBRID | PASS 200 | PASS 200 | PASS 200 |
| TC-getProduct-NEG-003 | HYBRID | PASS 404 | PASS 404 | PASS 404 |
| TC-createCustomer-POS-002 | HYBRID | PASS 201 | PASS 201 | PASS 201 |
| TC-createCustomer-NEG-006 | HYBRID | PASS 422 | PASS 422 | PASS 422 |
| TC-getCustomer-POS-002 | HYBRID | PASS 200 | PASS 200 | PASS 200 |
| TC-getCustomer-NEG-003 | HYBRID | PASS 404 | PASS 404 | PASS 404 |
| TC-createCart-POS-002 | HYBRID | PASS 201 | PASS 201 | PASS 201 |
| TC-createCart-NEG-005 | HYBRID | PASS 422 | PASS 422 | PASS 422 |
| TC-getCart-POS-002 | HYBRID | PASS 200 | PASS 200 | PASS 200 |
| TC-getCart-NEG-003 | HYBRID | PASS 404 | PASS 404 | PASS 404 |
| TC-setCartItem-BND-005 | HYBRID | PASS 200 | PASS 200 | PASS 200 |
| TC-setCartItem-BND-006 | HYBRID | PASS 422 | PASS 422 | PASS 422 |
| TC-setCartItem-BND-007 | HYBRID | PASS 422 | PASS 422 | PASS 422 |
| TC-createOrder-POS-002 | HYBRID | PASS 201 | PASS 201 | PASS 201 |
| TC-createOrder-NEG-006 | HYBRID | PASS 422 | PASS 422 | PASS 422 |
