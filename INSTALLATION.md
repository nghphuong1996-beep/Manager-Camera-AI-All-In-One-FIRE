# Cài đặt FIRE 1.2.3 trên Windows x64

1. Đối chiếu SHA-256 của gói tải về với SHA256SUMS.txt bằng `Get-FileHash -Algorithm SHA256 -LiteralPath <đường-dẫn-gói>`.
2. Khi nâng cấp, đóng FIRE từ khay Windows và tạo bản sao lưu mã hóa trong **Cài đặt → Sao lưu và chuyển máy** trước khi chạy Setup. Duy trì cùng tài khoản Windows cho dữ liệu được bảo vệ bằng DPAPI.
3. Với Setup, chạy trình cài đặt và chọn thư mục chương trình. Với Portable, giải nén toàn bộ ZIP rồi mở **Manager Camera AI All In One.exe** trong thư mục đã giải nén.
4. Kiểm tra phiên bản và danh sách camera sau khi mở. Bản portable dùng vị trí dữ liệu Windows mặc định giống bản cài, trừ khi chạy với `--user-data-dir` là đường dẫn tuyệt đối tới hồ sơ kiểm thử riêng.

Cấu hình gỡ cài đặt giữ dữ liệu người dùng. Trình cài đặt được kiểm tra ở trạng thái chưa ký Authenticode. Xem [BUILD_REPORT.md](BUILD_REPORT.md) và [PRIVACY.md](PRIVACY.md).
