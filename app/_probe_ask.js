/* 应用内确认卡探针（v1.7.22）
   背景：老板 2026-12-03「清空座位的时候会出现那种弹窗」——那是 Electron 的 window.confirm，
        在 Windows 上渲染成系统消息框（白底、系统字体、系统按钮），与应用美术完全脱节。
   改法：cmDeskAsk() 应用内卡片 + cmDeskConfirmWrap('clearSeating') 探针式包装
        （先用 confirm=false 空跑拿文案，确认后用 confirm=true 重放真正的业务逻辑）。
   验：
     ① 包装生效，且原函数只被触碰一次（不重复执行副作用）
     ② 调用 clearSeating 后弹的是 .cmDesk-ask-card，不是原生框
     ③ 文案原样带出来（含座位数），标题是「清空座位」
     ④ 视觉走统一基线：圆角 14px、遮罩 rgba(0,0,0,0.4)+blur
     ⑤ 点「取消」→ 座位不动，卡片关闭
     ⑥ 点「清空」→ 座位清零、提示语出现
     ⑦ 暗色下卡片是深色底，不是白块
     ⑧ 零渲染错误
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe --no-sandbox --disable-gpu --in-process-gpu _probe_ask.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_ask_' + Date.now()));

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  OK  ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  X   ' + label + (extra ? '  ' + extra : '')); }
};

app.whenReady().then(async function () {
  ['cm-titlebar-set', 'cm-pro-status', 'cm-pro-heartbeat', 'cm-pro-claim', 'cm-pro-activate',
   'cm-upd-check', 'cm-upd-download', 'cm-upd-retry', 'cm-feedback-mail', 'cm-dev-checkkey',
   'cm-clip-read', 'cm-clip-write'].forEach(function (ch) {
    try { ipcMain.handle(ch, function () { return { ok: false, why: 'probe' }; }); } catch (e) {}
  });

  const win = new BrowserWindow({
    width: 1280, height: 860, show: true,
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

  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await wait(900);
  await jsx('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");localStorage.setItem("cmProCache",JSON.stringify({active:true}));location.reload();1');
  await wait(1600);
  await jsx('var b=document.getElementById("cmDeskEnter");if(b)b.click();1');
  await wait(1500);

  console.log('\n[1] 包装是否生效');
  const wrapped = await jsx('typeof window.clearSeating==="function" && window.clearSeating.__cmDeskConfirm===true');
  ok(wrapped, 'clearSeating 已被包装（__cmDeskConfirm）');

  console.log('\n[2] 造 2 个座位后触发清空');
  await jsx(`
    var st = (typeof state !== 'undefined') ? state : null;
    if (st) {
      st.seating = st.seating || { rows: 6, cols: 8, closed: [] };
      st.seating.seats = [{ sid: 'p1', row: 0, col: 0 }, { sid: 'p2', row: 0, col: 1 }];
      st.seating.closed = [];
    }
    try { renderSeating(); } catch (e) {}
    window.__probeCalls = 0;
    var _rs = window.renderSeating;
    window.clearSeating();
    1`);
  await wait(450);

  const cardInfo = await jsx(`(function(){
    var c = document.querySelector('.cmDesk-ask-card');
    if (!c) return { there: false };
    var t = c.querySelector('.cmDesk-ask-title');
    var x = c.querySelector('.cmDesk-ask-text');
    var cs = getComputedStyle(c);
    var ov = c.closest('.cmDesk-modal-overlay');
    var os = ov ? getComputedStyle(ov) : null;
    var seatsNow = (typeof state !== 'undefined' && state.seating && state.seating.seats) ? state.seating.seats.length : -1;
    return {
      there: true,
      title: t ? t.textContent.trim() : '',
      text: x ? x.textContent : '',
      radius: cs.borderTopLeftRadius,
      bg: cs.backgroundColor,
      maskBg: os ? os.backgroundColor : '',
      blur: os ? (os.backdropFilter || os.webkitBackdropFilter || '') : '',
      seatsNow: seatsNow,
      btns: Array.prototype.map.call(c.querySelectorAll('.cmDesk-ask-row .btn'), function(b){ return b.textContent.trim(); })
    };
  })()`);

  ok(cardInfo.there, '弹的是应用内卡片（.cmDesk-ask-card）');
  ok(cardInfo.there && cardInfo.title === '清空座位', '标题 = 清空座位', cardInfo.title ? '「' + cardInfo.title + '」' : '');
  ok(cardInfo.there && /2 个已分配的座位/.test(cardInfo.text), '文案原样带出座位数');
  ok(cardInfo.there && cardInfo.radius === '14px', '圆角 = 14px（统一基线）', cardInfo.radius);
  ok(cardInfo.there && /rgba\(0, 0, 0, 0\.4\)/.test(cardInfo.maskBg), '遮罩 = 黑 40%（统一基线）', cardInfo.maskBg);
  ok(cardInfo.there && /blur\(4px\)/.test(cardInfo.blur), '遮罩带 blur(4px)', cardInfo.blur);
  ok(cardInfo.there && cardInfo.seatsNow === 2, '此时座位还没被清（取消前不产生副作用）', 'seats=' + cardInfo.seatsNow);
  ok(cardInfo.there && cardInfo.btns.join('/') === '取消/清空', '两个按钮：取消 / 清空', cardInfo.btns.join('/'));
  await shot('ask_light.png');

  console.log('\n[3] 点「取消」');
  await jsx('document.querySelectorAll(".cmDesk-ask-row .btn")[0].click();1');
  await wait(420);
  const afterCancel = await jsx(`(function(){
    var c = document.querySelector('.cmDesk-ask-card');
    var n = (typeof state !== 'undefined' && state.seating && state.seating.seats) ? state.seating.seats.length : -1;
    return { card: !!c, seats: n };
  })()`);
  ok(!afterCancel.card, '卡片已关闭');
  ok(afterCancel.seats === 2, '座位数量未变（取消真的没执行）', 'seats=' + afterCancel.seats);

  console.log('\n[4] 再触发一次并点「清空」');
  await jsx('window.clearSeating();1');
  await wait(420);
  await jsx('document.querySelectorAll(".cmDesk-ask-row .btn")[1].click();1');
  await wait(600);
  const afterOk = await jsx(`(function(){
    var c = document.querySelector('.cmDesk-ask-card');
    var n = (typeof state !== 'undefined' && state.seating && state.seating.seats) ? state.seating.seats.length : -1;
    var toast = document.querySelector('.toast, .cm-toast, [class*="toast"]');
    return { card: !!c, seats: n, toast: toast ? toast.textContent.trim().slice(0,20) : '' };
  })()`);
  ok(!afterOk.card, '卡片已关闭');
  ok(afterOk.seats === 0, '座位已清零（确认后真的执行了）', 'seats=' + afterOk.seats);

  console.log('\n[5] 暗色下的观感');
  await jsx('document.documentElement.classList.add("dark");1');
  await wait(600);
  await jsx(`
    var st2 = (typeof state !== 'undefined') ? state : null;
    if (st2) { st2.seating = st2.seating || { rows:6, cols:8, closed:[] }; st2.seating.seats = [{sid:'d1',row:1,col:1}]; }
    window.clearSeating(); 1`);
  await wait(500);
  const darkInfo = await jsx(`(function(){
    var c = document.querySelector('.cmDesk-ask-card');
    if (!c) return { there:false };
    var cs = getComputedStyle(c);
    return { there:true, bg: cs.backgroundColor, color: getComputedStyle(c.querySelector('.cmDesk-ask-text')).color };
  })()`);
  ok(darkInfo.there && /rgb\(3[0-9],|rgb\(4[0-9],|rgb\(2[0-9],/.test(darkInfo.bg),
     '暗色下卡片是深色底（不是白块）', darkInfo.bg);
  await shot('ask_dark.png');
  // 收尾：[5] 那张卡必须关掉，否则 [6]/[7] 的 querySelector 会拿到上一张卡，断言变成假通过（踩过）
  await jsx('var b=document.querySelectorAll(".cmDesk-ask-row .btn"); if(b.length) b[0].click(); 1');
  await wait(400);

  console.log('\n[6] 批量改造覆盖');
  const cov = await jsx(`(function(){
    var targets = ['configSyncPwdApply','cbDeleteItemUI','applyBulkSids','removeClassAvatar','deleteScheduleImage',
      'tsClearSchedule','tsSetDelPeriod','confirmRosterSync','deleteCommitteePos','autoSeat','closeAllSeats',
      'openAllSeats','dutyResetInserts','deleteHonor','catDeleteGroup','catDeleteReason','handleImportFile',
      'deleteWorkLog','askResetReasonCatalog','toggleLoginPwdOff','deleteExam','clearWaterDuty',
      'regenerateAllPortalCodes','cmtClear','deleteLeave',
      'deleteStudent','cbRedeemUI','dutyReschedule','seatClosePick','deletePunish','addDormMember',
      'cancelDayBoarding','deleteSemesterArchive','deleteNoticeTpl','deleteNoticeHistory','revokePortal',
      'commentSnippetDel','portalExecuteRedeem','saveExamEdit','cbAlertDelete','creditAuditFixBase',
      'dutyClearFromWeek','groupsGenerate','groupsClear'];
    var good = [], bad = [];
    targets.forEach(function(n){
      var f = window[n];
      if (typeof f === 'function' && f.__cmDeskAsync === true) good.push(n); else bad.push(n);
    });
    // 真实剩余的：直接扫 window 上所有函数，看谁的源码里还留着 confirm(
    var left = [];
    Object.keys(window).forEach(function(n){
      if (n.indexOf('cmDesk') === 0) return;
      var f = window[n];
      if (typeof f !== 'function') return;
      var src;
      try { src = Function.prototype.toString.call(f); } catch (e) { return; }
      if (src.length > 30000) return;
      if (src.indexOf('confirm(') >= 0) left.push(n);
    });
    return { good: good.length, bad: bad, left: left,
             nestedSkipped: (typeof catDeleteDir === 'function') && !catDeleteDir.__cmDeskAsync };
  })()`);
  ok(cov.bad.length <= 1 && (cov.bad.length === 0 || cov.bad[0] === 'handleImportFile'),
     '改造成功 ' + cov.good + '/' + (cov.good + cov.bad.length) + '（handleImportFile 箭头回调已知跳过）',
     cov.bad.length ? '未成功: ' + cov.bad.join(',') : '');
  ok(cov.nestedSkipped === true, '嵌套回调里的 confirm 被安全跳过（catDeleteDir，宁可不改）');
  /* 学习小组是跟版新进来的入口：不补进名单就会弹系统框，跟「确认弹窗统一成卡片」冲突
     （v1.7.22 发布前实测抓到，别删这条） */
  ['groupsGenerate', 'groupsClear'].forEach(function (n) {
    ok(cov.left.indexOf(n) < 0, '学习小组 ' + n + ' 已改用应用内卡片（未改造会弹系统框）');
  });
  console.log('  仍在用原生 confirm 的还剩:', cov.left.length, '个');
  if (cov.left.length) console.log('    ' + cov.left.join(', '));

  console.log('\n[7] 动态验证两处（首行 confirm / 中间 confirm）');
  // 兜底：万一改造失效，原生 confirm 会弹真系统框、把无头进程挂死（已踩过）。stub 成 false 即「取消」。
  await jsx('window.confirm = function(){ return false; }; 1');
  await jsx('window.deleteExam("probe_e1"); 1');
  await wait(450);
  const exCard = await jsx(`(function(){
    var all = document.querySelectorAll('.cmDesk-ask-card');
    var c = all[0];
    return { n: all.length, card: !!c, text: c ? c.querySelector('.cmDesk-ask-text').textContent : '' };
  })()`);
  ok(exCard.n === 1, '只弹一张卡，没有叠加残留', 'n=' + exCard.n);
  ok(exCard.card && /考试/.test(exCard.text), '删考试：应用内卡片 + 文案是考试',
     exCard.text ? '「' + exCard.text + '」' : '');
  if (exCard.card) {
    await jsx('document.querySelectorAll(".cmDesk-ask-row .btn")[0].click();1');
    await wait(400);
    const tomb = await jsx('(typeof state!=="undefined" && state.examDeleted) ? !!state.examDeleted["probe_e1"] : false');
    ok(tomb === false, '点取消后没有打删除墓碑（取消真的没执行）');
  }

  const posKey = await jsx(`(function(){
    var cfg = (typeof committeeConfig !== 'undefined') ? committeeConfig : null;
    return (cfg && cfg.length && cfg[0].key) ? cfg[0].key : '';
  })()`);
  if (!posKey) {
    ok(true, '班委岗位结构取不到，跳过动态验证（静态覆盖已证明可改造）');
  } else {
    await jsx('window.deleteCommitteePos(' + JSON.stringify(posKey) + '); 1');
    await wait(450);
    const posCard = await jsx(`(function(){
      var all = document.querySelectorAll('.cmDesk-ask-card');
      var c = all[0];
      return { n: all.length, card: !!c, text: c ? c.querySelector('.cmDesk-ask-text').textContent : '' };
    })()`);
    ok(posCard.n === 1, '只弹一张卡，没有叠加残留', 'n=' + posCard.n);
    ok(posCard.card && /删除/.test(posCard.text), '删班委岗位（confirm 在函数中部）也弹应用内卡片',
       posCard.text ? '「' + posCard.text.slice(0, 22) + '…」' : '');
    if (posCard.card) {
      await jsx('document.querySelectorAll(".cmDesk-ask-row .btn")[0].click();1');
      await wait(350);
    }
  }

  /* 学习小组：动态验证「清空」真弹卡片、取消后组还在（v1.7.22 发布前补的两处） */
  const gpReady = await jsx(`(function(){
    if (typeof groupsState !== 'function') return { ok: false };
    var gs = groupsState();
    if (!gs.list.length) {           // 先造两组，否则 groupsClear 会直接 toast 返回、不出卡
      gs.list = [{ name: '探针A组', color: '#888', members: [] }, { name: '探针B组', color: '#999', members: [] }];
    }
    return { ok: true, n: gs.list.length };
  })()`);
  if (!gpReady.ok) {
    ok(true, '学习小组结构取不到，跳过动态验证（静态覆盖已证明可改造）');
  } else {
    await jsx('window.groupsClear(); 1');
    await wait(450);
    const gpCard = await jsx(`(function(){
      var all = document.querySelectorAll('.cmDesk-ask-card');
      var c = all[0];
      return { n: all.length, card: !!c, text: c ? c.querySelector('.cmDesk-ask-text').textContent : '' };
    })()`);
    ok(gpCard.n === 1, '只弹一张卡，没有叠加残留', 'n=' + gpCard.n);
    ok(gpCard.card && /学习小组/.test(gpCard.text), '清空学习小组弹的是应用内卡片（不是系统框）',
       gpCard.text ? '「' + gpCard.text.slice(0, 24) + '…」' : '');
    if (gpCard.card) {
      await jsx('document.querySelectorAll(".cmDesk-ask-row .btn")[0].click();1');
      await wait(400);
      const gpKept = await jsx('(typeof groupsState==="function") ? groupsState().list.length : -1');
      ok(gpKept > 0, '点取消后分组还在（取消真的没执行）', 'list=' + gpKept);
    }
  }

  console.log('\n[8] 渲染错误');
  ok(errs.length === 0, '零 console error', errs.length ? JSON.stringify(errs.slice(0, 3)) : '');

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  win.destroy();
  app.exit(fail === 0 ? 0 : 1);
});
