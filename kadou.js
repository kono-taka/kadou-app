// 暮らしと仕事のタスク・時間管理: データ形式・集計・変更操作（ブラウザ・Node 共通、副作用なし）。
// 日付は "YYYY-MM-DD"、時刻は "HH:MM" の文字列で扱い、日付計算は UTC で行う（タイムゾーンのずれ防止）。

// ---------- 定数 ----------
export const CONTRACT_TYPES = {
  hours_per_week: ["week", "hours", "週{n}時間"],
  days_per_week: ["week", "days", "週{n}日相当"],
  hours_per_month: ["month", "hours", "月{n}時間"],
  days_per_month: ["month", "days", "月{n}日相当"],
};
export const TASK_STATUS = { next: "これから", doing: "進行中", waiting: "待ち", done: "完了" };
// 旧データの「予定(scheduled)」は「これから」として扱う
export const statusOf = t => (t.status === "scheduled" ? "next" : t.status || "next");
// 線表での位置: start〜due。片方だけならその日。日付なしは null。旧データの date は開始日として読む
export function taskSpan(t) {
  const s = t.start || t.date || "", d = t.due || "";
  if (!s && !d) return null;
  const a = s || d, b = d || s;
  return a <= b ? { start: a, end: b, startOnly: !d, dueOnly: !s } : { start: b, end: b, startOnly: !d, dueOnly: !s };
}
export const ESTIMATES = { 5: "5分", 30: "30分", 90: "集中90分" };
export const TOOLS = { phone: "スマホで可", pc: "PCが要る", out: "外出先" };
export const MONEY = { yes: "収益あり", no: "収益なし", undecided: "未定" };
export const SOURCES = { manual: "手入力", timer: "タイマー", ai: "AI整理", calendar: "カレンダー", import: "取り込み" };
export const ENTRY_FIELDS = ["id", "date", "project", "task", "hours", "start", "end", "memo", "source", "while", "with"];

export const DEFAULT_SETTINGS = { hours_per_day: 8, week_start: "monday", notify_time: "21:00", awake_hours_per_day: 16 };
export const DEFAULT_AREAS = [
  { id: "client", name: "クライアントワーク", color: "#2563eb" },
  { id: "business", name: "自分の事業", color: "#7c3aed" },
  { id: "community", name: "活動・コミュニティ", color: "#db2777" },
  { id: "people", name: "人との時間", color: "#f59e0b" },
  { id: "kids", name: "育児", color: "#16a34a" },
  { id: "home", name: "家事", color: "#0d9488" },
  { id: "health", name: "健康", color: "#dc2626" },
  { id: "learn", name: "学び", color: "#0891b2" },
  { id: "me", name: "自分時間", color: "#65a30d" },
];

