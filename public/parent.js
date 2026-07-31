// ===================== 家长管理端逻辑 =====================
var ROLE = sessionStorage.getItem('role');
var PWD = sessionStorage.getItem('pwd');
if (ROLE !== 'parent') { location.href = 'index.html'; }

var STATE = null, LAST_V = 0;
var ACTIVE_CID = null;            // 当前正在管理的孩子
var TRACK = 12;

function dstr(d){ d = d || new Date(); var z = n => ('' + n).padStart(2,'0'); return d.getFullYear()+'-'+z(d.getMonth()+1)+'-'+z(d.getDate()); }

function toast(msg){
  var t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._t); t._t = setTimeout(function(){ t.classList.remove('show'); }, 1600);
}
function daysBetween(a,b){ var x=new Date(a),y=new Date(b); return Math.round((y-x)/86400000)+1; }

// 操作请求（服务端校验家长密码；默认带上当前选中的孩子）
function op(o, payload){
  payload = payload || {};
  if (payload.childId === undefined) payload.childId = ACTIVE_CID;
  return fetch('/api/op',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({role:'parent',pw:PWD,op:o,payload:payload})}).then(r=>r.json());
}

// ===================== 轮询同步 =====================
function poll(force){
  var url = '/api/state?role=parent' + (ACTIVE_CID ? ('&child=' + encodeURIComponent(ACTIVE_CID)) : '');
  fetch(url).then(r=>r.json()).then(d=>{
    if (d.v !== LAST_V || !STATE || force){ LAST_V = d.v; STATE = d.state; if (!ACTIVE_CID) ACTIVE_CID = STATE.activeChildId; render(); }
  }).catch(function(){});
}
setInterval(function(){ poll(); }, 1000); poll();

// ===================== 孩子切换 =====================
function setActiveChild(id){
  if (id === ACTIVE_CID) return;
  ACTIVE_CID = id;
  poll(true);
}

function renderChildBar(){
  if (!STATE || !STATE.childrenMeta) return;
  var html = '';
  STATE.childrenMeta.forEach(function(m){
    var on = (m.id === ACTIVE_CID) ? ' on' : '';
    var badge = m.todayTotal ? (m.todayDone + '/' + m.todayTotal) : '0/0';
    html += '<button class="cb-tab' + on + '" onclick="setActiveChild(\'' + m.id + '\')">' +
      '<span class="cb-name">' + m.name + '</span>' +
      '<span class="cb-badge">' + badge + '</span></button>';
  });
  html += '<button class="cb-add" onclick="openAddChild()">＋ 添加孩子</button>';
  html += '<button class="cb-mgr" onclick="openManageChild()">⚙️ 管理</button>';
  document.getElementById('childBar').innerHTML = html;
  // 标题显示当前孩子
  var title = document.querySelector('.topbar .title');
  if (title) title.textContent = '👨‍👩‍👦 家长管理端 · ' + (STATE.childName || '');
}

// ===================== 渲染 =====================
function statusBadge(s){
  var map = {pending:['待完成','b-pending'],submitted:['已提交','b-submitted'],approved:['审核通过','b-approved'],
    done:['已完成','b-done'],rejected:['审核驳回','b-rejected'],failed:['未完成','b-failed']};
  var m = map[s] || ['未知','b-pending'];
  return '<span class="badge '+m[1]+'">'+m[0]+'</span>';
}

function render(){
  if(!STATE) return;
  renderChildBar();
  renderStat();
  renderPlan();
  renderTemplates();
  renderTasks();
  renderTrack();
  renderWrong();
  renderReward();
  renderHousework();
  renderSettings();
}

function renderStat(){
  var total = (STATE.tasks[dstr()]||[]).length;
  var done = (STATE.tasks[dstr()]||[]).filter(function(t){return t.status==='done'||t.status==='approved';}).length;
  document.getElementById('statRow').innerHTML =
    statCard(STATE.sun,'☀️ 阳光总数') +
    statCard(STATE.coins,'🪙 金币总额') +
    statCard(done+'/'+total,'✅ 当日完成') +
    statCard(STATE.streak,'📅 连续签到') +
    statCard(STATE.redFlowers||0,'🌸 小红花');
}
function statCard(v,l){ return '<div class="stat-card"><div class="v">'+v+'</div><div class="l">'+l+'</div></div>'; }

function renderPlan(){
  var c = STATE.config;
  var n = daysBetween(c.cycleStart, c.cycleEnd);
  document.getElementById('planFixed').innerHTML =
    '三升四暑假打卡 ｜ 周期 '+c.cycleStart+'-'+c.cycleEnd+'（共'+n+'天）｜ '+c.grade;
  document.getElementById('todayDate').textContent = dstr() + ' · ' + (STATE.childName||'');
}

