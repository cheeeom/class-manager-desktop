/* 一次性探针：验证 v1.7.24 加的「blob 下载另存」到底成不成立
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe --no-sandbox --disable-gpu --in-process-gpu _probe_download.js

   为什么要这个探针：main.js 里那段 will-download 拦截有个前提假设 ——
   「页面用 URL.createObjectURL + a[download] 触发的下载，会走 session 的 will-download，
     并且能在事件里用 setSavePath 改落盘位置」。
   如果这个假设不成立（比如 blob: 根本不进 will-download），那段补丁就是死的，
   发版后老师点导出依旧没反应 —— 所以先用最小场景把机制本身钉一遍。

   验证点：
     ① blob: 下载确实触发 session 的 will-download
     ② item.getFilename() 拿得到 a[download] 设的中文名
     ③ setSavePath 生效：文件真的写在指定路径、字节数一致
     ④ 不设 savePath 时默认落到系统下载目录（这条只打印，不断言，避免污染）
   绝不碰真实数据（userData 与目标目录都在系统临时目录）。 */
const { app, BrowserWindow, session } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const TMP = path.join(os.tmpdir(), 'cm_probe_download_' + Date.now());
fs.mkdirSync(TMP, { recursive: true });
app.setPath('userData', TMP);
app.disableHardwareAcceleration();

const TARGET = path.join(TMP, '导出测试-张三.png');
const PAYLOAD = 'PNGDATA-' + 'x'.repeat(2048);   // 假 PNG 字节，只为比大小

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✅', name); }
  catch (e) { fail++; console.log('  ❌', name, '—', e.message); }
}
function ok(c, m) { if (!c) throw new Error(m || '断言失败'); }

let fired = null;
let savePathSet = null;

app.whenReady().then(function () {
  const win = new BrowserWindow({
    width: 1000, height: 700, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false },
  });

  session.defaultSession.on('will-download', function (ev, item, wc) {
    fired = {
      url: String(item.getURL() || '').slice(0, 48),
      name: item.getFilename(),
      mime: item.getMimeType(),
    };
    console.log('  · will-download 触发:', JSON.stringify(fired));
    savePathSet = TARGET;
    item.setSavePath(TARGET);            // 与 main.js 里那段同一个动作
    item.once('done', function (e, state) {
      console.log('  · 下载结束 state=' + state);
      report();
    });
  });

  win.loadFile(path.join(__dirname, 'dist', 'index.html'));

  win.webContents.once('did-finish-load', function () {
    /* 在页面里造一个 blob + a[download] 点击，模拟档案导出的真实动作 */
    win.webContents.executeJavaScript(`(function(){
      try {
        var blob = new Blob([${JSON.stringify(PAYLOAD)}], {type:'image/png'});
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = '导出测试-张三.png';
        document.body.appendChild(a); a.click();
        setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); }, 800);
        return 'clicked';
      } catch (e) { return 'ERR:' + e.message; }
    })()`).then(function (r) {
      if (String(r).indexOf('ERR:') === 0) { console.log('  ❌ 页面侧造 blob 失败:', r); app.exit(1); }
    });
    /* 兜底：3 秒还没 done 就走核验（有些平台 done 事件时机靠后） */
    setTimeout(function () { if (!report.done) report(); }, 4000);
  });
});

function report() {
  if (report.done) return;
  report.done = true;
  console.log('\n▌ 机制核验');
  t('① blob: 下载触发了 will-download', function () {
    ok(fired, '压根没触发 —— main.js 那段补丁是死的，得换方案（页面侧 IPC 或 webContents.downloadURL）');
    ok(fired.url.indexOf('blob:') === 0, 'URL 不是 blob: 起头 → ' + fired.url);
  });
  t('② getFilename 拿得到 a[download] 的中文名', function () {
    ok(fired && fired.name === '导出测试-张三.png', '实际拿到：' + (fired && fired.name));
  });
  t('③ setSavePath 生效且字节数对得上', function () {
    ok(fs.existsSync(TARGET), '目标文件不存在：' + TARGET);
    const n = fs.statSync(TARGET).size;
    ok(n === Buffer.byteLength(PAYLOAD), '字节数 ' + n + ' ≠ 期望 ' + Buffer.byteLength(PAYLOAD));
  });
  console.log('  · mime=' + (fired && fired.mime) + '  savePath=' + savePathSet);
  console.log('\n' + (fail ? '✗ 失败 ' + fail + ' 项' : '✓ 全通过（' + pass + ' 项）'));
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
  app.exit(fail ? 1 : 0);
}
