import * as K from "./kadou.js";
import { GitHubStore, mutate } from "./store.js";

const q = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const h = x => K.fmtNum(Math.round(x * 100) / 100);
const LS = {
  get(k) { try { return localStorage.getItem("kadou." + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem("kadou." + k, v); } catch (e) {} },
  del(k) { try { localStorage.removeItem("kadou." + k); } catch (e) {} },
};

let store = null;
let data = { clients: [], logs: [], settings: { hours_per_day: 8 } };
let period = LS.get("period") || "week";
let anchor = null;
let busy = false;

// ---------- 設定 ----------
function loadConfig() {
  // 設定リンク（#setup=...）から来た場合は保存して URL から消す
  const m = location.hash.match(/^#setup=(.+)$/);
  if (m) {
    try {
      const cfg = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, "+").replace(/_/g, "/")))));
      LS.set("config", JSON.stringify(cfg));
      toast("設定を読み込みました");
    } catch (e) { toast("設定リンクが読み取れませんでした"); }
    history.replaceState(null, "", location.pathname + location.search);
  }
  try { return JSON.parse(LS.get("config") || "null"); } catch (e) { return null; }
}
function setupLink(cfg) {
  const b = btoa(unescape(encodeURIComponent(JSON.stringify(cfg)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return location.origin + location.pathname + "#setup=" + b;
}
function defaultOwner() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  return m ? m[1] : "";
}
function showSetup(cfg) {
  q("#setup").hidden = false;
  q("#app").hidden = true;
  const f = q("#setupForm");
  f.owner.value = cfg?.owner || defaultOwner();
  f.repo.value = cfg?.repo || "kadou-kanri";
  f.branch.value = cfg?.branch || "main";
  f.token.value = cfg?.token || "";
  q("#setupCancel").hidden = !cfg;
  const owner = f.owner.value || "";
  q("#tokenLink").href = "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({
    name: "kadou-app", description: "稼働管理アプリ用（kadou-kanri のデータ読み書き）",
    ...(owner ? { target_name: owner } : {}), expires_in: "366", contents: "write",
  });
}

// ---------- データ ----------
async function loadAll() {
  setStatus("読み込み中…");
  const [c, l, s] = await Promise.all(["clients.json", "logs.csv", "settings.json"].map(p => store.read(p)));
  data = {
    clients: c.text ? JSON.parse(c.text) : [],
    logs: K.parseLogs(l.text || ""),
    settings: { hours_per_day: 8, ...(s.text ? JSON.parse(s.text) : {}) },
  };
  setStatus(`同期済み ${new Date().toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}`);
  render();
}
async function run(label, fn) {
  if (busy) return;
  busy = true; document.body.classList.add("busy"); setStatus(label);
  try { await fn(); setStatus(`保存しました ${new Date().toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}`); render(); return true; }
  catch (e) { toast(e.message); setStatus("エラー"); return false; }
  finally { busy = false; document.body.classList.remove("busy"); }
}
const nameOf = id => (data.clients.find(c => c.id === id) || {}).name || id;

async function addLog({ client, date, hours, memo }) {
  const hv = K.parseHours(hours);
  if (!(hv > 0)) throw new Error("時間は0より大きくしてください");
  if (!data.clients.some(c => c.id === client)) throw new Error("クライアントを選んでください");
  const r = await mutate(store, "logs.csv", text => {
    const logs = K.parseLogs(text || "");
    const id = K.newId(new Set(logs.map(e => e.id)));
    return K.serializeLogs([...logs, { id, date, client, hours: hv, memo: (memo || "").trim() }]);
  }, `稼働記録: ${date} ${nameOf(client)} ${K.fmtNum(hv)}h`);
  data.logs = K.parseLogs(r.text);
}
async function deleteLog(id) {
  const e = data.logs.find(x => x.id === id);
  const r = await mutate(store, "logs.csv", text => {
    const logs = K.parseLogs(text || "");
    if (!logs.some(x => x.id === id)) throw new Error("記録が見つかりません（他の端末で削除済みかもしれません）");
    return K.serializeLogs(logs.filter(x => x.id !== id));
  }, `稼働記録を削除: ${e ? `${e.date} ${nameOf(e.client)} ${K.fmtNum(e.hours)}h` : id}`);
  data.logs = K.parseLogs(r.text);
}
async function editClients(fn, message) {
  const r = await mutate(store, "clients.json", text => K.serializeClients(fn(text ? JSON.parse(text) : [])), message);
  data.clients = JSON.parse(r.text);
}

