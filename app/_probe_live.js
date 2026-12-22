/* 线上实测探针：直接加载 GitHub Pages 真实地址，验证 v3.10.2 在浏览器里真的能跑
 * 与桌面版探针的区别：这里不走 preload、不伪造 Pro —— 网页版本就没有 Pro 闸，
 * 要验的就是「从公网拿下来的那份代码」本身。
 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const URL_LIVE = process.env.PROBE_URL || 'https://cheeeom.github.io/class-manager/';
const OUT = path.join(__dirname, 'out');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

app.setPath('userData', path.join(os.tmpdir(), 'cm_live_' + Date.now()));
app.commandLine.appendSwitch('in-process-gpu');

const R = [];
function rec(ok, name, extra) {
  R.push({ ok, name, extra });
  console.log('PROBE ' + (ok ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
}

app.whenReady().then(async () => {
  const errs = [];
  const win = new BrowserWindow({
    width: 1340, height: 940, show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: false, sandbox: false, spellcheck: false }
  });
  win.showInactive();
  win.webContents.on('console-message', (e, level, msg) => {
    if (level >= 3) errs.push(String(msg).slice(0, 200));
  });

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const shot = async (name) => {
    try { win.webContents.invalidate(); } catch (e) {}
    await new Promise((r) => setTimeout(r, 700));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
    console.log('PROBE shot=' + name + ' bytes=' + img.toPNG().length);
  };

  try {
    await win.loadURL(URL_LIVE);
    await wait(1800);

    // 1) 版本号：以线上 sw.js 的 CACHE_NAME 为准（版本无关，跟版不用改本文件）
    const liveVer = await js("fetch('./sw.js?t='+Date.now()).then(function(r){return r.text();}).then(function(t){var m=t.match(/class-manager-(v[0-9.]+)/);return m?m[1]:'';})");
    let ver = await js('(function(){var a=document.querySelector(".login-version"),b=document.querySelector(".sidebar-footer");return [a?a.textContent.trim():"",b?b.textContent.trim():""].join("|");})()');
    // SW 可能还拿着上一版的 index：清掉缓存重来一次，别把「没更新」误判成「上线失败」
    if (!liveVer || String(ver).indexOf(liveVer) < 0) {
      await js('caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));})');
      win.webContents.reload();
      await new Promise((r) => win.webContents.once('did-finish-load', r));
      await wait(1800);
      ver = await js('(function(){var a=document.querySelector(".login-version"),b=document.querySelector(".sidebar-footer");return [a?a.textContent.trim():"",b?b.textContent.trim():""].join("|");})()');
    }
    rec(!!liveVer && String(ver).indexOf(liveVer) >= 0, '线上登录页/侧栏版本 = ' + liveVer, ver);

    // 2) SW 是否已接管（缓存名从 caches 里读，证明新 SW 装上了）
    const cacheName = await js('caches.keys().then(function(k){return k.join(",");})');
    rec(!!liveVer && String(cacheName).indexOf(liveVer) >= 0, 'Service Worker 缓存已换新', String(cacheName).slice(0, 120));

    // 3) 解锁进应用
    await js('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");1');
    win.webContents.reload();
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    await wait(1200);
    await js('(function(){sessionStorage.setItem("cm_session_ok","1");var o=document.getElementById("loginOverlay");if(o)o.classList.add("hidden");var a=document.querySelector(".app");if(a)a.style.display="";return 1;})()');
    await wait(400);

    // 4) 种数据 → 进评语助手
    await js('(function(){state.students=[{id:1,name:"张三",sid:"01",credit:10},{id:2,name:"李四",sid:"02",credit:20},{id:3,name:"王五",sid:"03",credit:5}];state.comments={};state.commentSnippets=null;saveData();navigateTo("comments");return 1;})()');
    await wait(800);

    // 没选中学生时只渲染名单（设计如此），必须点一个人才进工作台
    const picked = await js('(function(){var r=document.querySelector("#cmtList .cmt-row");if(!r)return "no-row";r.click();return "clicked";})()');
    rec(picked === 'clicked', '点名单里的学生能进工作台', picked);
    await wait(600);
    await js('(function(){try{commentSwitchTab("write");}catch(e){}return 1;})()');
    await wait(400);

    const rows = await js('document.querySelectorAll("#cmtList .cmt-row").length');
    rec(rows === 3, '评语助手名单渲染 3 行', 'rows=' + rows);

    const editor = await js('(function(){var t=document.getElementById("commentText");if(!t)return "no-editor";var r=t.getBoundingClientRect();return "ok:"+Math.round(r.width)+"x"+Math.round(r.height);})()');
    rec(String(editor).indexOf('ok:') === 0, '编辑框已渲染且可见', editor);

    const dot = await js('(function(){var r=document.querySelector("#cmtList .cmt-row");if(!r)return "no-row";var d=r.querySelector(".cmt-dot");if(!d)return "no-dot";var cs=getComputedStyle(d);return [d.textContent.trim(),cs.borderRadius,cs.backgroundColor].join("/");})()');
    rec(String(dot).indexOf('no-') < 0 && String(dot).split('/')[1] !== '0px', '状态点是圆形元素', dot);

    // 5) 点素材，正文必须进框且标点不能丢
    const snip = await js('(function(){var s=document.querySelector(".comment-snippet");if(!s)return "__NONE__";var t0=s.getAttribute("data-text")||"";s.click();var ta=document.getElementById("commentText");return [t0, ta?ta.value:"__NO_TA__"].join("|||");})()');
    const parts = String(snip).split('|||');
    const rawTxt = parts[0] || '', boxTxt = parts[1] || '';
    rec(rawTxt !== '__NONE__', '素材库真的渲染出了条目', String(rawTxt).slice(0, 30));
    rec(boxTxt.length > 8 && boxTxt !== '__NO_TA__', '点素材后正文进编辑框', String(boxTxt).slice(0, 40));
    rec(/[，。、；：！？]/.test(rawTxt) && /[，。、；：！？]/.test(boxTxt), '素材中文标点没被删掉（data-text 与正文都有）', String(boxTxt).slice(0, 40));
    await wait(1400);   // 等评语助手的 900ms 防抖保存落地，别跨到报告阶段
    await shot('_live_1_comments.png');

    // 6) 学期报告：寄语应同步评语助手
    await js('(function(){state.comments[1]={text:"该生学习踏实，课堂上专注听讲，作业按时完成，希望能继续保持这份认真。",semester:"2026秋",updatedAt:Date.now()};saveData();return 1;})()');
    const openOk = await js('(function(){try{var n=document.getElementById("cmNavReport");if(!n)return "NO_NAV";n.click();return "ok";}catch(e){return "ERR:"+e.message;}})()');
    rec(openOk === 'ok', '学期报告弹窗可打开', openOk);
    await wait(700);
    const cmtVal = await js('(function(){var t=document.getElementById("cmRptCmt");return t?t.value:"no-box";})()');
    rec(String(cmtVal).indexOf('学习踏实') >= 0, '报告寄语自动带出评语助手的评语', String(cmtVal).slice(0, 40));
    await shot('_live_2_report.png');

    // 7) 从报告写回，评语助手应同步
    await js('(function(){var t=document.getElementById("cmRptCmt");t.value="报告里改过的寄语，应当立刻同步回评语助手。";t.dispatchEvent(new Event("input"));return 1;})()');
    await wait(2600);
    const back = await js('(function(){var c=state.comments[1];return c?String(c.text||c.t||""):"none";})()');
    rec(String(back).indexOf('报告里改过') >= 0, '报告里改完能写回 state.comments', String(back).slice(0, 30));

    // 8) 联系作者邮箱
    const mail = await js('(function(){var a=document.querySelector("a[href^=\'mailto:\']");return a?a.getAttribute("href"):"none";})()');
    rec(String(mail).indexOf('chee777e@qq.com') >= 0, '应用内联系邮箱 = chee777e@qq.com', String(mail));

    // 9) 今日请假名单的类别彩色标签（当版主功能）
    const lvSeed = await js(`(function(){
      function d(o){ var t=new Date(); t.setDate(t.getDate()+o); return t.toISOString().slice(0,10); }
      state.students=[{id:1,name:"张三",sid:1,credit:10},{id:2,name:"李四",sid:2,credit:10},{id:3,name:"王五",sid:3,credit:10}];
      state.leaves=[
        {id:1,studentId:1,type:'sick',startDate:d(-1),endDate:d(1),duration:3,reason:'发烧',status:'pending'},
        {id:2,studentId:2,type:'personal',startDate:d(0),endDate:d(0),duration:1,reason:'',status:'pending'},
        {id:3,studentId:3,type:'official',startDate:d(0),endDate:d(1),duration:2,reason:'比赛',status:'pending'}
      ];
      state.nextLeaveId=10; saveData(); renderDashboard();
      try{ showTodayLeaveList(); }catch(e){ return 'ERR:'+e.message; }
      return 'ok';
    })()`);
    rec(lvSeed === 'ok', '首页请假卡能弹出名单', lvSeed);
    await wait(500);
    const badges = await js(`(function(){
      var bs=document.querySelectorAll('#leaveListModal .lv-badge');
      return JSON.stringify([].slice.call(bs).map(function(b){var cs=getComputedStyle(b);return {t:b.textContent.trim(),c:b.className,fg:cs.color,bg:cs.backgroundColor};}));
    })()`);
    let bl = [];
    try { bl = JSON.parse(badges || '[]'); } catch (e) { bl = []; }
    rec(bl.length === 3, '三行各有一个类别标签', 'n=' + bl.length);
    rec(bl.map(function(b){ return b.t; }).join(',') === '病假,事假,公假', '类别文字与请假类型对得上', bl.map(function(b){ return b.t; }).join(','));
    rec(new Set(bl.map(function(b){ return b.fg + '|' + b.bg; })).size === 3, '三种类型三段颜色互不相同', bl.map(function(b){ return b.fg; }).join(' / '));
    await shot('_live_3_leave_badges.png');

    // 10) 班委默认岗可删 + 恢复入口（v3.10.4）
    const cmState = await js(`(function(){
      try{ document.getElementById('leaveListModal') && document.getElementById('leaveListModal').remove(); }catch(e){}
      navigateTo('committee');
      var cs=document.querySelectorAll('#committeeGrid .committee-card:not(.committee-add)');
      var withDel=[].slice.call(cs).filter(function(c){
        return [].slice.call(c.querySelectorAll('button')).some(function(b){ return b.textContent.indexOf('删除')>=0; });
      });
      return JSON.stringify({
        n: cs.length,
        del: withDel.length,
        restoreFn: typeof committeeHiddenPositions === 'function' && typeof restoreCommitteePos === 'function',
        bar: !!document.querySelector('.cc-restore-bar')
      });
    })()`);
    let cs2 = {};
    try { cs2 = JSON.parse(cmState || '{}'); } catch (e) { cs2 = {}; }
    rec(cs2.n === 8, '线上班委页 8 张默认卡', 'n=' + cs2.n);
    rec(cs2.del === 8, '每张默认卡都有删除按钮', 'del=' + cs2.del);
    rec(cs2.restoreFn === true, '删除/恢复函数在线', String(cs2.restoreFn));
    rec(cs2.bar === false, '没删过时不显示恢复条', String(cs2.bar));
    await shot('_live_4_committee.png');
  } catch (e) {
    rec(false, '探针整体异常', e.message.slice(0, 160));
  }

  console.log('PROBE console-errors: ' + (errs.length ? errs.join(' || ') : 'none'));
  const fails = R.filter((r) => !r.ok).length;
  console.log('PROBE verdict=' + (fails ? 'FAIL(' + fails + ')' : 'PASS') + ' total=' + R.length);
  app.quit();
});
