// ============================================================================
//  双端分离 · 小孩学习作业工作台  —  Node 后端（无第三方依赖，仅内置模块）
//  - JSON 文件持久化（服务器重启数据不丢）
//  - 支持多娃：children 字典，每个孩子独立 economy / 任务 / 错题 / 家务 / 记录
//  - GET  /api/state        轮询同步（按 role + child 返回「选中孩子」的扁平视图）
//  - GET  /api/children     返回孩子列表（id + name，不含密码）
//  - POST /api/op           操作分发（服务端校验家长/孩子权限 + childId 作用域）
//  - 每日 22:00 自动巡检结算、僵尸前移、连续7天奖励、惩罚触发（按孩子独立结算）
// ============================================================================
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DIR = __dirname;
const DATA_FILE = process.env.DATA_FILE || path.join(DIR, 'data.json');
const PUB = path.join(DIR, 'public');
const TRACK = 12;            // 僵尸跑道格子数（第1格=家）
const REPEL_COST = 5;        // 击退1格消耗阳光
const FENCE_COST = 30;       // 加固栅栏消耗金币
const PLANT_COST = 3;        // 种1朵向日葵消耗阳光
const EXTRA_SUN = 5;         // 当日全完成额外阳光
const STREAK_BONUS_SUN = 20; // 连续7天奖励阳光
const STREAK_BONUS_COIN = 20;// 连续7天奖励金币

// ---------- 工具 ----------
function dstr(d){ d = d || new Date(); const z = n => ('' + n).padStart(2, '0');
  return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); }
function nowMs(){ return Date.now(); }
function uid(p){ return (p || 'x') + '_' + Date.now() + '_' + Math.floor(Math.random() * 1e4); }
function firstChildId(){ return Object.keys(S.children)[0]; }

// ---------- 默认数据 ----------
function defaultChild(id, name, password){
  return {
    id, name, password,
    sun: 0, coins: 0, streak: 0, zombiePos: 8, fenceLevel: 0, sunflowers: 0, redFlowers: 0,
    tasks: {},          // date -> [task]
    customTasks: {},    // date -> [{id,name,subject,reward,audit}]
    wrongAnswers: [],   // {id,subject,question,answer,date,resolved,fromTask}
    housework: [],      // {id,name,flower,note,date}
    history: [],        // {date,action,detail,time}
    reminders: [],      // {id,text,date,read}
    lastSettle: {},     // date -> true
    penaltyTriggered: {},// date -> true
  };
}

function defaultState(){
  return {
    __v: 1,
    config: {
      cycleStart: '2026-07-27',
      cycleEnd: '2026-08-28',
      grade: '人教版四年级上册',
      parentPassword: '1234',
      penaltyRule: '僵尸抵达家门第二格：取消当日娱乐时间，并自动新增一页练习题任务。',
      gameReward: 10,
      taskTimeLimit: 15,
    },
    children: {
      c1: defaultChild('c1', '大宝', '5678'),
    },
    templates: [
      { key: 'shengzi', name: '语文生字',        subject: '语文', audit: 'auto',   reward: 5, enabled: true },
      { key: 'ciyu',    name: '语文词语',        subject: '语文', audit: 'auto',   reward: 5, enabled: true },
      { key: 'beisong', name: '语文背诵/课外阅读', subject: '语文', audit: 'manual', reward: 8, enabled: true },
      { key: 'kousuan', name: '数学口算/复习预习', subject: '数学', audit: 'auto',   reward: 5, enabled: true },
      { key: 'yingyu',  name: '英语单词/课文',     subject: '英语', audit: 'manual', reward: 8, enabled: true },
      { key: 'yundong', name: '运动跳绳/舞蹈',     subject: '运动', audit: 'manual', reward: 6, enabled: true },
      { key: 'jiawu',   name: '家务每日一项',      subject: '家务', audit: 'manual', reward: 5, enabled: true },
      { key: 'cuoti',   name: '错题重做',          subject: '错题', audit: 'manual', reward: 6, enabled: true },
    ],
    rewards: [
      { id: 'r1', name: '看电视30分钟', cost: 20 },
      { id: 'r2', name: '外出游玩',     cost: 50 },
      { id: 'r3', name: '零食一份',     cost: 10 },
      { id: 'r4', name: '玩具一件',     cost: 40 },
    ],
  };
}

