// ===================== 孩子打卡端逻辑 =====================
var ROLE = sessionStorage.getItem('role');
var PWD = sessionStorage.getItem('pwd');
var CHILD_ID = sessionStorage.getItem('childId');
if (ROLE !== 'child' || !CHILD_ID) { location.href = 'index.html'; }

var STATE = null, LAST_V = 0, prevAllDone = false;
var TRACK = 12;

function dstr(d){ d = d || new Date(); var z = n => ('' + n).padStart(2,'0'); return d.getFullYear()+'-'+z(d.getMonth()+1)+'-'+z(d.getDate()); }
function toast(msg){ var t=document.getElementById('toast'); t.textContent=msg; t.classList.add('show'); clearTimeout(t._t); t._t=setTimeout(function(){t.classList.remove('show');},1600); }

function op(o, payload){
  return fetch('/api/op',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({role:'child',childId:CHILD_ID,pw:PWD,op:o,payload:payload||{}})}).then(r=>r.json());
}

function poll(){
  fetch('/api/state?role=child&child=' + encodeURIComponent(CHILD_ID)).then(r=>r.json()).then(d=>{
    if(d.v !== LAST_V || !STATE){ LAST_V = d.v; STATE = d.state; render(); }
  }).catch(function(){});
}
setInterval(poll, 1000); poll();

function render(){
  if(!STATE) return;
  document.getElementById('acct').textContent = (STATE.childName || '我') + ' · 总阳光 ' + STATE.sun + '☀️';
  renderStat();
  renderTasks();
  renderTrack();
  renderWrong();
}

function displayZombie(){
  var ts = STATE.tasks[dstr()] || [];
  var pending = ts.filter(function(t){return t.status==='pending'||t.status==='submitted';}).length;
  // 已结算后 zombiePos 已含今日未完成，不再重复扣减
  var settled = STATE.lastSettle && STATE.lastSettle[dstr()];
  return Math.max(0, Math.min(TRACK-1, STATE.zombiePos - (settled?0:pending)));
}
function renderStat(){
  var ts = STATE.tasks[dstr()] || [];
  var todayGain = ts.filter(function(t){return t.status==='done'||t.status==='approved';})
    .reduce(function(s,t){return s+(t.reward||0);},0);
  var z = displayZombie();
  document.getElementById('statRow').innerHTML =
    '<div class="stat-card"><div class="v">+'+todayGain+'</div><div class="l">今日已获阳光</div></div>'+
    '<div class="stat-card"><div class="v">'+STATE.sun+'</div><div class="l">总阳光</div></div>'+
    '<div class="stat-card"><div class="v">'+z+'</div><div class="l">僵尸距家门</div></div>'+
    '<div class="stat-card"><div class="v">🌸'+(STATE.redFlowers||0)+'</div><div class="l">小红花</div></div>';
}

function renderTasks(){
  var ts = (STATE.tasks[dstr()]||[]).slice();
  // 未完成置顶，已完成置底
  var order = {pending:0,submitted:1,done:2,approved:2,rejected:3,failed:3};
  ts.sort(function(a,b){ return (order[a.status]||0)-(order[b.status]||0); });
  var html = '';
  if(ts.length===0) html = '<div class="cnote">今天还没有任务哦~</div>';
  ts.forEach(function(t){
    var done = (t.status==='done'||t.status==='approved');
    var ch = taskChallenge(t);
    var head, action, challenge = '';
    if(t.audit==='auto'){
      head = '<div class="ck '+(done?'on':'')+'" onclick="completeAuto(\''+t.id+'\')">'+(done?'✓':'')+'</div>';
      action = '';
    } else {
      var btn;
      if(done) btn = '<span class="badge b-approved">✓ 已通过</span>';
      else if(t.status==='submitted') btn = '<span class="badge b-submitted">待家长审核</span>';
      else btn = '<button class="big-btn" style="width:auto;padding:12px 18px;font-size:16px;margin:0" onclick="submitManual(\''+t.id+'\')">📤 上传提交</button>';
      var prev = (t.evidence && t.evidence.indexOf('data:image')>=0) ? '<img class="evi" src="'+t.evidence+'">' :
        (t.evidence ? '<span class="evi-audio">🎵</span>' : '');
      head = prev;
      action = '<div>'+btn+'</div>';
    }
    if(ch){
      challenge = '<div class="challenge">'+
        '<div class="clane" id="clane_'+t.id+'"></div>'+
        '<div class="crow"><span class="ctime" id="ctime_'+t.id+'"></span></div></div>';
    } else if(!done){
      challenge = '<div class="challenge"><button class="start-btn" onclick="startTask(\''+t.id+'\')">🚀 开始完成</button>'+
        '<span class="chint">点我开始，僵尸会来吃狗狗🐶哦</span></div>';
    }
    html += '<div class="task '+(done?'done':'')+'">'+ head +
      '<div class="nm">'+t.name+'<div class="meta">+'+t.reward+'☀️ · '+(t.audit==='auto'?'自动完成':'需家长审核')+'</div></div>'+
      action + challenge + '</div>';
  });
  document.getElementById('taskList').innerHTML = html;

  // 全完成庆祝
  var total = ts.length;
  var allDone = total>0 && ts.every(function(t){return t.status==='done'||t.status==='approved';});
  if(allDone && !STATE._celebrated){ STATE._celebrated = true; celebrate(); }
  if(!allDone) STATE._celebrated = false;
  tickChallenges();
}

