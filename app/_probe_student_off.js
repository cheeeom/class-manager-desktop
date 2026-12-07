/* 学生查询端下线 + 网页版专属设置卡裁剪 · 验收探针（v1.7.23）
   背景（老板 2026-12-07 原话）：「隐藏桌面端关于学生查询端的所有按钮，以待我开发完毕后再正式上线」
        「云同步设置卡片暂时隐藏，同样等我开发完毕后再上线」。
   做法：wizard.css 打 .cm-hide / `[onclick*="ortal"]`（覆盖按需重渲染出来的按钮）
        + app.patch.js 的 stripPortalUI() 与函数级闸 guardPortalFns()。
   验：
     ① 设置页 #settingsPortal 整卡不可见，且页内再也搜不到「学生查询端」可见文本
     ② 公示页工具栏没有可见的「学生查询端」按钮
     ③ 学分银行·兑换商店 tag 里那个「📷 兑换核销」也不可见（它是切 tab 时才生成的，最容易漏）
     ④ 函数级闸：直接调 openPortalPanel()/openPortalRedeemModal() 不生成任何面板，只出一句 toast
     ⑤ 云同步 / 登录密码 / 跨电脑使用指南 三张网页版专属卡不可见，且**连续重渲染后仍不可见**
        （updateSyncStatus() 会回写 style.display ⇒ 必须靠 .cm-hide 的 !important 兜住）
     ⑥ 零渲染错误
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe \
         --no-sandbox --disable-gpu --in-process-gpu _probe_student_off.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_off_' + Date.now()));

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

  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await wait(900);
  await jsx('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");localStorage.setItem("cmProCache",JSON.stringify({active:true,tier:"early",sn:2,eh:"PROBE",lic:"PROBE"}));location.reload();1');
  await wait(1700);
  await jsx('var b=document.getElementById("cmDeskEnter");if(b)b.click();1');
  await wait(1500);

  /* 可见性判定：display/visibility/尺寸三样都看，style.display='' 但被 !important 压住的也算不可见 */
  const VIS = `function vis(n){ if(!n) return false; var cs=getComputedStyle(n); if(cs.display==='none'||cs.visibility==='hidden') return false; var r=n.getBoundingClientRect(); return r.width>0&&r.height>0; }`;

  console.log('\n[1] 设置页 · 学生查询端整卡');
  await jsx('try{navigateTo("settings");}catch(e){};1');
  await wait(700);
  const s1 = await jsx(`(function(){ ${VIS}
    var card = document.getElementById('settingsPortal');
    var visText = [];
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var n; while((n = w.nextNode())){ var t=(n.nodeValue||'').trim();
      /* 关于卡的「本版更新简要」允许提一句（交代入口为什么没了是好事），不算泄漏 */
      if(t && /学生查询端|查询码/.test(t) && vis(n.parentElement) && !n.parentElement.closest('.cmDeskAbout')) visText.push(t.slice(0,26)); }
    return { has: !!card, shown: card ? vis(card) : false, visText: visText };
  })()`);
  ok(s1.has, '设置页里 #settingsPortal 节点仍在（只藏不删，上线时揭掉一行 CSS 即可）');
  ok(!s1.shown, '整卡不可见');
  ok(s1.visText.length === 0, '整页再也搜不到可见的「学生查询端 / 查询码」字样', s1.visText.join(' | ') || '');
  /* 顺手扫其它常用页：入口藏了但文案还提「去学生查询端发布」就是死引用，同样算漏 */
  const pageLeak = [];
  for (const pg of ['students', 'bank', 'honors', 'publicity']) {
    await jsx('try{navigateTo("' + pg + '");}catch(e){};1');
    await wait(450);
    const leak = await jsx(`(function(){ ${VIS}
      var out = [];
      var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      var n; while((n = w.nextNode())){ var t=(n.nodeValue||'').trim();
        if(t && /学生查询端|查询码/.test(t) && vis(n.parentElement)) out.push(t.slice(0,26)); }
      return out;
    })()`);
    if (leak.length) pageLeak.push(pg + ': ' + leak.join(' / '));
  }
  ok(pageLeak.length === 0, '学生管理 / 学分银行 / 荣誉墙 / 公示 四页也无残留字样', pageLeak.join(' ‖ ') || '');
  /* 上面循环最后停在公示页，回设置页给截图 */
  await jsx('try{navigateTo("settings");}catch(e){};1');
  await wait(600);
  await shot('_off_1_settings.png');

  console.log('\n[2] 公示页 · 工具栏');
  await jsx('try{navigateTo("publicity");}catch(e){};1');
  await wait(700);
  const s2 = await jsx(`(function(){ ${VIS}
    var tb = document.querySelector('#page-publicity .page-toolbar');
    var out = [];
    if(tb) Array.prototype.forEach.call(tb.querySelectorAll('button'), function(b){
      out.push({ txt:(b.textContent||'').trim(), shown: vis(b) });
    });
    return out;
  })()`);
  const portalPub = s2.filter(function (b) { return /学生查询端/.test(b.txt); });
  ok(portalPub.length > 0, '「学生查询端」按钮节点还在（CSS 隐藏，不改基线结构）');
  ok(portalPub.every(function (b) { return !b.shown; }), '公示页不可见', portalPub.map(function (b) { return b.txt + '=' + b.shown; }).join(','));
  ok(s2.filter(function (b) { return b.shown; }).length >= 2, '同排其它按钮（导出公示图/学分周报）仍然可见', s2.filter(function (b) { return b.shown; }).map(function (b) { return b.txt; }).join(' / '));
  await shot('_off_2_publicity.png');

  console.log('\n[3] 学分银行 · 兑换核销（Pro 页被闸住，改验「机制」而不是「这一次」）');
  /* 学分银行在探针环境里是 Pro 模糊态（授权是签名验的，假 cache 进不去），点不到真实按钮。
     但这颗按钮的关键属性是「按需渲染 + onclick 带 portal」⇒ 直接验两条：
       ① 产物里确实还留着这颗按钮（说明基线函数没被改，只是被 CSS 压住）
       ② 动态插一个同 onclick 的节点，CSS 立刻压住 —— 等价于「以后渲染出来的那份也被压住」 */
  const distSrc = fs.readFileSync(path.join(__dirname, 'dist', 'index.html'), 'utf8');
  ok(distSrc.indexOf('onclick="openPortalRedeemModal()"') >= 0, '产物里仍有「兑换核销」按钮（只藏不删）');
  await jsx('try{navigateTo("bank");}catch(e){};1');
  await wait(700);
  const s3 = await jsx(`(function(){ ${VIS}
    var host = document.getElementById('page-bank') || document.body;
    var b = document.createElement('button');
    b.id = '__probeRedeem';
    b.className = 'btn btn-outline btn-sm';
    b.setAttribute('onclick', 'openPortalRedeemModal()');
    b.textContent = '📷 兑换核销';
    host.appendChild(b);
    var cs = getComputedStyle(b);
    var shown = vis(b);
    return { display: cs.display, shown: shown };
  })()`);
  ok(s3.display === 'none', '动态插入的同款按钮被 CSS 立刻压住（display=' + s3.display + '）');
  ok(!s3.shown, '不可见（含尺寸判定）');
  await shot('_off_3_bank_store.png');

  console.log('\n[4] 函数级闸（曲线调用也不能得逞）');
  const s4 = await jsx(`(function(){
    var opened = false;
    try { window.openPortalPanel(); } catch(e) {}
    try { window.openPortalRedeemModal(); } catch(e) {}
    try { window.portalPreviewOpen(); } catch(e) {}
    return {
      flag: window.__CM_PORTAL_LAUNCHED,
      panel: !!document.getElementById('portalPanel'),
      modals: document.querySelectorAll('.modal-overlay, #portalRedeemModal, #portalModal').length,
      toast: !!document.querySelector('.toast, .cm-toast')
    };
  })()`);
  ok(s4.flag === false, '__CM_PORTAL_LAUNCHED === false（测试/探针读这一个信号）');
  ok(!s4.panel, '调 openPortalPanel() 不生成 #portalPanel');
  ok(!s4.panel && s4.toast, '只出一句 toast（不静默失败，将来误触也知道是「开发中」）');

  console.log('\n[5] 云同步等网页版专属卡 · 连渲染两次后仍不可见');
  await jsx('try{navigateTo("settings");}catch(e){};1');
  await wait(500);
  await jsx('try{renderSettings();renderSettings();}catch(e){};1');
  await wait(400);
  const s5 = await jsx(`(function(){ ${VIS}
    var out = [], hs = document.querySelectorAll('#page-settings .settings-section h3');
    for(var i=0;i<hs.length;i++){
      var t=(hs[i].textContent||'').trim(), sec=hs[i].closest('.settings-section');
      out.push({ t:t, shown: vis(sec) });
    }
    return out;
  })()`);
  const find = (kw) => s5.filter(function (x) { return x.t.indexOf(kw) >= 0; });
  ['云同步', '登录密码', '跨电脑使用指南'].forEach(function (kw) {
    const hit = find(kw);
    ok(hit.length > 0 && hit.every(function (x) { return !x.shown; }), kw + ' 卡不可见', hit.map(function (x) { return x.t + '=' + x.shown; }).join(','));
  });
  const visibleCards = s5.filter(function (x) { return x.shown; }).map(function (x) { return x.t; });
  ok(visibleCards.length >= 6, '其余卡片（班级信息/外观/数据管理/学期存档/关于…）照常显示', visibleCards.length + ' 张');
  await shot('_off_4_settings_scrolled.png');

  console.log('\n[6] 渲染错误');
  ok(errs.length === 0, '零渲染错误', errs.join(' | ') || '');

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  setTimeout(function () { app.exit(fail ? 1 : 0); }, 400);
});
