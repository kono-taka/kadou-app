// 稼働管理の集計ロジック（ブラウザ・Node 共通）。kadou/core.py と同じ規則で計算する。
// 日付は "YYYY-MM-DD" 文字列で扱い、内部計算は UTC で行う（タイムゾーンのずれ防止）。

export const CONTRACT_TYPES = {
  hours_per_week: ["week", "hours", "週{n}時間"],
  days_per_week: ["week", "days", "週{n}日相当"],
  hours_per_month: ["month", "hours", "月{n}時間"],
  days_per_month: ["month", "days", "月{n}日相当"],
};
export const LOG_FIELDS = ["id", "date", "client", "hours", "memo"];

// ---------- 日付 ----------
const DAY = 86400000;
export const toD = s => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const iso = d => d.toISOString().slice(0, 10);
export const addDays = (s, n) => iso(new Date(toD(s).getTime() + n * DAY));
export const daysInMonth = s => { const d = toD(s); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); };
const weekday = s => (toD(s).getUTCDay() + 6) % 7; // 月=0 … 日=6
export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function periodRange(period, anchor) {
  if (period === "week") { const s = addDays(anchor, -weekday(anchor)); return [s, addDays(s, 6)]; }
  if (period === "month") { const s = anchor.slice(0, 8) + "01"; return [s, s.slice(0, 8) + String(daysInMonth(s)).padStart(2, "0")]; }
  throw new Error("期間は week か month です");
}
export function shiftPeriod(period, start, n) {
  if (period === "week") return addDays(start, 7 * n);
  const d = toD(start); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)));
}
export function periodLabel(period, start) {
  const [y, m, d] = start.split("-").map(Number);
  if (period === "month") return `${y}年${m}月`;
  const [, em, ed] = addDays(start, 6).split("-").map(Number);
  return `${y}/${m}/${d}〜${em}/${ed}`;
}
function weekdays(start, end) {
  let n = 0;
  for (let s = start; s <= end; s = addDays(s, 1)) if (weekday(s) < 5) n++;
  return n;
}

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
export const fmtNum = x => String(Math.round(x * 1e4) / 1e4);
export const contractLabel = c => CONTRACT_TYPES[c.contract_type][2].replace("{n}", fmtNum(c.amount));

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

export function parseLogs(text) {
  const rows = parseCSV(text || "");
  if (!rows.length) return [];
  const head = rows[0];
  return rows.slice(1).map(r => {
    const o = Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""]));
    return { id: o.id, date: o.date, client: o.client, hours: Number(o.hours), memo: o.memo || "" };
  });
}
export function serializeLogs(logs) {
  const sorted = [...logs].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 :
    a.client < b.client ? -1 : a.client > b.client ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return [LOG_FIELDS.join(","), ...sorted.map(e =>
    [e.id, e.date, e.client, fmtNum(e.hours), e.memo || ""].map(csvCell).join(","))].join("\n") + "\n";
}
export const serializeClients = cs => JSON.stringify(cs, null, 2) + "\n";

// ---------- クライアント操作 ----------
export function newId(taken, bytes = 3) {
  let id;
  do { id = Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, "0")).join(""); }
  while (taken.has(id));
  return id;
}
export function slugFor(name, taken) {
  let base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!base) base = "c" + newId(taken, 2);
  let id = base, i = 2;
  while (taken.has(id)) id = `${base}-${i++}`;
  return id;
}

// ---------- 集計 ----------
export function contractHours(c, period, start, hpd) {
  const [cp, unit] = CONTRACT_TYPES[c.contract_type];
  const hours = Number(c.amount) * (unit === "days" ? hpd : 1);
  if (cp === period) return hours;
  if (cp === "week" && period === "month") return hours * daysInMonth(start) / 7;
  let t = 0;
  for (let i = 0; i < 7; i++) t += hours / daysInMonth(addDays(start, i));
  return t;
}

const r2 = x => Math.round(x * 100) / 100;

export function report({ clients, logs, settings }, period, anchor, today = localToday()) {
  const [start, end] = periodRange(period, anchor);
  const hpd = Number(settings?.hours_per_day ?? 8);
  let pace = null;
  if (start <= today && today <= end) {
    const total = weekdays(start, end);
    pace = total ? weekdays(start, today) / total : 1;
  }
  const inP = logs.filter(e => start <= e.date && e.date <= end);
  const rows = [];
  const known = new Set();
  for (const c of clients) {
    known.add(c.id);
    const actual = inP.filter(e => e.client === c.id).reduce((a, e) => a + e.hours, 0);
    const active = c.active !== false;
    if (!active && actual === 0) continue;
    const planned = active ? contractHours(c, period, start, hpd) : 0;
    rows.push({
      client_id: c.id, name: c.name, contract: contractLabel(c), active,
      planned: r2(planned), actual: r2(actual), diff: r2(actual - planned),
      ratio: planned ? Math.round(actual / planned * 1000) / 1000 : null,
      pace_planned: pace != null ? r2(planned * pace) : null,
      actual_days: r2(actual / hpd),
    });
  }
  const orphan = inP.filter(e => !known.has(e.client)).reduce((a, e) => a + e.hours, 0);
  return {
    period, start, end, label: periodLabel(period, start), hours_per_day: hpd,
    pace: pace != null ? Math.round(pace * 1000) / 1000 : null, rows,
    total_planned: r2(rows.reduce((a, r) => a + r.planned, 0)),
    total_actual: r2(rows.reduce((a, r) => a + r.actual, 0) + orphan),
  };
}

export function history(data, period, anchor, count, today) {
  const out = [];
  let [start] = periodRange(period, anchor);
  for (let i = 0; i < count; i++) { out.push(report(data, period, start, today)); start = shiftPeriod(period, start, -1); }
  return out.reverse();
}