let S;
function load(){
  try { S = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch (e) { S = defaultState(); save(); return; }
  migrate();
}
// 兼容旧版（单娃、顶层字段）数据：整体迁移进 children.c1
function migrate(){
  if (S.children && typeof S.children === 'object') return; // 已多娃结构
  const c1 = defaultChild('c1', '大宝', (S.config && S.config.studentPassword) || '5678');
  const lift = ['sun','coins','streak','zombiePos','fenceLevel','sunflowers','redFlowers',
    'tasks','customTasks','wrongAnswers','housework','history','reminders','lastSettle','penaltyTriggered'];
  lift.forEach(k => { if (S[k] !== undefined) c1[k] = S[k]; });
  S.children = { c1 };
  if (S.config) delete S.config.studentPassword;
  delete S.studentPassword;
  save();
}
function save(){
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(S, null, 2)); }
  catch (e) { console.error('save error', e); }
}
function bump(){ S.__v = (S.__v || 0) + 1; save(); }

// ---------- 鉴权 ----------
function authParent(pw){ return pw === S.config.parentPassword; }
function authChild(childId, pw){ const C = S.children[childId]; return C && C.password === pw; }
function findChildByPassword(pw){
  const ids = Object.keys(S.children);
  for (let i = 0; i < ids.length; i++) if (S.children[ids[i]].password === pw) return ids[i];
  return null;
}

// ---------- 每日任务生成（按孩子） ----------
function ensureDay(date, C){
  if (!C.tasks[date]){
    C.tasks[date] = [];
    (S.templates || []).filter(t => t.enabled).forEach(t => {
      C.tasks[date].push({
        id: 't_' + date + '_' + t.key, date, name: t.name, subject: t.subject,
        audit: t.audit, reward: t.reward, status: 'pending', evidence: '', source: 'template'
      });
    });
    (C.customTasks[date] || []).forEach(c => {
      C.tasks[date].push({
        id: 'c_' + date + '_' + c.id, date, name: c.name, subject: c.subject || '自定义',
        audit: c.audit || 'manual', reward: c.reward, status: 'pending', evidence: '', source: 'custom'
      });
    });
  }
  return C.tasks[date];
}
function todayTasks(C){ return ensureDay(dstr(), C); }

// 重建今日任务（保留已完成的旧状态）
function rebuildToday(C){
  const date = dstr();
  const old = C.tasks[date] || [];
  const keep = {};
  old.forEach(t => { if (['done', 'approved', 'submitted', 'rejected', 'failed'].indexOf(t.status) >= 0) keep[t.id] = t.status; });
  C.tasks[date] = [];
  (S.templates || []).filter(t => t.enabled).forEach(t => {
    C.tasks[date].push({
      id: 't_' + date + '_' + t.key, date, name: t.name, subject: t.subject,
      audit: t.audit, reward: t.reward, status: keep['t_' + date + '_' + t.key] || 'pending', evidence: '', source: 'template'
    });
  });
  (C.customTasks[date] || []).forEach(c => {
    C.tasks[date].push({
      id: 'c_' + date + '_' + c.id, date, name: c.name, subject: c.subject || '自定义',
      audit: c.audit || 'manual', reward: c.reward, status: keep['c_' + date + '_' + c.id] || 'pending', evidence: '', source: 'custom'
    });
  });
  bump();
}

// ---------- 惩罚（按孩子） ----------
function triggerPenalty(C){
  const today = dstr();
  if (C.penaltyTriggered[today]) return;
  C.penaltyTriggered[today] = true;
  ensureDay(today, C);
  C.tasks[today].push({
    id: uid('p'), date: today, name: '惩罚任务：一页练习题', subject: '惩罚',
    audit: 'auto', reward: 0, status: 'pending', evidence: '', source: 'penalty'
  });
  C.reminders.push({ id: uid('rem'), text: '⚠️ 僵尸已抵达家门！已取消当日娱乐时间，并新增「一页练习题」任务。', date: today, read: false });
  C.history.push({ date: today, action: '惩罚触发', detail: '僵尸抵达家门第二格', time: nowMs() });
}
function advanceZombie(C, n){
  const before = C.zombiePos;
  C.zombiePos = Math.max(0, C.zombiePos - n);
  if (C.zombiePos <= 2 && before > 2) triggerPenalty(C);
}