function renderTemplates(){
  var html = '';
  STATE.templates.forEach(function(t){
    html += '<div class="tpl"><span class="nm">'+t.name+'</span>'+
      '<input type="checkbox" '+(t.enabled?'checked':'')+' onchange="toggleTpl(\''+t.key+'\',this.checked)">'+
      '<select onchange="auditTpl(\''+t.key+'\',this.value)">'+
        '<option value="auto"'+(t.audit==='auto'?' selected':'')+'>自动通过</option>'+
        '<option value="manual"'+(t.audit==='manual'?' selected':'')+'>人工审核</option>'+
      '</select></div>';
  });
  document.getElementById('tplList').innerHTML = html;
}
function toggleTpl(key,on){ var en={},au={};
  STATE.templates.forEach(function(t){ en[t.key]=t.enabled; au[t.key]=t.audit; }); en[key]=on;
  op('setTemplates',{enabled:en,audit:au}).then(function(r){ if(!r.ok)toast(r.error); else poll(); }); }
function auditTpl(key,v){ var en={},au={};
  STATE.templates.forEach(function(t){ en[t.key]=t.enabled; au[t.key]=t.audit; }); au[key]=v;
  op('setTemplates',{enabled:en,audit:au}).then(function(r){ if(!r.ok)toast(r.error); }); }

function renderTasks(){
  var ts = STATE.tasks[dstr()] || [];
  var html = '';
  if(ts.length===0) html = '<div class="cnote">今日暂无任务，请在上方生成。</div>';
  ts.forEach(function(t){
    var act = '';
    var chTxt = '';
    if(t.startedAt && !(t.status==='done'||t.status==='approved')){
      var lim = (t.timeLimit || STATE.config.taskTimeLimit || 15) * 60000;
      var rem = lim - (Date.now() - t.startedAt);
      chTxt = rem <= 0 ? ' · 🐶超时未完' : ' · ⏳进行中';
    }
    if(t.status==='submitted'){
      act = '<button class="mini-btn" onclick="preview(\''+t.id+'\')">👁 预览</button>'+
            '<button class="mini-btn" style="background:var(--grass);color:#fff" onclick="audit(\''+t.id+'\',\'approve\')">通过</button>'+
            '<button class="mini-btn" style="background:var(--danger);color:#fff" onclick="audit(\''+t.id+'\',\'reject\')">驳回</button>';
    } else if(t.status==='pending'){
      act = '<button class="mini-btn" style="background:var(--warn);color:#fff" onclick="markIncomplete(\''+t.id+'\')">标记未完成</button>';
    }
    html += '<div class="task '+(t.status==='done'||t.status==='approved'?'done':'')+'">'+
      '<div class="nm">'+t.name+'<div class="meta">+'+t.reward+'☀️ · '+statusBadge(t.status)+chTxt+'</div></div>'+
      '<div style="display:flex;gap:6px;align-items:center">'+act+'</div></div>';
  });
  document.getElementById('taskList').innerHTML = html;
}
function audit(id,dec){ op('auditTask',{id:id,decision:dec}).then(function(r){ toast(r.ok?(dec==='approve'?'已通过':'已驳回'):r.error); poll(); }); }
function markIncomplete(id){ op('markIncomplete',{id:id}).then(function(r){ toast(r.ok?'已标记未完成，僵尸前移':'操作失败'); poll(); }); }
function batchApprove(){ op('batchApprove',{}).then(function(r){ toast(r.ok?('已通过 '+r.count+' 项'):r.error); poll(); }); }
function genDaily(){ op('generateDaily',{}).then(function(r){ toast(r.msg||'已生成'); poll(); }); }
function preview(id){
  var t = (STATE.tasks[dstr()]||[]).find(function(x){return x.id===id;}); if(!t)return;
  var body = t.evidence ? (t.evidence.indexOf('data:image')>=0 ? '<img src="'+t.evidence+'" style="max-width:100%">' :
    '<audio controls src="'+t.evidence+'"></audio>') : '无提交内容';
  openModal('提交预览', body);
}

