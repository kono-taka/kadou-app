import * as K from "./kadou.js";
import { GitHubStore, Sync, emptyData } from "./store.js";
import * as V from "./voice.js";

// ---------- 小道具 ----------
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const h = x => K.fmtH(x);
const LS = {
  get(k) { try { return localStorage.getItem("kadou." + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem("kadou." + k, v); } catch (e) {} },
  del(k) { try { localStorage.removeItem("kadou." + k); } catch (e) {} },
};
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2600); }
const today = () => K.localToday();
const nowTime = () => K.localTime();
const cls = r => r == null ? "under" : r < 0.9 ? "under" : r <= 1.1 ? "ok" : "over";
const shortDate = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

// ---------- 状態 ----------
let S = null;                       // Sync
const D = () => (S ? S.data : emptyData());
let renderedVersion = -1;
const ui = {
  tab: LS.get("tab") || "today",
  free: Number(LS.get("free") || 30),
  taskStatus: "next", taskTool: "",
  period: LS.get("period") || "week", anchor: null,
  editTask: null, editEntry: null, editProject: null, convert: null,
};

// ---------- 参照 ----------
const pmap = () => K.projectById(D());
const amap = () => Object.fromEntries(D().areas.map(a => [a.id, a]));
const colorOf = () => "#8C8C94";
// 濃淡（時間の多い領域ほど濃い）
const SHADES = ["#16161A", "#8C8C94", "#B9B8B2", "#D9D7D0", "#E6E4DE"];
const SHORT = { client: "仕事", business: "事業", community: "活動", people: "人と", kids: "育児", home: "家事", health: "健康", learn: "学び", me: "自分", other: "その他" };
function shadeMap(list) {
  const sum = {};
  for (const e of list) { const a = pmap()[e.project]?.area || "other"; sum[a] = (sum[a] || 0) + e.hours; }
  const order = Object.entries(sum).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  return { order, color: Object.fromEntries(order.map(([a], i) => [a, SHADES[Math.min(i, SHADES.length - 1)]])) };
}
const f1 = x => (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, ".0");
const pname = pid => pmap()[pid]?.name || (pid ? pid : "（なし）");
const tname = tid => (D().tasks.find(t => t.id === tid) || {}).title || "";
const ids = list => new Set(list.map(x => x.id));
function projectOptions(selected, { blank = false, includeDone = false } = {}) {
  const ps = D().projects.filter(p => includeDone || p.status !== "done" || p.id === selected);
  let html = blank ? `<option value="">（プロジェクトなし）</option>` : "";
  if (!ps.length && !blank) html += `<option value="">（先にプロジェクトを追加）</option>`;
  for (const a of D().areas) {
    const inA = ps.filter(p => p.area === a.id);
    if (!inA.length) continue;
    html += `<optgroup label="${esc(a.name)}">` + inA.map(p => `<option value="${esc(p.id)}"${p.id === selected ? " selected" : ""}>${esc(p.name)}</option>`).join("") + `</optgroup>`;
  }
  const orphan = ps.filter(p => !amap()[p.area]);
  if (orphan.length) html += `<optgroup label="その他">` + orphan.map(p => `<option value="${esc(p.id)}"${p.id === selected ? " selected" : ""}>${esc(p.name)}</option>`).join("") + `</optgroup>`;
  return html;
}
const areaOptions = sel => D().areas.map(a => `<option value="${a.id}"${a.id === sel ? " selected" : ""}>${esc(a.name)}</option>`).join("");
function setOptions(sel, html) { const v = sel.value; sel.innerHTML = html; if (v && [...sel.options].some(o => o.value === v)) sel.value = v; }

// ---------- 変更 ----------
async function commit(op, message) {
  if (!S) { toast("先に ⚙ から GitHub に接続してください"); throw new Error("not connected"); }
  try { await S.commit(op, message); }
  catch (e) { toast(e.message); }
}
async function startTimer(project, task = "") {
  if (!project) { toast("プロジェクトを選んでください"); return; }
  const t = D().timer;
  if (t && t.project === project && (t.task || "") === task) return;
  if (t) await stopTimer({ silent: true });
  await commit({ type: "timer.set", timer: { project, task, start: `${today()}T${nowTime()}`, memo: "" } }, `タイマー開始: ${pname(project)}`);
  toast(`開始: ${pname(project)}${task ? " / " + tname(task) : ""}`);
}
async function stopTimer({ endDate = today(), endTime = nowTime(), silent = false } = {}) {
  const t = D().timer;
  if (!t) return;
  const entry = K.timerToEntry(t, endDate, endTime, K.newId(ids(D().entries)));
  if (entry) await commit({ type: "entry.add", entry }, `稼働記録: ${entry.date} ${pname(entry.project)} ${K.fmtNum(entry.hours)}h（タイマー）`);
  await commit({ type: "timer.set", timer: null }, `タイマー停止: ${pname(t.project)}`);
  if (!silent) toast(entry ? `記録しました: ${pname(entry.project)} ${h(entry.hours)}h` : "5分未満なので記録しませんでした");
  return entry;
}
async function addInbox(text, source = "app") {
  const lines = text.split(/\n+/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) return 0;
  for (const line of lines) {
    await commit({ type: "inbox.add", item: { id: K.newId(ids(D().inbox)), text: line, created: `${today()}T${nowTime()}`, source } }, `受け箱: ${line.slice(0, 30)}`);
  }
  return lines.length;
}
async function setTaskDone(id, done) {
  const t = D().tasks.find(x => x.id === id);
  await commit({ type: "task.update", id, patch: done ? { status: "done", done_at: today(), prev_status: t.status } : { status: t.prev_status || "next", done_at: "" } },
    `${done ? "完了" : "未完了に戻す"}: ${t.title}`);
}

// ---------- 描画 ----------
function render(force = false) {
  updateSync();
  if (!force && S && S.version === renderedVersion) return;
  // 入力中の編集フォームがあるときは、消さないよう描画を後回しにする
  const ae = document.activeElement;
  if (!force && ae && ae.closest(".edit")) { ui.dirty = true; return; }
  renderedVersion = S ? S.version : -1;
  ui.dirty = false;
  $$("#tabs button, header [data-tab]").forEach(b => b.classList.toggle("on", b.dataset.tab === ui.tab));
  $$(".tab").forEach(s => s.hidden = s.id !== "tab-" + ui.tab);
  $("#title").textContent = { today: "今日", inbox: "受け箱", tasks: "タスク", time: "時間", settings: "設定" }[ui.tab];
  const n = D().inbox.length;
  $("#inboxBadge").hidden = !n; $("#inboxBadge").textContent = n;
  document.body.dataset.tab = ui.tab;
  setOptions($("#taskForm [name=project]"), projectOptions("", { blank: true }));
  setOptions($("#entryForm [name=project]"), projectOptions(""));
  setOptions($("#projectForm [name=area]"), areaOptions("client"));
  if (ui.tab === "today") renderToday();
  if (ui.tab === "inbox") renderInbox();
  if (ui.tab === "tasks") renderTasks();
  if (ui.tab === "time") renderTime();
  if (ui.tab === "settings") renderSettings();
}
function updateSync() {
  const el = $("#sync");
  if (!S) { el.textContent = "未接続"; el.className = "sync warn"; return; }
  if (S.error) { el.textContent = "⚠ " + S.error; el.className = "sync warn"; return; }
  el.textContent = S.pending ? `未送信 ${S.pending}件` : (S.loadedAt ? "同期済み" : "読み込み中…");
  el.className = "sync" + (S.pending ? " warn" : "");
}

