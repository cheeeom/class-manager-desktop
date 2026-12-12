/* 文档面板探针（v1.7.23）
   背景：老板要「使用手册 / 隐私说明 / 版权声明」三份文档放进设置 → 关于本系统，点开可翻阅。
   做法：独立 HTML 随包分发到 dist/docs/，点按钮用 iframe 全屏面板打开（文档自带 CSS 与暗色适配）。
   验：
     ① 关于卡里出现三个文档按钮，文案与顺序对
     ② 点「使用手册」打开全屏面板，iframe 指向 dist/docs/manual.html
     ③ iframe 真的加载出文档内容（不是空白 iframe）——用子 frame 执行 JS 读标题与正文长度
     ④ 主题跟随应用：暗色下 src 带 ?theme=dark，且文档根节点挂上 .dark、背景真的变深
     ⑤ Esc 关闭　⑥ 点遮罩关闭　⑦ 零渲染错误
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe \
         --no-sandbox --disable-gpu --in-process-gpu _probe_docs.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_docs_' + Date.now()));

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  OK  ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  X   ' + label + (extra ? '  ' + extra : '')); }
};

const DESK_VER = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version;

app.whenReady().then(async function () {
  ['cm-titlebar-set', 'cm-pro-status', 'cm-pro-heartbeat', 'cm-pro-claim', 'cm-pro-activate',
   'cm-upd-check', 'cm-upd-download', 'cm-upd-retry', 'cm-feedback-mail', 'cm-dev-checkkey',
   'cm-clip-read', 'cm-clip-write'].forEach(function (ch) {
    try { ipcMain.handle(ch, function () { return { ok: false, why: 'probe' }; }); } catch (e) {}
  });

  const win = new BrowserWindow({
    width: 1280, height: 900, show: true,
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
  const shot = async (name) => {
    const img = await win.capturePage();
    fs.writeFileSync(path.join(__dirname, 'out', name), img.toPNG());
    console.log('  shot  out/' + name);
  };
  /* 子 frame 执行：iframe 是 file:// 独立文档，页面内 contentDocument 可能跨源，走 frame API 最准 */
  const subFrames = () => {
    try {
      const mf = win.webContents.mainFrame;
      return (mf.framesInSubtree || mf.frames || []).filter(function (f) { return f !== mf; });
    } catch (e) { return []; }
  };
  const frameJs = async (kw, code) => {
    const list = subFrames();
    const f = list.filter(function (x) { return String(x.url || '').indexOf(kw) >= 0; })[0];
    if (!f) return { __noFrame: true, urls: list.map(function (x) { return String(x.url || '').slice(-40); }) };
    return f.executeJavaScript(code);
  };

  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await wait(900);
  await jsx('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");localStorage.setItem("cmProCache",JSON.stringify({active:true}));location.reload();1');
  await wait(1700);
  await jsx('var b=document.getElementById("cmDeskEnter");if(b)b.click();1');
  await wait(1500);

  console.log('\n[1] 关于卡里的三个文档按钮');
  await jsx('try{navigateTo("settings");}catch(e){};1');
  await wait(700);
  const row = await jsx(`(function(){
    var r = document.getElementById('cmDocsRow');
    if (!r) return { there: false };
    var btns = [].slice.call(r.querySelectorAll('button'));
    return {
      there: true,
      inAbout: !!r.closest('#settingsAbout'),
      labels: btns.map(function(b){ return b.textContent.trim(); }),
      docs: btns.map(function(b){ return b.getAttribute('data-doc'); })
    };
  })()`);
  ok(row.there === true, '关于卡内有文档行 #cmDocsRow');
  ok(row.inAbout === true, '文档行确实嵌在 #settingsAbout 里（不是另开一张卡）');
  ok(row.labels && row.labels.length === 3, '三个按钮', JSON.stringify(row.labels));
  ok(row.labels && /使用手册/.test(row.labels[0] || ''), '第一个是使用手册', row.labels && row.labels[0]);
  ok(row.labels && /隐私说明/.test(row.labels[1] || ''), '第二个是隐私说明', row.labels && row.labels[1]);
  ok(row.labels && /版权声明/.test(row.labels[2] || ''), '第三个是版权声明', row.labels && row.labels[2]);
  ok(row.docs && row.docs.join(',') === 'manual.html,privacy.html,copyright.html',
     'data-doc 依次对应三份文件', row.docs && row.docs.join(','));
  /* 交付截图：滚到关于卡，把「三个按钮 + 本版更新简要」拍下来（发版后重拍，别用旧图） */
  await jsx('(function(){var a=document.getElementById("settingsAbout");if(a)a.scrollIntoView({block:"center"});return 1;})()');
  await wait(500);
  await shot('docs_03_about_light.png');

  console.log('\n[2] 点「使用手册」打开面板');
  await jsx(`(function(){
    var b = document.querySelector('#cmDocsRow button[data-doc="manual.html"]');
    if (b) b.click();
    return 1;
  })()`);
  await wait(1400);
  const ov1 = await jsx(`(function(){
    var o = document.getElementById('cmDocOverlay');
    if (!o) return { there: false };
    var fr = o.querySelector('iframe');
    var cs = getComputedStyle(o);
    return { there: true, src: fr ? fr.getAttribute('src') : '', mask: cs.backgroundColor,
             z: cs.zIndex, title: (o.querySelector('.cmDocTitle') || {}).textContent || '' };
  })()`);
  ok(ov1.there === true, '面板已打开');
  ok(/docs\/manual\.html/.test(ov1.src || ''), 'iframe 指向 docs/manual.html', ov1.src);
  ok(/[?&]theme=/.test(ov1.src || ''), 'iframe 带主题参数', ov1.src);
  ok(Number(ov1.z) >= 10000, '面板层级足够高（不被其它弹窗盖住）', ov1.z);
  ok(/使用手册/.test(ov1.title || ''), '面板标题是「使用手册」', ov1.title);

  console.log('\n[3] iframe 真加载出文档内容');
  const inner = await frameJs('manual.html', `(function(){
    return { title: document.title,
             h1: (document.querySelector('h1') || {}).textContent || '',
             len: (document.body.innerText || '').length,
             toc: document.querySelectorAll('nav a').length,
             bg: getComputedStyle(document.body).backgroundColor,
             rootCls: document.documentElement.className };
  })()`);
  if (inner.__noFrame) {
    ok(false, '找不到 iframe 子 frame', JSON.stringify(inner.urls));
  } else {
    ok(/使用手册/.test(inner.title || ''), '文档标题正确', inner.title);
    ok(inner.len > 8000, '正文有实质内容（不是空白 iframe）', inner.len + ' 字');
    ok(inner.toc >= 20, '左侧目录已渲染', inner.toc + ' 条');
    ok(/force-light|^$/.test(inner.rootCls || ''), '亮色应用下文档走亮色', 'className=' + JSON.stringify(inner.rootCls));
  }
  await shot('docs_01_manual_light.png');

  console.log('\n[4] Esc 关闭');
  await jsx('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",keyCode:27,bubbles:true}));1');
  await wait(400);
  const gone = await jsx('!document.getElementById("cmDocOverlay")');
  ok(gone === true, 'Esc 之后面板消失');
  const noFrameAfter = subFrames().length;
  ok(noFrameAfter === 0, '面板关闭后 iframe 一并销毁（没有残留文档）', String(noFrameAfter));

  console.log('\n[5] 暗色应用下打开隐私说明');
  await jsx('document.documentElement.classList.add("dark");1');
  await wait(300);
  await jsx(`(function(){
    var b = document.querySelector('#cmDocsRow button[data-doc="privacy.html"]');
    if (b) b.click();
    return 1;
  })()`);
  await wait(1400);
  const ov2 = await jsx(`(function(){
    var o = document.getElementById('cmDocOverlay');
    if (!o) return { there:false };
    var fr = o.querySelector('iframe');
    return { there:true, src: fr ? fr.getAttribute('src') : '',
             boxBg: getComputedStyle(o.querySelector('.cmDocBox')).backgroundColor };
  })()`);
  ok(ov2.there === true, '面板已打开');
  ok(/theme=dark/.test(ov2.src || ''), '暗色应用 → iframe 传 theme=dark', ov2.src);

  const dark = await frameJs('privacy.html', `(function(){
    var b = getComputedStyle(document.body).backgroundColor;
    var m = b.match(/\\d+/g) || [];
    var lum = m.length >= 3 ? (Number(m[0])*0.299 + Number(m[1])*0.587 + Number(m[2])*0.114) : 255;
    return { rootCls: document.documentElement.className, bg: b, lum: Math.round(lum),
             h1: (document.querySelector('h1') || {}).textContent || '',
             len: (document.body.innerText || '').length };
  })()`);
  if (dark.__noFrame) {
    ok(false, '暗色面板找不到子 frame', JSON.stringify(dark.urls));
  } else {
    ok(/dark/.test(dark.rootCls || ''), '文档根节点已挂 .dark', 'className=' + JSON.stringify(dark.rootCls));
    ok(dark.lum < 80, '文档背景确实是深色（不受系统亮色影响）', 'bg=' + dark.bg + ' 亮度=' + dark.lum);
    ok(/隐私保护说明/.test(dark.h1 || ''), '内容确实是隐私说明', dark.h1);
  }
  await shot('docs_02_privacy_dark.png');

  console.log('\n[6] 点遮罩关闭');
  await jsx(`(function(){
    var o = document.getElementById('cmDocOverlay');
    if (o) o.dispatchEvent(new MouseEvent('mousedown', { bubbles:true }));
    return 1;
  })()`);
  await wait(400);
  ok(await jsx('!document.getElementById("cmDocOverlay")'), '点遮罩空白处关闭');

  console.log('\n[7] 版权声明也点得开');
  await jsx('document.documentElement.classList.remove("dark");1');
  await jsx(`(function(){ var b=document.querySelector('#cmDocsRow button[data-doc="copyright.html"]'); if(b)b.click(); return 1; })()`);
  await wait(1300);
  const cp = await frameJs('copyright.html', `(function(){
    return { h1: (document.querySelector('h1') || {}).textContent || '',
             mail: (document.body.innerText.match(/[\\w.]+@qq\\.com/) || [''])[0],
             len: (document.body.innerText || '').length };
  })()`);
  if (cp.__noFrame) ok(false, '版权声明找不到子 frame', JSON.stringify(cp.urls));
  else {
    ok(/版权声明/.test(cp.h1 || ''), '内容确实是版权声明', cp.h1);
    ok(cp.mail === 'chee777e@qq.com', '邮箱已统一为 chee777e@qq.com', cp.mail);
    ok(cp.len > 1200, '正文有实质内容', cp.len + ' 字');
  }
  await jsx(`(function(){ var o=document.getElementById('cmDocOverlay'); if(o) o.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})); return 1; })()`);
  await wait(300);

  console.log('\n[8] 渲染错误');
  ok(errs.length === 0, '零 console error', errs.slice(0, 3).join(' | '));

  console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
  app.exit(fail ? 1 : 0);
});
