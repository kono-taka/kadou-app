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
const isWide = () => matchMedia("(min-width: 760px)").matches;
const nowTime = () => K.localTime();
const cls = r => r == null ? "under" : r < 0.9 ? "under" : r <= 1.1 ? "ok" : "over";
const shortDate = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

// ---------- 状態 ----------
let S = null;                       // Sync
const D = () => (S ? S.data : emptyData());
let renderedVersion = -1;
const ui = {
  tab: LS.get("tab") || "plan",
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
  const P = pmap();
  const tree = list => { const out = []; const walk = (pid, depth) => { for (const p of list.filter(x => K.parentOf(P, x.id) === pid)) { out.push([p, depth]); walk(p.id, depth + 1); } }; walk("", 0);
    for (const p of list) if (!out.some(([x]) => x === p)) out.push([p, K.pathOf(P, p.id).length - 1]); return out; };
  for (const a of D().areas) {
    const inA = ps.filter(p => K.areaOf(P, p.id) === a.id);
    if (!inA.length) continue;
    html += `<optgroup label="${esc(a.name)}">` + tree(inA).map(([p, d]) => `<option value="${esc(p.id)}"${p.id === selected ? " selected" : ""}>${"　".repeat(d)}${d ? "└ " : ""}${esc(p.name)}</option>`).join("") + `</optgroup>`;
  }
  const orphan = ps.filter(p => !amap()[K.areaOf(P, p.id)]);
  if (orphan.length) html += `<optgroup label="その他">` + orphan.map(p => `<option value="${esc(p.id)}"${p.id === selected ? " selected" : ""}>${esc(p.name)}</option>`).join("") + `</optgroup>`;
  return html;
}
const areaOptions = sel => D().areas.map(a => `<option value="${a.id}"${a.id === sel ? " selected" : ""}>${esc(a.name)}</option>`).join("");
function setOptions(sel, html) { const v = sel.value; sel.innerHTML = html; if (v && [...sel.options].some(o => o.value === v)) sel.value = v; }

