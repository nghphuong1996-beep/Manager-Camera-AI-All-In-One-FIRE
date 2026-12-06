# BUILD REPORT — Manager Camera AI All In One FIRE 1.2.3

| Hạng mục | Kết quả |
| --- | --- |
| Nền tảng | Windows x64, Node.js 22.19.0, npm 10.9.3 |
| Stack | Electron 42.11.16, React 19.3.1, TypeScript 5.9.3, Vite 8.3.8, SQLite, ONNX Runtime Node 1.23.2 |
| Clone sạch | Git LFS khôi phục FFmpeg/FFprobe. npm ci cài 421 package. npm run build và npm test hoàn tất |
| Đóng gói | electron-builder 26.18.0 tạo Setup NSIS x64 và thư mục ứng dụng x64 |
| Runtime | FFmpeg/FFprobe 8.1.3 dev build, go2rtc 1.10.0, hai mô hình ONNX. Fingerprint ASAR và runtime của payload Setup trùng bản Portable |
| Chữ ký | Setup chưa ký Authenticode |
| Chuẩn dữ liệu | App ID, tên kỹ thuật, thư mục cấu hình và SQLite schema 5 được giữ |
| Chạy EXE | PASS trên hồ sơ tạm với chế độ smoke của script. Khởi động mặc định trong môi trường kiểm thử gặp lỗi GPU Chromium |

Ba gói có tên Manager-Camera-AI-All-In-One-FIRE-Source-Public-1.2.3.zip, Manager-Camera-AI-All-In-One-FIRE-Setup-1.2.3-x64.exe và Manager-Camera-AI-All-In-One-FIRE-Windows-1.2.3-x64.zip. SHA-256 của từng gói nằm trong SHA256SUMS.txt cùng thư mục phát hành. Manifest nằm ngoài ZIP để chứa được hash của chính ZIP.

Cài đặt NSIS tương tác, Windows/driver trên máy khác, camera/dịch vụ thật và nâng cấp hồ sơ đang dùng chờ nghiệm thu. Xem [TEST_REPORT.md](TEST_REPORT.md).