// ---------- 日付 ----------
const DAY = 86400000;
export const toD = s => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const iso = d => d.toISOString().slice(0, 10);
export const addDays = (s, n) => iso(new Date(toD(s).getTime() + n * DAY));
export const daysInMonth = s => { const d = toD(s); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); };
export const weekday = s => (toD(s).getUTCDay() + 6) % 7; // 月=0 … 日=6
const pad = n => String(n).padStart(2, "0");
export function localToday(now = new Date()) { return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`; }
export function localTime(now = new Date()) { return `${pad(now.getHours())}:${pad(now.getMinutes())}`; }
export const monthKey = date => date.slice(0, 7);
export function monthsBetween(start, end) {
  const out = []; let m = monthKey(start);
  while (m <= monthKey(end)) { out.push(m); const [y, mm] = m.split("-").map(Number); m = mm === 12 ? `${y + 1}-01` : `${y}-${pad(mm + 1)}`; }
  return out;
}
export function periodRange(period, anchor) {
  if (period === "day") return [anchor, anchor];
  if (period === "week") { const s = addDays(anchor, -weekday(anchor)); return [s, addDays(s, 6)]; }
  if (period === "month") { const s = anchor.slice(0, 8) + "01"; return [s, s.slice(0, 8) + pad(daysInMonth(s))]; }
  throw new Error("期間は day / week / month です");
}
export function shiftPeriod(period, start, n) {
  if (period === "day") return addDays(start, n);
  if (period === "week") return addDays(start, 7 * n);
  const d = toD(start); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)));
}
const WD = "月火水木金土日";
export function periodLabel(period, start) {
  const [y, m, d] = start.split("-").map(Number);
  if (period === "day") return `${m}/${d}（${WD[weekday(start)]}）`;
  if (period === "month") return `${y}年${m}月`;
  const [, em, ed] = addDays(start, 6).split("-").map(Number);
  return `${m}/${d}〜${em}/${ed}`;
}
export function weekdays(start, end) {
  let n = 0;
  for (let s = start; s <= end; s = addDays(s, 1)) if (weekday(s) < 5) n++;
  return n;
}
export const toMin = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
export const fromMin = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;

// ---------- 入力 ----------
export function parseHours(text) {
  const s = String(text ?? "").trim().toLowerCase().replace(/時間/g, "h").replace(/分/g, "m").replace(/\s+/g, "");
  if (!s) throw new Error("時間が空です");
  let m = s.match(/^(\d+):([0-5]?\d)$/);
  if (m) return Number(m[1]) + Number(m[2]) / 60;
  m = s.match(/^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?$/);
  if (m && (m[1] || m[2])) return Number(m[1] || 0) + Number(m[2] || 0) / 60;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  throw new Error(`時間の形式が読み取れません: ${text}（例: 1.5 / 1:30 / 90m）`);
}
// 開始・終了から時間（h）。日をまたぐ場合は翌日扱い
export function spanHours(start, end) {
  let d = toMin(end) - toMin(start);
  if (d <= 0) d += 1440;
  return d / 60;
}
export const roundQuarter = h => Math.max(0.25, Math.round(h * 4) / 4);
export const fmtNum = x => String(Math.round(x * 1e4) / 1e4);
export const fmtH = x => { const v = Math.round(x * 100) / 100; return (Object.is(v, -0) ? 0 : v).toString(); };
export const contractLabel = c => CONTRACT_TYPES[c.type][2].replace("{n}", fmtNum(c.amount));

// ---------- CSV（Python の csv モジュールと互換） ----------
export function parseCSV(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); rows.push(row); row = []; cur = "";
    } else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.length > 1 || r[0] !== "");
}
const csvCell = v => /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
export const toCSV = (head, rows) => [head.join(","), ...rows.map(r => r.map(v => csvCell(String(v ?? ""))).join(","))].join("\n") + "\n";

export function parseEntries(text) {
  const rows = parseCSV(text || "");
  if (!rows.length) return [];
  const head = rows[0];
  return rows.slice(1).map(r => {
    const o = Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""]));
    return {
      id: o.id, date: o.date, project: o.project, task: o.task || "", hours: Number(o.hours) || 0,
      start: o.start || "", end: o.end || "", memo: o.memo || "", source: o.source || "manual",
      while: o.while === "1" || o.while === "true", with: o.with || "",
    };
  });
}
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export function serializeEntries(entries) {
  const sorted = [...entries].sort((a, b) => cmp(a.date, b.date) || cmp(a.start || "99", b.start || "99") || cmp(a.id, b.id));
  return toCSV(ENTRY_FIELDS, sorted.map(e => [e.id, e.date, e.project, e.task || "", fmtNum(e.hours), e.start || "", e.end || "",
    e.memo || "", e.source || "manual", e.while ? "1" : "", e.with || ""]));
}
export const json = v => JSON.stringify(v, null, 2) + "\n";
export const entryPath = month => `entries/${month}.csv`;

// ---------- ID ----------
export function newId(taken = new Set(), bytes = 4) {
  let id;
  do { id = Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, "0")).join(""); }
  while (taken.has(id));
  return id;
}
export function slugFor(name, taken) {
  let base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!base) base = "p" + newId(taken, 3);
  let id = base, i = 2;
  while (taken.has(id)) id = `${base}-${i++}`;
  return id;
}

// ---------- 変更操作 ----------
// 端末から送る変更はすべて「操作」{ type, ... } で表し、ファイルの最新内容に対して適用し直せるようにする。
// こうすると、他の端末と同時に保存しても上書きせずに両方の変更が残る。圏外の間は操作をためておける。
export function opFile(op) {
  switch (op.type) {
    case "entry.add": case "entry.update": case "entry.delete": return entryPath(monthKey(op.date || op.entry.date));
    case "task.add": case "task.update": case "task.delete": return "tasks.json";
    case "project.add": case "project.update": return "projects.json";
    case "inbox.add": case "inbox.delete": return "inbox.json";
    case "journal.add": case "journal.update": case "journal.delete": return "journal.json";
    case "timer.set": return "timer.json";
    case "area.update": return "areas.json";
    default: throw new Error("不明な操作: " + op.type);
  }
}
const upd = (list, id, patch) => {
  if (!list.some(x => x.id === id)) throw new Error("対象が見つかりません（他の端末で削除された可能性があります）");
  return list.map(x => x.id === id ? { ...x, ...patch } : x);
};
// text: ファイルの現在の中身（null は未作成）。戻り値: 新しい中身
export function applyOp(op, text) {
  const arr = () => (text ? JSON.parse(text) : []);
  switch (op.type) {
    case "entry.add": {
      const es = parseEntries(text);
      if (es.some(e => e.id === op.entry.id)) return text; // 二重送信は無視
      return serializeEntries([...es, op.entry]);
    }
    case "entry.update": return serializeEntries(upd(parseEntries(text), op.id, op.patch));
    case "entry.delete": return serializeEntries(parseEntries(text).filter(e => e.id !== op.id));
    case "task.add": { const l = arr(); return l.some(x => x.id === op.task.id) ? text : json([...l, op.task]); }
    case "task.update": return json(upd(arr(), op.id, op.patch));
    case "task.delete": return json(arr().filter(x => x.id !== op.id));
    case "project.add": {
      const l = arr();
      if (l.some(x => x.id === op.project.id)) return text;
      if (l.some(x => x.name === op.project.name)) throw new Error(`同じ名前のプロジェクトがあります: ${op.project.name}`);
      return json([...l, op.project]);
    }
    case "project.update": return json(upd(arr(), op.id, op.patch));
    case "area.update": return json(upd(text ? JSON.parse(text) : DEFAULT_AREAS, op.id, op.patch));
    case "inbox.add": { const l = arr(); return l.some(x => x.id === op.item.id) ? text : json([...l, op.item]); }
    case "inbox.delete": return json(arr().filter(x => x.id !== op.id));
    case "journal.add": { const l = arr(); return l.some(x => x.id === op.item.id) ? text : json([...l, op.item]); }
    case "journal.update": return json(upd(arr(), op.id, op.patch));
    case "journal.delete": return json(arr().filter(x => x.id !== op.id));
    case "timer.set": return json(op.timer);
    default: throw new Error("不明な操作: " + op.type);
  }
}
// 読み込んだデータ（メモリ上）にも同じ操作を反映する
export function applyOpToData(data, op) {
  const path = opFile(op);
  if (path.startsWith("entries/")) {
    const m = path.slice(8, 15);
    const others = data.entries.filter(e => monthKey(e.date) !== m);
    const mine = parseEntries(applyOp(op, serializeEntries(data.entries.filter(e => monthKey(e.date) === m))));
    return { ...data, entries: [...others, ...mine] };
  }
  const key = { "tasks.json": "tasks", "projects.json": "projects", "inbox.json": "inbox", "timer.json": "timer", "areas.json": "areas", "journal.json": "journal" }[path];
  if (key === "journal") return { ...data, journal: JSON.parse(applyOp(op, json(data.journal || []))) };
  return { ...data, [key]: JSON.parse(applyOp(op, json(data[key]))) };
}

// ---------- 集計 ----------
export function contractHours(contract, period, start, end, hpd) {
  if (!contract) return 0;
  if ((contract.start && contract.start > end) || (contract.end && contract.end < start)) return 0;
  const [cp, unit] = CONTRACT_TYPES[contract.type];
  const hours = Number(contract.amount) * (unit === "days" ? hpd : 1);
  if (period === "day") {
    // 1日分: 平日にだけ配分
    if (weekday(start) >= 5) return 0;
    return cp === "week" ? hours / 5 : hours / weekdays(...periodRange("month", start));
  }
  if (cp === period) return hours;
  if (cp === "week" && period === "month") return hours * daysInMonth(start) / 7;
  let t = 0;
  for (let i = 0; i < 7; i++) t += hours / daysInMonth(addDays(start, i));
  return t;
}
const r2 = x => Math.round(x * 100) / 100;
const inRange = (s, e) => x => s <= x.date && x.date <= e;
export const projectById = data => Object.fromEntries((data.projects || []).map(p => [p.id, p]));
// 入れ子: projects の parent（親プロジェクトの id）。契約と時間の集計はいちばん上（会社）にまとめる
export function parentOf(pmap, id) { const p = pmap[id]; return p && p.parent && p.parent !== id && pmap[p.parent] ? p.parent : ""; }
export function rootOf(pmap, id) {
  let cur = id;
  for (let i = 0; i < 20; i++) { const up = parentOf(pmap, cur); if (!up) break; cur = up; }
  return cur;
}
export function pathOf(pmap, id) {
  const out = []; let cur = id;
  for (let i = 0; i < 20 && cur && pmap[cur]; i++) { out.unshift(cur); cur = parentOf(pmap, cur); }
  return out;
}
// id 自身とその下すべて
export function underOf(data, id) {
  const pmap = projectById(data);
  return new Set((data.projects || []).filter(p => pathOf(pmap, p.id).includes(id)).map(p => p.id));
}
export const areaOf = (pmap, id) => pmap[id]?.area || pmap[rootOf(pmap, id)]?.area;

// 契約のある案件ごとの実績と契約（従来の稼働管理と同じ規則）
export function contractReport(data, period, anchor, today) {
  const [start, end] = periodRange(period, anchor);
  const hpd = Number(data.settings?.hours_per_day ?? 8);
  const hpdMax = Math.max(hpd, Number(data.settings?.hours_per_day_max ?? hpd));
  let pace = null;
  if (start <= today && today <= end) {
    const total = weekdays(start, end);
    pace = total ? weekdays(start, today) / total : 1;
  }
  const es = data.entries.filter(inRange(start, end));
  const rows = [];
  for (const p of data.projects || []) {
    if (!p.contract) continue;
    const under = underOf(data, p.id);
    const actual = es.filter(e => under.has(e.project)).reduce((a, e) => a + e.hours, 0);
    const active = p.status !== "done";
    const planned = active ? contractHours(p.contract, period, start, end, hpd) : 0;
    if (!planned && !actual) continue;
    // 基準（1人日 = hours_per_day）と天井（1人日 = hours_per_day_max）。時間で決めた契約は同じ値
    const ceiling = active ? Math.max(planned, contractHours(p.contract, period, start, end, hpdMax)) : 0;
    rows.push({
      project: p.id, name: p.name, contract: contractLabel(p.contract), active,
      ceiling: r2(ceiling), level: !planned ? "under" : actual > ceiling + 1e-9 ? "over" : ceiling > planned && actual >= planned - 1e-9 ? "base" : "under",
      planned: r2(planned), actual: r2(actual), diff: r2(actual - planned),
      ratio: planned ? Math.round(actual / planned * 1000) / 1000 : null,
      pace_planned: pace != null ? r2(planned * pace) : null, actual_days: r2(actual / hpd),
    });
  }
  return {
    period, start, end, label: periodLabel(period, start), hours_per_day: hpd, hours_per_day_max: hpdMax, rows,
    pace: pace != null ? Math.round(pace * 1000) / 1000 : null,
    total_planned: r2(rows.reduce((a, r) => a + r.planned, 0)), total_actual: r2(rows.reduce((a, r) => a + r.actual, 0)),
  };
}

// 領域別・プロジェクト別の合計
export function areaSummary(data, start, end, today) {
  const pmap = projectById(data);
  const es = data.entries.filter(inRange(start, end));
  const areas = data.areas || DEFAULT_AREAS;
  const byArea = Object.fromEntries(areas.map(a => [a.id, 0]));
  const byProject = {};
  let other = 0, whileH = 0;
  for (const e of es) {
    const a = areaOf(pmap, e.project);
    if (a && a in byArea) byArea[a] += e.hours; else other += e.hours;
    byProject[e.project] = (byProject[e.project] || 0) + e.hours;
    if (e.while) whileH += e.hours;
  }
  const lastDay = today && today < end ? today : end;
  const days = lastDay < start ? 0 : Math.round((toD(lastDay) - toD(start)) / DAY) + 1;
  const total = es.reduce((a, e) => a + e.hours, 0);
  const awake = days * Number(data.settings?.awake_hours_per_day ?? 16);
  return {
    total: r2(total), while: r2(whileH), other: r2(other),
    unrecorded: r2(Math.max(0, awake - total)), awake,
    areas: areas.map(a => ({ ...a, hours: r2(byArea[a.id]) })),
    projects: Object.entries(byProject).map(([id, h]) => ({ id, name: pathOf(pmap, id).map(x => pmap[x].name).join(" › ") || id, area: areaOf(pmap, id), hours: r2(h) }))
      .sort((a, b) => b.hours - a.hours),
  };
}

// 最近使ったプロジェクト（タイマーのボタン用）
export function recentProjects(data, n = 5) {
  const pmap = projectById(data);
  const seen = []; const set = new Set();
  const sorted = [...data.entries].sort((a, b) => cmp(b.date + (b.end || b.start), a.date + (a.end || a.start)));
  for (const e of sorted) {
    if (set.has(e.project) || !pmap[e.project] || pmap[e.project].status === "done") continue;
    set.add(e.project); seen.push(pmap[e.project]);
    if (seen.length >= n) break;
  }
  for (const p of data.projects || []) {
    if (seen.length >= n) break;
    if (!set.has(p.id) && p.status === "active") { set.add(p.id); seen.push(p); }
  }
  return seen;
}

// 今日やるタスク: 予定日が今日以前の未完了 → 期限が近い「次にやる」
export function todayTasks(data, today, limit = 5) {
  const open = (data.tasks || []).filter(t => t.status !== "done");
  const sched = open.filter(t => (t.start || t.date) && (t.start || t.date) <= today && t.status !== "waiting").sort((a, b) => cmp(a.start || a.date, b.start || b.date));
  const due = open.filter(t => t.status !== "waiting" && t.due && t.due <= addDays(today, 1)).sort((a, b) => cmp(a.due, b.due));
  const out = [...sched, ...due.filter(t => !sched.includes(t))];
  return out.slice(0, Math.max(limit, sched.length));
}
// 空き時間の長さで絞り込んだ「次にやる」
export function nextTasks(data, minutes, tool) {
  return (data.tasks || []).filter(t => ["next", "scheduled", "doing"].includes(t.status) && (!minutes || !t.estimate || Number(t.estimate) <= minutes)
    && (!tool || !t.tool || t.tool === tool))
    .sort((a, b) => cmp(a.due || "9999", b.due || "9999") || cmp(a.created || "", b.created || ""));
}

// タイマーを止めたときの記録（15分単位に丸める。5分未満は記録しない）
export function timerToEntry(timer, endDate, endTime, id) {
  const startDate = timer.start.slice(0, 10), startTime = timer.start.slice(11, 16);
  const mins = Math.round((toD(endDate) - toD(startDate)) / 60000) + toMin(endTime) - toMin(startTime);
  if (mins < 5) return null;
  return {
    id, date: startDate, project: timer.project, task: timer.task || "", hours: roundQuarter(mins / 60),
    start: startTime, end: endTime, memo: timer.memo || "", source: "timer", while: false, with: "",
  };
}

// 請求・報告用: 期間内の記録を CSV に
export function exportCSV(data, start, end, projectId) {
  const pmap = projectById(data);
  const tmap = Object.fromEntries((data.tasks || []).map(t => [t.id, t.title]));
  const under = projectId ? underOf(data, projectId) : null;
  const es = data.entries.filter(inRange(start, end)).filter(e => !under || under.has(e.project))
    .sort((a, b) => cmp(a.date, b.date) || cmp(a.start, b.start));
  return toCSV(["日付", "開始", "終了", "時間", "プロジェクト", "タスク", "メモ"],
    es.map(e => [e.date, e.start, e.end, fmtNum(e.hours), pathOf(pmap, e.project).map(x => pmap[x].name).join(" › ") || e.project, tmap[e.task] || "", e.memo]));
}
