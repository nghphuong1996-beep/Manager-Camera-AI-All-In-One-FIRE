# Build FIRE 1.2.3 trên Windows x64

Cài Node.js 22.19 trở lên. Với bản clone Git, cài Git LFS rồi tải hai binary lớn theo .gitattributes. Source ZIP phát hành kèm các binary thực. Runtime bao gồm go2rtc, FFmpeg, FFprobe và hai mô hình ONNX.

```powershell
git lfs install
git lfs pull
npm ci
npm run build
npm test
npm run package
```

Chạy lệnh từ thư mục có package.json. Bỏ qua hai lệnh Git LFS khi dùng Source ZIP đã giải nén. Khi thiếu binary runtime, `python scripts/fetch-runtime.py` thử tải theo URL và SHA-256 đã ghi trong runtime/manifest.json. Mô hình và notice nằm trong source.

`npm run build` chạy TypeScript cho main và renderer, sau đó sản xuất frontend Vite. `npm run package` tạo Setup NSIS và ứng dụng x64 trong release/win-unpacked. electron-builder tải các công cụ build theo phiên bản khóa. Hook afterPack dùng rcedit để gắn icon và metadata. Có thể đặt FIRE_RCEDIT trỏ tới rcedit x64 đã xác minh nếu máy dùng một bộ công cụ cài riêng.

Để chạy regression, tải Electron một lần trước khi khởi chạy nhiều worker.

```powershell
node -e "require('electron')"
$tests = Get-ChildItem scripts -File | Where-Object { $_.Name -match '(?:-tests|\.test)\.cjs$' -and $_.Name -ne 'unit.test.cjs' }
node --test --test-concurrency=1 @($tests.FullName)
```

`npm run smoke` yêu cầu MediaMTX x64 qua biến FIRE_MEDIAMTX và chạy camera RTSP mô phỏng. `node scripts/verify-dist.cjs "<đường-dẫn-EXE>"` dùng hồ sơ tạm để kiểm tra bản đóng gói. Các fixture media/hồ sơ lịch sử có Skip khi dữ liệu tương ứng vắng mặt.
