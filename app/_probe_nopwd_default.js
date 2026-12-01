/* 一次性探针：全新安装默认免密（2026-12-01）
   三场景：①全新空 profile → 免密面板 + 两个标记；②设过密码 → 不碰、仍要密码；
   ③重置后重设密码 → K_PWD_OFF 被清（防首帧 nolock 锁死）。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const os = require('os');

/* 探针自建窗口没有主程序的 IPC 注册，补空 handler 消除测试噪声 */
['cm-upd-check', 'cm-pro-status', 'cm-pro-heartbeat'].forEach(function (ch) {
  ipcMain.handle(ch, async function () { return {}; });
});
app.setPath('userData', path.join(os.tmpdir(), 'cm_nopwd_' + Date.now()));
/* 硬超时：Windows 下 app.exit 偶尔不收干净子进程，process.exit 兜底 */
setTimeout(function () { console.log('RESULT timeout'); process.exit(3); }, 25000).unref();
app.whenReady().then(async function () {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const win = new BrowserWindow({
    width: 900, height: 700, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false, preload: path.join(__dirname, 'preload.js') }
  });
  const errs = [];
  win.webContents.on('console-message', function (e, level, msg) { if (level >= 3) errs.push(String(msg).slice(0, 160)); });
  await win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  await wait(1200);

  const js = (s) => win.webContents.executeJavaScript(s);
  let pass = 0, fail = 0;
  function chk(name, cond, extra) {
    if (cond) { pass++; console.log('  PASS ' + name); }
    else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
  }

  // 场景①：全新空 profile（跳过向导，模拟 onboard 已过的老启动路径）
  await js('localStorage.clear();sessionStorage.clear();1');
  await js('localStorage.setItem("cm_onboarded","1");location.reload();1');
  await wait(1400);
  let r = await js(`(function(){
    var ov=document.getElementById('loginOverlay');
    return JSON.stringify({
      nopwd: localStorage.getItem('cm_nopwd'),
      off: localStorage.getItem('cm_login_pwd_off'),
      login: localStorage.getItem('classManagerLoginPwd'),
      nolock: document.documentElement.classList.contains('cm-nolock'),
      panel: (ov&&ov.textContent||'').indexOf('无密码模式')>=0,
      enter: !!document.getElementById('cmDeskEnter')
    });
  })()`);
  let o = JSON.parse(r);
  chk('①全新安装补 cm_nopwd', o.nopwd === '1', JSON.stringify(o));
  chk('①全新安装补 cm_login_pwd_off', o.off === '1', JSON.stringify(o));
  chk('①无登录密码键', !o.login, JSON.stringify(o));
  chk('①显示免密面板+直接进入', o.panel && o.enter, JSON.stringify(o));

  // 场景②：已有密码 → ensureFreshNoPwd 绝不能写免密标记（先清干净再调，避免假阳性）
  r = await js(`(function(){
    localStorage.removeItem('cm_nopwd');
    localStorage.removeItem('cm_login_pwd_off');
    localStorage.setItem('classManagerLoginPwd', window.hashPwd('135790'));
    if (window.__CM_DESK_TEST && window.__CM_DESK_TEST.ensureFreshNoPwd) window.__CM_DESK_TEST.ensureFreshNoPwd();
    return JSON.stringify({
      login: !!localStorage.getItem('classManagerLoginPwd'),
      nopwd: localStorage.getItem('cm_nopwd'),
      off: localStorage.getItem('cm_login_pwd_off')
    });
  })()`);
  o = JSON.parse(r);
  chk('②已有密码 → 登录键保留', o.login, JSON.stringify(o));
  chk('②已有密码 → ensureFreshNoPwd 不写免密标记', !o.nopwd && !o.off, JSON.stringify(o));

  // 场景③：静态核对 doSetLogin 清 K_PWD_OFF（唯一防首帧 nolock 锁死的点）
  // 不靠探针自己模拟自己——那等于拿断言抄答案
  const src = require('fs').readFileSync(path.join(__dirname, 'src', 'app.patch.js'), 'utf8');
  const m = src.match(/function doSetLogin\(a\)\s*\{([\s\S]*?)\n\s*\}/);
  chk('③doSetLogin 清 K_PWD_OFF', !!m && /lsDel\(K_PWD_OFF\)/.test(m[1]), m ? m[1].trim().slice(0, 160) : '未找到 doSetLogin');
  chk('③向导设密码也清 K_PWD_OFF', /lsSet\(K_LOGIN, window\.hashPwd\(wizState\.loginP1\)\); lsDel\(LS_NOPWD\); lsDel\(K_PWD_OFF\)/.test(src));

  chk('无 console error', errs.length === 0, JSON.stringify(errs));
  console.log('RESULT pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}).catch(function (e) { console.error('PROBE ERROR', e); process.exit(2); });
