# Thiết kế: Hỗ trợ dạng đề mới & Nhập đáp án riêng sau khi chuyển đổi

Ngày lập: 02/12/2026.

## 1. Mục tiêu
1. Vá các điểm trượt bộ đọc trên ngân hàng câu hỏi PDF/Word kiểu mới (ví dụ: đề Hóa Dược Pasteur 375 câu kèm file đáp án riêng 1 trang).
2. Thêm khung **Nhập đáp án** ngay trong `#convert-result-card` khi đề sau chuyển đổi còn câu chưa có đáp án (hoặc mở lại bất cứ lúc nào), hỗ trợ đủ 4 cách:
   - **Dán bảng đáp án dạng chữ**.
   - **Tải file đáp án riêng** (`.pdf`, `.docx`, `.txt`, `.md`, `.html`).
   - **OCR AI cho file đáp án scan / ảnh** (`.png`, `.jpg`, `.jpeg`, `.webp` hoặc PDF scan/lỗi font, tái sử dụng `/api/rescue` `mode: 'ocr'`, không sửa backend `worker.js`).
   - **Lưới bấm chọn nhanh theo câu** (MC `A/B/C/D...` và Đúng/Sai `Đ/S`) cho các câu còn thiếu hoặc cần chỉnh nhanh.
3. Gắn dấu `*` **trực tiếp** vào từng phương án đúng trong `#convertedText` (với câu Đúng/Sai toàn `Sai` thì ghi `Đáp án: SSSS`), giúp kiểm tra trực quan, sửa tay dễ dàng và tải xuống `.txt` sạch chuẩn.

---

## 2. Vá bộ đọc cho dạng đề mới (`index.html`)

1. **Số câu đánh trần viết dính nội dung (không dấu cách sau dấu chấm):**
   - Ví dụ: `1.Thuốc...`, `101.Tại sao...`, `127.OMEPRAZOL...`, `52.PƯ...`.
   - Mở rộng `QUESTION_START_REGEX`, `BARE_QUESTION_REGEX`, `BARE_NUMBER_REGEX` cho phép sau dấu `.`/`)`/`/`/`:` là khoảng trắng **hoặc** từ bắt đầu bằng chữ in hoa gồm ít nhất 2 chữ cái (`(?:\s|(?=\p{Lu}\p{L}))`, có cờ `u`), tránh nhận nhầm số thập phân (`3.14`), phiên bản (`v1.2`) hay bảng đáp án (`1.A, 2.B`).
2. **Phương án viết dính chữ thường sau dấu chấm:**
   - Ví dụ: `A.omeprasol...`, `A.khi nhiễm khuẩn`, `A.vách`.
   - Trong `labelLinesLocally` và `reconcileLabels`, khi đang ở trong câu hỏi (`inQuestion`) và dòng khớp chữ cái hoa kỳ vọng tiếp theo (`[A-D]` trùng `nextLetter`/`expectedLetter`) dạng `/^[A-D]\*?\.\p{Ll}/u` thì gắn nhãn `phuong_an` (không ảnh hưởng `e.g.`, `i.e.`, `E.coli`, `a.m.`).
3. **Tiêu đề phần La Mã & câu trùng số trong cùng phần:**
   - Dòng dạng `I – Hóa dược I`, `II – Hóa dược 2` (số La Mã `I..IV/V/X` + dấu gạch `-`/`–`/`—` + chữ, không kết thúc bằng `?`, không nằm giữa phần dẫn câu chưa có phương án) được coi là ranh giới phần (`bo_qua` ở converter, tăng `partIndex` ở `parseQuizData`) để không bị dính vào phương án D của câu cuối phần trước.
   - Đổi điều kiện tự tăng `partIndex` khi đánh số lại từ `qNum <= lastNumInPart` thành `qNum === 1 || qNum < lastNumInPart` (cả ở `parseQuizData` lẫn `splitAnswerTableByPart`), để câu bị gõ trùng số liên tiếp như `127.`, `127.` ở giữa phần **không** tạo thêm phần giả.
4. **Dòng rác phần mềm trộn đề:**
   - Loại bỏ dòng rác dạng `[<O C='7' D='2']` (hoặc nháy cong `[<O C=’7’ D=’2’]`) khớp `/^\[<[A-Za-z][^\]\n]{0,60}\]$/` trong `cleanInputText` / bộ lọc dòng.
5. **Bảng đáp án hỗ trợ `127(1).C, 127(2).D` và tiêu đề phần La Mã:**
   - Trong `parseAnswerTable`, đọc trước mẫu `(\d+(?:\.\d+)?)\s*\((\d+)\)\s*[:.\-–—\/|\]]?\s*\(?([a-fA-F])\)?` kèm nhiều đáp án (`&`, `,`, `+`, `và`), lưu theo khóa `"<so>#<lan>"` (ví dụ `"127#1" -> "C"`, `"127#2" -> "D"`), rồi xóa khớp đó trước khi chạy `mcRegex`/`compactRegex` để `(1).C` không ghi đè đáp án Câu 1.
   - Trong `splitAnswerTableByPart`, bỏ qua hậu tố `(\d+)` khi kiểm tra thứ tự số câu để `127(1).C` không bị tách số `1`, đồng thời nhận dòng tiêu đề phần La Mã (`II – Hóa dược II`, `– Hóa dược I`) làm ranh giới phần.
   - Khi tra đáp án cho từng câu trong `parseQuizData` và `applyAnswerKeyToConvertedText`, đếm số lần xuất hiện `occ` của `qNum` trong từng phần: ưu tiên tra `"<qNum>#<occ>"` trước; chỉ fallback sang `qNum` khi câu đó không bị trùng số trong phần.

