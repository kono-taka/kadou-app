// データの読み書き: GitHub の Contents API と、端末内の控え・未送信の操作キュー。
import * as K from "./kadou.js";

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64encode = text => { let s = ""; for (const b of enc.encode(text)) s += String.fromCharCode(b); return btoa(s); };
const b64decode = b64 => dec.decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), c => c.charCodeAt(0)));

export class ConflictError extends Error {}
export class NetworkError extends Error {}

async function call(url, opts) {
  try { return await fetch(url, opts); }
  catch (e) { throw new NetworkError("通信できませんでした（圏外かもしれません）"); }
}

// データ用リポジトリの改名（2026-12-23 kadou-kanri → ghost）。端末に古い名前が残っていても、新しい端末の設定が先でも動くように両方を試す
const RENAMED = { "kadou-kanri": "ghost", "ghost": "kadou-kanri" };

export class GitHubStore {
  constructor({ owner, repo, branch = "main", token, dir = "data" }) {
    Object.assign(this, { owner, repo, branch, token, dir });
  }
  get label() { return `${this.owner}/${this.repo}`; }
  url(path) { return `https://api.github.com/repos/${this.owner}/${this.repo}/contents/${this.dir}/${path}`; }
  headers(extra = {}) {
    return { Authorization: `Bearer ${this.token}`, "X-GitHub-Api-Version": "2022-11-28", Accept: "application/vnd.github+json", ...extra };
  }
  async check() {
    const r = await call(`https://api.github.com/repos/${this.owner}/${this.repo}`, { headers: this.headers(), cache: "no-store" });
    if (!r.ok) throw new Error(await explain(r));
    const j = await r.json();
    if (j.permissions && !j.permissions.push) throw new Error("このトークンでは書き込めません。Contents を「Read and write」にしてください。");
    return j;
  }
  // いまの正しい名前に合わせる。名前が変わったら true
  async resolveName() {
    const get = repo => call(`https://api.github.com/repos/${this.owner}/${repo}`, { headers: this.headers(), cache: "no-store" });
    let r = await get(this.repo);
    if (r.status === 404 && RENAMED[this.repo]) r = await get(RENAMED[this.repo]);
    if (!r.ok) throw new Error(await explain(r));
    const name = (await r.json()).name; // 転送された場合も、ここには新しい名前が入る
    if (!name || name === this.repo) return false;
    this.repo = name;
    return true;
  }
  async read(path) {
    const q = `?ref=${encodeURIComponent(this.branch)}&t=${Date.now()}`;
    const r = await call(this.url(path) + q, { headers: this.headers(), cache: "no-store" });
    if (r.status === 404) return { text: null, sha: null };
    if (!r.ok) throw new Error(await explain(r));
    const j = await r.json();
    if (j.encoding === "base64" && j.content) return { text: b64decode(j.content), sha: j.sha };
    const raw = await call(this.url(path) + q, { headers: this.headers({ Accept: "application/vnd.github.raw" }), cache: "no-store" });
    if (!raw.ok) throw new Error(await explain(raw));
    return { text: await raw.text(), sha: j.sha };
  }
  async write(path, text, sha, message) {
    const body = { message, content: b64encode(text), branch: this.branch };
    if (sha) body.sha = sha;
    const r = await call(this.url(path), { method: "PUT", headers: this.headers({ "Content-Type": "application/json" }), body: JSON.stringify(body) });
    if (r.status === 409 || r.status === 422) throw new ConflictError(await explain(r));
    if (!r.ok) throw new Error(await explain(r));
    return (await r.json()).content.sha;
  }
}

async function explain(r) {
  let msg = "";
  try { const j = await r.json(); msg = j.message || j.error || ""; } catch (e) {}
  if (r.status === 401) return "GitHub のトークンが無効です（期限切れ・貼り間違いの可能性）。⚙ から設定し直してください。";
  if (r.status === 403) return "GitHub に拒否されました。トークンの権限（Contents: Read and write）を確認してください。" + (msg ? `（${msg}）` : "");
  if (r.status === 404) return "リポジトリが見つかりません。名前とトークンの対象リポジトリを確認してください。";
  return `通信エラー ${r.status} ${msg}`;
}

// ---------- 同期 ----------
const LSget = k => { try { return localStorage.getItem("kadou." + k); } catch (e) { return null; } };
const LSset = (k, v) => { try { localStorage.setItem("kadou." + k, v); } catch (e) {} };

const BASE_FILES = { settings: "settings.json", areas: "areas.json", projects: "projects.json", tasks: "tasks.json", inbox: "inbox.json", timer: "timer.json", journal: "journal.json" };

