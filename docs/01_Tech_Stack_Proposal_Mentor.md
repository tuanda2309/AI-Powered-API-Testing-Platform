# Đề xuất kỹ thuật cho API TestBench

*AI for Testing · Industry x University · 8-Week Challenge*

## Phạm vi sử dụng

Nhóm xây dựng API TestBench để người kiểm thử có thể tạo và chạy test ngay trên web. Khi API thay đổi, người kiểm thử có thể xem những test nào cần chạy lại và tìm nguyên nhân nếu kết quả khác trước.

**Người dùng chọn API cần kiểm thử** bằng cách nhập đặc tả và chọn địa chỉ máy chủ. Ứng dụng đọc danh sách endpoint và các quy tắc dữ liệu từ đặc tả đó. Cùng một đặc tả có thể dùng để chạy trên nhiều môi trường.

Ứng dụng đọc các đặc tả Swagger 2.0, OpenAPI 3.0 và 3.1 ở dạng JSON hoặc YAML. Khả năng tự tạo dữ liệu phụ thuộc vào thông tin mà từng API cung cấp, nhất là cách đăng nhập, quan hệ giữa các bản ghi và quy tắc nghiệp vụ.

## Công nghệ nhóm sử dụng

| Thành phần | Công nghệ | Vai trò |
| --- | --- | --- |
| Giao diện | React, TypeScript, Vite, Tailwind CSS | Chọn API, sửa test và xem kết quả bằng tiếng Việt hoặc tiếng Anh. |
| Máy chủ | Node.js, Express, TypeScript | Đọc đặc tả, tạo bộ test và điều phối từng lượt chạy. |
| Gợi ý test | Gemini hoặc dịch vụ tương thích với API của OpenAI | Gợi ý thêm tình huống kiểm thử. Chi phí tùy dịch vụ và hạn mức. |
| Kiểm tra dữ liệu | Ajv, ajv-formats | Đối chiếu dữ liệu JSON với cấu trúc và định dạng đã khai báo. |
| Chạy test | Playwright | Gửi yêu cầu HTTP, kiểm tra phản hồi và ghi lại kết quả từng bước. |
| Lưu trữ | SQLite | Lưu bộ test, lịch sử chạy và dữ liệu dùng để đối chiếu hồi quy. |

## Phân công trong nhóm

| Thành viên | Công việc phụ trách |
| --- | --- |
| Nguyễn Tấn Phát | Đọc đặc tả, nhận diện các trường dữ liệu và quan hệ giữa các API. |
| Thôi Đại Phát | Sinh test, tích hợp AI, tạo các bước chuẩn bị và kiểm tra đầu vào. |
| Đặng Duy Khánh | Chạy test bằng Playwright, kiểm tra các bước chuẩn bị và xuất bộ test chạy độc lập. |
| Đoàn Anh Tuấn | Lưu dữ liệu, phân tích thay đổi, đối chiếu hồi quy và xuất Excel. |
| Nguyen Thu | Giao diện Khám phá API và Bộ test. |
| Tạ Minh Đức | Giao diện Kết quả chạy và Thay đổi & hồi quy. |

## Cách nhóm kiểm thử một API

### Nhập đặc tả và chọn môi trường

Trong **Khám phá API**, người kiểm thử nhập URL, tải tệp lên hoặc dán nội dung đặc tả. Nếu đường dẫn trỏ tới trang Swagger UI, ứng dụng sẽ thử tìm tệp JSON hoặc YAML trên trang đó. Người kiểm thử có thể nhập trực tiếp đường dẫn đến tệp nếu ứng dụng chưa tìm được.

Trước khi chạy, người kiểm thử kiểm tra địa chỉ máy chủ và các bước tạo dữ liệu. Ví dụ, để xem thông tin một tài khoản, test cần tạo tài khoản trước rồi lấy `accountId` từ phản hồi để gửi yêu cầu tiếp theo.

### Tạo và duyệt bộ test

Trong **Bộ test**, người kiểm thử chọn endpoint rồi tạo test theo quy tắc trong đặc tả, dùng AI gợi ý hoặc kết hợp cả hai. Người kiểm thử cũng có thể tự viết test cho những quy tắc nghiệp vụ mà đặc tả chưa mô tả.

Ví dụ, với trường `quantity` nhận số nguyên từ 1 đến 10, nhóm thử 3 cho trường hợp hợp lệ, 1 và 10 ở hai biên, rồi thử 0 và 11 để xem API xử lý dữ liệu ngoài phạm vi ra sao.

Ứng dụng đối chiếu phương thức HTTP, đường dẫn, mã phản hồi dự kiến và các biến cần lấy từ bước trước. Với ca hợp lệ, Ajv kiểm tra dữ liệu gửi đi theo schema. Khi đặc tả mô tả cấu trúc JSON trả về cho mã thành công, ứng dụng có thể kiểm tra cả nội dung phản hồi. Khi tạo lại bộ test, ứng dụng giữ các test đã được duyệt.

### Chạy test và đọc báo cáo

Từ **Bộ test**, người kiểm thử có thể chạy riêng một test. Trong **Kết quả chạy**, họ có thể chạy cả bộ hoặc lọc theo endpoint. Playwright thực hiện các bước chuẩn bị, gửi yêu cầu chính rồi dọn dữ liệu theo cấu hình. Mỗi lượt lưu yêu cầu đã gửi, phản hồi nhận được, thời gian và kết quả từng phép kiểm tra.

Trong báo cáo Excel, cột **Test Data** ghi đầu vào như `orderId = invalid-uuid-format`. Cột **Test Steps** ghi thao tác như `POST /api/v1/orders/invalid-uuid-format/cancel`. Ca này đạt nếu API từ chối mã đơn hàng sai định dạng đúng như dự kiến.

