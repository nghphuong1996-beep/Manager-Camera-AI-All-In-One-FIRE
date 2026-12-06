# GEMINI AI REGRESSION REPORT — Manager Camera AI All In One FIRE 1.2.3

Gemini dùng API key người dùng nhập, lưu qua lớp thông tin xác thực mã hóa và kiểm tra khóa bằng yêu cầu văn bản. Quyền gửi media được cấu hình theo camera. Tích hợp chỉ nhận dữ liệu camera từ các luồng phù hợp với cấu hình của ứng dụng. Khi dừng sử dụng, xóa khóa đã lưu và tắt quyền camera.

Kiểm thử cục bộ bao gồm cấu hình, kiểm soát quyền, phản hồi lỗi và transport giả lập. Trường hợp dùng tệp camera thật được đánh dấu Skip khi thiếu fixture. Nghiệm thu với API key, tài khoản và media thật ở trạng thái BLOCKED. Xem [TEST_REPORT.md](TEST_REPORT.md) và [PRIVACY.md](PRIVACY.md).
