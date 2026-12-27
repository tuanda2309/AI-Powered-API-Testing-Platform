# Kiểm tra khả năng phát hiện lỗi của bộ QG2

Playwright chạy cùng 72 test Mini Shop V1 trên máy chủ Express mô phỏng tại localhost. Bộ test có SHA-256 `02a4c50466024441652c0f8e5b30dc5e4058f47f6056c97119911b9e72f6dd4f`, trùng với [bộ QG2](minishop-v1.md). Mỗi lượt dùng máy chủ mới và dữ liệu mới. Ba lượt thử mỗi lần chỉ thay đổi một hành vi.

| Lượt | Mã chạy | Đạt | Thất bại | Lỗi thiết lập | Kết quả |
|---|---|---:|---:|---:|---|
| Chuẩn | run_32ad7bb5-d | 72 | 0 | 0 | Đủ 10 thao tác |
| Chấp nhận số lượng 0 | run_4b8c51f2-c | 70 | 2 | 0 | Phát hiện |
| Cộng thêm 1 đồng vào tổng đơn | run_177edc1a-e | 72 | 0 | 0 | Bỏ sót |
| Cho phép hủy đơn lần hai | run_5b597a7f-6 | 71 | 1 | 0 | Phát hiện |

- `TC-setCartItem-BND-002` (schema) và `TC-setCartItem-BND-006` (Hybrid) cùng nhận HTTP 200 khi gửi số lượng 0. Cả hai yêu cầu 400 hoặc 422.
- `TC-cancelOrder-NEG-003` hủy đơn trong bước chuẩn bị rồi hủy lại. Lần thứ hai trả 200 thay vì 409.
- Máy chủ cộng sai tổng tiền ở 5 lần tạo đơn. Trong `TC-createOrder-POS-001`, dòng hàng có số lượng 2 và đơn giá 120.000 đồng. Tổng dòng là 240.000 đồng, nhưng tổng đơn là 240.001 đồng. Test vẫn đạt vì chỉ kiểm tra tổng tiền dương, cấu trúc dữ liệu và các điều kiện khác.

Đề xuất bổ sung kiểm tra từng dòng hàng bằng `quantity × unitPrice` và đối chiếu `totalAmount` với tổng các `lineTotal` trên đơn hàng V1. Chạy lại cả lượt chuẩn và lượt cộng sai 1 đồng để kiểm chứng.
