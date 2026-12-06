// データの読み書き先: GitHub の Contents API。
// 「ファイルの中身と版（sha）を読む／版を指定して書く」の2操作だけを使う。

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64encode = text => { let s = ""; for (const b of enc.encode(text)) s += String.fromCharCode(b); return btoa(s); };
const b64decode = b64 => dec.decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), c => c.charCodeAt(0)));

export class ConflictError extends Error {}

export class GitHubStore {
  constructor({ owner, repo, branch = "main", token, dir = "data" }) {
    Object.assign(this, { owner, repo, branch, token, dir });
    this.kind = "github";
  }
  get label() { return `${this.owner}/${this.repo}`; }
  url(path) { return `https://api.github.com/repos/${this.owner}/${this.repo}/contents/${this.dir}/${path}`; }
  headers(extra = {}) {
    return { Authorization: `Bearer ${this.token}`, "X-GitHub-Api-Version": "2022-11-28", Accept: "application/vnd.github+json", ...extra };
  }
  // リポジトリに届くか・書き込めるかを確認する
  async check() {
    const r = await fetch(`https://api.github.com/repos/${this.owner}/${this.repo}`, { headers: this.headers(), cache: "no-store" });
    if (!r.ok) throw new Error(await explain(r));
    const j = await r.json();
    if (j.permissions && !j.permissions.push) throw new Error("このトークンでは書き込めません。Contents を「Read and write」にしてください。");
    return j;
  }
  async read(path) {
    const r = await fetch(`${this.url(path)}?ref=${encodeURIComponent(this.branch)}&t=${Date.now()}`, { headers: this.headers(), cache: "no-store" });
    if (r.status === 404) return { text: null, sha: null };
    if (!r.ok) throw new Error(await explain(r));
    const j = await r.json();
    if (j.encoding === "base64" && j.content) return { text: b64decode(j.content), sha: j.sha };
    // 1MB を超えるファイルは raw で取り直す
    const raw = await fetch(`${this.url(path)}?ref=${encodeURIComponent(this.branch)}`, { headers: this.headers({ Accept: "application/vnd.github.raw" }), cache: "no-store" });
    if (!raw.ok) throw new Error(await explain(raw));
    return { text: await raw.text(), sha: j.sha };
  }
  async write(path, text, sha, message) {
    const body = { message, content: b64encode(text), branch: this.branch };
    if (sha) body.sha = sha;
    const r = await fetch(this.url(path), { method: "PUT", headers: this.headers({ "Content-Type": "application/json" }), body: JSON.stringify(body) });
    if (r.status === 409 || r.status === 422) throw new ConflictError(await explain(r));
    if (!r.ok) throw new Error(await explain(r));
    return (await r.json()).content.sha;
  }
}

async function explain(r) {
  let msg = "";
  try { const j = await r.json(); msg = j.message || j.error || ""; } catch (e) {}
  if (r.status === 401) return "GitHub のトークンが無効です（期限切れ・貼り間違いの可能性）。設定を見直してください。";
  if (r.status === 403) return "GitHub への書き込みが拒否されました。トークンの権限（Contents: Read and write）を確認してください。" + (msg ? `（${msg}）` : "");
  if (r.status === 404) return "リポジトリが見つかりません。名前とトークンの対象リポジトリを確認してください。";
  return `通信エラー ${r.status} ${msg}`;
}

// 読み込み → 変更 → 書き込み。他の端末と同時に更新した場合は読み直してやり直す。
export async function mutate(store, path, apply, message, tries = 3) {
  for (let i = 0; ; i++) {
    const { text, sha } = await store.read(path);
    const next = apply(text);
    try { return { sha: await store.write(path, next, sha, message), text: next }; }
    catch (e) { if (!(e instanceof ConflictError) || i >= tries - 1) throw e; }
  }
}