// ----- 今日 -----
function elapsed(t) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(t.start).getTime()) / 60000));
  return { mins, text: `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, "0")}` };
}
function taskLi(t, { play = true, showProject = true } = {}) {
  const meta = [];
  if (t.project && showProject) meta.push(`<span class="row" style="gap:4px"><span class="dot" style="--c:${colorOf(t.project)}"></span>${esc(pname(t.project))}</span>`);
  if (t.status === "scheduled" && t.date) meta.push(`<span class="chip${t.date < today() ? " due" : ""}">${shortDate(t.date)} 予定</span>`);
  if (t.due) meta.push(`<span class="chip${t.due <= today() ? " due" : ""}">期限 ${shortDate(t.due)}</span>`);
  if (t.estimate) meta.push(`<span class="chip">${K.ESTIMATES[t.estimate] || t.estimate + "分"}</span>`);
  if (t.tool) meta.push(`<span class="chip">${K.TOOLS[t.tool]}</span>`);
  if (t.status === "waiting") meta.push(`<span class="chip">待ち</span>`);
  return `<li class="${t.status === "done" ? "tdone" : ""}"><button class="check${t.status === "done" ? " done" : ""}" data-done="${esc(t.id)}" aria-label="完了"></button>
    <div class="tbody" data-edittask="${esc(t.id)}"><div class="ttitle">${esc(t.title)}</div>${meta.length ? `<div class="tmeta">${meta.join("")}</div>` : ""}</div>
    ${play && t.project && t.status !== "done" ? `<button class="tplay" data-starttask="${esc(t.id)}" aria-label="このタスクで開始">▶</button>` : ""}</li>
    ${ui.editTask === t.id ? `<li class="editli">${taskEditForm(t)}</li>` : ""}`;
}
function renderToday() {
  const td = today(), now = new Date();
  $("#dateline").textContent = `${now.getMonth() + 1}月${now.getDate()}日 ${"日月火水木金土"[now.getDay()]}曜`;
  const es = D().entries.filter(e => e.date === td).sort((a, b) => (a.start || "99").localeCompare(b.start || "99"));
  const t = D().timer;
  const runH = t && t.start.slice(0, 10) === td ? elapsed(t).mins / 60 : 0;
  const all = t ? [...es, { project: t.project, hours: runH }] : es;
  const total = all.reduce((a, e) => a + e.hours, 0);
  $("#headline").textContent = `今日は ${f1(total)} 時間`;
  const sm = shadeMap(all);
  $("#areabar").innerHTML = sm.order.map(([a, v]) => `<div style="flex:${v};background:${sm.color[a]}"></div>`).join("");
  $("#areabar").setAttribute("aria-label", "内訳：" + sm.order.map(([a, v]) => `${SHORT[a] || a}${f1(v)}時間`).join("、"));
  $("#areabar").hidden = !sm.order.length;
  $("#breakdown").innerHTML = sm.order.map(([a, v]) => `<span>${SHORT[a] || esc(a)} ${f1(v)}</span>`).join("");

  const scale = Math.max(3, ...all.map(e => e.hours));
  const areaOf = pid => pmap()[pid]?.area || "other";
  const tm = s => s ? s.replace(/^0/, "") : "—";
  let html = es.map(e => `<li data-editentry="${esc(e.id)}"><div class="body">
      <div class="line"><span class="tm">${tm(e.start)}</span><span class="ttl">${esc(pname(e.project))}${e.memo ? `<small>${esc(e.memo)}</small>` : ""}</span><span class="hh">${h(e.hours)}h</span></div>
      <div class="track"><div style="width:${Math.min(100, e.hours / scale * 100)}%;--c:${sm.color[areaOf(e.project)] || SHADES[1]}"></div></div></div></li>
      ${ui.editEntry === e.id ? `<li class="editli">${entryEditForm(e)}</li>` : ""}`).join("");
  if (t) {
    const el = elapsed(t);
    html += `<li class="running"><div class="body">
      <div class="line"><span class="tm">${tm(t.start.slice(11, 16))}</span><span class="ttl">${esc(pname(t.project))} 計測中${t.task ? `<small>${esc(tname(t.task))}</small>` : ""}</span><span class="hh" id="tel">${el.text}</span></div>
      <div class="track"><div id="telbar" style="width:${Math.min(100, el.mins / 60 / scale * 100)}%"></div></div></div>
      <button class="stopbtn" id="stopBtn" aria-label="タイマーを止める"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect width="10" height="10" rx="1.5"/></svg></button></li>`;
  }
  $("#timeline").innerHTML = html || `<li class="empty">まだ記録はありません。下のボタンを押して「いまからA社」「午前はA社で2時間」のように話してください。</li>`;

  // タイマーの止め忘れ
  const al = $("#timerAlert");
  if (t && elapsed(t).mins >= 180 && LS.get("timerOk") !== t.start) {
    al.hidden = false;
    al.innerHTML = `タイマーが ${Math.floor(elapsed(t).mins / 60)}時間以上動いています。止め忘れなら、終わった時刻で止められます。
      <div class="row" style="margin-top:8px"><input type="date" id="alDate" value="${t.start.slice(0, 10)}" style="width:auto"><input type="time" id="alTime" step="900" style="width:auto">
      <button class="primary" id="alStop">この時刻で止める</button><button id="alKeep">続けてる</button></div>`;
  } else al.hidden = true;

  // 契約の進み具合（今週）
  const R = K.contractReport(D(), "week", td, td);
  $("#contractLine").innerHTML = R.rows.length ? R.rows.map(r => {
    const ratio = r.planned ? r.actual / r.planned : 0;
    return `<div class="contract"><div class="cl"><span>${esc(r.name)} 今週</span><span>${h(r.actual)} / ${h(r.planned)}h</span></div>
      <div class="track"><div class="${ratio > 1.1 ? "over" : ""}" style="width:${Math.min(1, ratio) * 100}%"></div>${R.pace != null && r.planned ? `<span class="pace" style="left:${R.pace * 100}%"></span>` : ""}</div></div>`;
  }).join("") + (R.pace != null ? `<p class="muted" style="font-size:11px;margin:8px 0 0">縦線は今日時点の目安（平日で按分）</p>` : "") : "";

  // 今週の日ごとの合計（棒）
  const [ws] = K.periodRange("week", td);
  const days = [...Array(7)].map((_, i) => K.addDays(ws, i));
  const tot = days.map(d => D().entries.filter(e => e.date === d).reduce((a, e) => a + e.hours, 0) + (d === td ? runH : 0));
  const mx = Math.max(8, ...tot);
  $("#weekStrip").innerHTML = days.map((d, i) => `<div class="wd${d === td ? " today" : ""}${d > td ? " future" : ""}">
    <span class="wv">${tot[i] ? f1(tot[i]) : ""}</span><span class="wbar"><i style="height:${tot[i] / mx * 100}%"></i></span><span class="wl">${"月火水木金土日"[i]}</span></div>`).join("")
    + `<div class="wsum">計 ${f1(tot.reduce((a, b) => a + b, 0))}h</div>`;

  // やること（未完了をすべて一覧）
  const open = D().tasks.filter(x => x.status !== "done");
  const urgent = K.todayTasks(D(), td, 99);
  const groups = [
    ["今日・期限", urgent],
    ["次にやる", open.filter(x => x.status === "next" && !urgent.includes(x)).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"))],
    ["予定", open.filter(x => x.status === "scheduled" && !urgent.includes(x)).sort((a, b) => (a.date || "").localeCompare(b.date || ""))],
    ["待ち", open.filter(x => x.status === "waiting")],
  ].filter(([, l]) => l.length);
  $("#openCount").textContent = open.length ? `${open.length}件` : "";
  $("#openTasks").innerHTML = groups.length ? groups.map(([label, l]) => `<p class="gl">${label}</p><ul class="tasks compact">${l.map(x => taskLi(x)).join("")}</ul>`).join("")
    : `<p class="muted small">やることはありません。「〇〇する、金曜まで」と話すと入ります。</p>`;
  renderSaid();
}
function entryLi(e) {
  const t = e.start ? `${e.start}${e.end ? "–" + e.end : ""}` : "";
  return `<li data-editentry="${esc(e.id)}"><span class="dot" style="--c:${colorOf(e.project)}"></span>
    <span class="ebody"><span>${esc(pname(e.project))}</span>${e.task ? `<span class="muted small"> / ${esc(tname(e.task))}</span>` : ""}
    ${e.memo || e.with || e.while ? `<div class="ememo">${[e.memo, e.with && "誰と: " + e.with, e.while && "ながら"].filter(Boolean).map(esc).join("・")}</div>` : ""}</span>
    <span class="etime">${t}</span><span class="ehours">${h(e.hours)}h</span></li>
    ${ui.editEntry === e.id ? `<li class="editli">${entryEditForm(e)}</li>` : ""}`;
}
const contractRow = R => r => {
  const pct = r.ratio == null ? "-" : Math.round(r.ratio * 100) + "%";
  const scale = Math.max(1, r.ratio || 0);
  const w = r.ratio == null ? 0 : r.ratio / scale * 100;
  const showPace = r.pace_planned != null && r.planned;
  return `<div class="crow${r.active ? "" : " archived"}">
    <div class="head"><div><span class="name">${esc(r.name)}</span><span class="ctype">${esc(r.contract)}</span></div>
    <div class="nums"><b>${h(r.actual)}h</b> / ${h(r.planned)}h <span class="pill ${cls(r.ratio)}">${pct}</span></div></div>
    <div class="meter"><div class="${cls(r.ratio)}" style="width:${w}%"></div>
      ${scale > 1 ? `<i class="mark" style="left:${100 / scale}%"></i>` : ""}
      ${showPace ? `<i class="mark pace" style="left:${R.pace / scale * 100}%"></i>` : ""}</div>
    <div class="sub">${r.diff > 0 ? "+" : ""}${h(r.diff)}h・${h(r.actual_days)}日相当${showPace ? `・今日までの目安 ${h(r.pace_planned)}h` : ""}</div></div>`;
};

// ----- 受け箱 -----
function renderInbox() {
  const items = [...D().inbox].sort((a, b) => (b.created || "").localeCompare(a.created || ""));
  $("#inboxCount").textContent = items.length ? `${items.length}件` : "";
  $("#inboxList").innerHTML = items.length ? items.map(i => `<li><div class="itext">${esc(i.text)}</div>
    <div class="iact"><span class="when">${i.created ? shortDate(i.created.slice(0, 10)) + " " + i.created.slice(11, 16) : ""}${i.source === "shortcut" ? "・音声" : ""}</span>
    <button data-convert="${esc(i.id)}">タスクにする</button><button data-inbox-entry="${esc(i.id)}">時間の記録へ</button><button class="link" data-delinbox="${esc(i.id)}" aria-label="削除">✕</button></div>
    ${ui.convert === i.id ? `<div class="edit">${taskEditForm({ id: "", status: "next", ...V.suggestFromText(i.text, D(), today()) }, i.id)}</div>` : ""}</li>`).join("")
    : `<li class="empty">空です。思いついたことは右下の ＋ からいつでも。</li>`;
}

// ----- タスク -----
function taskEditForm(t, fromInbox = "") {
  const st = t.status || "next";
  return `<form class="grid edit" data-taskform="${esc(t.id)}" data-frominbox="${esc(fromInbox)}">
    <label class="full">タスク<input name="title" value="${esc(t.title)}" required></label>
    <label>プロジェクト<select name="project">${projectOptions(t.project, { blank: true })}</select></label>
    <label>状態<select name="status">${Object.entries(K.TASK_STATUS).filter(([k]) => k !== "done" || t.id).map(([k, v]) => `<option value="${k}"${k === st ? " selected" : ""}>${v}</option>`).join("")}</select></label>
    <label>予定日（予定のとき）<input type="date" name="date" value="${esc(t.date || "")}"></label>
    <label>期限<input type="date" name="due" value="${esc(t.due || "")}"></label>
    <label>長さ<select name="estimate"><option value="">—</option>${Object.entries(K.ESTIMATES).map(([k, v]) => `<option value="${k}"${String(t.estimate) === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>
    <label>道具<select name="tool"><option value="">—</option>${Object.entries(K.TOOLS).map(([k, v]) => `<option value="${k}"${t.tool === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>
    <label class="full">メモ<input name="note" value="${esc(t.note || "")}"></label>
    <div class="full row"><button class="primary">${t.id ? "保存" : "タスクにする"}</button><button type="button" data-cancel>閉じる</button>
    ${t.id ? `<button type="button" class="link" data-deltask="${esc(t.id)}" style="margin-left:auto">削除</button>` : ""}</div></form>`;
}
function renderTasks() {
  $$("#taskSeg button").forEach(b => b.classList.toggle("on", b.dataset.s === ui.taskStatus));
  $("#taskTool").value = ui.taskTool;
  let ts = D().tasks.filter(t => t.status === ui.taskStatus && (!ui.taskTool || !t.tool || t.tool === ui.taskTool));
  if (ui.taskStatus === "done") ts = ts.sort((a, b) => (b.done_at || "").localeCompare(a.done_at || "")).slice(0, 50);
  else ts = ts.sort((a, b) => (a.date || a.due || "9999").localeCompare(b.date || b.due || "9999"));
  const groups = new Map();
  for (const t of ts) { const k = t.project || ""; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
  const order = [...groups.keys()].sort((a, b) => {
    const ai = D().areas.findIndex(x => x.id === pmap()[a]?.area), bi = D().areas.findIndex(x => x.id === pmap()[b]?.area);
    return (a === "") - (b === "") || ai - bi || pname(a).localeCompare(pname(b));
  });
  $("#taskGroups").innerHTML = ts.length ? order.map(k => `<div class="card group"><h3><span class="dot" style="--c:${colorOf(k)}"></span>${esc(k ? pname(k) : "プロジェクトなし")}</h3>
    <ul class="tasks">${groups.get(k).map(t => taskLi(t, { showProject: false })).join("")}</ul></div>`).join("")
    : `<div class="card empty">${K.TASK_STATUS[ui.taskStatus]}のタスクはありません。</div>`;
  renderProjects();
}
function projectEditForm(p) {
  const c = p.contract || {};
  return `<form class="grid edit" data-projectform="${esc(p.id)}">
    <label class="full">名前<input name="name" value="${esc(p.name)}" required></label>
    <label>領域<select name="area">${areaOptions(p.area)}</select></label>
    <label>状態<select name="status"><option value="active"${p.status === "active" ? " selected" : ""}>進行中</option><option value="paused"${p.status === "paused" ? " selected" : ""}>保留</option><option value="done"${p.status === "done" ? " selected" : ""}>完了</option></select></label>
    <label>契約<select name="ctype"><option value="">契約なし</option>${Object.entries(K.CONTRACT_TYPES).map(([k, v]) => `<option value="${k}"${c.type === k ? " selected" : ""}>${v[2].replace("{n}", "N")}</option>`).join("")}</select></label>
    <label>N<input name="amount" type="number" inputmode="decimal" step="0.25" min="0" value="${c.amount ?? ""}"></label>
    <label>契約開始<input name="cstart" type="date" value="${esc(c.start || "")}"></label>
    <label>契約終了<input name="cend" type="date" value="${esc(c.end || "")}"></label>
    <label class="full">お金の位置づけ<select name="money"><option value="">—</option>${Object.entries(K.MONEY).map(([k, v]) => `<option value="${k}"${p.money === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>
    <div class="full row"><button class="primary">保存</button><button type="button" data-cancel>閉じる</button></div></form>`;
}
function renderProjects() {
  const ps = D().projects;
  $("#projectList").innerHTML = ps.length ? D().areas.map(a => {
    const inA = ps.filter(p => p.area === a.id).sort((x, y) => (x.status === "done") - (y.status === "done"));
    if (!inA.length) return "";
    return `<div style="margin-bottom:8px"><h3 class="small muted" style="margin:6px 0 0;display:flex;gap:6px;align-items:center"><span class="dot" style="--c:${a.color}"></span>${esc(a.name)}</h3>` +
      inA.map(p => `<div class="prow${p.status === "done" ? " archived" : ""}"><span class="pname" data-editproject="${esc(p.id)}">${esc(p.name)}</span>
        ${p.contract ? `<span class="chip">${esc(K.contractLabel(p.contract))}</span>` : ""}${p.money ? `<span class="chip">${K.MONEY[p.money]}</span>` : ""}
        ${p.status !== "active" ? `<span class="chip">${p.status === "paused" ? "保留" : "完了"}</span>` : ""}
        <button class="link" data-editproject="${esc(p.id)}">編集</button></div>
        ${ui.editProject === p.id ? projectEditForm(p) : ""}`).join("") + `</div>`;
  }).join("") : `<p class="muted small">まだありません。クライアント案件は「契約がある」にチェックして追加すると、契約との差が見られます。</p>`;
}

// ----- 時間 -----
function entryEditForm(e) {
  return `<form class="grid edit" data-entryform="${esc(e.id)}">
    <label>日付<input type="date" name="date" value="${esc(e.date)}" required></label>
    <label>プロジェクト<select name="project">${projectOptions(e.project, { includeDone: true })}</select></label>
    <label>時間<input name="hours" value="${h(e.hours)}" inputmode="decimal"></label>
    <label>開始〜終了<span class="row nowrap"><input type="time" name="start" value="${esc(e.start)}" step="900"><input type="time" name="end" value="${esc(e.end)}" step="900"></span></label>
    <label class="full">メモ<input name="memo" value="${esc(e.memo)}"></label>
    <label>誰と<input name="with" value="${esc(e.with)}"></label>
    <label><span><input type="checkbox" name="while"${e.while ? " checked" : ""}> ながら</span></label>
    <div class="full row"><button class="primary">保存</button><button type="button" data-cancel>閉じる</button>
    <button type="button" class="link" data-delentry="${esc(e.id)}" style="margin-left:auto">削除</button></div></form>`;
}
function timeRange() { return K.periodRange(ui.period, ui.anchor || today()); }
function renderTime() {
  const [start, end] = timeRange();
  S?.ensureMonths(K.monthsBetween(start, end)).catch(e => toast(e.message));
  $$("#periodSeg button").forEach(b => b.classList.toggle("on", b.dataset.p === ui.period));
  $("#plabel").textContent = K.periodLabel(ui.period, start);
  const sum = K.areaSummary(D(), start, end, today());
  $("#periodTotal").textContent = `${h(sum.total)}時間`;
  const base = Math.max(sum.awake, sum.total) || 1;
  $("#areaBar").innerHTML = sum.areas.filter(a => a.hours).map(a => `<div style="width:${a.hours / base * 100}%;background:${a.color}" title="${esc(a.name)} ${h(a.hours)}h"></div>`).join("")
    + (sum.other ? `<div style="width:${sum.other / base * 100}%;background:var(--muted)"></div>` : "");
  $("#areaLegend").innerHTML = sum.areas.filter(a => a.hours).map(a => `<li><span class="dot" style="--c:${a.color}"></span>${esc(a.name)}<b>${h(a.hours)}h</b></li>`).join("")
    + (sum.other ? `<li><span class="dot" style="--c:var(--muted)"></span>その他<b>${h(sum.other)}h</b></li>` : "")
    + (sum.awake ? `<li class="muted"><span class="dot"></span>未記録<b>${h(sum.unrecorded)}h</b></li>` : "")
    + (sum.while ? `<li class="muted">うち「ながら」<b>${h(sum.while)}h</b></li>` : "")
    || `<li class="muted">この期間の記録はありません。</li>`;
  $("#projLegend").innerHTML = sum.projects.map(p => `<li><span class="dot" style="--c:${colorOf(p.id)}"></span>${esc(p.name)}<b>${h(p.hours)}h</b></li>`).join("");
  const R = K.contractReport(D(), ui.period, ui.anchor || today(), today());
  $("#contractCard").hidden = !R.rows.length;
  $("#contractRows").innerHTML = R.rows.map(contractRow(R)).join("") + (R.rows.length > 1 ? `<div class="sub" style="margin-top:8px"><b>合計 ${h(R.total_actual)}h / 契約 ${h(R.total_planned)}h</b></div>` : "");
  $("#hpd").textContent = D().settings.hours_per_day;
  const es = D().entries.filter(e => start <= e.date && e.date <= end).sort((a, b) => b.date.localeCompare(a.date) || (a.start || "99").localeCompare(b.start || "99"));
  const days = [...new Set(es.map(e => e.date))];
  $("#entryList").innerHTML = days.length ? days.map(d => {
    const de = es.filter(e => e.date === d);
    return `<div class="daygroup"><h3><span>${K.periodLabel("day", d)}</span><span>${h(de.reduce((a, e) => a + e.hours, 0))}h</span></h3><ul class="elist">${de.map(entryLi).join("")}</ul></div>`;
  }).join("") : `<p class="empty">この期間の記録はありません。</p>`;
  setOptions($("#exportProject"), `<option value="">すべてのプロジェクト</option>` + projectOptions("", { includeDone: true }).replace(/ selected/g, ""));
  const f = $("#entryForm");
  if (!f.date.value) f.date.value = today();
  setOptions($("#entryTask"), `<option value="">（なし）</option>` + D().tasks.filter(t => t.project === f.project.value && t.status !== "done").map(t => `<option value="${esc(t.id)}">${esc(t.title)}</option>`).join(""));
}

// ----- 設定 -----
function defaultOwner() { const m = location.hostname.match(/^([^.]+)\.github\.io$/); return m ? m[1] : ""; }
function renderSettings() {
  const cfg = loadCfg();
  const f = $("#setupForm");
  if (!f.owner.value) f.owner.value = cfg?.owner || defaultOwner();
  if (!f.repo.value) f.repo.value = cfg?.repo || "kadou-kanri";
  if (!f.branch.value) f.branch.value = cfg?.branch || "main";
  f.token.required = !cfg?.token;
  const owner = f.owner.value;
  $("#tokenLink").href = "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({
    name: "kadou-app", description: "暮らしと仕事アプリ用（kadou-kanri のデータ読み書き）", ...(owner ? { target_name: owner } : {}), expires_in: "365", contents: "write" });
  const base = location.origin + location.pathname;
  $("#shortcutUrl").textContent = base + "?add=";
  $("#nightUrl").textContent = base + "?tab=time";
  $("#areaSettings").innerHTML = D().areas.map(a => `<li><span class="dot" style="--c:${a.color}"></span>${esc(a.name)}</li>`).join("");
}

// ---------- 接続設定 ----------
function loadCfg() { try { return JSON.parse(LS.get("config") || "null"); } catch (e) { return null; } }
function setupLink(cfg) {
  const b = btoa(unescape(encodeURIComponent(JSON.stringify(cfg)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return location.origin + location.pathname + "#setup=" + b;
}
function readSetupHash() {
  const m = location.hash.match(/^#setup=(.+)$/);
  if (!m) return;
  try {
    const cfg = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, "+").replace(/_/g, "/")))));
    LS.set("config", JSON.stringify(cfg)); toast("設定を読み込みました");
  } catch (e) { toast("設定リンクが読み取れませんでした"); }
  history.replaceState(null, "", location.pathname + location.search);
}
function connect(cfg) {
  const store = new GitHubStore(cfg);
  S = new Sync(store, () => render());
  S.onDropped = list => toast("反映できなかった変更があります: " + list[0].error);
  return reload();
}
async function reload() {
  if (!S) return;
  try {
    const [s, e] = timeRange();
    await S.load(K.monthsBetween(K.addDays(today(), -62), today()).concat(K.monthsBetween(s, e)));
    S.error = ""; S.loadedAt = Date.now();
    await S.flush();
  } catch (e) { S.error = e.message.length > 40 ? "同期できません" : e.message; toast(e.message); }
  render(true);
}

// ---------- イベント ----------
function go(tab) { ui.tab = tab; LS.set("tab", tab); ui.editTask = ui.editEntry = ui.editProject = ui.convert = null; render(true); window.scrollTo(0, 0); }
document.addEventListener("click", async e => {
  const b = e.target.closest("button, [data-edittask], [data-editentry], [data-editproject]");
  if (!b) return;
  const d = b.dataset;
  if (d.tab) return go(d.tab);
  if (d.start) return startTimer(d.start);
  if (d.starttask) { const t = D().tasks.find(x => x.id === d.starttask); return startTimer(t.project, t.id); }
  if (b.id === "stopBtn") return stopTimer();
  if (b.id === "alKeep") { LS.set("timerOk", D().timer.start); return render(true); }
  if (b.id === "alStop") {
    const t = $("#alTime").value, dt = $("#alDate").value;
    if (!t) { toast("止める時刻を入れてください"); return; }
    return stopTimer({ endDate: dt, endTime: t });
  }
  if (d.s && b.closest("#taskSeg")) { ui.taskStatus = d.s; return render(true); }
  if (d.p && b.closest("#periodSeg")) { ui.period = d.p; LS.set("period", d.p); ui.anchor = null; return render(true); }
  if (d.done) { const t = D().tasks.find(x => x.id === d.done); return setTaskDone(d.done, t.status !== "done"); }
  if (d.edittask != null && !e.target.closest("button")) { ui.editTask = ui.editTask === d.edittask ? null : d.edittask; return render(true); }
  if (d.editentry != null && !e.target.closest("button") && !e.target.closest(".edit")) { ui.editEntry = ui.editEntry === d.editentry ? null : d.editentry; return render(true); }
  if (d.editproject) { ui.editProject = ui.editProject === d.editproject ? null : d.editproject; return render(true); }
  if (d.cancel != null) { ui.editTask = ui.editEntry = ui.editProject = ui.convert = null; return render(true); }
  if (d.convert) { ui.convert = ui.convert === d.convert ? null : d.convert; return render(true); }
  if (d.inboxEntry) {
    const it = D().inbox.find(x => x.id === d.inboxEntry);
    go("time"); const f = $("#entryForm"); f.memo.value = it.text; f.dataset.frominbox = it.id; f.hours.focus(); return;
  }
  if (d.delinbox) { const it = D().inbox.find(x => x.id === d.delinbox); return commit({ type: "inbox.delete", id: d.delinbox }, `受け箱から削除: ${it.text.slice(0, 30)}`); }
  if (d.deltask) {
    const t = D().tasks.find(x => x.id === d.deltask);
    if (!confirm(`「${t.title}」を削除しますか？`)) return;
    ui.editTask = null; return commit({ type: "task.delete", id: d.deltask }, `タスク削除: ${t.title}`);
  }
  if (d.delentry) {
    const en = D().entries.find(x => x.id === d.delentry);
    if (!confirm(`${en.date} ${pname(en.project)} ${h(en.hours)}h を削除しますか？`)) return;
    ui.editEntry = null; return commit({ type: "entry.delete", id: en.id, date: en.date }, `稼働記録を削除: ${en.date} ${pname(en.project)} ${K.fmtNum(en.hours)}h`);
  }
  if (b.closest(".chips")) {
    const f = b.closest("form");
    if (d.d != null) f.date.value = K.addDays(today(), -Number(d.d));
    if (d.h != null) { f.hours.value = d.h; f.start.value = ""; f.end.value = ""; }
    return;
  }
  if (b.id === "prev" || b.id === "next") { ui.anchor = K.shiftPeriod(ui.period, timeRange()[0], b.id === "prev" ? -1 : 1); return render(true); }
  if (b.id === "now") { ui.anchor = null; return render(true); }
  if (b.id === "refresh") { toast("読み込み中…"); return reload(); }
  if (b.id === "talk") return toggleListening();
  if (b.id === "kbd") return openQuick();
  if (d.fixsaid) return openFixer(d.fixsaid);
  if (b.closest("#fixBody")) return fixerClick(b);
  if (b.id === "exportBtn") {
    const [s, en] = timeRange(); const pid = $("#exportProject").value;
    const csv = "﻿" + K.exportCSV(D(), s, en, pid);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `稼働記録_${pid ? pname(pid) + "_" : ""}${s}_${en}.csv`; a.click();
    return;
  }
  if (b.id === "copyLink") {
    const cfg = loadCfg(); if (!cfg) { toast("先に接続してください"); return; }
    const link = setupLink(cfg);
    try { await navigator.clipboard.writeText(link); toast("コピーしました。自分のスマホにだけ送ってください"); }
    catch (err) { prompt("このリンクを自分の別の端末で開いてください", link); }
    return;
  }
  if (b.id === "logout") {
    if (!confirm("この端末から接続設定（トークン）を削除しますか？データは消えません。")) return;
    ["config", "cache", "queue"].forEach(LS.del); location.reload();
  }
});

$("#taskTool").addEventListener("change", e => { ui.taskTool = e.target.value; render(true); });
$("#entryForm [name=project]").addEventListener("change", () => render(true));
$("#projectForm [name=hasContract]").addEventListener("change", e => { $(".contractFields").hidden = !e.target.checked; });
$("#projectForm [name=area]").addEventListener("change", e => { $(".moneyField").hidden = e.target.value !== "community"; });

document.addEventListener("submit", async e => {
  const f = e.target;
  if (f.id === "quickForm") return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f));
  try {
    if (f.id === "inboxForm") {
      const n = await addInbox($("#inboxText").value);
      if (n) { $("#inboxText").value = ""; LS.del("draft.inbox"); toast(`${n}件 入れました`); }
      return;
    }
    if (f.id === "taskForm") {
      const task = { id: K.newId(ids(D().tasks)), title: v.title.trim(), project: v.project, status: v.status, created: today() };
      if (v.status === "scheduled") task.date = today();
      await commit({ type: "task.add", task }, `タスク追加: ${task.title}`);
      f.title.value = ""; toast(v.status === "scheduled" ? "今日の予定に追加しました（日付は編集で変更）" : "追加しました");
      return;
    }
    if (f.dataset.taskform != null) {
      const patch = { title: v.title.trim(), project: v.project, status: v.status, date: v.date, due: v.due, estimate: v.estimate ? Number(v.estimate) : "", tool: v.tool, note: v.note.trim() };
      if (patch.status === "scheduled" && !patch.date) patch.date = today();
      if (!patch.title) throw new Error("タスク名を入れてください");
      if (f.dataset.taskform) {
        const t = D().tasks.find(x => x.id === f.dataset.taskform);
        if (patch.status === "done" && t.status !== "done") { patch.done_at = today(); patch.prev_status = t.status; }
        ui.editTask = null;
        await commit({ type: "task.update", id: t.id, patch }, `タスク更新: ${patch.title}`);
      } else {
        const task = { id: K.newId(ids(D().tasks)), ...patch, created: today() };
        ui.convert = null;
        await commit({ type: "task.add", task }, `タスク追加: ${task.title}`);
        if (f.dataset.frominbox) await commit({ type: "inbox.delete", id: f.dataset.frominbox }, `受け箱を整理: ${task.title.slice(0, 30)}`);
        toast("タスクにしました");
      }
      return;
    }
    if (f.id === "entryForm" || f.dataset.entryform) {
      let hours = v.hours ? K.parseHours(v.hours) : null;
      if (v.start && v.end && !hours) hours = K.spanHours(v.start, v.end);
      if (!hours) throw new Error("時間か、開始と終了を入れてください");
      if (!v.project) throw new Error("プロジェクトを選んでください");
      const fields = { date: v.date, project: v.project, hours, start: v.start || "", end: v.end || "", memo: (v.memo || "").trim(), with: (v.with || "").trim(), while: !!v.while };
      if (f.id === "entryForm") {
        const entry = { id: K.newId(ids(D().entries)), task: v.task || "", source: "manual", ...fields };
        await commit({ type: "entry.add", entry }, `稼働記録: ${entry.date} ${pname(entry.project)} ${K.fmtNum(hours)}h`);
        if (f.dataset.frominbox) { await commit({ type: "inbox.delete", id: f.dataset.frominbox }, "受け箱を整理（時間の記録へ）"); delete f.dataset.frominbox; }
        ["hours", "start", "end", "memo", "with"].forEach(k => f[k].value = ""); f.while.checked = false; f.task.value = "";
        ["date", "project", "hours", "start", "end", "memo", "with"].forEach(k => LS.del("draft.entry." + k));
        const [s, en] = timeRange();
        if (entry.date < s || entry.date > en) ui.anchor = entry.date;
        toast(`記録しました: ${pname(entry.project)} ${h(hours)}h`);
      } else {
        const old = D().entries.find(x => x.id === f.dataset.entryform);
        ui.editEntry = null;
        if (K.monthKey(old.date) === K.monthKey(fields.date)) {
          await commit({ type: "entry.update", id: old.id, date: old.date, patch: fields }, `稼働記録を修正: ${fields.date} ${pname(fields.project)}`);
        } else { // 月をまたいで日付を変えたときはファイルを移す
          await commit({ type: "entry.delete", id: old.id, date: old.date }, `稼働記録を移動: ${old.date} → ${fields.date}`);
          await commit({ type: "entry.add", entry: { ...old, ...fields } }, `稼働記録を移動: ${old.date} → ${fields.date}`);
        }
        toast("保存しました");
      }
      render(true);
      return;
    }
    if (f.id === "projectForm" || f.dataset.projectform) {
      const name = v.name.trim();
      if (!name) throw new Error("名前を入れてください");
      const ctype = f.id === "projectForm" ? (v.hasContract ? v.ctype : "") : v.ctype;
      let contract = null;
      if (ctype) {
        const amount = Number(v.amount);
        if (!(amount > 0)) throw new Error("契約量 N を入れてください");
        contract = { type: ctype, amount, ...(v.cstart ? { start: v.cstart } : {}), ...(v.cend ? { end: v.cend } : {}) };
      }
      if (f.id === "projectForm") {
        const project = { id: K.slugFor(name, ids(D().projects)), name, area: v.area, status: v.status, contract, money: v.money || "", created: today() };
        await commit({ type: "project.add", project }, `プロジェクト追加: ${name}`);
        f.reset(); $(".contractFields").hidden = true; $(".moneyField").hidden = true; $("#addProject").open = false;
        toast("追加しました");
      } else {
        ui.editProject = null;
        await commit({ type: "project.update", id: f.dataset.projectform, patch: { name, area: v.area, status: v.status, contract, money: v.money || "" } }, `プロジェクト更新: ${name}`);
        toast("保存しました");
      }
      return;
    }
    if (f.id === "setupForm") {
      const old = loadCfg();
      const cfg = { owner: v.owner.trim(), repo: v.repo.trim(), branch: v.branch.trim() || "main", token: v.token.trim() || old?.token || "" };
      $("#setupMsg").textContent = "接続を確認中…";
      try { await new GitHubStore(cfg).check(); }
      catch (err) { $("#setupMsg").textContent = err.message; return; }
      LS.set("config", JSON.stringify(cfg)); f.token.value = ""; $("#setupMsg").textContent = "";
      await connect(cfg);
      toast("接続しました"); go("today");
    }
  } catch (err) { toast(err.message); }
});

// 受け箱のすばやい入力（＋ボタン、PC では N キー）
function openQuick() { const dlg = $("#quick"); $("#quickText").value = LS.get("draft.quick") || ""; dlg.showModal(); setTimeout(() => $("#quickText").focus(), 50); }
$("#quick").addEventListener("close", async () => {
  if ($("#quick").returnValue !== "ok") return;
  const lines = $("#quickText").value.split(/\n+/).map(x => x.trim()).filter(Boolean);
  LS.del("draft.quick"); $("#quickText").value = "";
  for (const line of lines) await handleSpeech(line);
});
$("#quickText").addEventListener("keydown", e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { $("#quick").returnValue = "ok"; $("#quick").close("ok"); } });
document.addEventListener("keydown", e => {
  if (e.target.closest("input, textarea, select, dialog") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "n" || e.key === "N") { e.preventDefault(); openQuick(); }
});

// 下書きの自動保存（途中で閉じても消えない）
const drafts = [["#inboxText", "draft.inbox"], ["#quickText", "draft.quick"]];
for (const k of ["date", "project", "hours", "start", "end", "memo", "with"]) drafts.push([`#entryForm [name=${k}]`, "draft.entry." + k]);
for (const [sel, key] of drafts) {
  const el = $(sel);
  el.addEventListener("input", () => LS.set(key, el.value));
  el.addEventListener("change", () => LS.set(key, el.value));
}
function restoreDrafts() {
  for (const [sel, key] of drafts) { const v = LS.get(key); if (v != null && v !== "") $(sel).value = v; }
}
document.addEventListener("focusout", () => setTimeout(() => { if (ui.dirty && !document.activeElement?.closest(".edit")) render(); }, 0));

// ---------- 声で入れる ----------
// 「さっき話したこと」はこの端末だけに残す（直す・取り消すための控え）
const said = { list: (() => { try { return JSON.parse(LS.get("said") || "[]"); } catch (e) { return []; } })() };
const saveSaid = () => LS.set("said", JSON.stringify(said.list.slice(0, 30)));
const WDC = d => "月火水木金土日"[K.weekday(d)];
const KIND_LABEL = { task: "タスク", entry: "記録", inbox: "受け箱", timer: "計測", none: "—" };

function renderSaid() {
  const td = today();
  const items = said.list.filter(x => x.at.slice(0, 10) >= K.addDays(td, -1)).slice(0, 6);
  $("#saidList").innerHTML = items.length ? items.map(x => `<li class="${x.gone ? "gone" : ""}"><p class="q">「${esc(x.text)}」</p>
    <div class="r"><span class="what"><span class="kind">${KIND_LABEL[x.kind] || ""}</span>${esc(x.what || "")}${x.gone ? "（取り消し）" : ""}</span>
    ${x.gone || x.kind === "none" ? "" : `<button class="fix" data-fixsaid="${esc(x.id)}">直す</button>`}</div></li>`).join("")
    : `<li class="empty">話した内容がここに並びます。違っていたら「直す」か、続けて「それB社じゃなくてC社」と話せば直せます。</li>`;
}

async function ensureAreaProject(area) {
  if (!area) return "";
  if (D().projects.some(p => p.id === area)) return area;
  const a = amap()[area];
  await commit({ type: "project.add", project: { id: area, name: a.name, area, status: "active", contract: null, money: "", created: today() } }, `プロジェクト追加: ${a.name}`);
  return area;
}
const resolveProject = async r => r.project || (r.area ? ensureAreaProject(r.area) : "");

async function perform(item, r) {
  item.parsed = r;
  item.gone = false;
  if (r.kind === "timer.start") {
    const pid = await resolveProject(r);
    if (!pid) { r = { ...r, kind: "inbox" }; }
    else {
      await startTimer(pid);
      Object.assign(item, { kind: "timer", ref: { type: "timer", start: D().timer?.start }, what: `${pname(pid)} を計測中` });
      return;
    }
  }
  if (r.kind === "timer.stop") {
    if (!D().timer) { Object.assign(item, { kind: "none", ref: null, what: "動いているタイマーはありません" }); return; }
    const entry = await stopTimer({ silent: true });
    Object.assign(item, entry ? { kind: "entry", ref: { type: "entry", id: entry.id, date: entry.date }, what: `${pname(entry.project)} ${h(entry.hours)}h を記録` }
      : { kind: "none", ref: null, what: "5分未満なので記録しませんでした" });
    return;
  }
  if (r.kind === "entry") {
    const pid = await resolveProject(r);
    if (pid) {
      const entry = { id: K.newId(ids(D().entries)), date: r.date || today(), project: pid, task: "", hours: r.hours || 1, start: r.start || "", end: r.end || "",
        memo: r.memo ?? "", source: "voice", while: false, with: "" };
      await commit({ type: "entry.add", entry }, `稼働記録: ${entry.date} ${pname(pid)} ${K.fmtNum(entry.hours)}h（声）`);
      Object.assign(item, { kind: "entry", ref: { type: "entry", id: entry.id, date: entry.date },
        what: `${pname(pid)} ${h(entry.hours)}h${entry.start ? ` · ${entry.start}〜${entry.end}` : ""}${entry.date !== today() ? ` · ${shortDate(entry.date)}` : ""}` });
      return;
    }
    r = { ...r, kind: "inbox", note: `${h(r.hours)}h・どのプロジェクトか分からないので受け箱へ` };
  }
  if (r.kind === "task") {
    const pid = await resolveProject(r);
    const task = { id: K.newId(ids(D().tasks)), title: r.title || item.text, project: pid, status: "next", due: r.due || "", created: today() };
    await commit({ type: "task.add", task }, `タスク追加: ${task.title}（声）`);
    Object.assign(item, { kind: "task", ref: { type: "task", id: task.id }, what: `${task.title}${pid ? ` · ${pname(pid)}` : ""}${task.due ? ` · ${shortDate(task.due)} ${WDC(task.due)}` : ""}` });
    return;
  }
  const id = K.newId(ids(D().inbox));
  await commit({ type: "inbox.add", item: { id, text: item.text, created: item.at, source: "voice" } }, `受け箱: ${item.text.slice(0, 30)}（声）`);
  Object.assign(item, { kind: "inbox", ref: { type: "inbox", id }, what: r.note || (r.project ? pname(r.project) : r.area ? amap()[r.area].name : "あとで整理") });
}

async function undoRef(item) {
  const ref = item.ref;
  if (!ref) return;
  if (ref.type === "entry" && D().entries.some(e => e.id === ref.id)) await commit({ type: "entry.delete", id: ref.id, date: ref.date }, "声の記録を取り消し");
  if (ref.type === "task" && D().tasks.some(t => t.id === ref.id)) await commit({ type: "task.delete", id: ref.id }, "声のタスクを取り消し");
  if (ref.type === "inbox" && D().inbox.some(t => t.id === ref.id)) await commit({ type: "inbox.delete", id: ref.id }, "声の受け箱を取り消し");
  if (ref.type === "timer" && D().timer && D().timer.start === ref.start) await commit({ type: "timer.set", timer: null }, "タイマーを取り消し");
}
async function undoSaid(item) { await undoRef(item); item.gone = true; saveSaid(); render(true); toast("取り消しました"); }
// 種類を変える（タスク ⇄ 記録 ⇄ 受け箱）
async function convertSaid(item, to, patch = {}) {
  const base = item.parsed || {};
  const r = { ...base, ...patch, kind: to };
  if (to === "task" && !r.title) r.title = item.text;
  if (to === "entry") { r.hours = r.hours || 1; r.date = r.date || item.at.slice(0, 10); r.memo = r.memo ?? item.text; }
  await undoRef(item);
  await perform(item, r);
  saveSaid(); render(true);
}
// 中身を直す（プロジェクト・時間・期限・日付）
async function patchSaid(item, patch) {
  if (patch.area && !patch.project) patch.project = await ensureAreaProject(patch.area);
  const ref = item.ref;
  if (ref?.type === "entry") {
    const p = {};
    if (patch.project) p.project = patch.project;
    if (patch.hours) p.hours = patch.hours;
    if (patch.date && patch.date.slice(0, 7) === ref.date.slice(0, 7)) p.date = patch.date;
    else if (patch.date) return convertSaid(item, "entry", patch);
    await commit({ type: "entry.update", id: ref.id, date: ref.date, patch: p }, "声の記録を修正");
    if (p.date) ref.date = p.date;
    const e = D().entries.find(x => x.id === ref.id);
    item.parsed = { ...item.parsed, ...patch };
    item.what = `${pname(e.project)} ${h(e.hours)}h${e.start ? ` · ${e.start}〜${e.end}` : ""}${e.date !== today() ? ` · ${shortDate(e.date)}` : ""}`;
  } else if (ref?.type === "task") {
    const p = {};
    if (patch.project != null) p.project = patch.project;
    if (patch.due != null) p.due = patch.due;
    await commit({ type: "task.update", id: ref.id, patch: p }, "声のタスクを修正");
    const t = D().tasks.find(x => x.id === ref.id);
    item.parsed = { ...item.parsed, ...patch };
    item.what = `${t.title}${t.project ? ` · ${pname(t.project)}` : ""}${t.due ? ` · ${shortDate(t.due)} ${WDC(t.due)}` : ""}`;
  } else if (ref?.type === "timer" && patch.project) {
    const t = D().timer;
    if (t && t.start === ref.start) await commit({ type: "timer.set", timer: { ...t, project: patch.project } }, "タイマーのプロジェクトを修正");
    item.what = `${pname(patch.project)} を計測中`;
  } else if (item.kind === "inbox") {
    if (item.parsed?.hours && patch.project) return convertSaid(item, "entry", patch);
    item.parsed = { ...item.parsed, ...patch };
    item.what = patch.project ? pname(patch.project) : item.what;
  }
  saveSaid(); render(true);
}

async function handleSpeech(text) {
  text = String(text || "").trim();
  if (!text) return;
  if (!S) { toast("先に設定で GitHub に接続してください"); return; }
  const last = said.list.find(x => !x.gone && x.kind !== "none") || null;
  const r = V.interpret(text, D(), { today: today(), now: nowTime(), last });
  if (!r) return;
  if (r.kind === "undo") { if (last) await undoSaid(last); else toast("取り消すものがありません"); return; }
  if (r.kind === "fix") {
    if (r.to) await convertSaid(last, r.to); else await patchSaid(last, r.patch);
    toast("直しました"); return;
  }
  const item = { id: K.newId(), text, at: `${today()}T${nowTime()}` };
  await perform(item, r);
  said.list.unshift(item); saveSaid();
  if (ui.tab !== "today") toast(`${KIND_LABEL[item.kind]}: ${item.what}`);
  render(true);
}

// 直すシート
let fixing = null;
function openFixer(id) { fixing = said.list.find(x => x.id === id); if (!fixing) return; renderFixer(); $("#fixer").showModal(); }
function renderFixer() {
  const x = fixing, td = today();
  const cur = x.ref?.type === "entry" ? D().entries.find(e => e.id === x.ref.id) : x.ref?.type === "task" ? D().tasks.find(t => t.id === x.ref.id) : null;
  const curProject = cur?.project || (x.ref?.type === "timer" ? D().timer?.project : "") || x.parsed?.project || "";
  const projs = K.recentProjects(D(), 8);
  if (curProject && !projs.some(p => p.id === curProject) && pmap()[curProject]) projs.unshift(pmap()[curProject]);
  const kindBtns = ["task", "entry", "inbox"].map(k => `<button data-fk="${k}" class="${x.kind === k ? "on" : ""}">${KIND_LABEL[k]}</button>`).join("");
  let extra = "";
  if (x.kind === "entry" && cur) {
    extra = `<div class="fixsec"><p class="eyebrow">時間</p><div class="chips">${[0.25, 0.5, 1, 1.5, 2, 3, 4, 8].map(v => `<button data-fh="${v}" class="${cur.hours === v ? "on" : ""}">${h(v)}h</button>`).join("")}</div></div>
      <div class="fixsec"><p class="eyebrow">日付</p><div class="chips">${[0, 1, 2].map(n => { const d = K.addDays(td, -n); return `<button data-fdate="${d}" class="${cur.date === d ? "on" : ""}">${["今日", "昨日", "おととい"][n]}</button>`; }).join("")}</div></div>`;
  }
  if (x.kind === "task" && cur) {
    const fri = K.addDays(td, (4 - K.weekday(td) + 7) % 7);
    extra = `<div class="fixsec"><p class="eyebrow">期限</p><div class="chips">${[["今日", td], ["明日", K.addDays(td, 1)], [`金曜 ${shortDate(fri)}`, fri], ["来週", K.addDays(fri, 7)], ["なし", ""]]
      .map(([l, d]) => `<button data-fd="${d}" class="${(cur.due || "") === d ? "on" : ""}">${l}</button>`).join("")}</div></div>`;
  }
  $("#fixBody").innerHTML = `<p class="fixq">「${esc(x.text)}」</p>
    <div class="fixsec"><p class="eyebrow">種類</p><div class="chips">${kindBtns}</div></div>
    ${x.kind !== "inbox" || x.parsed?.hours ? `<div class="fixsec"><p class="eyebrow">プロジェクト</p><div class="chips">${projs.map(p => `<button data-fp="${esc(p.id)}" class="${p.id === curProject ? "on" : ""}">${esc(p.name)}</button>`).join("")}
      ${D().areas.filter(a => !D().projects.some(p => p.area === a.id)).slice(0, 6).map(a => `<button data-fa="${a.id}">${esc(a.name)}</button>`).join("")}</div></div>` : ""}
    ${extra}
    <div class="row" style="margin-top:16px"><button class="primary" data-fclose>閉じる</button><button data-fundo style="margin-left:auto">取り消す</button></div>`;
}
async function fixerClick(b) {
  const d = b.dataset, x = fixing;
  if (d.fclose != null) { $("#fixer").close(); return; }
  if (d.fundo != null) { $("#fixer").close(); return undoSaid(x); }
  if (d.fk && d.fk !== x.kind) await convertSaid(x, d.fk);
  if (d.fp) await patchSaid(x, { project: d.fp });
  if (d.fa) await patchSaid(x, { area: d.fa });
  if (d.fh) await patchSaid(x, { hours: Number(d.fh) });
  if (d.fdate) await patchSaid(x, { date: d.fdate });
  if (d.fd != null) await patchSaid(x, { due: d.fd });
  renderFixer();
}

// 音声認識（Web Speech API）。使えない環境では文字入力（キーボードのマイク）に切り替える
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, finalText = "", liveTimer = null;
function showLive(text) { const l = $("#live"); l.hidden = !text; l.textContent = text; clearTimeout(liveTimer); }
function setListening(on) { $("#talk").classList.toggle("listening", on); $("#talkLabel").textContent = on ? "聞いています…（押すと終わる）" : "押して話す"; }
function toggleListening() {
  if (rec) { rec.stop(); return; }
  if (!SR) { toast("この画面では音声認識が使えないので、キーボードのマイクで話してください"); openQuick(); return; }
  try {
    rec = new SR(); rec.lang = "ja-JP"; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
  } catch (e) { rec = null; openQuick(); return; }
  finalText = "";
  rec.onresult = ev => {
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) { const r = ev.results[i]; if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript; }
    showLive(finalText + interim);
  };
  rec.onerror = ev => {
    if (ev.error === "not-allowed" || ev.error === "service-not-allowed") { toast("マイクが使えないので、文字で入力に切り替えます"); openQuick(); }
    else if (ev.error === "no-speech") toast("聞き取れませんでした。もう一度どうぞ");
    else if (ev.error !== "aborted") toast("音声認識のエラー: " + ev.error);
  };
  rec.onend = async () => {
    rec = null; setListening(false);
    const text = finalText.trim();
    if (text) { showLive(text); await handleSpeech(text); }
    liveTimer = setTimeout(() => showLive(""), 2500);
  };
  try { rec.start(); setListening(true); showLive(""); }
  catch (e) { rec = null; openQuick(); }
}
$("#fixer").addEventListener("click", e => { if (e.target === $("#fixer")) $("#fixer").close(); });

// ---------- 起動 ----------
async function handleUrl() {
  const p = new URLSearchParams(location.search);
  const add = p.get("add") ?? p.get("inbox");
  const tab = p.get("tab");
  if (add != null || tab) history.replaceState(null, "", location.pathname);
  ui.focusEntry = tab === "time";
  if (tab && ["today", "inbox", "tasks", "time", "settings"].includes(tab)) ui.tab = tab;
  if (add && add.trim()) {
    if (!S) { LS.set("draft.quick", add); toast("接続前なので下書きに残しました"); return; }
    const n = await addInbox(add, "shortcut");
    if (n) toast(`受け箱に入れました: ${add.slice(0, 20)}`);
    ui.tab = tab || "inbox";
  }
}
async function main() {
  readSetupHash();
  restoreDrafts();
  const cfg = loadCfg();
  if (cfg?.token) {
    const store = new GitHubStore(cfg);
    S = new Sync(store, () => render());
    S.onDropped = list => toast("反映できなかった変更があります: " + list[0].error);
    await handleUrl();
    render(true);           // 控えで先に表示
    reload();
  } else {
    await handleUrl();
    ui.tab = "settings";
    render(true);
  }
  if (ui.focusEntry) $("#entryForm [name=hours]").focus();
}
main();
setInterval(() => { const t = D().timer, el = $("#tel"); if (t && el) { el.textContent = elapsed(t).text; } }, 15000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S) reload(); });
window.addEventListener("online", () => S && S.flush().then(() => render()).catch(() => {}));
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