// ---------- 表示 ----------
function setStatus(t) { q("#status").textContent = (store ? store.label + " · " : "") + t; }
function toast(msg) { const t = q("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2600); }
const cls = r => r == null ? "under" : r < 0.9 ? "under" : r <= 1.1 ? "ok" : "over";

function render() {
  const today = K.localToday();
  const a = anchor || today;
  const R = K.report(data, period, a, today);
  const H = K.history(data, period, a, period === "week" ? 8 : 6, today);
  const unit = period === "week" ? "週" : "月";
  document.querySelectorAll("#seg button").forEach(b => b.classList.toggle("on", b.dataset.p === period));
  q("#plabel").textContent = R.label;
  q("#reportTitle").textContent = `契約に対する実績（${unit}）`;
  q("#histTitle").textContent = `推移（直近${H.length}${period === "week" ? "週" : "か月"}）`;
  q("#hpd").textContent = `「日相当」は 1日 = ${data.settings.hours_per_day} 時間で換算（kadou-kanri の data/settings.json で変更可）。週は月曜始まり。`;

  // 記録フォーム
  const active = data.clients.filter(c => c.active !== false);
  const sel = q("#logClient");
  const prev = sel.value || LS.get("lastClient");
  sel.innerHTML = active.length ? active.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("") : `<option value="">（先にクライアントを追加）</option>`;
  if (prev && active.some(c => c.id === prev)) sel.value = prev;
  if (!q("#logDate").value) q("#logDate").value = today;

  // 実績
  q("#report").innerHTML = R.rows.length ? R.rows.map(r => {
    const pct = r.ratio == null ? "-" : Math.round(r.ratio * 100) + "%";
    const scale = Math.max(1, r.ratio || 0);
    const w = r.ratio == null ? 0 : r.ratio / scale * 100;
    const diff = (r.diff > 0 ? "+" : "") + h(r.diff) + "h";
    const showPace = r.pace_planned != null && r.planned;
    return `<div class="client${r.active ? "" : " archived"}">
      <div class="head"><div><span class="name">${esc(r.name)}</span><span class="contract">${esc(r.contract)}</span></div>
      <div class="nums"><b>${h(r.actual)}h</b> / ${h(r.planned)}h <span class="pill ${cls(r.ratio)}">${pct}</span></div></div>
      <div class="meter"><div class="${cls(r.ratio)}" style="width:${w}%"></div>
        ${scale > 1 ? `<i class="mark" style="left:${100 / scale}%"></i>` : ""}
        ${showPace ? `<i class="mark pace" style="left:${R.pace / scale * 100}%"></i>` : ""}</div>
      <div class="sub">${diff}・${h(r.actual_days)}日相当${showPace ? `・<span class="pacetxt">今日までの目安 ${h(r.pace_planned)}h</span>` : ""}</div></div>`;
  }).join("") + `<div class="total nums">合計 ${h(R.total_actual)}h / 契約 ${h(R.total_planned)}h</div>`
    : `<p class="muted">クライアントが未登録です。下の「クライアント」から追加してください。</p>`;

  // 推移
  const ids = [...new Set(H.flatMap(p => p.rows.map(r => r.client_id)))];
  const short = p => period === "week" ? p.start.slice(5).replace("-", "/") : `${Number(p.start.slice(5, 7))}月`;
  q("#hist").innerHTML = ids.length ? `<tr><th></th>${H.map(p => `<th class="num">${short(p)}</th>`).join("")}</tr>` +
    ids.map(id => `<tr><td>${esc(nameOf(id))}</td>${H.map(p => {
      const r = p.rows.find(x => x.client_id === id);
      if (!r) return `<td class="num muted">-</td>`;
      return `<td class="num"><span class="c-${cls(r.ratio)}">${h(r.actual)}</span><span class="muted">/${h(r.planned)}</span></td>`;
    }).join("")}</tr>`).join("") : `<tr><td class="muted">まだデータがありません。</td></tr>`;

  const hs = q("#hist").parentElement; hs.scrollLeft = hs.scrollWidth;  // 最新の期間を見せる

  // 記録一覧
  const [s, e] = K.periodRange(period, a);
  const logs = data.logs.filter(x => s <= x.date && x.date <= e).reverse();
  q("#logs").innerHTML = logs.length ? logs.map(l => `<tr><td>${Number(l.date.slice(5, 7))}/${Number(l.date.slice(8))}</td>
      <td>${esc(nameOf(l.client))}</td><td class="num">${h(l.hours)}h</td><td class="memo">${esc(l.memo)}</td>
      <td class="num"><button class="link" data-del="${esc(l.id)}" aria-label="削除">✕</button></td></tr>`).join("")
    : `<tr><td class="muted">この期間の記録はありません。</td></tr>`;

  // クライアント
  const opts = sel => Object.entries(K.CONTRACT_TYPES).map(([v, t]) => `<option value="${v}"${v === sel ? " selected" : ""}>${t[2].replace("{n}", "N")}</option>`).join("");
  q("#ctype").innerHTML = opts("days_per_week");
  q("#clients").innerHTML = data.clients.length ? data.clients.map(c => `<div class="crow${c.active !== false ? "" : " archived"}">
      <div class="cname">${esc(c.name)}${c.note ? `<span class="muted"> ${esc(c.note)}</span>` : ""}</div>
      <div class="cedit"><select data-ct="${esc(c.id)}">${opts(c.contract_type)}</select>
      <input class="amount" type="number" inputmode="decimal" step="0.25" min="0" value="${c.amount}" data-am="${esc(c.id)}">
      <button class="link" data-arch="${esc(c.id)}">${c.active !== false ? "契約終了" : "再開"}</button></div></div>`).join("")
    : `<p class="muted">まだありません。</p>`;
}

// ---------- イベント ----------
q("#seg").addEventListener("click", e => { const p = e.target.dataset.p; if (p) { period = p; LS.set("period", p); render(); } });
q("#prev").onclick = () => { anchor = K.shiftPeriod(period, K.periodRange(period, anchor || K.localToday())[0], -1); render(); };
q("#next").onclick = () => { anchor = K.shiftPeriod(period, K.periodRange(period, anchor || K.localToday())[0], 1); render(); };
q("#now").onclick = () => { anchor = null; render(); };
q("#refresh").onclick = () => loadAll().catch(e => { toast(e.message); setStatus("エラー"); });
q("#openSetup").onclick = () => showSetup(store && JSON.parse(LS.get("config")));
q("#chips").addEventListener("click", e => { const v = e.target.dataset.h; if (v) { q("#logHours").value = v; q("#logHours").focus(); } });
q("#dateChips").addEventListener("click", e => {
  const d = e.target.dataset.d; if (d == null) return;
  q("#logDate").value = K.addDays(K.localToday(), -Number(d));
});

q("#logForm").addEventListener("submit", async e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const ok = await run("保存中…", () => addLog(f));
  if (ok) {
    LS.set("lastClient", f.client);
    e.target.hours.value = ""; e.target.memo.value = "";
    const [s, en] = K.periodRange(period, anchor || K.localToday());
    if (f.date < s || f.date > en) { anchor = f.date; render(); }
    toast(`記録しました: ${nameOf(f.client)} ${h(K.parseHours(f.hours))}h`);
  }
});
q("#clientForm").addEventListener("submit", async e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const name = f.name.trim();
  const ok = await run("保存中…", () => {
    const amount = Number(f.amount);
    if (!name) throw new Error("名前を入れてください");
    if (!(amount >= 0)) throw new Error("契約量を数字で入れてください");
    return editClients(cs => {
      if (cs.some(c => c.name === name)) throw new Error(`同じ名前のクライアントがあります: ${name}`);
      const id = K.slugFor(name, new Set(cs.map(c => c.id)));
      return [...cs, { id, name, contract_type: f.contract_type, amount, active: true, note: f.note.trim() }];
    }, `クライアント追加: ${name}`);
  });
  if (ok) { e.target.reset(); q("#addClient").open = false; toast("追加しました"); }
});
document.addEventListener("click", async e => {
  const del = e.target.dataset.del, arch = e.target.dataset.arch;
  if (del) {
    const l = data.logs.find(x => x.id === del);
    if (l && !confirm(`${l.date} ${nameOf(l.client)} ${h(l.hours)}h を削除しますか？`)) return;
    if (await run("削除中…", () => deleteLog(del))) toast("削除しました");
  }
  if (arch) {
    const c = data.clients.find(x => x.id === arch);
    const next = c.active === false;
    await run("保存中…", () => editClients(cs => cs.map(x => x.id === arch ? { ...x, active: next } : x),
      `${next ? "契約再開" : "契約終了"}: ${c.name}`));
  }
});
document.addEventListener("change", async e => {
  const ct = e.target.dataset.ct, am = e.target.dataset.am;
  if (!ct && !am) return;
  const id = ct || am;
  const patch = ct ? { contract_type: e.target.value } : { amount: Number(e.target.value) };
  if (am && !(patch.amount >= 0)) { toast("契約量を数字で入れてください"); return; }
  const c = data.clients.find(x => x.id === id);
  const ok = await run("保存中…", () => editClients(cs => cs.map(x => x.id === id ? { ...x, ...patch } : x),
    `契約変更: ${c.name} ${K.contractLabel({ ...c, ...patch })}`));
  if (ok) toast("契約を更新しました");
});

