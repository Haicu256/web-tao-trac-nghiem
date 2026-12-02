// Phần logic phía trình duyệt ngoài parser: chấm điểm, chia đoạn gửi AI, nhận biết đề có đáp án.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadApp } from './helpers/app.js';

const app = loadApp();

function tfQuestion(truth) {
    return { type: 'true_false', options: truth.map(isCorrect => ({ text: 'x', isCorrect })) };
}

test('câu đúng/sai 4 ý chấm theo thang 0,1 / 0,25 / 0,5 / 1', () => {
    const points = app.fn('getTFPoints');
    assert.deepEqual([0, 1, 2, 3, 4].map(n => points(n, 4)), [0, 0.1, 0.25, 0.5, 1]);
});

test('câu đúng/sai không đủ 4 ý chấm theo tỉ lệ', () => {
    assert.equal(app.fn('getTFPoints')(2, 3), 2 / 3);
});

test('điểm cả bài cộng trắc nghiệm và đúng/sai, làm tròn 2 chữ số', () => {
    app.run(`finalQuestions = ${JSON.stringify([
        { type: 'multiple_choice', options: [{ isCorrect: false }, { isCorrect: true }] },
        tfQuestion([true, false, true, false]),
    ])}`);
    app.run(`selectedAnswers = { 0: 1, 1: { 0: { dung: true, sai: false }, 1: { dung: false, sai: true }, 2: { dung: false, sai: true } } }`);
    const score = app.fn('calculateScore')();
    assert.deepEqual({ ...score }, { points: 1.25, total: 2, percentage: 63 });
});

test('chọn chỉ số đáp án không tồn tại không làm lỗi và không được điểm', () => {
    app.run(`finalQuestions = [{ type: 'multiple_choice', options: [{ isCorrect: true }] }]; selectedAnswers = { 0: 7 };`);
    assert.equal(app.fn('calculateScore')().points, 0);
});

test('"Làm bài ngay" với đề chưa có đáp án thì báo rõ là thiếu đáp án', () => {
    app.run('originalQuestions = []');
    app.run(`UI.convertedText.value = ${JSON.stringify('Câu 1: Thủ đô?\nA. Huế\nB. Hà Nội\nCâu 2: 1 + 1 = ?\nA. 1\nB. 2')}`);
    app.fn('useConvertedTextImmediately')();
    assert.equal(app.run('originalQuestions.length'), 0);
    assert.match(app.lastToast, /thiếu đáp án/);
});

test('tên đề lấy từ tên file, bỏ đuôi file', () => {
    assert.equal(app.fn('titleFromFileName')('De thi HK1.docx'), 'De thi HK1');
});

test('"Làm bài ngay" nhận đề có đáp án chỉ nằm trong lời giải "Chọn B" (như parser)', () => {
    app.run('originalQuestions = []');
    app.run(`UI.convertedText.value = ${JSON.stringify('Câu 1: 5 x 6 = ?\nA. 11\nB. 30\nC. 56\nD. 1\nLời giải: Ta có 5 x 6 = 30. Chọn B.')}`);
    app.fn('useConvertedTextImmediately')();
    assert.equal(app.run('originalQuestions.length'), 1);
});

test('đề có câu nhiều đáp án đúng vẫn tạo được, nhưng báo để giáo viên kiểm tra lại (quyết định 7/11/2026)', () => {
    app.run('originalQuestions = []');
    assert.equal(app.fn('parseQuizData')('Câu 1: Số nào là số nguyên tố?\n*A. 2\n*B. 3\nC. 4\nD. 6\nCâu 2: 1 + 1 = ?\nA. 1\n*B. 2', null, ''), true);
    assert.match(app.lastToast, /Câu 1 có nhiều đáp án đúng/);
});

// --- Bài đang làm: lưu vào sessionStorage để tải lại trang không mất, cảnh báo trước khi rời trang ---

const SAVE_TEXT = 'Câu 1: Một?\nA. a1\n*B. b1\nCâu 2: Hai?\nA. a2\n*B. b2';
const savedProgress = () => JSON.parse(app.run("sessionStorage.getItem('quizProgress')"));
function resetProgressState() {
    app.run("sessionStorage.removeItem('quizProgress'); originalQuestions = []; finalQuestions = []; selectedAnswers = {}; answeredCount = {}; quizSubmitted = false; quizMode = 'immediate'; UI.resultBox.style.display = 'none'; UI.configSection.style.display = 'block'");
}

test('bài đang làm dở: đã chọn đáp án và chưa hiện kết quả (chọn câu A vị trí 0 cũng tính)', () => {
    resetProgressState();
    const inProgress = app.fn('isQuizInProgress');
    app.run(`finalQuestions = ${JSON.stringify([{ type: 'multiple_choice', options: [{}, {}] }, tfQuestion([true, false])])}`);
    assert.equal(inProgress(), false, 'chưa chọn gì');
    app.run('selectedAnswers = { 0: 0 }');
    assert.equal(inProgress(), true, 'chọn phương án đầu (chỉ số 0)');
    app.run('selectedAnswers = { 1: { 0: { dung: false, sai: false } } }');
    assert.equal(inProgress(), false, 'ý đúng/sai đã bỏ chọn');
    app.run('selectedAnswers = { 1: { 0: { dung: false, sai: true } } }');
    assert.equal(inProgress(), true);
    app.run("UI.resultBox.style.display = 'block'");
    assert.equal(inProgress(), false, 'đã có kết quả');
    resetProgressState();
});

test('rời trang khi đang làm dở thì trình duyệt hỏi lại; làm xong hay chưa chọn gì thì không hỏi', () => {
    resetProgressState();
    const handler = app.run('window.listeners.beforeunload');
    assert.equal(typeof handler, 'function');
    const fire = () => { const e = { prevented: false, preventDefault() { this.prevented = true; }, returnValue: undefined }; handler(e); return e; };
    app.run(`finalQuestions = ${JSON.stringify([{ type: 'multiple_choice', options: [{}, {}] }])}`);
    assert.equal(fire().prevented, false, 'chưa chọn gì');
    app.run('selectedAnswers = { 0: 1 }');
    const e = fire();
    assert.equal(e.prevented, true);
    assert.equal(e.returnValue, '');
    app.run("UI.resultBox.style.display = 'block'");
    assert.equal(fire().prevented, false, 'đã nộp');
    resetProgressState();
});

test('bắt đầu làm bài thì lưu đề đã trộn, chế độ và địa chỉ trang', () => {
    resetProgressState();
    app.fn('parseQuizData')(SAVE_TEXT, null, 'Đề thử');
    app.fn('startQuizNow')();
    const s = savedProgress();
    assert.equal(s.at, '/');
    assert.equal(s.title, 'Đề thử');
    assert.equal(s.mode, 'immediate');
    assert.equal(s.submitted, false);
    assert.equal(s.finalQuestions.length, 2);
    assert.deepEqual(s.selectedAnswers, {});
    assert.ok(s.text.includes('Câu 2: Hai?'));
    resetProgressState();
});

test('chọn đáp án thì lưu lại ngay (chế độ làm hết mới nộp)', () => {
    resetProgressState();
    app.fn('parseQuizData')(SAVE_TEXT, null, '');
    app.run("document.getElementById('viewModeEnd').checked = true; quizMode = 'end'");
    app.fn('startQuizNow')();
    const btn = { disabled: false, classList: { add() {}, remove() {} } };
    app.fn('handleSelection')(btn, { querySelectorAll: () => [btn] }, 1, 1, 'end');
    assert.deepEqual(savedProgress().selectedAnswers, { 1: 1 });
    resetProgressState();
});

test('không lưu khi chưa có bài; lưu lỗi (hết chỗ, bị chặn) không làm hỏng trang', () => {
    resetProgressState();
    app.fn('saveQuizProgress')();
    assert.equal(app.run("sessionStorage.getItem('quizProgress')"), null);
    app.run(`finalQuestions = [{ type: 'multiple_choice', options: [{}, {}] }]; const realSet = sessionStorage.setItem; sessionStorage.setItem = () => { throw new Error('quota'); }; saveQuizProgress(); sessionStorage.setItem = realSet;`);
    resetProgressState();
});

test('đọc bài đã lưu: chỉ nhận dữ liệu đủ dạng và đúng địa chỉ trang', () => {
    const read = app.fn('readQuizProgress');
    const good = { at: '/', text: 'x', mode: 'end', submitted: false, finalQuestions: [{ options: [{}] }], selectedAnswers: {} };
    assert.ok(read(JSON.stringify(good), '/'));
    assert.equal(read(JSON.stringify(good), '/share?s=abc'), null, 'khác địa chỉ trang');
    assert.equal(read('không phải JSON', '/'), null);
    assert.equal(read(null, '/'), null);
    assert.equal(read(JSON.stringify({ ...good, finalQuestions: [] }), '/'), null);
    assert.equal(read(JSON.stringify({ ...good, finalQuestions: [{ options: 'x' }] }), '/'), null);
    assert.equal(read(JSON.stringify({ ...good, selectedAnswers: null }), '/'), null);
    assert.equal(read(JSON.stringify({ ...good, text: 5 }), '/'), null);
});

test('tải lại trang: dựng lại đề, giữ nguyên thứ tự câu đã trộn, chế độ và cấu hình ẩn', async () => {
    resetProgressState();
    app.fn('parseQuizData')(SAVE_TEXT, null, 'Đề thử');
    app.run("finalQuestions = [originalQuestions[1], originalQuestions[0]]; quizMode = 'end'; selectedAnswers = {};");
    app.fn('saveQuizProgress')();
    app.run("originalQuestions = []; finalQuestions = []; selectedAnswers = {}; quizMode = 'immediate'; UI.configSection.style.display = 'block'");
    assert.equal(await app.fn('restoreQuizProgress')(), true);
    assert.deepEqual([...app.run('finalQuestions.map(q => q.title)')], ['Hai?', 'Một?']);
    assert.equal(app.run('originalQuestions.length'), 2);
    assert.equal(app.run('quizMode'), 'end');
    assert.equal(app.run('UI.configSection.style.display'), 'none');
    assert.equal(app.run('sourceTitle'), 'Đề thử');
    resetProgressState();
});