export class Sync {
  constructor(store, onChange) {
    this.store = store;
    this.onChange = onChange;
    this.queue = JSON.parse(LSget("queue") || "[]");
    this.flushing = null;
    this.version = 0;
    const cached = JSON.parse(LSget("cache") || "null");
    this.data = { ...emptyData(), ...(cached?.data || {}) };
    this.months = new Set(cached?.months || []);
    // 未送信の操作を控えに反映（控えが古くても見た目を合わせる）
    for (const op of this.queue) { try { this.data = K.applyOpToData(this.data, op); } catch (e) {} }
  }
  get pending() { return this.queue.length; }
  saveCache() { LSset("cache", JSON.stringify({ data: this.data, months: [...this.months] })); }
  saveQueue() { LSset("queue", JSON.stringify(this.queue)); }

  // 最初の読み書きの前に1回だけ、リポジトリの名前を確かめる
  async ready() {
    if (this.nameChecked) return;
    if (await this.store.resolveName()) this.onRenamed?.(this.store.repo);
    this.nameChecked = true;
  }
  async load(months) {
    await this.ready();
    const want = [...new Set([...this.months, ...months])];
    const keys = Object.keys(BASE_FILES);
    const res = await Promise.all([...keys.map(k => this.store.read(BASE_FILES[k])), ...want.map(m => this.store.read(K.entryPath(m)))]);
    const d = emptyData();
    keys.forEach((k, i) => {
      const t = res[i].text;
      if (k === "settings") d.settings = { ...K.DEFAULT_SETTINGS, ...(t ? JSON.parse(t) : {}) };
      else if (k === "areas") d.areas = t ? JSON.parse(t) : K.DEFAULT_AREAS;
      else if (k === "timer") d.timer = t ? JSON.parse(t) : null;
      else d[k] = t ? JSON.parse(t) : [];
    });
    want.forEach((m, i) => d.entries.push(...K.parseEntries(res[keys.length + i].text || "")));
    this.months = new Set(want);
    // サーバーの最新に、まだ送っていない操作を重ねる
    let data = d;
    for (const op of this.queue) { try { data = K.applyOpToData(data, op); } catch (e) {} }
    this.data = data;
    this.version++;
    this.saveCache();
    this.onChange();
  }
  async ensureMonths(months) {
    const missing = months.filter(m => !this.months.has(m));
    if (!missing.length) return;
    const res = await Promise.all(missing.map(m => this.store.read(K.entryPath(m))));
    const others = this.data.entries.filter(e => !missing.includes(K.monthKey(e.date)));
    const loaded = res.flatMap(r => K.parseEntries(r.text || ""));
    missing.forEach(m => this.months.add(m));
    let data = { ...this.data, entries: [...others, ...loaded] };
    for (const op of this.queue) if (K.opFile(op).startsWith("entries/") && missing.includes(K.opFile(op).slice(8, 15))) {
      try { data = K.applyOpToData(data, op); } catch (e) {}
    }
    this.data = data;
    this.version++;
    this.saveCache();
    this.onChange();
  }
  // 操作を画面に即反映し、キューに入れて送る
  commit(op, message) {
    this.data = K.applyOpToData(this.data, op); // 不正な操作はここで例外になり、キューに入らない
    this.version++;
    if (K.opFile(op).startsWith("entries/")) this.months.add(K.opFile(op).slice(8, 15));
    this.queue.push({ ...op, message });
    this.saveQueue(); this.saveCache();
    this.onChange();
    return this.flush();
  }
  flush() {
    if (this.flushing) return this.flushing.then(() => this.queue.length && this.flush());
    this.flushing = this._flush().finally(() => { this.flushing = null; this.onChange(); });
    return this.flushing;
  }
  async _flush() {
    if (this.queue.length) await this.ready();
    while (this.queue.length) {
      const path = K.opFile(this.queue[0]);
      const batch = this.queue.filter(op => K.opFile(op) === path);
      let written = false;
      for (let attempt = 0; attempt < 4 && !written; attempt++) {
        const { text, sha } = await this.store.read(path);
        let next = text; const applied = []; const dropped = [];
        for (const op of batch) {
          try { next = K.applyOp(op, next); applied.push(op); } catch (e) { dropped.push({ op, error: e.message }); }
        }
        if (applied.length && next !== text) {
          const msg = applied.length === 1 ? applied[0].message : `${applied[0].message} ほか${applied.length - 1}件`;
          try { await this.store.write(path, next, sha, msg); }
          catch (e) { if (e instanceof ConflictError) continue; throw e; }
        }
        written = true;
        this.queue = this.queue.filter(op => !batch.includes(op));
        this.saveQueue();
        if (dropped.length) this.onDropped?.(dropped);
      }
      if (!written) throw new Error("他の端末と同時に保存が重なりました。少し待ってから ⟳ を押してください。");
    }
  }
}

export function emptyData() {
  return { settings: { ...K.DEFAULT_SETTINGS }, areas: K.DEFAULT_AREAS, projects: [], tasks: [], inbox: [], timer: null, journal: [], entries: [] };
}