// ---------- 结算（按孩子） ----------
function settle(date, C){
  if (C.lastSettle[date]) return;
  ensureDay(date, C);
  const ts = C.tasks[date];
  const unfinished = ts.filter(t => t.status !== 'done' && t.status !== 'approved');
  if (unfinished.length > 0){
    advanceZombie(C, unfinished.length);
    C.streak = 0;
    C.history.push({ date, action: '巡检结算', detail: '未完成/驳回 ' + unfinished.length + ' 项，僵尸前移' + unfinished.length + '格', time: nowMs() });
  } else {
    C.sun += EXTRA_SUN;
    C.streak += 1;
    if (C.streak > 0 && C.streak % 7 === 0){
      C.sun += STREAK_BONUS_SUN; C.coins += STREAK_BONUS_COIN;
      C.reminders.push({ id: uid('rem'), text: '🎉 连续 ' + C.streak + ' 天全部打卡完成，奖励 +' + STREAK_BONUS_SUN + '☀️ +' + STREAK_BONUS_COIN + '🪙', date, read: false });
    }
    C.history.push({ date, action: '巡检结算', detail: '全部完成，僵尸不动，额外+' + EXTRA_SUN + '☀️，连续' + C.streak + '天', time: nowMs() });
  }
  C.lastSettle[date] = true;
  bump();
}
function settlePastAll(){
  const today = dstr();
  Object.keys(S.children).forEach(cid => {
    const C = S.children[cid];
    Object.keys(C.tasks).forEach(d => { if (d < today) settle(d, C); });
    const h = new Date().getHours();
    if (h >= 22) settle(today, C);
    if (!C.lastSettle[today]){
      const pend = todayTasks(C).filter(t => t.status === 'pending' || t.status === 'submitted').length;
      if (pend > 0 && !C.reminders.some(r => r.date === today && r.text.indexOf('仍有') >= 0)){
        C.reminders.push({ id: uid('rem'), text: '📌 今日仍有 ' + pend + ' 项任务待完成/审核，22:00将自动巡检。', date: today, read: false });
      }
    }
  });
}

// ---------- 公共状态（按角色脱敏 + 选中孩子扁平化） ----------
function publicState(role, cid){
  const st = JSON.parse(JSON.stringify(S));
  // 孩子总览（供家长切换条使用）
  const meta = Object.keys(st.children).map(id => {
    const C = st.children[id];
    const ts = C.tasks[dstr()] || [];
    const total = ts.length;
    const done = ts.filter(t => t.status === 'done' || t.status === 'approved').length;
    return { id, name: C.name, todayDone: done, todayTotal: total, zombiePos: C.zombiePos, redFlowers: C.redFlowers };
  });
  st.childrenMeta = meta;
  st.childCount = meta.length;
  // 选中孩子（无 cid 时默认第一个）
  let C = st.children[cid] || st.children[firstChildId()];
  const lift = ['sun','coins','streak','zombiePos','fenceLevel','sunflowers','redFlowers',
    'tasks','customTasks','wrongAnswers','housework','history','reminders','lastSettle','penaltyTriggered'];
  lift.forEach(k => { st[k] = C[k]; });
  st.activeChildId = C.id;
  st.childName = C.name;
  if (role === 'child'){
    delete st.config.parentPassword;
    st.childrenMeta = meta.filter(m => m.id === C.id); // 孩子端不暴露兄弟姐妹
  }
  delete st.children; // 不向下发全量孩子数据（隐私）
  return st;
}