test('tải lại trang: không có gì đã lưu, hay đề đã lưu hỏng thì không khôi phục (và xoá phần hỏng)', async () => {
    resetProgressState();
    assert.equal(await app.fn('restoreQuizProgress')(), false);
    const bad = { at: '/', text: 'không có câu hỏi nào', mode: 'end', submitted: false, finalQuestions: [{ options: [{}] }], selectedAnswers: {} };
    app.run(`sessionStorage.setItem('quizProgress', ${JSON.stringify(JSON.stringify(bad))})`);
    assert.equal(await app.fn('restoreQuizProgress')(), false);
    assert.equal(app.run("sessionStorage.getItem('quizProgress')"), null);
    const mismatch = { at: '/', text: SAVE_TEXT, mode: 'end', submitted: false, finalQuestions: [{ options: [{}] }], selectedAnswers: {} };
    app.run(`sessionStorage.setItem('quizProgress', ${JSON.stringify(JSON.stringify(mismatch))})`);
    assert.equal(await app.fn('restoreQuizProgress')(), false, 'số câu đã lưu khác số câu của đề');
    assert.equal(app.run("sessionStorage.getItem('quizProgress')"), null);
    resetProgressState();
});

test('"Làm lại bài này" xoá bài đã lưu', () => {
    resetProgressState();
    app.fn('parseQuizData')(SAVE_TEXT, null, '');
    app.fn('startQuizNow')();
    assert.ok(app.run("sessionStorage.getItem('quizProgress')"));
    app.fn('retryQuiz')();
    assert.equal(app.run("sessionStorage.getItem('quizProgress')"), null);
    resetProgressState();
});

test('nộp bài thì lưu trạng thái đã nộp để tải lại vẫn thấy kết quả', () => {
    resetProgressState();
    app.fn('parseQuizData')(SAVE_TEXT, null, '');
    app.fn('startQuizNow')();
    app.run('selectedAnswers = { 0: 1 }');
    app.fn('forceSubmit')();
    const s = savedProgress();
    assert.equal(s.submitted, true);
    assert.deepEqual(s.selectedAnswers, { 0: 1 });
    resetProgressState();
});

test('hai phương án cách nhau bằng khoảng trắng Unicode (em-space, cách ngang rộng) vẫn được tách', () => {
    for (const gap of ['  ', '　　', '  ', '  ']) {
        const p = app.parse(`Câu 1: Thủ đô của Việt Nam?\nA. Huế${gap}*B. Hà Nội${gap}C. Đà Nẵng${gap}D. Cần Thơ`);
        assert.equal(p.ok, true, JSON.stringify(gap));
        assert.equal(p.questions[0].options.length, 4, JSON.stringify(gap));
        assert.equal(p.questions[0].options[1].isCorrect, true, JSON.stringify(gap));
    }
});

// ===== Hình trong đề (docs/thiet-ke/hinh-anh.md) =====
test('renderImages: ký hiệu thành <img> lấy từ bộ nhớ, không có thì /img/', () => {
    app.fn('rememberImage')({ id: 'aaaaaaaaaaaa', dataUrl: 'data:image/png;base64,AA==' });
    assert.match(app.fn('renderImages')('x [[hình:aaaaaaaaaaaa]]'), /<img class="quiz-img"[^>]*src="data:image\/png;base64,AA=="/);
    assert.match(app.fn('renderImages')('[[hình:bbbbbbbbbbbb]]'), /<img class="quiz-img"[^>]*src="\/img\/bbbbbbbbbbbb"/);
});

test('renderImages: ký hiệu sai dạng (mã không đủ 12 ký tự hệ 16, thiếu ngoặc) giữ nguyên là chữ', () => {
    for (const t of ['[[hình:XYZ]]', '[[hình:abc]]', '[[hình:aaaaaaaaaaaa]', '[[hình:aaaaaaaaaaaaa]]', '[[hình:AAAAAAAAAAAA]]']) {
        assert.equal(app.fn('renderImages')(t), t);
    }
});

test('renderImages: chữ đã thoát cạnh ký hiệu vẫn là chữ thoát', () => {
    const out = app.fn('renderImages')(app.fn('escapeHTML')('<b>"x"</b>') + ' [[hình:aaaaaaaaaaaa]]');
    assert.ok(!out.includes('<b>'), out);
    assert.ok(out.includes('&lt;b&gt;&quot;x&quot;'), out);
    assert.match(out, /<img /);
});

test('renderRich: đề bài, phương án và ý đúng/sai đều vẽ hình (thay cho renderMathInHtml)', () => {
    assert.match(app.fn('renderRich')('Câu hỏi [[hình:aaaaaaaaaaaa]]'), /<img class="quiz-img"/);
    const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    assert.match(html, /qTitle\.innerHTML = `Câu \$\{qIndex \+ 1\}: \$\{renderRich\(q\.title\)\}`/);
    assert.match(html, /textSpan\.innerHTML = renderRich\(opt\.text\)/);
    assert.match(html, /btn\.innerHTML = `<b>\$\{prefix\}\.<\/b> \$\{renderRich\(opt\.text\)\}`/);
});

