/* 标题栏融合探针（v1.7.21）
   背景：系统那条白底标题栏（约 32px）压在米色顶栏上，割裂。改法 = 隐藏系统标题栏 +
        顶栏自己当标题栏 + 右上角系统按钮区配色跟着主题走。
   验：
     ① 系统标题栏真的没了 —— contentBounds 与 bounds 等高（有标题栏时会少 32px 左右）
     ② 顶栏承担标题栏职责 —— 可拖动、右侧给系统按钮让位、底色换成页面底色
     ③ 交互元素全部 no-drag —— 否则刷新/导出/导入/配学号/添加学生全点不动
     ④ 配色跟随主题 —— 浅色/暗色两次同步，推给主进程的值 == 当时算出来的 --bg / --text-secondary
     ⑤ 皮肤也跟得上 —— 切 data-skin 后再同步一次
     ⑥ 零渲染错误
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe --no-sandbox --disable-gpu --in-process-gpu _probe_titlebar.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_titlebar_' + Date.now()));

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  OK  ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  X   ' + label + (extra ? '  ' + extra : '')); }
};

const seen = [];   // 主进程收到的配色请求（模拟真 main.js 的 handler，只记不画）

app.whenReady().then(async function () {
  ipcMain.handle('cm-titlebar-set', function (e, msg) { seen.push(msg); return { ok: true }; });
  ['cm-pro-status', 'cm-pro-heartbeat', 'cm-pro-claim', 'cm-pro-activate', 'cm-upd-check',
   'cm-feedback-mail', 'cm-dev-checkkey', 'cm-clip-read', 'cm-clip-write'].forEach(function (ch) {
    try { ipcMain.handle(ch, function () { return { ok: false, why: 'probe' }; }); } catch (e) {}
  });

  const win = new BrowserWindow({
    width: 1280, height: 820, show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#F6F2E9', symbolColor: '#5C574F', height: 64 },
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false,
      backgroundThrottling: false, preload: path.join(__dirname, 'preload.js')
    }
  });

  const errs = [];
  win.webContents.on('console-message', function (_e, level, msg) {
    if (level >= 3) errs.push(String(msg).slice(0, 160));
  });

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const jsx = (s) => win.webContents.executeJavaScript(s);

  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await wait(1000);
  await jsx('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");localStorage.setItem("cmProCache",JSON.stringify({active:true}));location.reload();1');
  await wait(1600);
  await jsx('var b=document.getElementById("cmDeskEnter");if(b)b.click();1');
  await wait(1400);

  console.log('\n[1] 系统标题栏是否真的隐藏');
  const b = win.getBounds(), c = win.getContentBounds();
  ok(Math.abs(b.height - c.height) <= 1, 'contentBounds 与 bounds 等高（无系统标题栏）',
    'bounds=' + b.height + ' content=' + c.height);
  ok(Math.abs(b.width - c.width) <= 1, '宽度也吻合（无边框残留）',
    'bounds=' + b.width + ' content=' + c.width);

  console.log('\n[2] 顶栏承担标题栏职责');
  const tb = await jsx(`(function(){
    var t = document.querySelector('.topbar');
    if (!t) return 'NO_TOPBAR';
    var cs = getComputedStyle(t);
    var root = getComputedStyle(document.documentElement);
    function rgb2hex(v){
      var m = String(v).match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
      if (!m) return String(v);
      return '#' + [1,2,3].map(function(i){ return ('0' + Number(m[i]).toString(16)).slice(-2); }).join('').toUpperCase();
    }
    return JSON.stringify({
      bgHex: rgb2hex(cs.backgroundColor),
      varBg: String(root.getPropertyValue('--bg')).trim().toUpperCase(),
      padRight: parseFloat(cs.paddingRight),
      height: Math.round(t.getBoundingClientRect().height),
      region: cs.webkitAppRegion || cs.getPropertyValue('-webkit-app-region') || ''
    });
  })()`);
  if (tb === 'NO_TOPBAR') {
    ok(false, '顶栏存在');
  } else {
    const t = JSON.parse(tb);
    ok(t.bgHex === t.varBg, '顶栏底色 == 页面底色 --bg（不再是半透明白）', t.bgHex + ' vs ' + t.varBg);
    ok(t.padRight >= 140, '右侧给系统按钮让位 >= 140px', 'padding-right=' + t.padRight);
    ok(t.height === 64, '顶栏高 64px（与 titleBarOverlay 同高，按钮垂直居中）', 'h=' + t.height);
    ok(t.region === 'drag', '整条顶栏可拖动窗口', 'app-region=' + t.region);
  }

  console.log('\n[3] 交互元素必须 no-drag');
  const nr = await jsx(`(function(){
    var right = document.querySelector('.topbar-right');
    var btns = document.querySelectorAll('.topbar-right button');
    function reg(el){ if(!el) return 'nil'; var cs=getComputedStyle(el); return cs.webkitAppRegion || cs.getPropertyValue('-webkit-app-region') || ''; }
    var bad = [];
    for (var i = 0; i < btns.length; i++) { if (reg(btns[i]) === 'drag') bad.push(i); }
    return JSON.stringify({ right: reg(right), n: btns.length, badDrag: bad });
  })()`);
  const r = JSON.parse(nr);
  ok(r.n >= 4, '顶栏右侧按钮数量正常', 'count=' + r.n);
  ok(r.right === 'no-drag', '顶栏右侧容器 no-drag', 'app-region=' + r.right);
  ok(r.badDrag.length === 0, '没有任何按钮被误设成 drag', JSON.stringify(r.badDrag));

  console.log('\n[4] 配色跟随主题');
  const sync1 = await jsx(`(function(){
    window.__CM_DESK_TEST.cmTitlebarSync();
    var root = getComputedStyle(document.documentElement);
    return JSON.stringify({ bg: String(root.getPropertyValue('--bg')).trim(), fg: String(root.getPropertyValue('--text-secondary')).trim() });
  })()`);
  await wait(200);
  const s1 = JSON.parse(sync1);
  const last1 = seen[seen.length - 1] || {};
  ok(String(last1.color || '').toUpperCase() === s1.bg.toUpperCase(), '浅色：推给主进程的底色 == --bg', last1.color + ' vs ' + s1.bg);
  ok(String(last1.symbol || '').toUpperCase() === s1.fg.toUpperCase(), '浅色：按钮前景 == --text-secondary', last1.symbol + ' vs ' + s1.fg);

  const sync2 = await jsx(`(function(){
    document.documentElement.classList.add('dark');
    window.__CM_DESK_TEST.cmTitlebarSync();
    var root = getComputedStyle(document.documentElement);
    return JSON.stringify({ bg: String(root.getPropertyValue('--bg')).trim(), fg: String(root.getPropertyValue('--text-secondary')).trim() });
  })()`);
  await wait(200);
  const s2 = JSON.parse(sync2);
  const last2 = seen[seen.length - 1] || {};
  ok(String(last2.color || '').toUpperCase() === s2.bg.toUpperCase(), '暗色：底色跟着 --bg 变', last2.color + ' vs ' + s2.bg);
  ok(last2.color !== last1.color, '暗色与浅色不是同一个值（真的跟了主题）', last1.color + ' -> ' + last2.color);

  console.log('\n[5] 皮肤也跟得上');
  const sync3 = await jsx(`(function(){
    document.documentElement.setAttribute('data-skin','qinghua');
    window.__CM_DESK_TEST.cmTitlebarSync();
    var root = getComputedStyle(document.documentElement);
    return JSON.stringify({ bg: String(root.getPropertyValue('--bg')).trim() });
  })()`);
  await wait(200);
  const s3 = JSON.parse(sync3);
  const last3 = seen[seen.length - 1] || {};
  ok(String(last3.color || '').toUpperCase() === s3.bg.toUpperCase(), '切皮肤后底色同步', last3.color + ' vs ' + s3.bg);
  await jsx('document.documentElement.classList.remove("dark");document.documentElement.removeAttribute("data-skin");window.__CM_DESK_TEST.cmTitlebarSync();1');
  await wait(300);

  console.log('\n[6] 样式源文件确实带了这几条规则');
  const css = fs.readFileSync(path.join(__dirname, 'dist', 'wizard.css'), 'utf8');
  ok(/\.topbar\{[^}]*app-region:drag/.test(css), 'wizard.css 有 .topbar drag');
  ok(/\.topbar\{[^}]*padding-right:150px/.test(css), 'wizard.css 有右侧让位 150px');
  ok(/\.topbar-right[\s\S]{0,200}app-region:no-drag/.test(css), 'wizard.css 有 topbar-right no-drag');
  const patch = fs.readFileSync(path.join(__dirname, 'dist', 'app.patch.js'), 'utf8');
  ok(patch.indexOf('cmTitlebarSync') > 0 && patch.indexOf('cmTitlebarInit()') > 0, 'dist/app.patch.js 带上标题栏同步逻辑');

  console.log('\n[7] 截图');
  win.showInactive();
  await wait(900);
  const shot1 = await win.webContents.capturePage();
  fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'out', 'titlebar_light.png'), shot1.toPNG());
  console.log('  out/titlebar_light.png ' + shot1.getSize().width + 'x' + shot1.getSize().height);
  await jsx('document.documentElement.classList.add("dark");window.__CM_DESK_TEST.cmTitlebarSync();1');
  await wait(700);
  const shot2 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(__dirname, 'out', 'titlebar_dark.png'), shot2.toPNG());
  console.log('  out/titlebar_dark.png ' + shot2.getSize().width + 'x' + shot2.getSize().height);

  console.log('\n[8] 零渲染错误');
  ok(errs.length === 0, '无 console error', errs.slice(0, 3).join(' | '));

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  app.exit(fail ? 1 : 0);
});
