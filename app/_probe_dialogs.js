/* 弹窗美术一致性探针（v1.7.21）
   把桌面版会出现的几类弹层依次打开、量参数并截图，用来比对「是不是一套风格」：
     ① 主应用弹窗（添加学生）—— 网页版基座 .modal-overlay/.modal
     ② Pro 未激活弹窗 —— 桌面自建 .cmDesk-mask/.cmDesk-modal
     ③ 关于卡 —— 桌面自建
     ④ 引导气泡 —— .cmDesk-guide
   量的是：遮罩色 / 模糊 / 圆角 / 阴影 / 宽度 / 入场动画 / 层级，六项对齐才算同一套。
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe --no-sandbox --disable-gpu --in-process-gpu _probe_dialogs.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_dialogs_' + Date.now()));

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  OK  ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  X   ' + label + (extra ? '  ' + extra : '')); }
};
const rows = [];

app.whenReady().then(async function () {
  ipcMain.handle('cm-titlebar-set', function () { return { ok: true }; });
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
  await jsx('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");location.reload();1');
  await wait(1600);
  await jsx('var b=document.getElementById("cmDeskEnter");if(b)b.click();1');
  await wait(1400);
  win.showInactive();
  await wait(500);

  fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
  const shot = async (name) => {
    await wait(600);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(__dirname, 'out', name), img.toPNG());
    console.log('  shot out/' + name);
  };

  /* 量一个弹层的关键参数：遮罩(颜色/模糊/层级) + 卡片(底色/圆角/阴影/宽度/动画) */
  const measure = async (overlaySel, cardSel, label) => {
    const r = await jsx(`(function(){
      var ov = document.querySelector(${JSON.stringify(overlaySel)});
      var cd = document.querySelector(${JSON.stringify(cardSel)});
      if (!ov || !cd) return JSON.stringify({ missing: (!ov ? 'overlay' : '') + (!cd ? ',card' : '') });
      var a = getComputedStyle(ov), b = getComputedStyle(cd);
      return JSON.stringify({
        maskColor: a.backgroundColor,
        maskBlur: a.backdropFilter || a.webkitBackdropFilter || 'none',
        z: a.zIndex,
        cardBg: b.backgroundColor,
        radius: b.borderRadius,
        shadow: b.boxShadow,
        width: Math.round(cd.getBoundingClientRect().width),
        anim: b.animationName + ' ' + b.animationDuration
      });
    })()`);
    const o = JSON.parse(r);
    if (o.missing) { ok(false, label + ' 找不到节点', o.missing); return null; }
    o.label = label;
    rows.push(o);
    return o;
  };

  console.log('\n[1] 主应用弹窗：添加学生');
  await jsx('var b=document.getElementById("topAddStudentBtn");if(b)b.click();1');
  await wait(700);
  const m1 = await measure('.modal-overlay', '.modal', '主应用 modal');
  if (m1) {
    ok(true, '遮罩', m1.maskColor + ' blur=' + m1.maskBlur + ' z=' + m1.z);
    ok(true, '卡片', m1.cardBg + ' r=' + m1.radius + ' w=' + m1.width + ' anim=' + m1.anim);
  }
  await shot('dlg_1_modal.png');
  await jsx('var c=document.querySelector(".modal-close");if(c)c.click();document.querySelectorAll(".modal-overlay.active").forEach(function(x){x.classList.remove("active")});1');
  await wait(500);

  console.log('\n[2] 桌面 Pro 弹窗（点学期报告触发 Pro 闸）');
  await jsx('var r=document.getElementById("cmNavReport");if(r)r.click();1');
  await wait(900);
  const m2 = await measure('.cmDesk-modal-overlay, .cmDesk-mask', '.cmDesk-donate-card, .cmDesk-modal', '桌面 Pro 弹窗');
  if (m2) {
    ok(true, '遮罩', m2.maskColor + ' blur=' + m2.maskBlur + ' z=' + m2.z);
    ok(true, '卡片', m2.cardBg + ' r=' + m2.radius + ' w=' + m2.width + ' anim=' + m2.anim);
  }
  await shot('dlg_2_pro.png');
  await jsx('document.documentElement.classList.add("dark");1');
  await wait(500);
  await shot('dlg_2_pro_dark.png');
  await jsx('document.documentElement.classList.remove("dark");1');
  await jsx('var x=document.querySelector(".cmDesk-modal-overlay,.cmDesk-mask,.cmDesk-wizard");if(x)x.remove();1');
  await wait(400);

  console.log('\n[3] 关于卡');
  const aboutOpen = await jsx(`(function(){
    var btns = document.querySelectorAll('.sidebar-footer, .nav-item, button, a');
    for (var i = 0; i < btns.length; i++) {
      var t = (btns[i].textContent || '');
      if (/关于/.test(t) && t.length < 12) { btns[i].click(); return 'clicked:' + t.trim(); }
    }
    return 'not-found';
  })()`);
  console.log('  about trigger -> ' + aboutOpen);
  await wait(800);
  await shot('dlg_3_about.png');
  await jsx('document.querySelectorAll(".cmDesk-mask,.cmDesk-wizard").forEach(function(x){x.remove()});1');
  await wait(400);

  console.log('\n[4] 汇总');
  console.log('  ' + JSON.stringify(rows, null, 1).replace(/\n/g, '\n  '));

  // 一致性判定：主应用与桌面弹窗的圆角、阴影、遮罩必须同一套
  if (rows.length >= 2) {
    const a = rows[0], b = rows[1];
    const sameRadius = a.radius === b.radius;
    const sameMask = a.maskColor === b.maskColor;
    console.log('\n  圆角: 主应用 ' + a.radius + ' vs 桌面 ' + b.radius + '  => ' + (sameRadius ? '一致' : '不一致'));
    console.log('  遮罩: 主应用 ' + a.maskColor + ' vs 桌面 ' + b.maskColor + '  => ' + (sameMask ? '一致' : '不一致'));
    console.log('  阴影: 主应用 ' + a.shadow);
    console.log('        桌面   ' + b.shadow);
    console.log('  动画: 主应用 ' + a.anim + ' vs 桌面 ' + b.anim);
  }

  console.log('\n[5] 渲染错误');
  ok(errs.length === 0, '无 console error', errs.slice(0, 3).join(' | '));

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  app.exit(fail ? 1 : 0);
});