test('CSS: ảnh trong đề có nền trắng; ảnh tải lỗi được thay bằng (hình chưa lưu)', () => {
    const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const css = (html.match(/\.quiz-img\s*\{([^}]*)\}/) || [])[1] || '';
    assert.match(css, /background:\s*(?:#fff\b|#ffffff\b|white\b)/i);
    assert.match(css, /max-width:\s*100%/);
    assert.match(html, /\.img-missing\s*\{/);
    assert.match(html, /UI\.quizContainer\.addEventListener\(\s*'error'[\s\S]{0,400}?\(hình chưa lưu\)[\s\S]{0,200}?,\s*true\s*\)/);
});

test('Làm bài: câu còn phương án (hình chưa ghép) bị bỏ và báo, câu khác vẫn làm được', () => {
    const r = app.parse(['Câu 1: Cấu trúc nào là Aspirin?', '[[hình:aaaaaaaaaaaa]] [[hình:bbbbbbbbbbbb]]', '*A. (hình chưa ghép)', 'B. (hình chưa ghép)',
        'Câu 2: Thủ đô?', 'A. Huế', '*B. Hà Nội'].join('\n'));
    assert.equal(r.ok, true);
    assert.equal(r.questions.length, 1);
    assert.match(app.lastToast, /1 câu chưa ghép được hình/);
});

test('Gửi AI: ký hiệu hình thành chữ [hình], không gửi mã hình', async () => {
    let body = null;
    app.setGlobal('AbortSignal', AbortSignal);
    app.setGlobal('fetch', async (url, opts) => {
        body = JSON.parse(opts.body);
        return { ok: true, status: 200, json: async () => ({ doan: [{ tu: 1, den: 2, loai: 'phuong_an' }], model: 'm' }) };
    });
    await app.fn('labelChunkWithAI')(['A. [[hình:aaaaaaaaaaaa]]', 'B. chữ']);
    assert.deepEqual(body.lines, ['A. [hình]', 'B. chữ']);
});

test('imageNotes: báo các câu chưa ghép được hình và số hình không đọc được', () => {
    app.run('unreadableImageCount = 2');
    const notes = [...app.fn('imageNotes')(['Câu 3: X?', '[[hình:aaaaaaaaaaaa]]', 'A. (hình chưa ghép)', 'B. (hình chưa ghép)',
        'Câu 7: Y?', '[[hình:bbbbbbbbbbbb]]', 'A.', 'B.'])];
    assert.ok(notes.some(n => n.includes('Câu 3, 7: chưa ghép được hình với phương án')), notes.join(' | '));
    assert.ok(notes.some(n => n.includes('2 hình không đọc được')), notes.join(' | '));
    app.run('unreadableImageCount = 0');
    assert.deepEqual([...app.fn('imageNotes')(['Câu 1: X?', 'A. [[hình:aaaaaaaaaaaa]]', 'B. [[hình:bbbbbbbbbbbb]]'])], []);
});

test('Chuyển file: ghi chú câu chưa ghép được hình và hiện dòng "File .txt không chứa hình"', async () => {
    app.run('window._testSleepMs = 0');
    app.setGlobal('AbortSignal', AbortSignal);
    app.setGlobal('fetch', async () => ({ ok: false, status: 500, json: async () => ({ error: 'lỗi' }) }));
    const text = ['Câu 1: Thủ đô?', 'A. Huế', '*B. Hà Nội', 'Câu 2: Cấu trúc nào là Aspirin?',
        '[[hình:aaaaaaaaaaaa]]\t[[hình:bbbbbbbbbbbb]]\t[[hình:cccccccccccc]]', 'A\tB'].join('\n');
    await app.fn('convertRawFile')(new File([text], 'de.txt'));
    assert.match(app.document.getElementById('convertStatus').innerHTML, /Câu 2: chưa ghép được hình/);
    assert.equal(app.document.getElementById('txtImageNote').style.display, '');
});

const IMG_TEXT = 'Câu 1: Cấu trúc nào là Aspirin?\nA. [[hình:aaaaaaaaaaaa]]\n*B. [[hình:bbbbbbbbbbbb]]\nCâu 2: Thủ đô?\nA. Huế\n*B. Hà Nội';

test('Tạo link: chỉ gửi hình có ký hiệu trong đề và đang có trong bộ nhớ', async () => {
    app.run('quizImages = {}');
    for (const id of ['aaaaaaaaaaaa', 'cccccccccccc']) app.fn('rememberImage')({ id, dataUrl: 'data:image/png;base64,QUJD' });
    app.run(`sourceText = ${JSON.stringify(IMG_TEXT)}; sourceTitle = ''; UI.shareCreateBtn.disabled = false;`);
    let body = null;
    app.setGlobal('fetch', async (url, opts) => { body = JSON.parse(opts.body); return { ok: true, status: 200, json: async () => ({ id: 'AAAAAAAAAAA' }) }; });
    await app.fn('createShareLink')();
    assert.deepEqual(Object.keys(body.images), ['aaaaaaaaaaaa']);
    assert.equal(body.images.aaaaaaaaaaaa, 'QUJD');
    assert.equal(body.text, IMG_TEXT);
});

test('Tạo link: đề quá 2 MB hình hay quá 100 hình thì báo trước, không gọi server', async () => {
    let called = false;
    app.setGlobal('fetch', async () => { called = true; return { ok: true, json: async () => ({ id: 'AAAAAAAAAAA' }) }; });
    app.run('quizImages = {}');
    app.fn('rememberImage')({ id: 'aaaaaaaaaaaa', dataUrl: `data:image/png;base64,${'A'.repeat(2_800_000)}` });
    app.run(`sourceText = ${JSON.stringify(IMG_TEXT)}; UI.shareCreateBtn.disabled = false;`);
    await app.fn('createShareLink')();
    assert.equal(called, false);
    assert.match(app.lastToast, /quá nhiều hình|2 MB/);
    const many = Array.from({ length: 101 }, (_, k) => `[[hình:${String(k).padStart(12, '0')}]]`).join('\n');
    app.run(`quizImages = {}; sourceText = ${JSON.stringify(IMG_TEXT + '\n' + many)}; UI.shareCreateBtn.disabled = false;`);
    await app.fn('createShareLink')();
    assert.equal(called, false);
});

test('Tải lại trang: hình chưa chia sẻ lấy lại từ sessionStorage; hết chỗ thì bài vẫn khôi phục', async () => {
    resetProgressState();
    app.run('quizImages = {}');
    app.fn('rememberImage')({ id: 'aaaaaaaaaaaa', dataUrl: 'data:image/png;base64,QUJD' });
    app.fn('parseQuizData')(IMG_TEXT, null, '');
    app.run('finalQuestions = [originalQuestions[0], originalQuestions[1]]; selectedAnswers = {};');
    app.fn('saveQuizProgress')();
    app.run('quizImages = {}; originalQuestions = []; finalQuestions = [];');
    assert.equal(await app.fn('restoreQuizProgress')(), true);
    assert.equal(app.run("quizImages['aaaaaaaaaaaa']"), 'data:image/png;base64,QUJD');
    resetProgressState();
    app.run("quizImages = {}; globalThis.realSetImg = sessionStorage.setItem; sessionStorage.setItem = (k, v) => { if (k === 'quizImages') throw new Error('quota'); return realSetImg(k, v); };");
    app.fn('rememberImage')({ id: 'aaaaaaaaaaaa', dataUrl: 'data:image/png;base64,QUJD' });
    app.fn('parseQuizData')(IMG_TEXT, null, '');
    app.run('finalQuestions = [originalQuestions[0], originalQuestions[1]]; selectedAnswers = {};');
    app.fn('saveQuizProgress')();
    app.run('quizImages = {}; originalQuestions = []; finalQuestions = []; sessionStorage.setItem = realSetImg;');
    assert.equal(await app.fn('restoreQuizProgress')(), true);
    assert.equal(app.run("quizImages['aaaaaaaaaaaa']"), undefined);
    resetProgressState();
});

test('Làm bài: phương án giữ chỗ bị nối thêm hình (hình chưa ghép đứng sau) vẫn bị bỏ, không đến tay học sinh', () => {
    const r = app.parse(['Câu 1: Cấu trúc nào là Aspirin?', '*A. (hình chưa ghép)', '[[hình:bbbbbbbbbbbb]]', 'B. (hình chưa ghép)', '[[hình:cccccccccccc]]',
        'Câu 2: Thủ đô?', 'A. Huế', '*B. Hà Nội'].join('\n'));
    assert.equal(r.questions.length, 1);
    assert.match(app.lastToast, /chưa ghép được hình/);
});

// ===== 4 tối ưu cứu hộ AI & VNI-Windows (docs/thiet-ke/cuu-ho-ai.md) =====
test('fixLegacyVietnamese: đổi đúng VNI-Windows thường + hoa, giữ nguyên Unicode oà/oá/loài, ngoại ngữ và TCVN3', () => {
    const fix = app.fn('fixLegacyVietnamese');
    const vni = 'Caâu 1: Thuû ñoâ Vieät Nam - PHAÀN I TRAÉC NGHIEÄM ÑUÙNG SAI - Ñaø Naüng, Caàn Thô, töôûng töôïng, baùc só, chæ ñònh, vò trí, kî';
    assert.equal(fix(vni), 'Câu 1: Thủ đô Việt Nam - PHẦN I TRẮC NGHIỆM ĐÚNG SAI - Đà Nẵng, Cần Thơ, tưởng tượng, bác sĩ, chỉ định, vị trí, kỵ');
    const mixedUnicode = 'Hoà bình, hoá học, loài cá, toà nhà, xoá bỏ';
    assert.equal(fix(mixedUnicode), mixedUnicode);
    const pt = 'Câu 1: São exemplos de Associações\nA. PMI e IPMA\n*B. Ação e Gestão';
    assert.equal(fix(pt), pt);
    const tcvn3 = 'C©u 1. Th©n phô Hå ChÝ Minh lμ NguyÔn Sinh S¾c. ¤ng sinh n¨m nμo?\nC©u 2. HuyÖn B×nh Khª lμ n¬i Cô lμm g×?';
    assert.equal(fix(tcvn3), 'Câu 1. Thân phụ Hồ Chí Minh là Nguyễn Sinh Sắc. Ông sinh năm nào?\nCâu 2. Huyện Bình Khê là nơi Cụ làm gì?');
});

test('classifyPdfPage: phân loại đúng scan, garbled và ok (kể cả trang đề hình Hóa Dược)', () => {
    const classify = app.fn('classifyPdfPage');
    assert.equal(classify('[[hình:aaaaaaaaaaaa]]', 1, 0.9), 'scan');
    assert.equal(classify('Trang 2\n[[hình:aaaaaaaaaaaa]]', 1, 0.8), 'scan');
    assert.equal(classify('\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD abc', 0, 0), 'garbled');
    assert.equal(classify('\uE001\uE002\uE003\uE004\uE005\uE006', 0, 0), 'garbled');
    const hoaDuocPage7 = '13. Cấu trúc nào sau đây tương ứng với Cyanocobalamin?\nA. [[hình:aaaaaaaaaaaa]]\nB. [[hình:bbbbbbbbbbbb]]\nC. [[hình:cccccccccccc]]\nD. [[hình:dddddddddddd]]';
    assert.equal(classify(hoaDuocPage7, 4, 0.2), 'ok');
    assert.equal(classify('Câu 1: Thủ đô Việt Nam là thành phố nào?\nA. Huế', 0, 0), 'ok');
    assert.equal(classify('', 0, 0), 'ok');
});

test('protectImageTokens & restoreImageTokens: che và khôi phục chính xác mã hình, tái sử dụng cùng placeholder', () => {
    const protect = app.fn('protectImageTokens');
    const restore = app.fn('restoreImageTokens');
    const src = 'Câu 1: [[hình:7f15000f8c1c]] và [[hình:02898b59bf4f]] và lại [[hình:7f15000f8c1c]]';
    const { masked, tokens } = protect(src);
    assert.equal(tokens.length, 2);
    assert.equal(masked, 'Câu 1: [HINH_1] và [HINH_2] và lại [HINH_1]');
    assert.equal(restore(masked, tokens), src);
});

test('chunkHasAnswerEvidence: false cho đề trắng dù có ⟦B⟧ trang trí; true khi có dấu * / (*) / ⟦U⟧ / Đáp án', () => {
    const has = app.fn('chunkHasAnswerEvidence');
    assert.equal(has('Câu 1: Thủ đô?\n⟦B⟧A. Huế⟦/B⟧\n⟦B⟧B. Hà Nội⟦/B⟧'), false);
    assert.equal(has('Câu 1: Thủ đô?\nA. Huế\n*B. Hà Nội'), true);
    assert.equal(has('Câu 1: Thủ đô?\nA. Huế\nB. Hà Nội (*)'), true);
    assert.equal(has('Câu 1: Thủ đô?\nA. Huế\n⟦U⟧B. Hà Nội⟦/U⟧'), true);
    assert.equal(has('Câu 1: Thủ đô?\nA. Huế\nB. Hà Nội\nĐáp án: B'), true);
});

test('formatRescuedQuestions: khóa đáp án khi allowAnswers=false; hỗ trợ nhiều đáp án & SSSS khi allowAnswers=true', () => {
    const fmt = app.fn('formatRescuedQuestions');
    const noAns = fmt([{ so: '1', loai: 'trac_nghiem', de_bai: 'Thủ đô?', phuong_an: ['Huế', '*Hà Nội'], dap_an: 'B' }], false);
    assert.ok(!noAns.includes('*'));
    assert.ok(!noAns.includes('Đáp án:'));
    const multi = fmt([{ so: '1', loai: 'trac_nghiem', de_bai: 'Chẵn?', phuong_an: ['2', '3', '4'], dap_an: 'A, C' }], true);
    assert.ok(multi.includes('*A. 2'));
    assert.ok(multi.includes('B. 3'));
    assert.ok(multi.includes('*C. 4'));
    const tfFalse = fmt([{ so: '2', loai: 'dung_sai', de_bai: 'Xét?', phuong_an: ['1', '2', '3', '4'], dap_an: 'SSSS' }], true);
    assert.ok(tfFalse.includes('câu hỏi đúng sai: Câu 2: Xét?'));
    assert.ok(tfFalse.includes('Đáp án: SSSS'));
});

test('insertRescuedText: chèn vào trước BẢNG ĐÁP ÁN nếu có, nối cuối nếu không', () => {
    const insert = app.fn('insertRescuedText');
    const withTable = 'Câu 1: A?\nA. 1\n*B. 2\nBẢNG ĐÁP ÁN\n1. B';
    assert.equal(insert(withTable, 'Câu 2: B?\nA. 3\nB. 4'), 'Câu 1: A?\nA. 1\n*B. 2\nCâu 2: B?\nA. 3\nB. 4\nBẢNG ĐÁP ÁN\n1. B');
    assert.equal(insert('Câu 1: A?\nA. 1\n*B. 2', 'Câu 2: B?\nA. 3\nB. 4'), 'Câu 1: A?\nA. 1\n*B. 2\nCâu 2: B?\nA. 3\nB. 4');
});

test('assembleQuizText: trả về droppedBlocks cho câu bị rớt mà không đổi text/questions', () => {
    const lines = ['Câu 1: Một?', 'A. 1', '*B. 2', 'Câu 2: Câu bị dính không tách được phương án', 'Đoạn nối tiếp không có A B C D'];
    const labels = ['cau_hoi', 'phuong_an', 'phuong_an', 'cau_hoi', 'noi_dung_cau_hoi'];
    const res = app.fn('assembleQuizText')(lines, labels);
    assert.equal(res.questions, 1);
    assert.equal(res.withoutOptions, 1);
    assert.equal(res.droppedBlocks.length, 1);
    assert.match(res.droppedBlocks[0], /Câu 2: Câu bị dính/);
});

test('convertRawFile sạch: ẩn nút #aiRescueBtn', async () => {
    app.run('window._testSleepMs = 0');
    app.setGlobal('AbortSignal', AbortSignal);
    app.setGlobal('fetch', async () => ({ ok: false, status: 500, json: async () => ({ error: 'off' }) }));
    await app.fn('convertRawFile')(new File(['Câu 1: Thủ đô?\nA. Huế\n*B. Hà Nội'], 'clean.txt'));
    assert.equal(app.document.getElementById('aiRescueBtn').style.display, 'none');
});

test('convertRawFile + rescueWithAI (phẫu thuật): chỉ gửi đúng câu bị rớt, giữ nguyên câu đúng và ẩn nút sau khi cứu', async () => {
    app.run('window._testSleepMs = 0');
    app.setGlobal('AbortSignal', AbortSignal);
    const rescueCalls = [];
    app.setGlobal('fetch', async (url, opts) => {
        const body = JSON.parse(opts.body);
        if (url === '/api/convert') return { ok: false, status: 500, json: async () => ({ error: 'off' }) };
        if (url === '/api/rescue') {
            rescueCalls.push(body);
            return {
                ok: true, status: 200,
                json: async () => ({
                    model: 'm',
                    cau: [{ so: '2', loai: 'trac_nghiem', de_bai: 'Hai cộng hai?', phuong_an: ['3', '4'] }],
                }),
            };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    });
    const raw = 'Câu 1: Thủ đô?\nA. Huế\n*B. Hà Nội\nCâu 2: Hai cộng hai là ba hay bốn?';
    await app.fn('convertRawFile')(new File([raw], 'partial.txt'));
    const btn = app.document.getElementById('aiRescueBtn');
    assert.notEqual(btn.style.display, 'none');
    assert.match(btn.textContent, /1 câu/);

    app.run('window._modalShown = false; window._origShowModal = showModal; showModal = opts => { window._modalShown = true; opts.onConfirm && opts.onConfirm(); };');
    try {
        await app.fn('rescueWithAI')();
    } finally {
        app.run('showModal = window._origShowModal;');
    }
    assert.equal(app.run('window._modalShown'), true);
    assert.equal(rescueCalls.length, 1);
    assert.equal(rescueCalls[0].mode, 'text');
    assert.ok(!rescueCalls[0].text.includes('Thủ đô?'), 'không gửi lại câu 1 đã đọc đúng');
    assert.ok(rescueCalls[0].text.includes('Hai cộng hai'), 'chỉ gửi câu 2 bị rớt');
    const out = app.document.getElementById('convertedText').value;
    assert.ok(out.includes('Câu 1: Thủ đô?'));
    assert.ok(out.includes('Câu 2: Hai cộng hai?'));
    assert.ok(out.includes('A. 3'));
    assert.equal(btn.style.display, 'none');
    assert.match(app.document.getElementById('convertStatus').innerHTML, /kiểm tra lại/i);
});

test('rescueWithAI (OCR PDF hỗn hợp & giới hạn 15 trang): chỉ OCR trang lỗi, ghép lại và chặn vượt 15 trang', async () => {
    app.run('window._testSleepMs = 0');
    app.setGlobal('AbortSignal', AbortSignal);
    const ocrCalls = [];
    app.setGlobal('fetch', async (url, opts) => {
        if (url === '/api/rescue') {
            const body = JSON.parse(opts.body);
            ocrCalls.push(body);
            return { ok: true, status: 200, json: async () => ({ model: 'm', dong: ['Câu 2: 1+1?', 'A. 1', '*B. 2'] }) };
        }
        return { ok: false, status: 500, json: async () => ({}) };
    });
    const rendered = [];
    app.run(`
        lastConvertMeta = {
            ext: 'pdf',
            file: { name: 'mixed.pdf' },
            title: 'mixed',
            questionsCount: 1,
            droppedBlocks: [],
            rescuedOnce: false,
            rawText: 'Câu 1: Thủ đô?\\nA. Huế\\n*B. Hà Nội\\n',
            pdfPages: [
                { pageNum: 1, text: 'Câu 1: Thủ đô?\\nA. Huế\\n*B. Hà Nội', status: 'ok' },
                { pageNum: 2, text: '[[hình:aaaaaaaaaaaa]]', status: 'scan' },
            ],
            ocrPages: [2],
        };
        window._origShowModal = showModal;
        showModal = opts => { opts.onConfirm && opts.onConfirm(); };
    `);
    app.setGlobal('_renderPdfPageForOcr', async (_file, pageNum) => {
        rendered.push(pageNum);
        return 'QUJD';
    });
    try {
        await app.fn('rescueWithAI')();
    } finally {
        app.run('showModal = window._origShowModal; window._renderPdfPageForOcr = undefined;');
    }
    assert.deepEqual(rendered, [2]);
    assert.equal(ocrCalls.length, 1);
    assert.equal(ocrCalls[0].mode, 'ocr');
    assert.equal(ocrCalls[0].imageBase64, 'QUJD');
    const out = app.document.getElementById('convertedText').value;
    assert.ok(out.includes('Câu 1: Thủ đô?'));
    assert.ok(out.includes('Câu 2: 1+1?'));
    assert.equal(app.document.getElementById('aiRescueBtn').style.display, 'none');

    const overRendered = [];
    app.setGlobal('_renderPdfPageForOcr', async (_file, pageNum) => {
        overRendered.push(pageNum);
        return 'QUJD';
    });
    app.run(`
        lastConvertMeta = {
            ext: 'pdf',
            file: { name: 'big.pdf' },
            title: 'big',
            questionsCount: 0,
            droppedBlocks: [],
            rescuedOnce: false,
            rawText: '',
            pdfPages: Array.from({ length: 18 }, (_, k) => ({ pageNum: k + 1, text: '', status: 'scan' })),
            ocrPages: Array.from({ length: 18 }, (_, k) => k + 1),
        };
        window._origShowModal = showModal;
        showModal = opts => { opts.onConfirm && opts.onConfirm(); };
    `);
    try {
        await app.fn('rescueWithAI')();
    } finally {
        app.run('showModal = window._origShowModal; window._renderPdfPageForOcr = undefined;');
    }
    assert.equal(overRendered.length, 15, 'tối đa 15 trang OCR mỗi lần');
});

// ===== Chia phần để học (docs/thiet-ke/chia-phan-hoc.md) =====
function makeNumberedExam(n) {
    return Array.from({ length: n }, (_, i) => `Câu ${i + 1}: Nội dung số ${i + 1}?\nA. Sai\n*B. Đúng`).join('\n');
}

function resetStudyState() {
    resetProgressState();
    app.run("studyScopeMode = 'all'; studyPartSize = 30; studySelectedPart = 0; activeStudyScope = null;");
}

test('computeStudyParts: chia 100 câu thành các phần không trùng và xử lý biên an toàn', () => {
    const compute = app.fn('computeStudyParts');
    const parts = compute(100, 30);
    assert.equal(parts.length, 4);
    assert.deepEqual([...parts].map(p => [p.start, p.end]), [[0, 30], [30, 60], [60, 90], [90, 100]]);
    assert.equal(parts.reduce((s, p) => s + (p.end - p.start), 0), 100);
    assert.deepEqual([...compute(0, 30)], []);
    assert.equal(compute(10, -5)[0].end, 1);
    assert.equal(compute(10, 999).length, 1);
    assert.deepEqual([compute(10, 999)[0].start, compute(10, 999)[0].end], [0, 10]);
});

test('normalizeStudyRange: kẹp [1, N] và tự đảo nếu từ câu > đến câu', () => {
    const norm = app.fn('normalizeStudyRange');
    assert.deepEqual({ ...norm(45, 82, 100) }, { from: 45, to: 82, start: 44, end: 82 });
    assert.deepEqual({ ...norm(80, 20, 100) }, { from: 20, to: 80, start: 19, end: 80 });
    assert.deepEqual({ ...norm(0, 500, 100) }, { from: 1, to: 100, start: 0, end: 100 });
});

test('startQuizNow chế độ parts: cắt phần trước rồi mới trộn câu bên trong phần', () => {
    resetStudyState();
    app.fn('parseQuizData')(makeNumberedExam(50), null, 'Đề 50 câu');
    app.run("document.getElementById('shuffleQuestions').checked = true; document.getElementById('shuffleOptions').checked = true;");
    app.fn('setStudyScopeMode')('parts');
    app.fn('setStudyPartSize')(20);
    app.fn('selectStudyPart')(0);
    app.fn('startQuizNow')();
    const p1 = [...app.run('finalQuestions.map(q => q.title)')].sort();
    const exp1 = Array.from({ length: 20 }, (_, i) => `Nội dung số ${i + 1}?`).sort();
    assert.equal(p1.length, 20);
    assert.deepEqual(p1, exp1);

    app.fn('retryQuiz')();
    app.fn('selectStudyPart')(2);
    app.fn('startQuizNow')();
    const p3 = [...app.run('finalQuestions.map(q => q.title)')].sort();
    const exp3 = Array.from({ length: 10 }, (_, i) => `Nội dung số ${i + 41}?`).sort();
    assert.equal(p3.length, 10);
    assert.deepEqual(p3, exp3);
    resetStudyState();
});

test('startQuizNow chế độ range: lấy đúng khoảng câu đã chọn', () => {
    resetStudyState();
    app.fn('parseQuizData')(makeNumberedExam(50), null, '');
    app.run("document.getElementById('shuffleQuestions').checked = false;");
    app.fn('setStudyScopeMode')('range');
    app.run("document.getElementById('studyRangeStartInput').value = '11'; document.getElementById('studyRangeEndInput').value = '25';");
    app.fn('onStudyRangeInput')();
    app.fn('startQuizNow')();
    const titles = [...app.run('finalQuestions.map(q => q.title)')];
    assert.equal(titles.length, 15);
    assert.equal(titles[0], 'Nội dung số 11?');
    assert.equal(titles[14], 'Nội dung số 25?');
    resetStudyState();
});

test('đề ngắn (<= 20 câu) tự ẩn bảng chọn phần và mở khi bấm; đề > 20 câu hiện sẵn', () => {
    resetStudyState();
    app.fn('parseQuizData')(makeNumberedExam(10), null, '');
    assert.equal(app.document.getElementById('studyPartPanel').style.display, 'none');
    assert.notEqual(app.document.getElementById('studyPartExpandBtn').style.display, 'none');
    app.fn('expandStudyPartsForShortExam')();
    assert.notEqual(app.document.getElementById('studyPartPanel').style.display, 'none');

    app.fn('parseQuizData')(makeNumberedExam(25), null, '');
    assert.notEqual(app.document.getElementById('studyPartPanel').style.display, 'none');
    assert.equal(app.document.getElementById('studyPartExpandBtn').style.display, 'none');
    assert.equal(app.run('studyScopeMode'), 'all');
    resetStudyState();
});

test('getWrongQuestions & retryWrongQuestions: chỉ ôn lại câu sai (MC + TF) và ẩn nút khi đúng hết', () => {
    resetStudyState();
    const exam4 = [
        'Câu 1: MC1?\nA. x\n*B. y',
        'Câu 2: MC2?\n*A. x\nB. y',
        'câu hỏi đúng sai: Câu 3: TF1?\n*a) Đ\nb) S\n*c) Đ\nd) S',
        'câu hỏi đúng sai: Câu 4: TF2?\n*a) Đ\nb) S\n*c) Đ\nd) S',
    ].join('\n');
    app.fn('parseQuizData')(exam4, null, '');
    app.run("document.getElementById('shuffleQuestions').checked = false; document.getElementById('shuffleOptions').checked = false;");
    app.fn('startQuizNow')();
    app.run(`selectedAnswers = {
        0: 0,
        1: 0,
        2: { 0: { dung: true, sai: false }, 1: { dung: false, sai: true }, 2: { dung: true, sai: false }, 3: { dung: true, sai: false } },
        3: { 0: { dung: true, sai: false }, 1: { dung: false, sai: true }, 2: { dung: true, sai: false }, 3: { dung: false, sai: true } }
    };`);
    app.fn('forceSubmit')();
    const retryWrongBtn = app.document.getElementById('retryWrongBtn');
    assert.notEqual(retryWrongBtn.style.display, 'none');
    assert.match(retryWrongBtn.textContent, /2 câu sai/);

    app.fn('retryWrongQuestions')();
    assert.equal(app.run('activeStudyScope.mode'), 'wrong');
    assert.deepEqual([...app.run('finalQuestions.map(q => q.title)')], ['MC1?', 'TF1?']);

    app.run(`selectedAnswers = {
        0: 1,
        1: { 0: { dung: true, sai: false }, 1: { dung: false, sai: true }, 2: { dung: true, sai: false }, 3: { dung: false, sai: true } }
    };`);
    app.fn('forceSubmit')();
    assert.equal(retryWrongBtn.style.display, 'none');
    resetStudyState();
});

test('startNextStudyPart: chuyển liền mạch sang phần kế và ẩn nút ở phần cuối', () => {
    resetStudyState();
    app.fn('parseQuizData')(makeNumberedExam(50), null, '');
    app.run("document.getElementById('shuffleQuestions').checked = false; document.getElementById('shuffleOptions').checked = false;");
    app.fn('setStudyScopeMode')('parts');
    app.fn('setStudyPartSize')(20);
    app.fn('selectStudyPart')(0);
    app.fn('startQuizNow')();
    app.fn('forceSubmit')();
    const nextBtn = app.document.getElementById('nextPartBtn');
    assert.notEqual(nextBtn.style.display, 'none');
    assert.match(nextBtn.textContent, /Phần 2/);
    assert.match(nextBtn.textContent, /21–40/);

    app.fn('startNextStudyPart')();
    assert.equal(app.run('activeStudyScope.partIndex'), 1);
    assert.equal(app.run('finalQuestions.length'), 20);
    assert.equal(app.run('finalQuestions[0].title'), 'Nội dung số 21?');

    app.fn('forceSubmit')();
    app.fn('startNextStudyPart')();
    assert.equal(app.run('activeStudyScope.partIndex'), 2);
    assert.equal(app.run('finalQuestions.length'), 10);
    app.fn('forceSubmit')();
    assert.equal(nextBtn.style.display, 'none');
    resetStudyState();
});

test('localStorage: ghi dấu ✅ phần đã học tách biệt theo đề và xóa sạch an toàn', () => {
    resetStudyState();
    const examA = makeNumberedExam(30);
    const examB = makeNumberedExam(30).replace('Nội dung số 1', 'Đề khác số 1');
    app.fn('parseQuizData')(examA, null, 'Đề A');
    app.run("document.getElementById('shuffleQuestions').checked = false;");
    app.fn('setStudyScopeMode')('parts');
    app.fn('setStudyPartSize')(20);
    app.fn('selectStudyPart')(0);
    app.fn('startQuizNow')();
    app.run('selectedAnswers = { 0: 1, 1: 1 };');
    app.fn('forceSubmit')();
    const doneA = app.fn('readStudyDoneMap')(examA);
    assert.ok(doneA['0-20']);
    assert.equal(doneA['0-20'].points, 2);
    assert.equal(doneA['0-20'].total, 20);
    assert.deepEqual({ ...app.fn('readStudyDoneMap')(examB) }, {});
    app.fn('clearStudyDoneMap')(examA);
    assert.deepEqual({ ...app.fn('readStudyDoneMap')(examA) }, {});
    resetStudyState();
});

test('tải lại trang khi đang làm Phần 2: giữ nguyên 20 câu của phần và đáp án đã chọn', async () => {
    resetStudyState();
    app.fn('parseQuizData')(makeNumberedExam(50), null, 'Đề F5');
    app.run("document.getElementById('shuffleQuestions').checked = false; document.getElementById('shuffleOptions').checked = false;");
    app.fn('setStudyScopeMode')('parts');
    app.fn('setStudyPartSize')(20);
    app.fn('selectStudyPart')(1);
    app.fn('startQuizNow')();
    app.run('selectedAnswers = { 0: 1 };');
    app.fn('saveQuizProgress')();

    app.run("originalQuestions = []; finalQuestions = []; selectedAnswers = {}; activeStudyScope = null; UI.configSection.style.display = 'block';");
    assert.equal(await app.fn('restoreQuizProgress')(), true);
    assert.equal(app.run('finalQuestions.length'), 20);
    assert.equal(app.run('finalQuestions[0].title'), 'Nội dung số 21?');
    assert.equal(app.run('activeStudyScope.mode'), 'parts');
    assert.equal(app.run('activeStudyScope.partIndex'), 1);
    assert.equal(app.run('selectedAnswers[0]'), 1);
    resetStudyState();
});

test('showImmediateResult và đồng bộ UI sau F5 + retryQuiz ở chế độ immediate', async () => {
    resetStudyState();
    const exam = makeNumberedExam(50);
    app.fn('parseQuizData')(exam, null, 'Đề Immediate');
    app.run("document.getElementById('shuffleQuestions').checked = false; document.getElementById('shuffleOptions').checked = false; document.getElementById('viewModeImmediate').checked = true;");
    app.fn('setStudyScopeMode')('parts');
    app.fn('setStudyPartSize')(20);
    app.fn('selectStudyPart')(0);
    app.fn('startQuizNow')();
    app.run('selectedAnswers = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i, i === 0 ? 0 : 1]));');
    app.fn('showImmediateResult')();

    const doneMap = app.fn('readStudyDoneMap')(exam);
    assert.ok(doneMap['0-20']);
    assert.equal(doneMap['0-20'].points, 19);
    assert.equal(doneMap['0-20'].total, 20);
    assert.notEqual(app.document.getElementById('retryWrongBtn').style.display, 'none');
    assert.match(app.document.getElementById('retryWrongBtn').textContent, /1 câu sai/);
    assert.notEqual(app.document.getElementById('nextPartBtn').style.display, 'none');
    assert.match(app.document.getElementById('nextPartBtn').textContent, /Phần 2/);
    assert.equal(app.document.getElementById('retryBtn').textContent, '📋 Chọn phần khác');
    assert.equal(app.run('quizSubmitted'), true);

    app.fn('selectStudyPart')(1);
    app.fn('startQuizNow')();
    app.fn('saveQuizProgress')();
    app.run("originalQuestions = []; finalQuestions = []; selectedAnswers = {}; activeStudyScope = null; studyScopeMode = 'all'; studyPartSize = 30; studySelectedPart = 0; UI.configSection.style.display = 'block';");
    assert.equal(await app.fn('restoreQuizProgress')(), true);
    app.fn('retryQuiz')();
    assert.equal(app.run('studyScopeMode'), 'parts');
    assert.equal(app.run('studyPartSize'), 20);
    assert.equal(app.run('studySelectedPart'), 1);
    assert.equal(app.document.getElementById('studyChip20').classList.contains('active'), true);
    assert.equal(app.document.getElementById('studyChip30').classList.contains('active'), false);
    resetStudyState();
});

// ===== Dạng đề mới (Hóa Dược Pasteur) & Nhập đáp án riêng (docs/thiet-ke/nhap-dap-an-rieng.md) =====
test('dạng đề mới: nhận số câu dính chữ (1.Thuốc), phương án dính chữ thường (A.vách), tiêu đề La Mã và bỏ rác [<O ...]', () => {
    const raw = [
        'TRƯỜNG CAO ĐẲNG Y DƯỢC PASTEUR',
        'I – Hóa dược I',
        '1.Thuốc an thần gây ngủ có cấu trúc BARBITURAT:',
        'A. Phenobarbital',
        'B. Nitrazepam',
        'C. Diazepam',
        'D. B,C đúng',
        '127.Tác dụng nào sau đây của OMEPRAZOL:',
        'A. Trung hoà acid dịch vị',
        'B. Bảo vệ niêm mạc',
        'C. Ức chế bơm proton',
        'D. Đối kháng H2',
        '127.OMEPRAZOL được chỉ định trong trường hợp:',
        'A. Diệt H.pylori',
        'B. Loét dạ dày',
        'C. Trào ngược',
        'D. Tất cả đúng',
        '186. Nhóm thuốc ức chế bơm proton H+:',
        'A.omeprasol, ésomeprazol',
        'B. Lansoprasol',
        'C. Famotidin',
        'D. Cả A và B đúng',
        '191. Nhóm Tetracyclin:',
        'A.Doxycyclin',
        'B. Tetracyclin',
        'C. Phenoxymethylpenicilin',
        '217. Cotrimoxazol tác dụng lên:',
        'A.vách',
        'B.Màng',
        'C. Ribosom',
        'D. ADN',
        '219.Các penicillin là?',
        'A. Amin của 6-APA',
        'B. Amid của 6-APA',
        'C. Este của 6-APA',
        'D. Imin của 6-APA',
        '[<O C=’7’ D=’2’]',
        '300.Độc tính Vitamin K:',
        'A. Huyết khối',
        'B. Không độc',
        'C. Chảy máu',
        'D. Gây sỏi',
        'II – Hóa dược 2',
        '1. Thuốc chẹn kênh Canxi:',
        'A. Diltiazem',
        'B. Nifedipin',
        'C. Amlodipin',
        'D. Verapamil',
    ].join('\n');
    const lines = app.fn('prepareLines')(raw);
    const labels = app.fn('reconcileLabels')(lines, app.fn('labelLinesLocally')(lines));
    const assembled = app.fn('assembleQuizText')(lines, labels);
    assert.equal(assembled.questions, 9);
    assert.equal(assembled.withoutOptions, 0);
    assert.ok(!assembled.text.includes('[<O'));
    assert.ok(!assembled.text.includes('II – Hóa dược 2'));
    assert.ok(assembled.text.includes('A. omeprasol, ésomeprazol'));
    assert.ok(assembled.text.includes('A. vách'));
});

test('parseQuizData: đọc chuẩn bảng đáp án dạng 127(1).C, 127(2).D, 191.A&B và 2 phần đánh số lại không ghi đè Câu 1', () => {
    const raw = [
        'I – Hóa dược I',
        '1.Thuốc an thần:',
        'A. Phenobarbital',
        'B. Nitrazepam',
        'C. Diazepam',
        'D. Buspiron',
        '127.Tác dụng OMEPRAZOL:',
        'A. A1',
        'B. B1',
        'C. C1',
        'D. D1',
        '127.Chỉ định OMEPRAZOL:',
        'A. A2',
        'B. B2',
        'C. C2',
        'D. D2',
        '191. Nhóm Tetracyclin:',
        'A. Doxycyclin',
        'B. Tetracyclin',
        'C. Penicilin',
        'II – Hóa dược 2',
        '1. Thuốc chẹn kênh Canxi:',
        'A. Diltiazem',
        'B. Nifedipin',
        'C. Amlodipin',
        'D. Verapamil',
        'BẢNG ĐÁP ÁN',
        '– Hóa dược I',
        '1.A, 127(1).C, 127(2).D, 191.A&B',
        'II – Hóa dược II',
        '1.D',
    ].join('\n');
    const { ok, questions: qs } = app.parse(raw);
    assert.equal(ok, true);
    assert.equal(qs.length, 5);
    assert.deepEqual([...qs[0].options].map(o => o.isCorrect), [true, false, false, false]);
    assert.deepEqual([...qs[1].options].map(o => o.isCorrect), [false, false, true, false]);
    assert.deepEqual([...qs[2].options].map(o => o.isCorrect), [false, false, false, true]);
    assert.deepEqual([...qs[3].options].map(o => o.isCorrect), [true, true, false]);
    assert.deepEqual([...qs[4].options].map(o => o.isCorrect), [false, false, false, true]);
});

test('applyAnswerKeyToConvertedText: gắn dấu * trực tiếp cho đề 2 phần, câu trùng 127(1)/(2), nhảy cóc 209->211, nhiều đáp án 191.A&B', () => {
    const converted = [
        'Câu 1: Thuốc an thần?',
        'A. Phenobarbital',
        'B. Nitrazepam',
        'C. Diazepam',
        'D. Buspiron',
        'Câu 127: Tác dụng OMEPRAZOL?',
        'A. A1',
        'B. B1',
        'C. C1',
        'D. D1',
        'Câu 127: Chỉ định OMEPRAZOL?',
        'A. A2',
        'B. B2',
        'C. C2',
        'D. D2',
        'Câu 191: Nhóm Tetracyclin?',
        'A. Doxycyclin',
        'B. Tetracyclin',
        'C. Penicilin',
        'Câu 209: Câu 209?',
        'A. A',
        'B. B',
        'C. C',
        'D. D',
        'Câu 211: Câu 211?',
        'A. A',
        'B. B',
        'C. C',
        'D. D',
        'Câu 1: Phần 2 câu 1?',
        'A. Diltiazem',
        'B. Nifedipin',
        'C. Amlodipin',
        'D. Verapamil',
        'Câu 2: Phần 2 câu 2?',
        'A. Quinidin',
        'B. Digoxin',
        'C. Nitroglycerin',
        'D. Acetazolamid',
    ].join('\n');
    const answerKey = [
        '– Hóa dược I',
        '1.A, 127(1).C, 127(2).D, 191.A&B, 209.D, 211.B',
        'II – Hóa dược II',
        '1.D, 2.A',
    ].join('\n');

    const res = app.fn('applyAnswerKeyToConvertedText')(converted, answerKey);
    assert.equal(res.appliedCount, 8);
    assert.equal(res.remainingUnanswered.length, 0);
    assert.equal(res.ambiguousNums.length, 0);
    assert.equal(res.invalidLetters.length, 0);

    const { ok, questions: parsed } = app.parse(res.text);
    assert.equal(ok, true);
    assert.equal(parsed.length, 8);
    assert.deepEqual([...parsed[0].options].map(o => o.isCorrect), [true, false, false, false]);
    assert.deepEqual([...parsed[1].options].map(o => o.isCorrect), [false, false, true, false]);
    assert.deepEqual([...parsed[2].options].map(o => o.isCorrect), [false, false, false, true]);
    assert.deepEqual([...parsed[3].options].map(o => o.isCorrect), [true, true, false]);
    assert.deepEqual([...parsed[4].options].map(o => o.isCorrect), [false, false, false, true]);
    assert.deepEqual([...parsed[5].options].map(o => o.isCorrect), [false, true, false, false]);
    assert.deepEqual([...parsed[6].options].map(o => o.isCorrect), [false, false, false, true]);
    assert.deepEqual([...parsed[7].options].map(o => o.isCorrect), [true, false, false, false]);
});

test('applyAnswerKeyToConvertedText: không đoán câu trùng số nếu thiếu (1)/(2), hỗ trợ overwrite, Đúng/Sai (gồm SSSS), dãy chữ tuần tự và áp từng phần', () => {
    const dupExam = [
        'Câu 127: Lần 1?',
        'A. x',
        'B. y',
        'Câu 127: Lần 2?',
        'A. x',
        'B. y',
    ].join('\n');
    const ambig = app.fn('applyAnswerKeyToConvertedText')(dupExam, '127.A');
    assert.equal(ambig.appliedCount, 0);
    assert.equal(ambig.remainingUnanswered.length, 2);
    assert.ok(ambig.ambiguousNums.length >= 1);

    const tfAndMc = [
        'Câu 1: Đã có đáp án?',
        '*A. Cũ',
        'B. Mới',
        'câu hỏi đúng sai: Câu 2: Đúng sai 1?',
        'A. Ý 1',
        'B. Ý 2',
        'C. Ý 3',
        'D. Ý 4',
        'câu hỏi đúng sai: Câu 3: Toàn sai?',
        'A. Ý 1',
        'B. Ý 2',
        'C. Ý 3',
        'D. Ý 4',
    ].join('\n');
    const keepOld = app.fn('applyAnswerKeyToConvertedText')(tfAndMc, '1.B\n2. ĐSĐS\n3. SSSS', { overwrite: false });
    assert.equal(keepOld.appliedCount, 2);
    assert.equal(keepOld.remainingUnanswered.length, 0);
    const { ok: okKeep, questions: parsedKeep } = app.parse(keepOld.text);
    assert.equal(okKeep, true);
    assert.equal(parsedKeep[0].options[0].isCorrect, true);
    assert.deepEqual([...parsedKeep[1].options].map(o => o.isCorrect), [true, false, true, false]);
    assert.deepEqual([...parsedKeep[2].options].map(o => o.isCorrect), [false, false, false, false]);

    const over = app.fn('applyAnswerKeyToConvertedText')(tfAndMc, '1.B', { overwrite: true });
    assert.equal(over.appliedCount, 1);
    assert.ok(over.text.includes('*B. Mới') && !over.text.includes('*A. Cũ'));

    const seqExam = 'Câu 1: Một?\nA. a\nB. b\nCâu 2: Hai?\nA. a\nB. b';
    const seqRes = app.fn('applyAnswerKeyToConvertedText')(seqExam, 'B A');
    assert.equal(seqRes.appliedCount, 2);
    assert.equal(seqRes.mode, 'sequential');
    assert.ok(seqRes.text.includes('*B. b') && seqRes.text.includes('*A. a'));

    const twoPart = 'Câu 1: P1?\nA. a\nB. b\nCâu 1: P2?\nA. a\nB. b';
    const step1 = app.fn('applyAnswerKeyToConvertedText')(twoPart, '1.A');
    assert.equal(step1.appliedCount, 1);
    assert.equal(step1.remainingUnanswered.length, 1);
    const step2 = app.fn('applyAnswerKeyToConvertedText')(step1.text, '1.B');
    assert.equal(step2.appliedCount, 1);
    assert.equal(step2.remainingUnanswered.length, 0);
    const { ok: okTwo, questions: parsedTwo } = app.parse(step2.text);
    assert.equal(okTwo, true);
    assert.equal(parsedTwo[0].options[0].isCorrect, true);
    assert.equal(parsedTwo[1].options[1].isCorrect, true);
});

test('toggleManualAnswerInConvertedText: bấm chọn nhanh MC và Đúng/Sai (gồm SSSS) cập nhật trực tiếp văn bản', () => {
    const base = [
        'Câu 1: Trắc nghiệm?',
        'A. x',
        'B. y',
        'câu hỏi đúng sai: Câu 2: Đúng sai?',
        'A. Ý a',
        'B. Ý b',
    ].join('\n');
    const mcB = app.fn('toggleManualAnswerInConvertedText')(base, 0, 'B');
    assert.ok(mcB.includes('*B. y') && !mcB.includes('*A. x'));
    const mcA = app.fn('toggleManualAnswerInConvertedText')(mcB, 0, 'A');
    assert.ok(mcA.includes('*A. x') && !mcA.includes('*B. y'));
    const mcClear = app.fn('toggleManualAnswerInConvertedText')(mcA, 0, 'A');
    assert.ok(!mcClear.includes('*A. x') && !mcClear.includes('*B. y'));

    const tf1 = app.fn('toggleManualAnswerInConvertedText')(mcA, 1, 'A', false);
    const tf2 = app.fn('toggleManualAnswerInConvertedText')(tf1, 1, 'B', false);
    assert.ok(tf2.includes('Đáp án: SS'));
    const { ok: okF, questions: parsedAllFalse } = app.parse(tf2);
    assert.equal(okF, true);
    assert.deepEqual([...parsedAllFalse[1].options].map(o => o.isCorrect), [false, false]);

    const tf3 = app.fn('toggleManualAnswerInConvertedText')(tf2, 1, 'A', true);
    assert.ok(tf3.includes('*A. Ý a') && !tf3.includes('Đáp án: SS'));
    const { ok: okM, questions: parsedMixed } = app.parse(tf3);
    assert.equal(okM, true);
    assert.deepEqual([...parsedMixed[1].options].map(o => o.isCorrect), [true, false]);
});

test('importAnswerKeyFile: nạp file .txt tự áp đáp án và nạp ảnh gọi /api/rescue mode ocr', async () => {
    app.fn('resetAnswerKeyPanel')();
    const baseConverted = 'Câu 1: Một?\nA. Sai\nB. Đúng\nCâu 2: Hai?\nA. Đúng\nB. Sai';
    app.run(`UI.convertedText.value = ${JSON.stringify(baseConverted)}; convertedContent = ${JSON.stringify(baseConverted)};`);
    app.fn('refreshAnswerKeyPanel')(true);
    assert.notEqual(app.document.getElementById('answer-key-panel').style.display, 'none');

    const txtFile = {
        name: 'dap-an.txt',
        size: 16,
        type: 'text/plain',
        async text() { return '1.B, 2.A'; },
    };
    await app.fn('importAnswerKeyFile')(txtFile);
    assert.ok(app.document.getElementById('convertedText').value.includes('*B. Đúng'));
    assert.ok(app.document.getElementById('convertedText').value.includes('*A. Đúng'));

    const calls = [];
    const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64');
    const ocrApp = loadApp({
        AbortSignal,
        fetch: async (url, init) => {
            calls.push({ url, body: JSON.parse(init.body) });
            return {
                ok: true,
                status: 200,
                async json() { return { dong: ['1.A, 2.B'], model: 'gemini-test' }; },
            };
        },
        _imageFileToBase64ForOcr: async () => pngB64,
    });
    ocrApp.run(`UI.convertedText.value = ${JSON.stringify(baseConverted)}; convertedContent = ${JSON.stringify(baseConverted)};`);
    ocrApp.run('showModal = opts => opts.onConfirm && opts.onConfirm();');
    const imgFile = { name: 'dap-an.png', size: 100, type: 'image/png' };
    await ocrApp.fn('importAnswerKeyFile')(imgFile);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/rescue');
    assert.equal(calls[0].body.mode, 'ocr');
    assert.equal(ocrApp.document.getElementById('answerKeyInput').value, '1.A, 2.B');
});

test('dạng đề Hóa Hữu Cơ: tách phương án dính chữ thường giữa dòng (C.anilin), dính sát (CH3COCH3B., KMnO4D.), bỏ tiêu đề Bài/Nội dung thực hành', () => {
    const raw = [
        'PHẦN 1: Hóa hữu cơ',
        'Câu 42. Thuốc thử phân biệt etanol và phenol:',
        'A. Quỳ tím\tB. Dung dịch brom\tC. Dung dịch KMnO4D. Cu(OH)2',
        'Câu 61. Y là',
        'A. CH3COCH3B. CH3CHO\tC. C2H5OH\tD. C2H5COCH3',
        'Câu 81. Kết tủa xuất hiện khi nhỏ dung dịch brom vào',
        'A. ancol etylic\tB. benzen\tC.anilin\tD. axit axetic',
        'Bài 2: PHƯƠNG PHÁP PHÂN TÍCH KHỐI LƯỢNG',
        'Câu 125. Thao tác nào:',
        'A. Hòa tan mẫu\tB. Lọc rửa',
        'C. Sấy\tD. Đo phổ',
        'Nội dung thực hành',
        'Câu 178. Chứng minh glucozo:',
        'A. Ý 1\tB. Ý 2\tC. Ý 3\tD. Ý 4',
    ].join('\n');
    const lines = app.fn('prepareLines')(raw);
    const labels = app.fn('reconcileLabels')(lines, app.fn('labelLinesLocally')(lines));
    const assembled = app.fn('assembleQuizText')(lines, labels);
    assert.equal(assembled.questions, 5);
    assert.equal(assembled.withoutOptions, 0);
    assert.equal(assembled.droppedBlocks.length, 0);
    assert.ok(!assembled.text.includes('Nội dung thực hành'));
    const key = '42. B\n61. A\n81. C\n125. C\n178. A';
    const applied = app.fn('applyAnswerKeyToConvertedText')(assembled.text, key);
    assert.equal(applied.appliedCount, 5);
    assert.equal(applied.remainingUnanswered.length, 0);
    assert.equal(applied.invalidLetters.length, 0);
    const { ok, questions } = app.parse(applied.text);
    assert.equal(ok, true);
    assert.equal(questions.length, 5);
    assert.equal(questions[0].options.length, 4);
    assert.equal(questions[1].options.length, 4);
    assert.equal(questions[2].options.length, 4);
    assert.equal(questions[2].options[2].isCorrect, true);
});

test('dạng đề Dược Lý 1 (McMIX [<br>] không đánh số câu, kể cả chỗ thiếu [<br>]): tự tách & đánh số khớp bảng đáp án', () => {
    const raw = [
        'BỘ GIÁO DỤC VÀ ĐÀO TẠO',
        'TRƯỜNG CAO ĐẲNG Y DƯỢC PASTEUR',
        'ĐỀ CƯƠNG ÔN THI HẾT HỌC PHẦN DƯỢC LÝ 1',
        '( Đối tượng: Cao đẳng dược chính quy)',
        'Thuốc bị chuyển hóa qua gan lần thứ 1 thường gặp khi đưa thuốc vào cơ thể theo đường nào?',
        'A. Đặt dưới lưỡi',
        'B. Uống',
        'C. Tiêm tĩnh mạch',
        'D. Tiêm bắp',
        '[<br>]',
        'Sự hấp thu thuốc theo đường đặt dưới lưỡi có đặc điểm nào sau đây?',
        'A. Tất cả đều tốt',
        'B. Tránh chuyển hóa qua gan lần 1',
        'C. Tan trong lipid',
        'D. Không hấp thu',
        'Khi phối hợp thuốc 2 hay nhiều thuốc có tác dụng khác nhau nhưng thuốc A làm tăng tác dụng thuốc',
        'B hoặc ngược lại thì gọi là:',
        'A. Hiệp đồng tiềm lực',
        'B. Đối kháng',
        'C. Hiệp đồng cộng',
        'D. Hiệp đồng tăng cường',
        '[<br>]',
    ].join('\n');
    const lines = app.fn('prepareLines')(raw);
    const labels = app.fn('reconcileLabels')(lines, app.fn('labelLinesLocally')(lines));
    const assembled = app.fn('assembleQuizText')(lines, labels);
    assert.equal(assembled.questions, 3);
    assert.ok(!assembled.text.includes('[<br>]'));
    const applied = app.fn('applyAnswerKeyToConvertedText')(assembled.text, '1. B\n2. B\n3. A');
    assert.equal(applied.appliedCount, 3);
    assert.equal(applied.remainingUnanswered.length, 0);
    const { ok, questions } = app.parse(applied.text);
    assert.equal(ok, true);
    assert.equal(questions.length, 3);
    assert.equal(questions[0].options[1].isCorrect, true);
    assert.equal(questions[1].options[1].isCorrect, true);
    assert.equal(questions[2].options[0].isCorrect, true);
});

test('dạng đề Dược Liệu: ghép bảng 3 chương (1-197, 1-172, 172-300) với câu 172 trùng ranh giới, 154. B/D, 60.., 121Alkaloid, dính Đại hồiD.', () => {
    const raw = [
        'ĐỀ CƯƠNG ÔN THI TRẮC NGHIỆM',
        'MÔN: DƯỢC LIỆU',
        '1. Dược liệu học là:',
        'A. A1',
        'B. B1',
        'C. C1',
        'D. D1',
        '154.Dạng oxy hóa của anthranoid là',
        'A. Dihydro',
        'B. Anthranoid',
        'C. Anthron',
        'D. Anthranoid 2',
        'NGÂN HÀNG CÂU HỎI TRẮC NGHIỆM',
        'MÔN: DƯỢC LIỆU 2',
        'Chương: ALKALOID',
        '1.Câu nào dưới đây không đúng về Alkaloid:',
        'A. A2',
        'B. B2',
        'C. C2',
        'D. D2',
        '60..Bộ phận dùng nào của Cau:',
        'A. Hoa',
        'B. Hạt',
        'C. Cả quả',
        'D. Vỏ quả',
        '120.Xét về hàm lượng berberin:',
        'A. Vàng đắng',
        'B. Hoàng đằng',
        'C. Hoàng bá',
        'D. Hoàng liên',
        '121Alkaloid nào có màu vàng:',
        'A. Palmatin',
        'B. Conessin',
        'C. Arecolin',
        'D. Leonurin',
        '172.Tác dụng Liên tâm dùng là gì?',
        'A. Ngủ',
        'B. Trấn kinh',
        'C. Suy nhược',
        'D. Tất cả',
        'CHƯƠNG TINH DẦU – CHẤT BÉO',
        '172.Tinh dầu là chất lỏng:',
        'A. Sôi cao\tC. Không điểm sôi nhất định',
        'B. Cao hơn nước\tD. Sai hết',
        '239.Cây có lá mọc so le tạo thành vòng giả:',
        'A. Cây Sâm\tB. Cây Long não',
        'C. Cây Đại hồiD. Cây Trúc đào',
        '252.Cây thông 3 lá gặp ở:',
        'A.Chân đèo Bảo lộc trở lên C.Huyện Bảo Lộc',
        'B.Thành phố Đà Lạt\tD.Nhiều nơi',
    ].join('\n');
    const key = [
        'Đề cương Dược liệu 1 (Câu 1 – 197)',
        '1. D | 154. B/D (Lỗi đề)',
        'Đề cương Dược liệu 2 – Chương Alkaloid (Câu 1 – 172)',
        '1. C | 60. B | 120. D | 121. A | 172. A',
        'Đề cương Dược liệu 2 – Chương Tinh dầu & Chất béo (Câu 172 – 300)',
        '172. C | 239. C | 252. D',
    ].join('\n');
    const lines = app.fn('prepareLines')(raw);
    const labels = app.fn('reconcileLabels')(lines, app.fn('labelLinesLocally')(lines));
    const assembled = app.fn('assembleQuizText')(lines, labels);
    assert.equal(assembled.questions, 10);
    const applied = app.fn('applyAnswerKeyToConvertedText')(assembled.text, key);
    assert.equal(applied.appliedCount, 10);
    assert.equal(applied.remainingUnanswered.length, 0);
    const { ok, questions } = app.parse(applied.text);
    assert.equal(ok, true);
    assert.equal(questions.length, 10);
    assert.deepEqual([...questions[1].options].map(o => o.isCorrect), [false, true, false, true]);
    assert.deepEqual([...questions[6].options].map(o => o.isCorrect), [true, false, false, false]);
    assert.equal(questions[7].options.find(o => o.isCorrect)?.optLetter, 'C');
    assert.equal(questions[8].options.length, 4);
    assert.equal(questions[9].options.length, 4);
});

test('importAnswerKeyFile: nạp file đáp án (.txt/.pdf) không xóa quizImages đã trích từ file đề', async () => {
    const a = loadApp();
    a.fn('rememberImage')({ id: '872e8c769088', mime: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    const txt = 'Câu 1: Cấu trúc sau là chất nào?\n[[hình:872e8c769088]]\nA. Aspirin\nB. Paracetamol\nC. Ibuprofen\nD. Meloxicam';
    a.document.getElementById('convertedText').value = txt;
    a.fn('refreshAnswerKeyPanel')(true);
    const txtKeyFile = {
        name: 'dap-an.txt',
        size: 16,
        type: 'text/plain',
        text: async () => '1. B',
    };
    await a.fn('importAnswerKeyFile')(txtKeyFile);
    const updated = a.document.getElementById('convertedText').value;
    const html = a.fn('renderImages')(updated);
    assert.ok(html.includes('data:image/png;base64,iVBORw0KGgo='), 'quizImages must remain intact after importing answer key');
    assert.ok(!html.includes('/img/872e8c769088'));
    assert.ok(updated.includes('*B. Paracetamol'));
});

test('pairPdfImages: hình cấu trúc đặt nổi bên phải các phương án chữ được gắn vào đề bài (trước A.), không dính vào B./C.', () => {
    const lines = [
        { text: '105.Cấu trúc sau đây là của NSAID nào?', items: [{ s: '105.Cấu trúc sau đây là của NSAID nào?', x: 72, y: 758.8, w: 198 }] },
        { text: 'A. Methyl salicylat', items: [{ s: 'A. Methyl salicylat', x: 72, y: 745.0, w: 92 }] },
        { text: 'B. Paracetamol', items: [{ s: 'B. Paracetamol', x: 72, y: 731.2, w: 73 }] },
        { text: 'C. Aspirin', items: [{ s: 'C. Aspirin', x: 72, y: 717.4, w: 50 }] },
        { text: 'D. Acetanilid', items: [{ s: 'D. Acetanilid', x: 72, y: 703.6, w: 65 }] },
    ];
    const images = [{ id: 'aabbccddeeff', x: 251.3, y: 702.5, w: 74.3, h: 46.5 }];
    const out = app.fn('pairPdfImages')(lines, images);
    const imgIdx = out.indexOf('[[hình:aabbccddeeff]]');
    const aIdx = out.indexOf('A. Methyl salicylat');
    assert.ok(imgIdx > 0 && imgIdx < aIdx, `expected image before option A, got: ${JSON.stringify(out)}`);
});

test('assembleQuizText & reconcileLabels: dòng tiêu đề bìa bị AI gắn nhầm cau_hoi không làm lệch số câu tự động (1..N)', () => {
    const lines = [
        'BỘ GIÁO DỤC VÀ ĐÀO TẠO',
        'TRƯỜNG CAO ĐẲNG Y DƯỢC PASTEUR',
        '( Đối tượng: Cao đẳng dược chính quy)',
        'Thuốc uống bị chuyển hóa qua gan lần 1?',
        'A. Đặt dưới lưỡi',
        'B. Uống',
        '[<br>]',
        'Đường tiêm tĩnh mạch có sinh khả dụng:',
        'A. 50%',
        'B. 100%',
    ];
    const aiLabels = ['cau_hoi', 'cau_hoi', 'cau_hoi', 'cau_hoi', 'phuong_an', 'phuong_an', 'bo_qua', 'cau_hoi', 'phuong_an', 'phuong_an'];
    const fixed = app.fn('reconcileLabels')(lines, aiLabels);
    const assembled = app.fn('assembleQuizText')(lines, fixed);
    assert.equal(assembled.questions, 2);
    assert.ok(assembled.text.includes('Câu 1: Thuốc uống'));
    assert.ok(assembled.text.includes('Câu 2: Đường tiêm tĩnh mạch'));
    assert.ok(!assembled.text.includes('BỘ GIÁO DỤC'));
});
