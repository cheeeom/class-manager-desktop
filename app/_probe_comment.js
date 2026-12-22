/* 一次性诊断探针：评语助手工作台 + 学期报告评语双向往返
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe _probe_comment.js
   绝不写真实数据（userData 指向系统临时目录）。用完可删。 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const WEB = process.env.PROBE_WEB || 'C:/Users/84669/.zcode/workspace/default/class-manager/index.html';
const OUT = path.join(__dirname, 'out');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_comment_' + Date.now()));
app.commandLine.appendSwitch('in-process-gpu');

const R = [];
function ok(name, cond, extra) { R.push((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  → ' + extra : '')); }

app.whenReady().then(function () {
  /* PROBE_DESKTOP=1：走桌面版真实链路（preload 提供 __CM_DESKTOP，补丁才会执行） */
  const IS_DESK = process.env.PROBE_DESKTOP === '1';
  const win = new BrowserWindow({
    width: 1340, height: 940, show: false,
    webPreferences: {
      contextIsolation: IS_DESK, nodeIntegration: false, sandbox: false, spellcheck: false,
      preload: IS_DESK ? path.join(__dirname, 'preload.js') : undefined
    }
  });
  const errs = [];
  win.webContents.on('console-message', function (e, level, message) {
    if (level >= 3) errs.push(String(message).slice(0, 300));
  });

  win.loadFile(WEB);

  win.webContents.once('did-finish-load', async function () {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const shot = async name => {
      const img = await win.webContents.capturePage();
      const p = path.join(OUT, '_probe_cmt_' + name + '.png');
      fs.writeFileSync(p, img.toPNG());
      console.log('[PROBE] shot=' + p);
    };
    const js = code => win.webContents.executeJavaScript(code, true);
    const J = async code => JSON.parse(await js('JSON.stringify(' + code + ')'));

    try {
      win.show();
      await wait(500);
      await js('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");1');
      if (IS_DESK) await js('localStorage.setItem("cmProCache", JSON.stringify({active:true,tier:"early",sn:1,eh:"PROBE",lic:"PROBE"}));1');
      win.webContents.reload();
      await new Promise(r => win.webContents.once('did-finish-load', r));
      await wait(900);
      await js('(function(){ sessionStorage.setItem("cm_session_ok","1"); var o=document.getElementById("loginOverlay"); if(o) o.classList.add("hidden"); var a=document.querySelector(".app"); if(a) a.style.display=""; document.querySelectorAll(".particle").forEach(function(p){p.style.display="none";}); return 1; })()');
      await wait(300);

      // 注入假学生 + 一条已写评语 + 一条「被学期报告写坏」的旧记录
      const seed = await J(`(function(){
        var names=[['张三','01'],['李四','02'],['王五','03'],['张伟','04'],['张敏','05'],['赵六','06']];
        state.students = names.map(function(x,i){ return {id:i+1,name:x[0],sid:x[1],credit:10+(i*9),tags:[]}; });
        state.nextId = 100;
        state.comments = {};
        state.comments[2] = { text: '李四这孩子踏实认真，作业从不拖欠，课堂上虽然话不多但笔记做得极细，希望下学期能更主动一些', semester: '2026秋', updatedAt: Date.now() };
        state.comments[4] = { t: '旧版学期报告写进去的寄语（字段是 t，不是 text）', at: Date.now() };
        state.commentSnippets = null;   // 强制重建素材库，顺带验证自愈
        saveData();
        return { n: state.students.length, snippets: (state.commentSnippets||[]).length };
      })()`);
      console.log('[PROBE] seed=' + JSON.stringify(seed));

      // 1) 素材自愈：那条 text 缺失的脏数据应被修好
      await js('ensureCommentSnippets()');
      const rep = await J(`(function(){
        var bad = (state.commentSnippets||[]).filter(function(s){ return !s.text; });
        var longCat = (state.commentSnippets||[]).filter(function(s){ return String(s.cat).length > 12; });
        return { total: (state.commentSnippets||[]).length, bad: bad.length, longCat: longCat.length,
                 cats: commentCats() };
      })()`);
      ok('素材库自愈（无 text 缺失项）', rep.bad === 0, 'bad=' + rep.bad);
      ok('素材库自愈（无超长分类名）', rep.longCat === 0, 'longCat=' + rep.longCat);
      ok('分类仍是 6 类', rep.cats.length === 6, JSON.stringify(rep.cats));

      // 2) 进评语助手
      await js('navigateTo("comments")');
      await wait(600);
      await shot('1_write');
      const l0 = await J(`(function(){
        return { rows: document.querySelectorAll('#cmtList .cmt-row').length,
                 hasEditor: !!document.getElementById('commentText'),
                 empty: !!document.querySelector('#cmtMain .cmt-empty'),
                 filters: document.querySelectorAll('.cmt-filter').length,
                 hasSearch: !!document.getElementById('cmtSearch') };
      })()`);
      ok('左栏列出全班', l0.rows === 6, 'rows=' + l0.rows);
      ok('未选学生时右栏是引导空态', l0.empty === true);
      ok('有搜索框 + 筛选', l0.hasSearch && l0.filters >= 3);

      // 3) 点学生（用真实 click，不用直接调函数）
      await js(`(function(){ var rows=document.querySelectorAll('#cmtList .cmt-row'); rows[0].click(); })()`);
      await wait(400);
      const s1 = await J(`(function(){
        var on = document.querySelector('#cmtList .cmt-row.on');
        var dot = on ? on.querySelector('.cmt-dot') : null;
        var cs = dot ? getComputedStyle(dot) : null;
        var ta = document.getElementById('commentText');
        return { onSid: on ? on.getAttribute('data-csid') : null,
                 onName: on ? on.querySelector('.cmt-nm').textContent : null,
                 dotBg: cs ? cs.backgroundColor : null,
                 dotColor: cs ? cs.color : null,
                 dotText: dot ? dot.textContent : null,
                 rightName: (document.querySelector('.cmt-head b')||{}).textContent || '',
                 taVal: ta ? ta.value : null,
                 cpSid: String(_cpSid) };
      })()`);
      ok('点学生后左栏高亮到该行', s1.onSid === '1', 'on=' + s1.onSid);
      ok('选中行的状态点是白底打勾', s1.dotText === '✓' && s1.dotBg !== 'rgba(0, 0, 0, 0)', s1.dotBg);
      ok('右栏切到该生', s1.rightName === '张三', s1.rightName);
      await shot('2_picked');

      // 4) 点素材候选 → 编辑框应有内容，且标点保留
      const snip = await J(`(function(){
        var it = document.querySelector('.cmt-item') || document.querySelector('.comment-snippet');
        if(!it) return { ok:false };
        var label = it.dataset.text;
        it.click();
        var ta = document.getElementById('commentText');
        return { ok:true, dataText: label, taVal: ta.value, count: document.getElementById('commentCharCount').textContent };
      })()`);
      ok('点候选素材能插进编辑框', !!(snip.ok && snip.taVal), JSON.stringify(snip.taVal));
      ok('插入文本保留中文标点', /[，。；、！？]/.test(snip.dataText || ''), snip.dataText);
      ok('字数同步更新', /字/.test(snip.count || ''), snip.count);
      await shot('3_inserted');

      // 5) 插入第二条 —— 分隔符应该是「；」
      const snip2 = await J(`(function(){
        var items = document.querySelectorAll('.cmt-item');
        if(items.length < 2) return { ok:false };
        items[1].click();
        var ta = document.getElementById('commentText');
        return { ok:true, taVal: ta.value };
      })()`);
      ok('连点两条用「；」连接', /；/.test(snip2.taVal || ''), (snip2.taVal || '').slice(-40));

      // 6) 分类筛选
      const cat = await J(`(function(){
        var chips = document.querySelectorAll('#cmtPool .cmt-filter');
        var before = document.querySelectorAll('#cmtPool .cmt-item').length;
        chips[2].click();
        var after = document.querySelectorAll('#cmtPool .cmt-item').length;
        return { before: before, after: after, label: chips[2].textContent };
      })()`);
      ok('素材分类筛选生效', cat.after > 0 && cat.after < cat.before, cat.label + ' ' + cat.before + '→' + cat.after);

      // 7) 搜索
      const sea = await J(`(function(){
        var inp = document.getElementById('cmtSearch');
        inp.value = '李';
        inp.dispatchEvent(new Event('input'));
        var rows = document.querySelectorAll('#cmtList .cmt-row').length;
        var keepFocus = document.activeElement === inp;
        return { rows: rows, keepFocus: keepFocus };
      })()`);
      ok('搜索筛出 1 人', sea.rows === 1, 'rows=' + sea.rows);

      // 8) 切人时草稿自动落库
      const draft = await J(`(function(){
        var inp = document.getElementById('cmtSearch'); inp.value=''; inp.dispatchEvent(new Event('input'));
        var ta = document.getElementById('commentText');
        ta.value = '这是自动保存测试的一段草稿文字，切换学生时它应该被收进数据里';
        var rows = document.querySelectorAll('#cmtList .cmt-row');
        rows[2].click();   // 王五
        var stored = state.comments[1];
        return { stored: stored ? stored.text : null, nowSid: String(_cpSid),
                 text: stored ? stored.text : '' };
      })()`);
      ok('切人自动存草稿', /自动保存测试/.test(draft.text || ''), draft.nowSid);
      ok('切人后右栏换人', draft.nowSid === '3', draft.nowSid);

      // 9) 学期报告：打开读评语（李四 = id 2）
      await js(`(function(){ var n=document.getElementById('cmNavReport'); if(n) n.click(); })()`);
      await wait(800);
      const rpt1 = await J(`(function(){
        var sel=document.getElementById('cmRptStu'), box=document.getElementById('cmRptCmt');
        if(!sel||!box) return { modal: false };
        sel.value='2'; sel.dispatchEvent(new Event('change'));
        return { modal:true, val:(document.getElementById('cmRptCmt')||{}).value,
                 hint:(document.getElementById('cmRptCmtHint')||{}).textContent,
                 stateText:(state.comments[2]||{}).text };
      })()`);
      ok('学期报告能读到评语助手的评语', /李四这孩子踏实认真/.test(rpt1.val || ''), (rpt1.val || '').slice(0, 20));
      ok('未满 30 字提示存在', typeof rpt1.hint === 'string' && rpt1.hint.length > 0, rpt1.hint);
      await shot('4_report');

      // 10) 反写：学期报告里改 → 评语助手能看到
      const rpt2 = await J(`(function(){
        var box=document.getElementById('cmRptStu') ? document.getElementById('cmRptCmt') : null;
        box.value = '从学期报告面板改写的寄语内容，评语助手里必须立刻看到这一句，而且字段要留 text 不是 t';
        box.dispatchEvent(new Event('input'));
        return { typed: box.value };
      })()`);
      await wait(900);   // 等防抖
      const rpt3 = await J(`(function(){
        var c = state.comments[2] || {};
        return { text: c.text||'', t: c.t||'', hasSem: 'semester' in c, hasAt: 'updatedAt' in c };
      })()`);
      ok('学期报告改写写回 state.comments', /从学期报告面板改写/.test(rpt3.text || ''), (rpt3.text || '').slice(0, 16));
      ok('写回保留 text/semester/updatedAt 结构', !!rpt3.text && rpt3.hasSem && rpt3.hasAt && !rpt3.t);

      // 11) 回评语助手看是否同步
      await js(`(function(){ var c=document.getElementById('cmRptClose'); if(c) c.click(); })()`);
      await wait(300);
      await js('navigateTo("comments")');
      await wait(400);
      const back = await J(`(function(){
        var rows = document.querySelectorAll('#cmtList .cmt-row');
        var target=null; rows.forEach(function(r){ if(r.getAttribute('data-csid')==='2') target=r; });
        if(target) target.click();
        return { val: (document.getElementById('commentText')||{}).value,
                 dotClass: target ? target.querySelector('.cmt-dot').className : '' };
      })()`);
      ok('评语助手看到学期报告写的评语', /从学期报告面板改写/.test(back.val || ''), (back.val || '').slice(0, 16));
      ok('已写学生状态点是 done', /done/.test(back.dotClass || ''), back.dotClass);
      await shot('5_back');
      await js('(function(){var ta=document.getElementById("commentText");ta.value+="。补足到三十字以上以便验证绿勾状态是否正确显示出来";cmtUpdateCount();commentSave(false);})()');
      await wait(400);
      const done = await J(`(function(){
        var r=null; document.querySelectorAll('#cmtList .cmt-row').forEach(function(x){ if(x.getAttribute('data-csid')==='2') r=x; });
        return { cls: r ? r.querySelector('.cmt-dot').className : '', doneN: (document.querySelector('.cmt-side-head b')||{}).textContent };
      })()`);
      ok('满 30 字后变绿色勾', /done/.test(done.cls || ''), done.cls);

      // 12) 筛选「未写」
      const flt = await J(`(function(){
        var fs=document.querySelectorAll('.cmt-filter');
        var todo=null; fs.forEach(function(f){ if(f.textContent==='未写') todo=f; });
        todo.click();
        return { rows: document.querySelectorAll('#cmtList .cmt-row').length, total: state.students.length };
      })()`);
      ok('「未写」筛选少于全班', flt.rows < flt.total, flt.rows + '/' + flt.total);
      await shot('6_filter');

      console.log('[PROBE] ---- 结果 ----');
      R.forEach(function (x) { console.log('[PROBE] ' + x); });
      const failN = R.filter(function (x) { return x.indexOf('FAIL') === 0; }).length;
      console.log('[PROBE] verdict=' + (failN ? 'FAIL(' + failN + ')' : 'PASS') + '  total=' + R.length);
      console.log('[PROBE] console-errors=' + (errs.length ? JSON.stringify(errs.slice(0, 6)) : 'none'));
    } catch (e) {
      console.log('[PROBE][FATAL] ' + (e && e.stack || e));
    } finally {
      await wait(400);
      app.quit();
    }
  });
});