function renderTrack(){
  var z = displayZombie();
  var cells = '';
  for(var i=0;i<TRACK;i++){
    if(i===0) cells += '<div class="cell home">🏠</div>';
    else if(i===z) cells += '<div class="cell zombie">🧟</div>';
    else cells += '<div class="cell">🌱</div>';
  }
  document.getElementById('track').innerHTML = cells;
  var st = z>=5?'🛡️ 安全':(z>=3?'⚠️ 注意':'🚨 快去完成！');
  document.getElementById('trackInfo').innerHTML = '🌻 向日葵 ×'+STATE.sunflowers+' ｜ 僵尸距离家门 <b>'+z+'</b> 格 ｜ <b>'+st+'</b>';
}

function completeAuto(id){ op('completeAuto',{id:id}).then(function(r){ if(!r.ok)toast(r.error); else { toast('✓ 完成 +阳光'); poll(); } }); }

function submitManual(id){
  var inp = document.createElement('input'); inp.type='file'; inp.accept='image/*,audio/*';
  inp.onchange = function(){
    var f = inp.files[0]; if(!f) return;
    var rd = new FileReader();
    rd.onload = function(){ op('submitManual',{id:id,evidence:rd.result}).then(function(r){ toast(r.ok?'已提交，等家长审核':'提交失败'); poll(); }); };
    rd.readAsDataURL(f);
  };
  inp.click();
}

function renderWrong(){
  var list = (STATE.wrongAnswers||[]).filter(function(w){return !w.resolved;});
  var html = '';
  if(list.length===0) html = '<div class="cnote">🎉 暂时没有错题要复习！</div>';
  list.forEach(function(w){
    html += '<div class="task"><div class="nm">['+w.subject+'] '+w.question+
      (w.answer?'<div class="meta">答案：'+w.answer+'</div>':'')+'</div>'+
      '<button class="big-btn" style="width:auto;padding:12px 18px;font-size:16px;margin:0" onclick="doneWrong(\''+w.id+'\')">✅ 完成</button></div>';
  });
  document.getElementById('wrongList').innerHTML = html;
}
function doneWrong(id){ op('completeWrong',{id:id}).then(function(r){ toast(r.ok?'已完成':'失败'); poll(); }); }

function celebrate(){
  var m = document.createElement('div'); m.className='celebrate';
  m.innerHTML = '<div class="box"><div class="em">🌻🎉🌻</div><div class="tx">太棒了！今日全部完成！</div></div>';
  document.body.appendChild(m);
  setTimeout(function(){ m.remove(); }, 1800);
}

function go(sec){
  document.getElementById('sec-main').classList.toggle('hidden', sec!=='main');
  document.getElementById('sec-wrong').classList.toggle('hidden', sec!=='wrong');
  document.getElementById('nav-main').classList.toggle('on', sec==='main');
  document.getElementById('nav-wrong').classList.toggle('on', sec==='wrong');
  poll();
}

// ===================== 逐项挑战：僵尸逼近狗狗 =====================
function taskChallenge(t){
  if(!t.startedAt) return null;
  var limit = (t.timeLimit || (STATE.config && STATE.config.taskTimeLimit) || 15) * 60000;
  var elapsed = Date.now() - t.startedAt;
  var done = (t.status==='done'||t.status==='approved');
  if(done) return { state:'done', remain:0, progress:0 };
  var remain = limit - elapsed;
  if(remain <= 0) return { state:'eaten', remain:0, progress:1 };
  return { state:'running', remain:remain, progress: elapsed/limit };
}
function fmtMMSS(ms){ if(ms<0)ms=0; var s=Math.floor(ms/1000); var m=Math.floor(s/60); s=s%60; return m+':'+(s<10?'0':'')+s; }
function startTask(id){ op('startTask',{id:id}).then(function(r){ if(!r.ok)toast(r.error); else { toast('⏱ 开始计时，快完成吧！'); poll(); } }); }

function tickChallenges(){
  if(!STATE) return;
  var ts = STATE.tasks[dstr()] || [];
  ts.forEach(function(t){
    var ch = taskChallenge(t);
    if(!ch) return;
    var lane = document.getElementById('clane_'+t.id);
    if(!lane) return;
    var zCol = ch.state==='eaten' ? 0 : Math.round(6*(1-ch.progress));
    if(zCol<0)zCol=0; if(zCol>6)zCol=6;
    var cells = '';
    for(var i=0;i<7;i++){
      if(i===0) cells += '<div class="cl-cell dog">'+(ch.state==='eaten'?'💀':'🐶')+'</div>';
      else if(i===zCol && ch.state!=='done') cells += '<div class="cl-cell z">🧟</div>';
      else cells += '<div class="cl-cell">·</div>';
    }
    lane.innerHTML = cells;
    var ctime = document.getElementById('ctime_'+t.id);
    if(ctime){
      if(ch.state==='eaten'){ ctime.textContent='🐶被吃掉！'; ctime.className='ctime eaten'; }
      else if(ch.state==='done'){ ctime.textContent='🐶安全 ✓'; ctime.className='ctime safe'; }
      else { ctime.textContent='⏱ '+fmtMMSS(ch.remain); ctime.className='ctime running'; }
    }
  });
}
setInterval(tickChallenges, 200);