---

## 3. Luồng & Hàm xử lý Nhập đáp án riêng (`index.html`)

### 3.1. Các hàm thuần (test trực tiếp qua `tests/app.test.js`)
1. `parseConvertedQuestionBlocks(convertedText)`:
   - Quét văn bản đã chuẩn hóa trong `#convertedText`, trả về `{ lines, blocks }`.
   - Mỗi block gồm: `index`, `part`, `qNum`, `occ`, `type` (`multiple_choice` | `true_false`), `title`, `options: [{ lineIdx, letter, hasStar, text }]`, `answerLineIdx`, `hasAnswer`, `tfVerdicts`.
2. `parseAnswerKeyInput(rawAnswerText)`:
   - Chia phần bằng logic tương thích `splitAnswerTableByPart` (hỗ trợ `Phần I/II`, `I – ...`, `II – ...`, và tự cắt khi số câu bắt đầu lại).
   - Mỗi phần đọc cả MC (`parseAnswerTable`, gồm `127(1).C`, `191.A&B`, `1-4: ABCD`, lưới 2 dòng) lẫn TF (`1. ĐSĐS`, `Câu 1: a) Đ b) S...`).
   - Trường hợp đặc biệt: nếu toàn bộ chuỗi nhập chỉ gồm dãy chữ cái `[A-F]` không có số câu (ví dụ copy cột Excel `A B D C ...`, tối thiểu 2 chữ cái), trả về chế độ tuần tự `sequentialLetters`.
3. `applyAnswerKeyToConvertedText(convertedText, rawAnswerText, { overwrite = false })`:
   - Ghép từng phần bảng đáp án vào từng phần đề:
     - `tableParts.length === quizParts.length`: ghép 1–1 theo thứ tự phần.
     - `quizParts.length === 1`: gộp các phần bảng không xung đột.
     - `tableParts.length === 1 && quizParts.length > 1`: ưu tiên ghép vào phần đầu tiên còn câu chưa có đáp án (hỗ trợ người dùng dán rời từng phần I rồi phần II).
   - Gắn dấu `*` trực tiếp lên các dòng phương án trong `lines` (MC hỗ trợ nhiều đáp án như `191.A&B`; TF ghi `*` cho các ý Đúng hoặc `Đáp án: SSSS` nếu tất cả Sai).
   - Không ghi đè câu đã có đáp án trừ khi `overwrite === true`.
   - Trả về `{ text, appliedCount, totalQuestions, remainingUnanswered, invalidLetters, ambiguousNums, mode }`.
4. `toggleManualAnswerInConvertedText(convertedText, blockIndex, letter, tfValue = null)`:
   - Cho lưới bấm tay:
     - MC: bấm chữ chưa chọn -> gắn `*` cho chữ đó (bỏ `*` các chữ khác cùng câu); bấm lại chữ đang chọn -> bỏ `*`.
     - TF: bấm `Đ` hoặc `S` cho từng ý `a, b, c, d` -> cập nhật `*` và dòng `Đáp án: SSSS` nếu mọi ý đều `S`.

### 3.2. Giao diện `#answer-key-panel` trong `#convert-result-card`
- Tự mở sẵn khi `convertRawFile` (hoặc `rescueWithAI`) xong còn `unanswered.length > 0`; khi đủ đáp án sẽ tự thu gọn kèm nút `🔑 Nhập / sửa đáp án` để mở lại.
- Gồm 2 tab:
  1. **`📋 Dán / Tải file đáp án`:**
     - Nút chọn file `#answerKeyFileInput` (`accept=".pdf,.docx,.txt,.md,.html,.htm,.png,.jpg,.jpeg,.webp"`):
       - File văn bản (`.pdf` có chữ, `.docx`, `.txt`, `.md`, `.html`): trích chữ (bảo toàn `lastPdfPageScan` của file đề), điền vào `#answerKeyInput` và tự áp dụng luôn.
       - File ảnh (`.png`, `.jpg`, `.jpeg`, `.webp`) hoặc PDF scan/lỗi font: hiện hộp thoại xác nhận trước khi gọi AI OCR (`/api/rescue` `mode: 'ocr'`, giới hạn tối đa `MAX_OCR_PAGES` trang, nén ảnh `<= 580 KB`), đổ kết quả vào `#answerKeyInput` để người dùng rà nhanh rồi bấm `✅ Áp dụng đáp án vào đề`.
     - Ô dán `#answerKeyInput`, checkbox `#answerKeyOverwrite`, nút `✅ Áp dụng đáp án vào đề`, dòng trạng thái `#answerKeyStatus`.
  2. **`👆 Bấm chọn nhanh theo câu`:**
     - Bộ lọc `Chỉ hiện câu thiếu (X)` (mặc định bật) / `Tất cả câu (N)`.
     - Danh sách cuộn gọn (`max-height: 320px`) hiển thị `Phần K · Câu N`, đoạn đầu đề bài (dùng `textContent`, chống XSS 100%) và các nút chọn `[A][B][C][D]` hoặc `a:[Đ][S]...`.
- Mọi thao tác đều đồng bộ ngay với `#convertedText`, `convertedContent`, và bộ đếm câu thiếu; đồng thời giữ nguyên không đụng `worker.js` và `wrangler.jsonc`.