function renderTrack(){
  var z = STATE.zombiePos; if(z<0)z=0; if(z>TRACK-1)z=TRACK-1;
  var cells = '';
  for(var i=0;i<TRACK;i++){
    if(i===0) cells += '<div class="cell home">🏠</div>';
    else if(i===z) cells += '<div class="cell zombie">🧟</div>';
    else cells += '<div class="cell"></div>';
  }
  document.getElementById('track').innerHTML = cells;
  var dist = z;
  var st = dist>=5 ? '🛡️ 安全' : (dist>=3 ? '⚠️ 注意' : '🚨 危险！');
  document.getElementById('trackInfo').innerHTML =
    '🌻 向日葵 ×'+STATE.sunflowers+' ｜ 僵尸距离家门 <b>'+dist+'</b> 格 ｜ 状态：<b>'+st+'</b>'+(STATE.fenceLevel>0?(' ｜ 栅栏Lv'+STATE.fenceLevel):'');
}
function repel(){ var n = prompt('击退几格？（每格5☀️）','1'); if(n===null)return; n=+n||1;
  op('repelZombie',{cells:n}).then(function(r){ toast(r.ok?'已击退':'❌ '+r.error); poll(); }); }
function plant(){ op('plantSunflower',{}).then(function(r){ toast(r.ok?'🌻+1':'❌ '+r.error); poll(); }); }
function fence(){ op('reinforceFence',{}).then(function(r){ toast(r.ok?'🚧 栅栏+1':'❌ '+r.error); poll(); }); }

function renderWrong(){
  var list = STATE.wrongAnswers || [];
  var html = '';
  if(list.length===0) html = '<div class="cnote">暂无错题。</div>';
  list.forEach(function(w){
    html += '<div class="task"><div class="nm">['+w.subject+'] '+w.question+
      (w.resolved?' <span class="badge b-approved">已转化</span>':'')+
      '<div class="meta">'+(w.answer?'答案：'+w.answer:'')+'</div></div>'+
      (w.resolved?'':'<button class="mini-btn" style="background:var(--grass);color:#fff" onclick="wrongToTask(\''+w.id+'\')">→次日作业</button>')+'</div>';
  });
  document.getElementById('wrongList').innerHTML = html;
}
function wrongToTask(id){ op('wrongToTask',{id:id}).then(function(r){ toast(r.ok?'已加入次日作业':'操作失败'); poll(); }); }
function openAddWrong(){
  openModal('收录错题',
    '<label>学科</label><select id="wSub"><option>语文</option><option>数学</option><option>英语</option></select>'+
    '<label>题目</label><textarea id="wQ" placeholder="题目内容"></textarea>'+
    '<label>答案（可选）</label><input id="wA" placeholder="正确答案">'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">取消</button>'+
    '<button class="act-btn" onclick="doAddWrong()">保存</button></div>');
}
function doAddWrong(){
  var q = document.getElementById('wQ').value.trim(); if(!q){ toast('请填题目'); return; }
  op('addWrongAnswer',{subject:document.getElementById('wSub').value,question:q,answer:document.getElementById('wA').value.trim()})
    .then(function(r){ toast(r.ok?'已收录':'失败'); closeModal(); poll(); });
}

function renderReward(){
  var html = '';
  (STATE.rewards||[]).forEach(function(r){
    html += '<div class="task"><div class="nm">'+r.name+'<div class="meta">'+r.cost+'🪙</div></div>'+
      '<button class="mini-btn" style="background:var(--grass);color:#fff" onclick="redeem(\''+r.id+'\')">兑换</button></div>';
  });
  document.getElementById('rewardList').innerHTML = html;
}
function renderHousework(){
  document.getElementById('hwTotal').textContent = STATE.redFlowers || 0;
  var list = STATE.housework || [];
  var html = '';
  if(list.length===0) html = '<div class="cnote">还没有家务记录，记一笔鼓励TA吧~</div>';
  list.slice().reverse().slice(0,20).forEach(function(h){
    html += '<div class="task"><div class="nm">'+h.name+
      (h.note?'<div class="meta">'+h.note+'</div>':'')+
      '<div class="meta">'+h.date+' · 🌸'+h.flower+'</div></div></div>';
  });
  document.getElementById('hwList').innerHTML = html;
}
function openAddHousework(){
  openModal('记一笔家务',
    '<label>家务内容</label><input id="hwN" placeholder="如：洗碗、扫地、整理书包">'+
    '<label>奖励小红花（1–5朵）</label><select id="hwF">'+
      '<option value="1">1 🌸</option><option value="2">2 🌸</option><option value="3" selected>3 🌸</option>'+
      '<option value="4">4 🌸</option><option value="5">5 🌸</option></select>'+
    '<label>备注（可选）</label><input id="hwNote" placeholder="如：主动帮忙">'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">取消</button>'+
    '<button class="act-btn" onclick="doAddHousework()">发放小红花</button></div>');
}
function doAddHousework(){
  var n = document.getElementById('hwN').value.trim(); if(!n){ toast('请填家务内容'); return; }
  op('addHousework',{name:n,flower:+document.getElementById('hwF').value||1,note:document.getElementById('hwNote').value.trim()})
    .then(function(r){ toast(r.ok?'🌸 已发放':'失败'); closeModal(); poll(); });
}
function redeem(id){ op('redeemReward',{id:id}).then(function(r){ toast(r.ok?'兑换成功':'❌ '+r.error); poll(); }); }
function grantCoin(){ var n = prompt('发放金币数量','10'); if(n===null)return; n=+n||0;
  op('grantCoin',{amount:n}).then(function(r){ toast(r.ok?'已发放':'失败'); poll(); }); }