Người kiểm thử có thể mở báo cáo Playwright, xuất kết quả ra Excel, HTML, JSON, CSV hoặc Markdown. Nhóm phát triển có thể tải bộ test Playwright dạng ZIP để chạy riêng hoặc tích hợp vào GitHub Actions.

### Đối chiếu khi API thay đổi

Nhóm lưu một lượt chạy làm mốc tham chiếu. Khi có đặc tả mới, nhóm nhập tệp ở **Khám phá API**, rồi chọn mốc và đặc tả mới trong **Thay đổi & hồi quy**. Ứng dụng liệt kê các thay đổi theo endpoint, trường dữ liệu và mã phản hồi, kèm mã test liên quan ở bước chuẩn bị, thao tác chính hoặc bước dọn dẹp.

Theo kế hoạch, nhóm khóa dự báo và danh sách test hồi quy ở tuần 6. Sang tuần 7, nhóm chạy toàn bộ test gốc đủ điều kiện trên máy chủ mới để tìm những ca dự báo bỏ sót. Mã test (`stableId`) giúp nhóm tra lại yêu cầu và kết quả mong đợi ban đầu.

Sau khi duyệt đề xuất cập nhật, nhóm chạy lại các test đã chọn cùng test cho endpoint mới. Ở lượt này, ứng dụng chỉ chạy những test đang bật và đã qua bước kiểm tra. Nhóm có thể xuất bảng đối chiếu ra HTML, JSON hoặc Markdown.

## Cách đọc kết quả hồi quy

Trong bài kiểm thử tích hợp, API tạo tài khoản bổ sung trường bắt buộc `phone`. Thay đổi này ảnh hưởng cả test xem thông tin tài khoản vì test cần tạo tài khoản trước.

| Lượt chạy | Kết quả | Diễn biến |
| --- | --- | --- |
| Tham chiếu | PASS | Tạo được tài khoản và dùng `accountId` để đọc thông tin. |
| Test gốc trên máy chủ mới | SETUP_ERROR | Yêu cầu tạo tài khoản thiếu `phone`. API trả về HTTP 422 nên test dừng trước bước đọc thông tin. |
| Sau khi cập nhật | PASS | Bước tạo tài khoản đã có `phone`. Test lấy được ID và đọc thông tin thành công. |

Từ nhật ký này, người kiểm thử biết cần sửa dữ liệu tạo tài khoản. Nếu chỉ nhìn tên test thất bại, nhóm dễ mất thời gian kiểm tra API đọc thông tin.

**Precision** là tỷ lệ dự báo đúng trong số các test được dự báo chịu ảnh hưởng. **Recall** là tỷ lệ test nhóm đã dự báo trước trong số các test có bằng chứng chịu ảnh hưởng khi chạy. **F1** kết hợp hai chỉ số này. Ứng dụng tính điểm trên các test gốc đã xác minh và hiển thị riêng những ca chưa đủ bằng chứng.

Một test vẫn có thể đạt dù sử dụng trường vừa thay đổi. Ví dụ, khi giới hạn số lượng giảm từ 10 xuống 5, ca gửi 1 vẫn hợp lệ. Vì vậy, khi đánh giá dự báo, nhóm cần đối chiếu cả những trường từng test sử dụng với danh sách thay đổi mà mentor xác nhận.

## Dữ liệu lưu để đối chiếu

Ứng dụng dùng chín bảng SQLite để lưu dữ liệu theo từng đặc tả và lượt chạy.

| Nhóm dữ liệu | Bảng | Nội dung lưu |
| --- | --- | --- |
| Đầu vào | `specs`, `prerequisite_recipes`, `test_cases` | Đặc tả, cách tạo và dọn dữ liệu, mã test và kết quả mong đợi. |
| Gợi ý của AI | `ai_generation_cache` | Gợi ý đã lưu để dùng lại khi nội dung yêu cầu và cấu hình model trùng với lần trước. |
| Lượt chạy | `test_runs`, `test_results`, `baselines` | Thống kê, nhật ký từng bước và mốc kết quả dùng để so sánh. |
| Hồi quy | `impact_forecasts`, `regression_comparisons` | Dự báo đã khóa, danh sách đã chọn, đề xuất cập nhật và kết quả đối chiếu. |

## Kết quả đã kiểm chứng

**QG2 trên Mini Shop V1** đạt 72/72 test trong từng lượt Playwright, phủ đủ 10/10 thao tác. Cả ba lượt đều có 0 lỗi thiết lập và 0 test thất bại. Mỗi lượt nhận 11 phản hồi HTTP 404 đúng kỳ vọng.

Nhóm chạy cùng bộ test ba lần với dữ liệu mới cho từng lượt. Bộ test gồm 55 ca theo schema và 17 ca do Gemini 3.5 Flash-Lite sinh, gồm 7 ca hợp lệ, 7 ca âm và 3 ca biên. Hai thao tác `getOrder` và `cancelOrder` dùng test theo schema do bước sinh AI gặp lỗi. [Kết quả từng ca](evidence/minishop-v1.md) · [Nhật ký 216 kết quả](evidence/minishop-v1.jsonl)

**Kiểm thử Hybrid** trên máy chủ Express mẫu gồm 39 test theo schema và 15 test do Gemini 3.5 Flash-Lite sinh. Cả ba lượt Playwright đều đạt 54/54. [Bằng chứng và cách chạy lại](evidence/hybrid-playwright.md)

**Kiểm thử hồi quy** dùng Playwright để kiểm chứng năm thay đổi trên hai máy chủ Express cục bộ. Để nghiệm thu, nhóm cần đối chiếu dự báo đã khóa với kết quả chạy bộ test gốc và tập test đã chọn trên máy chủ cập nhật do mentor cấp.