// 設定画面
q("#setupForm").addEventListener("submit", async e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const cfg = { owner: f.owner.trim(), repo: f.repo.trim(), branch: f.branch.trim() || "main", token: f.token.trim() };
  const s = new GitHubStore(cfg);
  q("#setupMsg").textContent = "接続を確認中…";
  try {
    await s.check();
    LS.set("config", JSON.stringify(cfg));
    store = s;
    q("#setupMsg").textContent = "";
    q("#setup").hidden = true; q("#app").hidden = false;
    await loadAll();
  } catch (err) { q("#setupMsg").textContent = err.message; }
});
q("#setupCancel").onclick = () => { q("#setup").hidden = true; q("#app").hidden = false; };
q("#copyLink").onclick = async () => {
  const cfg = JSON.parse(LS.get("config") || "null");
  if (!cfg) { toast("先に接続してください"); return; }
  const link = setupLink(cfg);
  try { await navigator.clipboard.writeText(link); toast("コピーしました。自分のスマホにだけ送ってください"); }
  catch (e) { prompt("このリンクを自分の別の端末で開いてください", link); }
};
q("#logout").onclick = () => {
  if (!confirm("この端末から接続設定（トークン）を削除しますか？データは消えません。")) return;
  LS.del("config"); location.reload();
};

// ---------- 起動 ----------
const cfg = loadConfig();
if (cfg?.token) {
  store = new GitHubStore(cfg);
  q("#app").hidden = false;
  render();
  loadAll().catch(e => { toast(e.message); setStatus("エラー"); });
} else {
  showSetup(cfg);
}
document.addEventListener("visibilitychange", () => {
  // 別の端末で記録した分を取り込むため、アプリに戻ったら読み直す
  if (document.visibilityState === "visible" && store && !busy) loadAll().catch(() => {});
});