function openAddReward(){
  openModal('添加福利',
    '<label>福利名称</label><input id="rN" placeholder="如：看动画片1集">'+
    '<label>所需金币</label><input id="rC" type="number" value="15">'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">取消</button>'+
    '<button class="act-btn" onclick="doAddReward()">添加</button></div>');
}
function doAddReward(){
  var n = document.getElementById('rN').value.trim(); if(!n){ toast('请填名称'); return; }
  op('addReward',{name:n,cost:+document.getElementById('rC').value||10}).then(function(r){ toast(r.ok?'已添加':'失败'); closeModal(); poll(); });
}

function renderSettings(){
  var c = STATE.config;
  document.getElementById('cycleTxt').textContent = c.cycleStart+' 至 '+c.cycleEnd+'（'+daysBetween(c.cycleStart,c.cycleEnd)+'天）';
  document.getElementById('penaltyTxt').textContent = c.penaltyRule;
  document.getElementById('tlTxt').textContent = (c.taskTimeLimit||15);
  var h = (STATE.history||[]).slice().reverse().slice(0,30).map(function(x){
    return '<div class="cnote">'+x.date+' · '+x.action+'：'+x.detail+'</div>';
  }).join('');
  document.getElementById('historyList').innerHTML = h || '<div class="cnote">暂无记录</div>';
}
function openCycle(){
  openModal('修改打卡周期',
    '<label>开始日期</label><input id="cS" value="'+STATE.config.cycleStart+'">'+
    '<label>结束日期</label><input id="cE" value="'+STATE.config.cycleEnd+'">'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">取消</button>'+
    '<button class="act-btn" onclick="doCycle()">保存</button></div>');
}
function doCycle(){ op('setCycle',{start:document.getElementById('cS').value,end:document.getElementById('cE').value})
  .then(function(r){ toast('已保存'); closeModal(); poll(); }); }
function openPwd(){
  openModal('设置访问密码',
    '<label>家长管理员密码</label><input id="pP" value="'+STATE.config.parentPassword+'">'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">取消</button>'+
    '<button class="act-btn" onclick="doPwd()">保存</button></div>');
}
function doPwd(){ op('setParentPassword',{parent:document.getElementById('pP').value})
  .then(function(r){ toast('已保存（重新登录生效）'); PWD=document.getElementById('pP').value; sessionStorage.setItem('pwd',PWD); closeModal(); poll(); }); }
function openPenalty(){
  openModal('惩罚规则',
    '<label>规则说明</label><textarea id="pen">'+STATE.config.penaltyRule+'</textarea>'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">取消</button>'+
    '<button class="act-btn" onclick="doPenalty()">保存</button></div>');
}
function doPenalty(){ op('setPenaltyRule',{text:document.getElementById('pen').value}).then(function(r){ toast('已保存'); closeModal(); poll(); }); }
function openTimeLimit(){
  openModal('每项作业倒计时（分钟）',
    '<label>孩子点「开始完成」后，僵尸逼近狗狗的时长</label>'+
    '<input id="tlI" type="number" min="1" max="180" value="'+(STATE.config.taskTimeLimit||15)+'">'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">取消</button>'+
    '<button class="act-btn" onclick="doTimeLimit()">保存</button></div>');
}
function doTimeLimit(){ op('setTaskTimeLimit',{min:document.getElementById('tlI').value}).then(function(r){ toast(r.ok?'已保存':'❌ '+r.error); closeModal(); poll(); }); }
function openCustom(){
  openModal('添加临时自定义任务',
    '<label>任务名称</label><input id="ctN" placeholder="如：练字一页">'+
    '<label>学科/类型</label><select id="ctS"><option>语文</option><option>数学</option><option>英语</option><option>运动</option><option>家务</option><option>阅读</option><option>自定义</option></select>'+
    '<label>奖励阳光</label><input id="ctR" type="number" value="6">'+
    '<label>审核方式</label><select id="ctA"><option value="auto">自动通过</option><option value="manual" selected>人工审核</option></select>'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">取消</button>'+
    '<button class="act-btn" onclick="doCustom()">添加</button></div>');
}
function doCustom(){
  var n = document.getElementById('ctN').value.trim(); if(!n){ toast('请填名称'); return; }
  op('addCustomTask',{name:n,subject:document.getElementById('ctS').value,reward:+document.getElementById('ctR').value||6,audit:document.getElementById('ctA').value})
    .then(function(r){ toast(r.ok?'已添加':'失败'); closeModal(); poll(); });
}
function exportData(){
  op('exportData',{}).then(function(r){
    if(!r.ok){ toast('导出失败'); return; }
    var blob = new Blob([r.export],{type:'application/json'});
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = '打卡记录_'+(STATE.childName||'')+'_'+dstr()+'.json'; a.click();
    toast('已导出');
  });
}