// ---------- 変更 ----------
const NOT_CONNECTED = "この端末はまだデータに接続されていません。⚙ 設定で接続してください（保存はされていません）";
async function commit(op, message) {
  if (!S) { setTimeout(() => go("settings"), 1200); throw new Error(NOT_CONNECTED); }
  try { await S.commit(op, message); }
  catch (e) { toast(e.message); }
}
async function startTimer(project, task = "") {
  if (!project) { toast("プロジェクトを選んでください"); return; }
  const t = D().timer;
  if (t && t.project === project && (t.task || "") === task) return;
  if (t) await stopTimer({ silent: true });
  if (task) await markDoing(task);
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
  layout(); updateDock();
  $("#notConnected").hidden = !!S || ui.tab === "settings";
  { const now = new Date(); $("#dateline").textContent = `${now.getMonth() + 1}月${now.getDate()}日 ${"日月火水木金土"[now.getDay()]}曜`; }
  if (!force && S && S.version === renderedVersion) return;
  // 入力中の編集フォームがあるときは、消さないよう描画を後回しにする
  const ae = document.activeElement;
  if (!force && ae && ae.closest(".edit")) { ui.dirty = true; return; }
  renderedVersion = S ? S.version : -1;
  ui.dirty = false;
  $$("#tabs button, header [data-tab]").forEach(b => b.classList.toggle("on", b.dataset.tab === ui.tab));
  $$(".tab").forEach(s => s.hidden = s.id !== "tab-" + ui.tab);
  $("#title").textContent = { plan: "線表", today: "今日", inbox: "受け箱", tasks: "一覧", time: "時間", settings: "設定" }[ui.tab];
  const n = D().inbox.length;
  $("#inboxBadge").hidden = !n; $("#inboxBadge").textContent = n;
  document.body.dataset.tab = ui.tab;
  setOptions($("#taskForm [name=project]"), projectOptions("", { blank: true }));
  setOptions($("#entryForm [name=project]"), projectOptions(""));
  setOptions($("#projectForm [name=area]"), areaOptions("client"));
  setOptions($("#projectForm [name=parent]"), parentOptions(""));
  if (ui.tab === "plan") renderPlan();
  if (ui.tab === "today") renderToday();
  if (ui.tab === "inbox") renderInbox();
  if (ui.tab === "tasks") renderTasks();
  if (ui.tab === "time") renderTime();
  if (ui.tab === "settings") renderSettings();
}
// スマホ: タブと線表の移動ボタンを画面下（親指の届く範囲）へ、PC: 上へ
function layout() { $("#backPlan").hidden = ui.tab === "plan"; }
matchMedia("(min-width: 760px)").addEventListener("change", () => render(true));
// 下のバーの実際の高さぶん、本文の下に余白をとる（ボタンが隠れないように）
new ResizeObserver(() => document.documentElement.style.setProperty("--barh", $("#voicebar").offsetHeight + "px")).observe($("#voicebar"));
function updateDock() {
  for (const el of [$("#talk"), $("#kbd"), $("#noteBtn"), $("#actPanel"), $("#saidStrip")]) el.classList.toggle("off", !S);   // 未接続のあいだは話すボタンを出さない
  const t = D().timer, b = $("#dockStop");
  b.hidden = !t;
  if (t) $("#dockStopT").textContent = `止める ${elapsed(t).text}`;
  renderAct(); renderStrip();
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
function taskLi(t, { play = false, showProject = true } = {}) {
  const meta = [];
  if (t.project && showProject) meta.push(`<span class="row" style="gap:4px"><span class="dot" style="--c:${colorOf(t.project)}"></span>${esc(pname(t.project))}</span>`);
  if ((t.start || t.date) && t.status !== "done") meta.push(`<span class="chip">${shortDate(t.start || t.date)}〜</span>`);
  if (t.due) meta.push(`<span class="chip${t.due <= today() ? " due" : ""}">期限 ${shortDate(t.due)}</span>`);
  if (t.estimate) meta.push(`<span class="chip">${K.ESTIMATES[t.estimate] || t.estimate + "分"}</span>`);
  if (t.tool) meta.push(`<span class="chip">${K.TOOLS[t.tool]}</span>`);
  if (t.status === "waiting") meta.push(`<span class="chip">待ち</span>`);
  if (t.status === "doing") meta.push(`<span class="chip">進行中</span>`);
  return `<li class="${t.status === "done" ? "tdone" : ""}"><button class="check${t.status === "done" ? " done" : ""}" data-done="${esc(t.id)}" aria-label="完了"></button>
    <div class="tbody" data-edittask="${esc(t.id)}"><div class="ttitle">${t.kind === "milestone" ? "◆ " : ""}${esc(t.title)}</div>${meta.length ? `<div class="tmeta">${meta.join("")}</div>` : ""}</div>
    ${play && t.project && t.status !== "done" ? `<button class="tplay" data-starttask="${esc(t.id)}" aria-label="このタスクで開始">▶</button>` : ""}</li>
    ${ui.editTask === t.id ? `<li class="editli">${taskEditForm(t)}</li>` : ""}`;
}
function renderToday() {
  const td = today();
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
    return `<div class="contract"><div class="cl"><span>${esc(r.name)} 今週</span><span>${cLabel(r)}</span></div>${cBar(r)}</div>`;
  }).join("") + `<p class="muted" style="font-size:11px;margin:8px 0 0">目盛りは基準（1人日 ${K.fmtNum(R.hours_per_day)}h）と天井（${K.fmtNum(R.hours_per_day_max)}h）</p>` : "";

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
    ["進行中", open.filter(x => x.status === "doing" && !urgent.includes(x)).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"))],
    ["これから", open.filter(x => K.statusOf(x) === "next" && !urgent.includes(x)).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"))],
    ["待ち", open.filter(x => x.status === "waiting")],
  ].filter(([, l]) => l.length);
  $("#openCount").textContent = open.length ? `${open.length}件` : "";
  $("#openTasks").innerHTML = groups.length ? groups.map(([label, l]) => `<p class="gl">${label}</p><ul class="tasks compact">${l.map(x => taskLi(x)).join("")}</ul>`).join("")
    : `<p class="muted small">やることはありません。「〇〇する、金曜まで」と話すと入ります。</p>`;
  renderSaid();
  renderJournal();
}
function entryLi(e) {
  const t = e.start ? `${e.start}${e.end ? "–" + e.end : ""}` : "";
  return `<li data-editentry="${esc(e.id)}"><span class="dot" style="--c:${colorOf(e.project)}"></span>
    <span class="ebody"><span>${esc(pname(e.project))}</span>${e.task ? `<span class="muted small"> / ${esc(tname(e.task))}</span>` : ""}
    ${e.memo || e.with || e.while ? `<div class="ememo">${[e.memo, e.with && "誰と: " + e.with, e.while && "ながら"].filter(Boolean).map(esc).join("・")}</div>` : ""}</span>
    <span class="etime">${t}</span><span class="ehours">${h(e.hours)}h</span></li>
    ${ui.editEntry === e.id ? `<li class="editli">${entryEditForm(e)}</li>` : ""}`;
}
// 契約との比べ: 棒の全長は天井（こえたら実績まで）。目盛りは基準と天井
const LEVEL = { under: "", base: "基準以上", over: "超過" };
function cLabel(r) {
  const two = r.ceiling > r.planned;
  return `<b>${h(r.actual)}</b> / ${h(r.planned)}${two ? `〜${h(r.ceiling)}` : ""}h${LEVEL[r.level] ? ` <em class="lv ${r.level}">${LEVEL[r.level]}</em>` : ""}`;
}
function cBar(r) {
  const full = Math.max(r.ceiling, r.actual, 0.01), two = r.ceiling > r.planned;
  return `<div class="cbar"><div class="${r.level}" style="width:${Math.min(100, r.actual / full * 100)}%"></div>
    ${r.planned ? `<i style="left:${r.planned / full * 100}%"></i>` : ""}${two ? `<i class="max" style="left:${r.ceiling / full * 100}%"></i>` : ""}</div>`;
}
const contractRow = R => r => {
  const pct = r.ratio == null ? "-" : Math.round(r.ratio * 100) + "%";
  const scale = Math.max(1, r.ratio || 0);
  const w = r.ratio == null ? 0 : r.ratio / scale * 100;
  const showPace = r.pace_planned != null && r.planned;
  return `<div class="crow${r.active ? "" : " archived"}">
    <div class="head"><div><span class="name">${esc(r.name)}</span><span class="ctype">${esc(r.contract)}</span></div>
    <div class="nums">${cLabel(r)}</div></div>
    ${cBar(r)}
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
  const st = K.statusOf(t);
  return `<form class="grid edit" data-taskform="${esc(t.id)}" data-frominbox="${esc(fromInbox)}">
    <label class="full">タスク<input name="title" value="${esc(t.title)}" required></label>
    <label>プロジェクト<select name="project">${projectOptions(t.project, { blank: true })}</select></label>
    <label>状態<select name="status">${Object.entries(K.TASK_STATUS).filter(([k]) => k !== "done" || t.id).map(([k, v]) => `<option value="${k}"${k === st ? " selected" : ""}>${v}</option>`).join("")}</select></label>
    <label>開始日<input type="date" name="start" value="${esc(t.start || t.date || "")}"></label>
    <label>期限（節目はこの日）<input type="date" name="due" value="${esc(t.due || "")}"></label>
    <label>種類<select name="kind"><option value="">タスク</option><option value="milestone"${t.kind === "milestone" ? " selected" : ""}>節目（◆）</option></select></label>
    <label>長さ<select name="estimate"><option value="">—</option>${Object.entries(K.ESTIMATES).map(([k, v]) => `<option value="${k}"${String(t.estimate) === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>
    <label>道具<select name="tool"><option value="">—</option>${Object.entries(K.TOOLS).map(([k, v]) => `<option value="${k}"${t.tool === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>
    <label class="full">メモ<input name="note" value="${esc(t.note || "")}"></label>
    <div class="full row"><button class="primary">${t.id ? "保存" : "タスクにする"}</button><button type="button" data-cancel>閉じる</button>
    ${t.id ? `<button type="button" class="link" data-deltask="${esc(t.id)}" style="margin-left:auto">削除</button>` : ""}</div></form>`;
}
function renderTasks() {
  $$("#taskSeg button").forEach(b => b.classList.toggle("on", b.dataset.s === ui.taskStatus));
  $("#taskTool").value = ui.taskTool;
  let ts = D().tasks.filter(t => K.statusOf(t) === ui.taskStatus && (!ui.taskTool || !t.tool || t.tool === ui.taskTool));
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
// 親にできるプロジェクト（自分と自分の下は除く）
function parentOptions(selected, self = "") {
  const P = pmap(), banned = self ? K.underOf(D(), self) : new Set();
  const out = []; const walk = (pid, depth) => { for (const p of D().projects.filter(x => K.parentOf(P, x.id) === pid && x.status !== "done" && !banned.has(x.id))) { out.push([p, depth]); walk(p.id, depth + 1); } }; walk("", 0);
  return `<option value="">（なし・いちばん上）</option>` + out.map(([p, d]) => `<option value="${esc(p.id)}"${p.id === selected ? " selected" : ""}>${"　".repeat(d)}${d ? "└ " : ""}${esc(p.name)}</option>`).join("");
}
function projectEditForm(p) {
  const c = p.contract || {};
  return `<form class="grid edit" data-projectform="${esc(p.id)}">
    <label class="full">名前<input name="name" value="${esc(p.name)}" required></label>
    <label class="full">親（この下に入れる）<select name="parent">${parentOptions(p.parent || "", p.id)}</select></label>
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
    const P = pmap(), flat = ps.filter(p => K.areaOf(P, p.id) === a.id);
    if (!flat.length) return "";
    const inA = []; const walk = pid => { for (const p of flat.filter(x => K.parentOf(P, x.id) === pid).sort((x, y) => (x.status === "done") - (y.status === "done"))) { inA.push(p); walk(p.id); } }; walk("");
    for (const p of flat) if (!inA.includes(p)) inA.push(p);
    return `<div style="margin-bottom:8px"><h3 class="small muted" style="margin:6px 0 0;display:flex;gap:6px;align-items:center"><span class="dot" style="--c:${a.color}"></span>${esc(a.name)}</h3>` +
      inA.map(p => `<div class="prow${p.status === "done" ? " archived" : ""}"><span class="pname" data-editproject="${esc(p.id)}" style="padding-left:${(K.pathOf(pmap(), p.id).length - 1) * 16}px">${K.parentOf(pmap(), p.id) ? "└ " : ""}${esc(p.name)}</span>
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
  $("#hpd").textContent = D().settings.hours_per_day; $("#hpdMax").textContent = K.fmtNum(R.hours_per_day_max);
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
  if (!f.repo.value) f.repo.value = cfg?.repo || "ghost";
  if (!f.branch.value) f.branch.value = cfg?.branch || "main";
  f.token.required = !cfg?.token;
  const owner = f.owner.value;
  $("#tokenLink").href = "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({
    name: "kadou-app", description: "暮らしと仕事アプリ用（ghost のデータ読み書き）", ...(owner ? { target_name: owner } : {}), expires_in: "365", contents: "write" });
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
function saveRepoName(repo) {
  LS.set("config", JSON.stringify({ ...loadCfg(), repo }));
  $("#setupForm").repo.value = repo;
}
function connect(cfg) {
  const store = new GitHubStore(cfg);
  S = new Sync(store, () => render());
  S.onDropped = list => toast("反映できなかった変更があります: " + list[0].error);
  S.onRenamed = saveRepoName;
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
  const b = e.target.closest("button, [data-gnew], [data-gtask], [data-edittask], [data-editentry], [data-editproject]");
  if (!b) return;
  const d = b.dataset;
  if (d.tab) { if ($("#menu").open) $("#menu").close(); return go(d.tab); }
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
  if (d.cancel != null && b.closest("#taskSheet")) return closeSheet();
  if (d.cancel != null) { ui.editTask = ui.editEntry = ui.editProject = ui.convert = null; return render(true); }
  if (d.convert) { ui.convert = ui.convert === d.convert ? null : d.convert; return render(true); }
  if (d.inboxEntry) {
    const it = D().inbox.find(x => x.id === d.inboxEntry);
    go("time"); const f = $("#entryForm"); f.memo.value = it.text; f.dataset.frominbox = it.id; f.hours.focus(); return;
  }
  if (b.id === "journalCopy") return copyJournal();
  if (b.closest("#journalSeg")) { ui.jType = d.j || ""; return renderJournal(); }
  if (d.deljournal) { if (!confirm("この日記を削除しますか？")) return; return commit({ type: "journal.delete", id: d.deljournal }, "日記を削除"); }
  if (d.delinbox) { const it = D().inbox.find(x => x.id === d.delinbox); return commit({ type: "inbox.delete", id: d.delinbox }, `受け箱から削除: ${it.text.slice(0, 30)}`); }
  if (d.deltask) {
    const t = D().tasks.find(x => x.id === d.deltask);
    if (!confirm(`「${t.title}」を削除しますか？`)) return;
    ui.editTask = null; closeSheet(); return commit({ type: "task.delete", id: d.deltask }, `タスク削除: ${t.title}`);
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
  if (b.id === "menuBtn") return $("#menu").showModal();
  if (d.closemenu != null) return $("#menu").close();
  if (d.closenew != null) return $("#newTask").close();
  if (d.gsel) { if (gDrag.moved) return; ui.gSel = ui.gSel === d.gsel ? null : d.gsel; return render(true); }
  if (d.gnew != null) return openNewAt(d.gnew, e);
  if (d.act) return doAct(d.act);
  if (d.sundo) { const it = said.list.find(x => x.id === d.sundo); ui.gSel = null; return it && undoSaid(it); }
  if (b.id === "dockStop") return stopTimer();
  if (b.id === "gPrev" || b.id === "gNext") { ui.gStart = K.addDays(planRange()[0], b.id === "gPrev" ? -7 : 7); return render(true); }
  if (b.id === "gToday") { ui.gStart = null; return render(true); }
  if (d.gadd != null) return openSheet(null, { project: d.gadd });
  if (d.gfold != null) { const s = foldSet(); s.has(d.gfold) ? s.delete(d.gfold) : s.add(d.gfold); LS.set("gfold", JSON.stringify([...s])); return render(true); }
  if (d.gtask && !gDrag.moved) return openSheet(d.gtask);
  if (b.id === "kbd") return openQuick();
  if (b.id === "noteBtn") return toggleListening(true);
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
    if (f.id === "newTaskForm") {
      const title = v.title.trim(); if (!title) return;
      const task = { id: K.newId(ids(D().tasks)), title, project: f.dataset.project || "", status: "next", start: f.dataset.date, due: f.dataset.date, created: today() };
      $("#newTask").close(); ui.gSel = task.id;
      await commit({ type: "task.add", task }, `タスク追加: ${title}`);
      return;
    }
    if (f.id === "taskForm") {
      const task = { id: K.newId(ids(D().tasks)), title: v.title.trim(), project: v.project, status: v.status, created: today() };
      await commit({ type: "task.add", task }, `タスク追加: ${task.title}`);
      f.title.value = ""; toast("追加しました（日付は編集で）");
      return;
    }
    if (f.dataset.taskform != null) {
      const patch = { title: v.title.trim(), project: v.project, status: v.status, kind: v.kind || "", start: v.kind === "milestone" ? "" : v.start, date: "", due: v.kind === "milestone" ? (v.due || v.start) : v.due, estimate: v.estimate ? Number(v.estimate) : "", tool: v.tool, note: v.note.trim() };
      closeSheet();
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
        if (entry.task) await markDoing(entry.task);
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
        const project = { id: K.slugFor(name, ids(D().projects)), name, area: v.parent ? K.areaOf(pmap(), v.parent) || v.area : v.area, status: v.status, contract, money: v.money || "", parent: v.parent || "", created: today() };
        await commit({ type: "project.add", project }, `プロジェクト追加: ${name}`);
        f.reset(); $(".contractFields").hidden = true; $(".moneyField").hidden = true; $("#addProject").open = false;
        toast("追加しました");
      } else {
        ui.editProject = null;
        await commit({ type: "project.update", id: f.dataset.projectform, patch: { name, area: v.area, status: v.status, contract, money: v.money || "", parent: v.parent || "" } }, `プロジェクト更新: ${name}`);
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
function openQuick(prefill = "") { const dlg = $("#quick"); $("#quickText").value = prefill || LS.get("draft.quick") || ""; dlg.showModal(); setTimeout(() => $("#quickText").focus(), 50); }
$("#quick").addEventListener("close", async () => {
  if ($("#quick").returnValue !== "ok") return;
  const whole = $("#quickText").value.trim();
  // 日記・メモは改行ごとに分けず、まるごと1件として残す
  const lines = V.JOURNAL_RE.test(whole) ? [whole] : whole.split(/\n+/).map(x => x.trim()).filter(Boolean);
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
const KIND_LABEL = { journal: "日記・メモ", move: "日程", task: "タスク", entry: "記録", inbox: "受け箱", timer: "計測", none: "—" };

function journalFiltered() {
  const q = ($("#journalQ").value || "").trim().toLowerCase(), f = ui.jType || "";
  return (D().journal || []).filter(x => (!f || (x.type || "diary") === f) && (!q || x.text.toLowerCase().includes(q)))
    .sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")));
}
async function copyJournal() {
  const list = journalFiltered().reverse();
  if (!list.length) { toast("コピーするものがありません"); return; }
  let last = "";
  const md = list.map(x => { const hd = x.date !== last ? `\n## ${x.date}\n` : ""; last = x.date; return `${hd}- [${x.type === "note" ? "メモ" : "日記"} ${x.time || ""}] ${x.text.replace(/\n/g, "\n  ")}`; }).join("\n").trim();
  try { await navigator.clipboard.writeText(md); toast(`${list.length}件をコピーしました`); }
  catch (e) { prompt("コピーしてください", md); }
}
function renderJournal() {
  const f = ui.jType || "";
  $$("#journalSeg button").forEach(b => b.classList.toggle("on", (b.dataset.j || "") === f));
  const all = D().journal || [];
  const list = journalFiltered().slice(0, 200);
  let last = "";
  $("#journalList").innerHTML = list.length ? list.map(x => {
    const head = x.date !== last ? `<li class="jd">${x.date === today() ? "今日" : `${Number(x.date.slice(0, 4)) !== new Date().getFullYear() ? x.date.slice(0, 4) + "/" : ""}${shortDate(x.date)}（${WDC(x.date)}）`}</li>` : ""; last = x.date;
    return `${head}<li><span class="jt">${x.type === "note" ? "メモ" : "日記"}<br>${esc(x.time || "")}</span><p>${esc(x.text)}</p><button class="lnk" data-deljournal="${esc(x.id)}" aria-label="削除">✕</button></li>`;
  }).join("") : `<li class="empty">${all.length ? "見つかりません。" : "「日記、今日は…」「メモ、…」「考え、…」と話し始めると、整えずにそのままここに貯まります。"}</li>`;
}
function renderSaid() {
  const td = today();
  const items = said.list.filter(x => x.at.slice(0, 10) >= K.addDays(td, -1)).slice(0, 6);
  $("#saidList").innerHTML = items.length ? items.map(x => `<li class="${x.gone ? "gone" : ""}"><p class="q">「${esc(x.text)}」</p>
    <div class="r"><span class="what"><span class="kind">${KIND_LABEL[x.kind] || ""}</span>${esc(x.what || "")}${x.gone ? "（取り消し）" : ""}</span>
    ${x.gone || ["none", "move"].includes(x.kind) ? "" : `<button class="fix" data-fixsaid="${esc(x.id)}">直す</button>`}</div></li>`).join("")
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
  if (r.kind === "journal") {
    const id = K.newId(ids(D().journal || []));
    await commit({ type: "journal.add", item: { id, date: r.date || today(), time: nowTime(), type: r.type || "diary", text: r.text } }, `${r.type === "note" ? "メモ" : "日記"}: ${r.date || today()}（声）`);
    Object.assign(item, { kind: "journal", note: r.type === "note", ref: { type: "journal", id }, what: r.text.slice(0, 30) });
    return;
  }
  if (r.kind === "task.move") {
    const t = D().tasks.find(x => x.id === r.id);
    const patch = { due: r.due };
    if ((t.start || t.date) && (t.start || t.date) > r.due) { patch.start = r.due; patch.date = ""; }
    await commit({ type: "task.update", id: t.id, patch }, `日程変更: ${t.title}（声）`);
    Object.assign(item, { kind: "move", ref: { type: "move", id: t.id, prev: { start: t.start || "", date: t.date || "", due: t.due || "" } }, what: `${t.title} → ${shortDate(r.due)} ${WDC(r.due)}` });
    return;
  }
  if (r.kind === "task") {
    const pid = await resolveProject(r);
    const task = { id: K.newId(ids(D().tasks)), title: r.title || item.text, project: pid, status: "next", start: r.due && r.due < today() ? r.due : today(), due: r.due || "", created: today() };
    ui.gSel = task.id;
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
  if (ref.type === "move" && D().tasks.some(t => t.id === ref.id)) await commit({ type: "task.update", id: ref.id, patch: ref.prev }, "日程変更を取り消し");
  if (ref.type === "journal" && (D().journal || []).some(t => t.id === ref.id)) await commit({ type: "journal.delete", id: ref.id }, "日記を取り消し");
  if (ref.type === "inbox" && D().inbox.some(t => t.id === ref.id)) await commit({ type: "inbox.delete", id: ref.id }, "声の受け箱を取り消し");
  if (ref.type === "timer" && D().timer && D().timer.start === ref.start) await commit({ type: "timer.set", timer: null }, "タイマーを取り消し");
}
async function undoSaid(item) { await undoRef(item); item.gone = true; saveSaid(); render(true); toast("取り消しました"); }
// 種類を変える（タスク ⇄ 記録 ⇄ 受け箱）
async function convertSaid(item, to, patch = {}) {
  const base = item.parsed || {};
  const r = { ...base, ...patch, kind: to };
  if (to === "task" && !r.title) r.title = item.text;
  if (to === "journal") { r.text = item.text; r.type = base.type || "note"; r.date = item.at.slice(0, 10); }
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

async function handleSpeech(text, { note = false } = {}) {
  text = String(text || "").trim();
  if (!text) return;
  if (!S) { toast("先に設定で GitHub に接続してください"); return; }
  const last = said.list.find(x => !x.gone && x.kind !== "none") || null;
  const r = note ? { kind: "journal", type: "note", text, date: today() } : V.interpret(text, D(), { today: today(), now: nowTime(), last });
  if (!r) return;
  if (r.kind === "undo") { if (last) await undoSaid(last); else toast("取り消すものがありません"); return; }
  if (r.kind === "fix") {
    if (r.to) await convertSaid(last, r.to); else await patchSaid(last, r.patch);
    toast("直しました"); return;
  }
  const item = { id: K.newId(), text, at: `${today()}T${nowTime()}`, ts: Date.now() };
  ui.gSel = null;
  await perform(item, r);
  if (item.kind === "task") { ui.gSel = item.ref.id; ui.gScroll = item.ref.id; if (ui.tab !== "plan") ui.tab = "plan"; }
  setTimeout(() => render(true), 61000);
  said.list.unshift(item); saveSaid();
  if (item.kind === "none") toast(item.what);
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
  const kindBtns = ["task", "entry", "journal", "inbox"].map(k => `<button data-fk="${k}" class="${x.kind === k ? "on" : ""}">${KIND_LABEL[k]}</button>`).join("");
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
    ${(x.kind !== "inbox" || x.parsed?.hours) && x.kind !== "journal" ? `<div class="fixsec"><p class="eyebrow">プロジェクト</p><div class="chips">${projs.map(p => `<button data-fp="${esc(p.id)}" class="${p.id === curProject ? "on" : ""}">${esc(p.name)}</button>`).join("")}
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
let rec = null, finalText = "", liveTimer = null, noteMode = false, noteStop = false, noteText = "";
function showLive(text) { const l = $("#live"); l.hidden = !text; l.textContent = text; clearTimeout(liveTimer); }
function setListening(on) {
  $("#talk").classList.toggle("listening", on);
  $("#talkLabel").textContent = !on ? "押して話す" : noteMode ? "考えごとを聞いています…（押すと保存）" : "聞いています…（押すと終わる）";
  $("#noteBtn").classList.toggle("on", on && noteMode);
}
// note = true: 考えごとモード。合言葉なしで、止めるまで話した全部を1件のメモにする
function toggleListening(note = false, resume = false) {
  if (rec) { noteStop = true; rec.stop(); return; }
  if (!resume) { noteMode = note; noteStop = false; noteText = ""; }
  if (!SR) { toast("この画面では音声認識が使えないので、キーボードのマイクで話してください"); openQuick(noteMode ? "メモ、" : ""); return; }
  try {
    rec = new SR(); rec.lang = "ja-JP"; rec.interimResults = true; rec.continuous = noteMode; rec.maxAlternatives = 1;
  } catch (e) { rec = null; openQuick(noteMode ? "メモ、" : ""); return; }
  finalText = "";
  rec.onresult = ev => {
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) { const r = ev.results[i]; if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript; }
    const all = (noteMode ? noteText : "") + finalText + interim;
    showLive(noteMode && all.length > 70 ? "…" + all.slice(-70) : all);
  };
  rec.onerror = ev => {
    if (ev.error === "not-allowed" || ev.error === "service-not-allowed") { noteStop = true; toast("マイクが使えないので、文字で入力に切り替えます"); openQuick(noteMode ? "メモ、" + noteText : ""); }
    else if (ev.error === "no-speech") { if (!noteMode) toast("聞き取れませんでした。もう一度どうぞ"); }
    else if (ev.error !== "aborted") toast("音声認識のエラー: " + ev.error);
  };
  rec.onend = async () => {
    rec = null;
    if (noteMode) {
      if (finalText.trim()) noteText += (noteText && !/[。、！？!?\s]$/.test(noteText) ? "。" : "") + finalText.trim();
      // 間があいて認識が切れても、止めるボタンを押すまでは聞き続ける
      if (!noteStop) { try { return toggleListening(true, true); } catch (e) { /* 下で保存 */ } }
      setListening(false);
      const t = noteText.trim(); noteText = ""; noteMode = false;
      if (t) { showLive(t.length > 70 ? "…" + t.slice(-70) : t); await handleSpeech(t, { note: true }); }
      liveTimer = setTimeout(() => showLive(""), 2500);
      return;
    }
    setListening(false);
    const text = finalText.trim();
    if (text) { showLive(text); await handleSpeech(text); }
    liveTimer = setTimeout(() => showLive(""), 2500);
  };
  try { rec.start(); setListening(true); if (!resume) showLive(noteMode ? "考えごとをどうぞ。整えなくて大丈夫です" : ""); }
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
  S.onRenamed = saveRepoName;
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
setInterval(() => { const t = D().timer, el = $("#tel"); if (t && el) { el.textContent = elapsed(t).text; } updateDock(); }, 15000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S) reload(); });
window.addEventListener("online", () => S && S.flush().then(() => render()).catch(() => {}));
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------- 線表（ガントチャート） ----------
const foldSet = () => { try { return new Set(JSON.parse(LS.get("gfold") || "[]")); } catch (e) { return new Set(); } };
const OVERDUE = t => t.status !== "done" && t.due && t.due < today();
function planRange() {
  const td = today(), n = isWide() ? 35 : 14;
  const start = ui.gStart || (isWide() ? K.periodRange("week", td)[0] : K.addDays(td, -3));
  return [start, K.addDays(start, n - 1), n];
}
const dayIndex = (start, d) => Math.round((Date.parse(d) - Date.parse(start)) / 864e5);
async function markDoing(id) {
  const t = D().tasks.find(x => x.id === id);
  if (t && K.statusOf(t) === "next") await commit({ type: "task.update", id, patch: { status: "doing" } }, `進行中: ${t.title}`);
}
function weekHours(pid) {
  const [s, e] = K.periodRange("week", today());
  const under = K.underOf(D(), pid);
  return D().entries.filter(x => under.has(x.project) && x.date >= s && x.date <= e).reduce((a, x) => a + Number(x.hours || 0), 0);
}
function renderPlan() {
  const td = today(), [start, end, n] = planRange();
  S?.ensureMonths(K.monthsBetween(start, end)).catch(() => {});
  const pct = i => (i / n * 100).toFixed(3) + "%";
  const P = pmap(), timer = D().timer;
  const visible = t => { const sp = K.taskSpan(t); return !!sp && (t.status !== "done" || (sp.end >= start && sp.start <= end)); };
  const tasks = D().tasks.filter(visible);
  const doing = D().tasks.filter(t => t.status === "doing").length, late = D().tasks.filter(OVERDUE).length;
  $("#gHead").innerHTML = `進行中 ${doing}・<span class="${late ? "latec" : ""}">遅れ ${late}</span>`;
  const undated = D().tasks.filter(t => t.status !== "done" && !K.taskSpan(t)).length;
  $("#gUndated").textContent = undated ? `日付のないタスクが ${undated}件あります（ふりかえり → タスクとプロジェクト）` : "";

  const days = Array.from({ length: n }, (_, i) => K.addDays(start, i));
  const head = days.map((d, i) => {
    const wd = K.weekday(d), first = i === 0 || d.slice(8) === "01";
    return `<span class="gd${wd >= 5 ? " we" : ""}${d === td ? " td" : ""}" style="left:${pct(i)};width:${pct(1)}">${first ? `<em>${Number(d.slice(5, 7))}月</em>` : ""}<b>${Number(d.slice(8))}</b><i>${"月火水木金土日"[wd]}</i></span>`;
  }).join("");
  const bg = days.map((d, i) => K.weekday(d) >= 5 ? `<span class="we" style="left:${pct(i)};width:${pct(1)}"></span>` : "").join("")
    + (td >= start && td <= end ? `<span class="todayline" style="left:${pct(dayIndex(start, td) + 0.5)}"></span>` : "");
  const recDays = new Map();
  for (const e of D().entries) if (e.task && e.date >= start && e.date <= end) { if (!recDays.has(e.task)) recDays.set(e.task, new Set()); recDays.get(e.task).add(e.date); }

  const row = t => {
    const sp = K.taskSpan(t), a = dayIndex(start, sp.start), b = dayIndex(start, sp.end);
    const st = OVERDUE(t) ? "late" : t.status === "done" ? "done" : K.statusOf(t);
    const timing = timer && timer.task === t.id;
    const dots = [...(recDays.get(t.id) || [])].map(d => `<i class="rd" style="left:${pct(dayIndex(start, d) + 0.5)}"></i>`).join("");
    let mark, nameLeft, nameCls = "";
    if (b < 0) { mark = `<span class="edge l ${st}">‹ ${shortDate(sp.end)}</span>`; nameLeft = 0; }
    else if (a >= n) { mark = `<span class="edge r ${st}">${shortDate(sp.start)} ›</span>`; nameLeft = 100; nameCls = " far"; }
    else if (t.kind === "milestone") { mark = `<span class="ms ${st}" style="left:${pct(b + 0.5)}"></span>`; nameLeft = (b + 1.1) / n * 100; }
    else {
      const ca = Math.max(a, 0), cb = Math.min(b, n - 1);
      mark = `<span class="bar ${st}${a < 0 ? " cl" : ""}${b >= n ? " cr" : ""}" style="left:calc(${pct(ca)} + 1px);width:calc(${pct(cb - ca + 1)} - 2px)"><i class="hdl"></i></span>`;
      nameLeft = ca / n * 100;
    }
    return `<button class="trow ${st}${ui.gSel === t.id ? " sel" : ""}${timing ? " timing" : ""}" data-gsel="${esc(t.id)}" aria-label="${esc(t.title)}">
      <span class="tn${nameCls}" style="left:${nameLeft.toFixed(3)}%">${esc(t.title)}${timing ? `<em>計測中</em>` : ""}</span>${mark}${dots}</button>`;
  };
  const groups = new Map();
  for (const t of tasks) { const k = t.project && P[t.project] ? t.project : ""; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
  for (const p of D().projects) if (p.status === "active" && !groups.has(p.id) && (p.contract || p.id !== p.area)) groups.set(p.id, []);
  // 入れ子: 下にタスクのある案件は、上の会社・案件の見出しも出す
  for (const k of [...groups.keys()]) for (const up of K.pathOf(P, k)) if (!groups.has(up)) groups.set(up, []);
  const aidx = id => D().areas.findIndex(a => a.id === K.areaOf(P, id));
  const bySort = (a, b) => (a === "") - (b === "") || aidx(a) - aidx(b) || pname(a).localeCompare(pname(b), "ja");
  const fold = foldSet();
  const spanOf = pid => {   // その見出しの下すべての最初〜最後
    const under = pid ? K.underOf(D(), pid) : new Set([""]);
    const sp = tasks.filter(t => under.has(t.project && P[t.project] ? t.project : "")).map(K.taskSpan);
    if (!sp.length) return "";
    const a = Math.max(0, dayIndex(start, sp.reduce((m, s) => s.start < m ? s.start : m, sp[0].start)));
    const b = Math.min(n - 1, dayIndex(start, sp.reduce((m, s) => s.end > m ? s.end : m, sp[0].end)));
    return b >= a ? `<span class="pline" style="left:${pct(a)};width:${pct(b - a + 1)}"></span>` : "";
  };
  const group = (pid, depth) => {
    const list = groups.get(pid).sort((x, y) => K.taskSpan(x).start.localeCompare(K.taskSpan(y).start) || K.taskSpan(x).end.localeCompare(K.taskSpan(y).end));
    const kids = [...groups.keys()].filter(k => k && K.parentOf(P, k) === pid).sort(bySort);
    const p = P[pid], key = pid || "_none", folded = fold.has(key);
    const count = pid ? tasks.filter(t => t.status !== "done" && K.underOf(D(), pid).has(t.project)).length : list.filter(t => t.status !== "done").length;
    const meta = p?.contract ? weekMeta(p) : folded && count ? `${count}件` : "";
    return `<div class="prow d${Math.min(depth, 3)}${folded ? " folded" : ""}" data-gnew="${esc(pid)}" title="日付をタップでその日からのタスクを追加">
      <button class="fold" data-gfold="${esc(key)}" aria-label="${folded ? "ひらく" : "たたむ"}">${folded ? "▸" : "▾"}</button><span class="pn">${esc(pid ? pname(pid) : "プロジェクトなし")}</span><span class="pm">${meta}</span>${folded ? spanOf(pid) : ""}</div>`
      + (folded ? "" : list.map(row).join("") + kids.map(k => group(k, depth + 1)).join(""));
  };
  const body = [...groups.keys()].filter(k => !k || !K.parentOf(P, k)).sort(bySort).map(k => group(k, 0)).join("");
  $("#gantt").innerHTML = `<div class="gbg">${bg}</div><div class="ghead">${head}</div>`
    + (body || `<p class="gempty">まだ何もありません。下のボタンを押して「〇〇する、金曜まで」と話すと、ここに帯で並びます。</p>`);
  // タスク名が右端からはみ出すときは左へ寄せる
  const W = $("#gantt").clientWidth;
  for (const el of $$("#gantt .tn")) { const over = el.offsetLeft + el.offsetWidth - W; if (over > 0) el.style.left = Math.max(0, el.offsetLeft - over) + "px"; }
  if (ui.gScroll) { const el = $(`#gantt [data-gsel="${ui.gScroll}"]`); ui.gScroll = null; el?.scrollIntoView({ block: "center", behavior: "smooth" }); }
}
// さわったタスクの操作（画面下に出す）
function renderAct() {
  const el = $("#actPanel"), t = ui.tab === "plan" && ui.gSel ? D().tasks.find(x => x.id === ui.gSel) : null;
  el.hidden = !t;
  if (!t) return;
  const sp = K.taskSpan(t), timing = D().timer?.task === t.id;
  el.innerHTML = `<p class="an"><b>${esc(t.title)}</b><span>${sp ? (sp.start === sp.end ? shortDate(sp.end) : `${shortDate(sp.start)}〜${shortDate(sp.end)}`) : ""}</span>
    <button class="lnk" data-act="edit">直す</button><button class="lnk" data-act="close" aria-label="閉じる">✕</button></p>
    <div class="ab"><button data-act="timer">${timing ? "計測を止める" : "計測する"}</button><button data-act="extend">1日のばす</button><button class="primary" data-act="done">${t.status === "done" ? "完了を取り消す" : "完了にする"}</button></div>`;
}
async function doAct(act) {
  const t = D().tasks.find(x => x.id === ui.gSel);
  if (act === "close" || !t) { ui.gSel = null; return render(true); }
  if (act === "edit") return openSheet(t.id);
  if (act === "done") { await setTaskDone(t.id, t.status !== "done"); if (t.status !== "done") ui.gSel = null; return render(true); }
  if (act === "extend") {
    const sp = K.taskSpan(t), patch = { due: K.addDays(sp.end, 1) };
    if (t.kind === "milestone" || sp.dueOnly) { if (t.start || t.date) { patch.start = patch.due; patch.date = ""; } }
    return commit({ type: "task.update", id: t.id, patch }, `1日のばす: ${t.title}`);
  }
  if (act === "timer") {
    if (D().timer?.task === t.id) return stopTimer();
    let pid = t.project;
    if (!pid) { toast("プロジェクトのないタスクは計測できません。「直す」でプロジェクトを選んでください"); return; }
    return startTimer(pid, t.id);
  }
}
// 話した直後の「入れました　取り消す」
function renderStrip() {
  const el = $("#saidStrip"), x = said.list[0];
  const fresh = x && !x.gone && x.kind !== "none" && Date.now() - (x.ts || 0) < 60000 && !(ui.tab === "plan" && ui.gSel && x.ref?.id !== ui.gSel);
  el.hidden = !fresh;
  if (!fresh) return;
  const where = x.kind === "task" ? "線表に入れました" : x.kind === "entry" ? `記録しました（${x.what}）` : x.kind === "inbox" ? "受け箱に入れました" : x.kind === "timer" ? "計測を始めました" : x.kind === "journal" ? (x.note ? "メモに残しました" : "日記に残しました") : x.kind === "move" ? `日程を変えました（${x.what}）` : x.what;
  el.innerHTML = `<span>「${esc(x.text.slice(0, 24))}」${esc(where)}</span>${x.kind === "move" ? "" : `<button data-fixsaid="${esc(x.id)}">直す</button>`}<button data-sundo="${esc(x.id)}">取り消す</button>`;
}
// プロジェクト行の日付をタップ → その日からの新しいタスク
function openNewAt(pid, e) {
  const g = $("#gantt").getBoundingClientRect(), [start, , n] = planRange();
  const i = Math.max(0, Math.min(n - 1, Math.floor((e.clientX - g.left) / g.width * n)));
  const date = K.addDays(start, i), f = $("#newTaskForm");
  f.dataset.project = pid; f.dataset.date = date; f.title.value = "";
  $("#newTaskHead").textContent = `${pid ? pname(pid) : "プロジェクトなし"} · ${shortDate(date)} から`;
  $("#newTask").showModal(); setTimeout(() => f.title.focus(), 50);
}
function weekMeta(p) {
  const r = K.contractReport(D(), "week", today(), today()).rows.find(x => x.project === p.id);
  if (!r) return `今週 ${f1(weekHours(p.id))}h`;
  return `今週 <b class="lv ${r.level}">${f1(r.actual)}</b> / ${f1(r.planned)}${r.ceiling > r.planned ? `〜${f1(r.ceiling)}` : ""}h`;
}
function weekContract(p) {
  const r = K.contractReport(D(), "week", today(), today()).rows.find(x => x.project === p.id);
  return r ? r.planned : 0;
}
// タスクのシート
function openSheet(id, preset = {}) {
  const t = id ? D().tasks.find(x => x.id === id) : { id: "", title: "", status: "next", start: today(), ...preset };
  if (!t) return;
  $("#taskSheetBody").innerHTML = `<p class="eyebrow">${id ? "タスクを直す" : "タスク・節目を追加"}</p>${taskEditForm(t)}`;
  $("#taskSheet").showModal();
}
function closeSheet() { const d = $("#taskSheet"); if (d.open) d.close(); }

// PC: バーをドラッグして日程を動かす（右端は期限だけ）
const gDrag = { moved: false };
$("#gantt").addEventListener("pointerdown", e => {
  const el = e.target.closest(".bar, .ms");
  if (!el || e.pointerType === "touch") return;
  const track = $("#gantt").getBoundingClientRect(), [, , n] = planRange();
  const t = D().tasks.find(x => x.id === el.closest("[data-gsel]").dataset.gsel);
  Object.assign(gDrag, { el, t, x0: e.clientX, dw: track.width / n, mode: e.target.classList.contains("hdl") ? "end" : "move", days: 0, moved: false });
  el.setPointerCapture(e.pointerId);
});
$("#gantt").addEventListener("pointermove", e => {
  if (!gDrag.el) return;
  const days = Math.round((e.clientX - gDrag.x0) / gDrag.dw);
  if (Math.abs(e.clientX - gDrag.x0) > 4) gDrag.moved = true;
  if (days === gDrag.days) return;
  gDrag.days = days;
  const px = days * gDrag.dw;
  if (gDrag.mode === "move") gDrag.el.style.transform = `translateX(${px}px)`;
  else { gDrag.w0 ??= gDrag.el.offsetWidth; gDrag.el.style.width = Math.max(6, gDrag.w0 + px) + "px"; }
});
$("#gantt").addEventListener("pointerup", async () => {
  const { el, t, days, mode } = gDrag;
  gDrag.el = null; gDrag.w0 = undefined;
  setTimeout(() => { gDrag.moved = false; }, 0);
  if (!el || !days || !t) return;
  const patch = {};
  if (mode === "move") {
    if (t.start || t.date) patch.start = K.addDays(t.start || t.date, days);
    if (t.due) patch.due = K.addDays(t.due, days);
    if (t.date) patch.date = "";
  } else {
    const sp = K.taskSpan(t), nd = K.addDays(sp.end, days);
    if (nd < sp.start) return render(true);
    patch.due = nd;
  }
  await commit({ type: "task.update", id: t.id, patch }, `日程変更: ${t.title}`);
  toast(`${t.title}: ${patch.start ? shortDate(patch.start) + "〜" : ""}${patch.due ? shortDate(patch.due) : ""}`);
});

$("#journalQ").addEventListener("input", renderJournal);
