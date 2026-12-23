import test from "node:test";
import assert from "node:assert/strict";
import { GitHubStore } from "../store.js";

const json = (status, body) => new Response(JSON.stringify(body), { status });
const make = repo => new GitHubStore({ owner: "o", repo, token: "t" });
function serve(handler) { const seen = []; globalThis.fetch = async url => { const n = url.split("/").pop(); seen.push(n); return handler(n); }; return seen; }

test("転送されて新しい名前が返ったら、それに合わせる", async () => {
  serve(() => json(200, { name: "ghost" }));
  const s = make("kadou-kanri");
  assert.equal(await s.resolveName(), true);
  assert.match(s.url("tasks.json"), /repos\/o\/ghost\/contents/);
});

test("転送が効かなくても、もう片方の名前を試す（改名の前でも後でも）", async () => {
  for (const [saved, real] of [["kadou-kanri", "ghost"], ["ghost", "kadou-kanri"]]) {
    const seen = serve(n => n === real ? json(200, { name: real }) : json(404, {}));
    const s = make(saved);
    assert.equal(await s.resolveName(), true);
    assert.equal(s.repo, real);
    assert.deepEqual(seen, [saved, real]);
  }
});

test("名前が同じなら何もしない。知らない名前の404は失敗にする", async () => {
  serve(() => json(200, { name: "ghost" }));
  assert.equal(await make("ghost").resolveName(), false);
  serve(() => json(404, {}));
  await assert.rejects(make("other").resolveName(), /見つかりません/);
});