// ============================================================================
//  OP 分发
// ============================================================================
function handleOp(body){
  const role = body.role, pw = body.pw, op = body.op, p = body.payload || {};
  const deny = (m) => ({ ok: false, error: m });

  // ---------------- 家长端 ----------------
  if (role === 'parent'){
    if (!authParent(pw)) return deny('家长密码错误');
    const cid = p.childId || body.childId;
    const C = cid ? S.children[cid] : null;

    switch (op){
      // ===== 全局设置（与具体孩子无关） =====
      case 'setCycle':
        if (p.start) S.config.cycleStart = p.start;
        if (p.end) S.config.cycleEnd = p.end;
        bump(); return { ok: true };
      case 'setParentPassword':
        if (p.parent) S.config.parentPassword = p.parent;
        bump(); return { ok: true };
      case 'setPenaltyRule':
        S.config.penaltyRule = p.text || S.config.penaltyRule; bump(); return { ok: true };
      case 'setTaskTimeLimit': {
        var mn = parseInt(p.min, 10);
        if (isNaN(mn) || mn < 1 || mn > 180) return deny('时长需为 1-180 分钟');
        S.config.taskTimeLimit = mn; bump(); return { ok: true };
      }
      case 'setTemplates': {
        (S.templates || []).forEach(t => {
          if (p.enabled && p.enabled[t.key] !== undefined) t.enabled = !!p.enabled[t.key];
          if (p.audit && p.audit[t.key]) t.audit = p.audit[t.key];
        });
        // 模板为全局共享，重建所有孩子的今日任务
        Object.keys(S.children).forEach(id => rebuildToday(S.children[id]));
        return { ok: true };
      }
      case 'addReward': {
        if (!p.name) return deny('请填写福利名称');
        S.rewards.push({ id: uid('rw'), name: p.name, cost: +p.cost || 10 });
        bump(); return { ok: true };
      }

      // ===== 孩子管理 =====
      case 'addChild': {
        if (!p.name) return deny('请填写孩子名字');
        if (Object.keys(S.children).length >= 6) return deny('最多支持 6 个孩子');
        const pwd = (p.password && p.password.trim()) || ('6' + Math.floor(1000 + Math.random() * 9000));
        const id = uid('c').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 12);
        S.children[id] = defaultChild(id, p.name.trim(), pwd);
        bump(); return { ok: true, id, password: pwd };
      }
      case 'renameChild': {
        const c = S.children[p.childId]; if (!c) return deny('孩子不存在');
        if (!p.name) return deny('请填写名字');
        c.name = p.name.trim(); bump(); return { ok: true };
      }
      case 'setStudentPassword': {
        const c = S.children[p.childId]; if (!c) return deny('孩子不存在');
        if (!p.password) return deny('请填写密码');
        c.password = p.password; bump(); return { ok: true };
      }
      case 'removeChild': {
        if (Object.keys(S.children).length <= 1) return deny('至少保留 1 个孩子');
        if (!S.children[p.childId]) return deny('孩子不存在');
        delete S.children[p.childId]; bump(); return { ok: true };
      }

      // ===== 以下操作都需要选中具体孩子 =====
      case 'generateDaily':
        if (!C) return deny('请先选择孩子'); rebuildToday(C); return { ok: true, msg: '今日固定任务已生成' };
      case 'addCustomTask': {
        if (!C) return deny('请先选择孩子');
        if (!p.name) return deny('请填写任务名称');
        const date = dstr();
        const c = { id: uid('c'), name: p.name, subject: p.subject || '自定义', reward: +p.reward || 5, audit: p.audit || 'manual' };
        if (!C.customTasks[date]) C.customTasks[date] = [];
        C.customTasks[date].push(c);
        todayTasks(C).push({ id: 'c_' + date + '_' + c.id, date, name: c.name, subject: c.subject, audit: c.audit, reward: c.reward, status: 'pending', evidence: '', source: 'custom' });
        C.history.push({ date, action: '添加任务', detail: '临时任务：' + c.name, time: nowMs() });
        bump(); return { ok: true };
      }
      case 'auditTask': {
        if (!C) return deny('请先选择孩子');
        const t = todayTasks(C).find(x => x.id === p.id); if (!t) return deny('任务不存在');
        if (p.decision === 'approve'){
          t.status = 'approved';
          if (t.reward) C.sun += t.reward;
          C.history.push({ date: t.date, action: '审核通过', detail: t.name + ' +' + t.reward + '☀️', time: nowMs() });
        } else if (p.decision === 'reject'){
          t.status = 'rejected'; advanceZombie(C, 1);
          C.history.push({ date: t.date, action: '审核驳回', detail: t.name + '，僵尸前移1格', time: nowMs() });
        } else return deny('无效决定');
        bump(); return { ok: true };
      }
      case 'batchApprove': {
        if (!C) return deny('请先选择孩子');
        let n = 0;
        todayTasks(C).forEach(t => { if (t.status === 'submitted'){ t.status = 'approved'; if (t.reward) C.sun += t.reward; n++; } });
        if (n > 0) C.history.push({ date: dstr(), action: '批量通过', detail: '通过 ' + n + ' 项', time: nowMs() });
        bump(); return { ok: true, count: n };
      }
      case 'markIncomplete': {
        if (!C) return deny('请先选择孩子');
        const t = todayTasks(C).find(x => x.id === p.id); if (!t) return deny('任务不存在');
        t.status = 'failed'; advanceZombie(C, 1);
        C.history.push({ date: t.date, action: '标记未完成', detail: t.name + '，僵尸前移1格', time: nowMs() });
        bump(); return { ok: true };
      }
      case 'repelZombie': {
        if (!C) return deny('请先选择孩子');
        const cells = Math.max(1, +p.cells || 1);
        const cost = cells * REPEL_COST;
        if (C.sun < cost) return deny('阳光不足（需' + cost + '☀️）');
        C.sun -= cost; C.zombiePos = Math.min(TRACK - 1, C.zombiePos + cells);
        C.history.push({ date: dstr(), action: '击退僵尸', detail: '消耗' + cost + '☀️，后退' + cells + '格', time: nowMs() });
        bump(); return { ok: true };
      }
      case 'plantSunflower': {
        if (!C) return deny('请先选择孩子');
        if (C.sun < PLANT_COST) return deny('阳光不足（需' + PLANT_COST + '☀️）');
        C.sun -= PLANT_COST; C.sunflowers += 1; bump(); return { ok: true };
      }
      case 'reinforceFence': {
        if (!C) return deny('请先选择孩子');
        if (C.coins < FENCE_COST) return deny('金币不足（需' + FENCE_COST + '🪙）');
        C.coins -= FENCE_COST; C.fenceLevel += 1;
        C.history.push({ date: dstr(), action: '加固栅栏', detail: '等级' + C.fenceLevel, time: nowMs() });
        bump(); return { ok: true };
      }
      case 'grantCoin': {
        if (!C) return deny('请先选择孩子');
        const n = +p.amount || 0; if (n <= 0) return deny('数量无效');
        C.coins += n; C.history.push({ date: dstr(), action: '发放金币', detail: '+' + n + '🪙', time: nowMs() });
        bump(); return { ok: true };
      }
      case 'redeemReward': {
        if (!C) return deny('请先选择孩子');
        const r = S.rewards.find(x => x.id === p.id); if (!r) return deny('福利不存在');
        if (C.coins < r.cost) return deny('金币不足');
        C.coins -= r.cost;
        C.history.push({ date: dstr(), action: '兑换福利', detail: r.name + ' -' + r.cost + '🪙', time: nowMs() });
        bump(); return { ok: true };
      }
      case 'addWrongAnswer': {
        if (!C) return deny('请先选择孩子');
        if (!p.question) return deny('请填写题目');
        C.wrongAnswers.push({ id: uid('w'), subject: p.subject || '语文', question: p.question, answer: p.answer || '', date: dstr(), resolved: false, fromTask: p.fromTask || '' });
        bump(); return { ok: true };
      }
      case 'wrongToTask': {
        if (!C) return deny('请先选择孩子');
        const w = C.wrongAnswers.find(x => x.id === p.id); if (!w) return deny('错题不存在');
        const tom = dstr(new Date(Date.now() + 86400000));
        if (!C.customTasks[tom]) C.customTasks[tom] = [];
        C.customTasks[tom].push({ id: uid('c'), name: '错题重做：' + w.subject, subject: w.subject, reward: 6, audit: 'manual' });
        w.resolved = true;
        C.history.push({ date: dstr(), action: '错题转任务', detail: '已加入次日作业', time: nowMs() });
        bump(); return { ok: true };
      }
      case 'addHousework': {
        if (!C) return deny('请先选择孩子');
        if (!p.name) return deny('请填写家务内容');
        var fl = Math.max(1, Math.min(5, +p.flower || 1));
        C.housework.push({ id: uid('hw'), name: p.name, flower: fl, note: p.note || '', date: dstr() });
        C.redFlowers += fl;
        C.history.push({ date: dstr(), action: '家务小红花', detail: p.name + ' +' + fl + '🌸', time: nowMs() });
        bump(); return { ok: true };
      }
      case 'exportData': {
        if (!C) return deny('请先选择孩子');
        return { ok: true, export: JSON.stringify({
          child: { id: C.id, name: C.name },
          config: S.config, sun: C.sun, coins: C.coins, streak: C.streak, redFlowers: C.redFlowers,
          history: C.history, tasks: C.tasks, wrongAnswers: C.wrongAnswers, housework: C.housework
        }, null, 2) };
      }
      default: return deny('未知操作: ' + op);
    }
  }

  // ---------------- 孩子端 ----------------
  if (role === 'child'){
    const cid = p.childId || body.childId;
    const C = S.children[cid];
    if (!C) return deny('未找到该孩子，请重新登录');
    if (C.password !== pw) return deny('学生密码错误');
    switch (op){
      case 'completeAuto': {
        const t = todayTasks(C).find(x => x.id === p.id); if (!t) return deny('任务不存在');
        if (t.audit !== 'auto') return deny('该任务需家长审核');
        if (t.status === 'done') return { ok: true, msg: '已完成' };
        t.status = 'done';
        if (t.reward) C.sun += t.reward;
        C.sunflowers += 1;
        C.history.push({ date: t.date, action: '孩子完成', detail: t.name + ' +' + t.reward + '☀️', time: nowMs() });
        bump(); return { ok: true };
      }
      case 'submitManual': {
        const t = todayTasks(C).find(x => x.id === p.id); if (!t) return deny('任务不存在');
        if (t.audit !== 'manual') return deny('该任务可自动完成');
        if (t.status === 'submitted' || t.status === 'approved') return { ok: true, msg: '已提交' };
        t.status = 'submitted'; t.evidence = p.evidence || '';
        C.history.push({ date: t.date, action: '孩子提交', detail: t.name + '（待审核）', time: nowMs() });
        bump(); return { ok: true };
      }
      case 'completeWrong': {
        const w = C.wrongAnswers.find(x => x.id === p.id); if (!w) return deny('错题不存在');
        w.resolved = true;
        C.history.push({ date: dstr(), action: '错题复习完成', detail: w.subject, time: nowMs() });
        bump(); return { ok: true };
      }
      case 'startTask': {
        const t = todayTasks(C).find(x => x.id === p.id); if (!t) return deny('任务不存在');
        if (t.status === 'done' || t.status === 'approved') return { ok: true, msg: '已完成' };
        if (!t.startedAt) { t.startedAt = Date.now(); bump(); }
        return { ok: true, startedAt: t.startedAt };
      }
      default: return deny('孩子端无此权限: ' + op);
    }
  }
  return deny('未知角色');
}

