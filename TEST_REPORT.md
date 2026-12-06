# TEST REPORT — Manager Camera AI All In One FIRE 1.2.3

TAP chạy mới trên bản Public. **70 PASS, 0 FAIL, 11 SKIP trên 81 ca**, gồm 3 unit và 78 regression. Số liệu TAP tách khỏi các lượt smoke và nghiệm thu bên ngoài. Các Skip cần media/DB Windows lịch sử hoặc fixture nhận dạng từ người dùng.

| Hạng mục | Kết quả |
| --- | --- |
| TypeScript, Vite, main, preload và renderer | PASS build và smoke đóng gói, gồm tám tab và IPC state |
| LAN/RTSP, H.264, HD/SD, mất và khôi phục nguồn | PASS mô phỏng, hai luồng đang phát đồng thời và chuyển 320×180 sang 1280×720 |
| Ghi hình, chỉ mục và playback | PASS mô phỏng với luồng sinh cục bộ |
| Audio | PASS mô phỏng bật/tắt âm thanh trên cùng MediaStream |
| Điều khiển PTZ/ONVIF, NVR nhiều kênh và thiết bị thật | PASS ở ca hồi quy có fixture phù hợp. Thiết bị thật chờ nghiệm thu |
| SQLite và Backup/Restore | PASS trên dữ liệu tổng hợp, mở lại hồ sơ và ghi nhận schema 5 |
| Telegram và Gemini AI | PASS mô phỏng. Dịch vụ thật BLOCKED |
| MCP, VPN và IMOU | PASS hồi quy mô phỏng. Tuyến VPN, cloud và tài khoản thật BLOCKED |
| FFmpeg, FFprobe và go2rtc | PASS chạy báo phiên bản và smoke RTSP |
| AI cục bộ | PASS suy luận tensor tổng hợp cho YOLOX trên CPU/DirectML và MediaPipe Pose trên CPU. Không đo độ trễ nhận dạng thực tế |
| Setup NSIS và portable | PASS đóng gói, kiểm CRC ZIP, đối chiếu payload và mở EXE trên profile tạm với cờ smoke. Khởi động mặc định trên host kiểm thử gặp lỗi GPU |
| Nghiệm thu bản cài tương tác và profile đang dùng | CHỜ NGHIỆM THU |

Smoke đã chạy với 11 luồng RTSP mô phỏng, có chỉ mục thumbnail. Telemetry worker ghi một mẫu DirectML 7 ms, không phải số trung bình. Smoke NVR PASS hai kênh với hình khác nhau, từ chối kênh vắng, đổi vùng LAN/NVR và tiếp tục ghi. Hai lượt mở rộng FAIL riêng: phép đo số cột CSS cũ trên smart-grid sau khi kéo thả, đổi vị trí, khóa, hoàn tác và toàn màn hình đã qua, và timeout chờ gói PCMA từ microphone mô phỏng tới RTSP receiver sau khi kiểm tra khả năng đàm thoại đã qua. Các bước còn lại trong hai lượt đó chưa được xác nhận.

Chạy smoke với vault AES chỉ cho fixture. Luồng xác thực thật dùng Windows safeStorage như trước. Chạy file EXE trên hồ sơ tạm với cờ kiểm thử giữ nguyên cấu hình Electron/Windows của bản phân phối. Xem [BUILD_REPORT.md](BUILD_REPORT.md), [báo cáo Telegram](TELEGRAM_REAL_ACCEPTANCE.md) và [báo cáo Gemini](GEMINI_REGRESSION_REPORT.md).
