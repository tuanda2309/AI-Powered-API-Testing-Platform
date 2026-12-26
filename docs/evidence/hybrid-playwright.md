# Kiểm thử Hybrid trên API mẫu V1

Máy chủ Express cục bộ trong [bài kiểm thử pipeline](../../server/tests/pipeline4StagePlaywright.test.ts) cung cấp 6 thao tác. Gemini 3.5 Flash-Lite sinh test qua hai yêu cầu trực tiếp, với cache tắt. [Phản hồi mẫu](../../server/tests/gemini-hybrid.fixture.json) chứa 15 tình huống mới. Bộ Hybrid gồm 39 test theo schema và 15 test AI.

| Nguồn | Positive | Negative | Boundary | Tổng |
| --- | ---: | ---: | ---: | ---: |
| AI | 6 | 5 | 4 | 15 |

Mỗi lượt dùng cùng bộ test, cùng địa chỉ đích và cùng máy chủ. Mã SHA-256 của bộ test trong lần chạy này là `6d9b7cddb81fd0abe9a33a38d4db156e2301c7fd5ba3bcf763057196bc75b4d8`. Mã này bao gồm ID và thời điểm tạo, nên lần sinh mới sẽ có mã khác.

| Lượt | Mã chạy | Đạt | Lỗi test | Lỗi thiết lập |
| --- | --- | ---: | ---: | ---: |
| Trực tiếp | `run_766d4213-f` | 54/54 | 0 | 0 |
| Playwright 1 | `run_122dfeb5-1` | 54/54 | 0 | 0 |
| Playwright 2 | `run_db3e8044-7` | 54/54 | 0 | 0 |
| Playwright 3 | `run_6903e761-a` | 54/54 | 0 | 0 |

Cả 54 mã test đều có cùng kết quả trên bốn lượt. Các test do AI sinh được liệt kê dưới đây.

| Mã test | Nhóm | Kết quả trên ba lượt Playwright |
| --- | --- | --- |
| `TC-listProducts-POS-002` | POSITIVE | 3/3 đạt |
| `TC-createCustomer-POS-002` | POSITIVE | 3/3 đạt |
| `TC-createCustomer-NEG-006` | NEGATIVE | 3/3 đạt |
| `TC-createCustomer-BND-003` | BOUNDARY | 3/3 đạt |
| `TC-createCart-POS-002` | POSITIVE | 3/3 đạt |
| `TC-createCart-NEG-005` | NEGATIVE | 3/3 đạt |
| `TC-createCart-BND-001` | BOUNDARY | 3/3 đạt |
| `TC-setCartItem-POS-002` | POSITIVE | 3/3 đạt |
| `TC-setCartItem-BND-005` | BOUNDARY | 3/3 đạt |
| `TC-setCartItem-NEG-005` | NEGATIVE | 3/3 đạt |
| `TC-createOrder-POS-002` | POSITIVE | 3/3 đạt |
| `TC-createOrder-NEG-007` | NEGATIVE | 3/3 đạt |
| `TC-createOrder-BND-003` | BOUNDARY | 3/3 đạt |
| `TC-cancelOrder-POS-002` | POSITIVE | 3/3 đạt |
| `TC-cancelOrder-NEG-004` | NEGATIVE | 3/3 đạt |

## Chạy lại

Dùng Node.js 24.15.0 và chạy từ thư mục gốc.

```bash
npm ci
node --import tsx --test --test-name-pattern="Hybrid suite replays" server/tests/pipeline4StagePlaywright.test.ts
```

Bài kiểm thử phát lại hai phản hồi đã lưu, kiểm tra đủ ba nhóm và đối chiếu từng `stableId` cùng kết quả giữa hai engine. Lượt này kiểm tra khả năng chạy lại một bộ test cố định trên API mẫu. Việc nghiệm thu Mini Shop cần chạy riêng trên máy chủ và đặc tả do mentor cấp.