// ============================================================================
//  HTTP 服务
// ============================================================================
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

function serveStatic(req, res, pathname){
  let fp = path.join(PUB, pathname === '/' ? 'index.html' : pathname);
  if (!fp.startsWith(PUB)){ res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(fp, (err, data) => {
    if (err){ res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-store, must-revalidate' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const parsed = require('url').parse(req.url, true);
  const pathname = parsed.pathname;

  // 孩子列表（仅 id + name，无密码）
  if (pathname === '/api/children' && req.method === 'GET'){
    const list = Object.keys(S.children).map(id => ({ id, name: S.children[id].name }));
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ children: list }));
  }

  // 轮询同步
  if (pathname === '/api/state' && req.method === 'GET'){
    settlePastAll();
    const role = parsed.query.role || 'parent';
    const cid = parsed.query.child || (role === 'child' ? (firstChildId()) : null);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ v: S.__v, state: publicState(role, cid) }));
  }

  // 操作
  if (pathname === '/api/op' && req.method === 'POST'){
    let body = '';
    req.on('data', c => { body += c; if (body.length > 8e6) req.destroy(); });
    req.on('end', () => {
      let b; try { b = JSON.parse(body); } catch (e){ res.writeHead(400); return res.end('bad json'); }
      const r = handleOp(b);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(r));
    });
    return;
  }

  serveStatic(req, res, pathname);
});

// 自动巡检定时器（每30秒）
setInterval(() => { try { settlePastAll(); } catch (e){ console.error(e); } }, 30000);

load();
server.listen(PORT, () => {
  console.log('学习作业工作台已启动: http://localhost:' + PORT + '  (data=' + DATA_FILE + ')');
});