// ===================== 孩子管理（添加 / 改名 / 改密码 / 删除） =====================
function openAddChild(){
  openModal('添加孩子',
    '<label>孩子名字</label><input id="acN" placeholder="如：二宝">'+
    '<label>专属密码（留空则随机生成）</label><input id="acP" placeholder="默认随机6位">'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">取消</button>'+
    '<button class="act-btn" onclick="doAddChild()">添加</button></div>');
}
function doAddChild(){
  var n = document.getElementById('acN').value.trim(); if(!n){ toast('请填名字'); return; }
  var p = document.getElementById('acP').value.trim();
  op('addChild',{name:n,password:p}).then(function(r){
    if(!r.ok){ toast(r.error); return; }
    closeModal();
    ACTIVE_CID = r.id;
    toast('已添加「'+n+'」'+(p?'':'，密码：'+r.password));
    poll(true);
  });
}
function openManageChild(){
  if(!STATE || !STATE.childrenMeta){ return; }
  var only = STATE.childrenMeta.length <= 1;
  var rows = STATE.childrenMeta.map(function(m){
    return '<div class="mng-row"><div class="mng-name">'+m.name+' <span class="cnote">('+m.todayDone+'/'+m.todayTotal+'完成)</span></div>'+
      '<div class="mng-btns">'+
      '<button class="mini-btn" onclick="doRenameChild(\''+m.id+'\',\''+m.name+'\')">改名</button>'+
      '<button class="mini-btn" onclick="doSetPwd(\''+m.id+'\',\''+m.name+'\')">改密码</button>'+
      (only?'':'<button class="mini-btn" style="background:var(--danger);color:#fff" onclick="doRemoveChild(\''+m.id+'\',\''+m.name+'\')">删除</button>')+
      '</div></div>';
  }).join('');
  openModal('管理孩子', rows +
    '<div class="cnote" style="margin-top:8px">删除孩子会一并清除TA的阳光/金币/任务/记录，且至少保留 1 个孩子。</div>'+
    '<div class="modal-btns"><button class="act-btn ghost" onclick="closeModal()">关闭</button>'+
    '<button class="act-btn" onclick="closeModal();openAddChild()">＋ 添加孩子</button></div>');
}
function doRenameChild(id, old){
  var n = prompt('修改「'+old+'」的名字：', old); if(!n) return;
  op('renameChild',{childId:id,name:n}).then(function(r){ toast(r.ok?'已改名':'失败'); closeModal(); openManageChild(); poll(true); });
}
function doSetPwd(id, name){
  var p = prompt('设置「'+name+'」的登录密码：'); if(!p) return;
  op('setStudentPassword',{childId:id,password:p}).then(function(r){ toast(r.ok?'密码已更新':'失败'); closeModal(); openManageChild(); });
}
function doRemoveChild(id, name){
  if(!confirm('确定删除「'+name+'」？TA的所有数据将被清除（不可恢复）。')) return;
  op('removeChild',{childId:id}).then(function(r){
    if(!r.ok){ toast(r.error); return; }
    if(ACTIVE_CID === id) ACTIVE_CID = null; // 自动切到剩余孩子
    toast('已删除「'+name+'」'); closeModal(); poll(true);
  });
}

// ===================== 弹窗/导航 =====================
function openModal(title, body){
  document.getElementById('modalRoot').innerHTML =
    '<div class="modal-mask" onclick="if(event.target===this)closeModal()"><div class="modal"><h3>'+title+'</h3>'+body+'</div></div>';
}
function closeModal(){ document.getElementById('modalRoot').innerHTML = ''; }

function go(sec){
  ['garden','wrong','reward','settings'].forEach(function(s){
    document.getElementById('sec-'+s).classList.toggle('hidden', s!==sec);
    document.getElementById('nav-'+s).classList.toggle('on', s===sec);
  });
  poll();
}
