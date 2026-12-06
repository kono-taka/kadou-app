import { test } from "node:test";
import assert from "node:assert/strict";
import { interpret, findDuration, findDue, findProject, norm } from "../voice.js";

const data = {
  settings: { hours_per_day: 8 },
  projects: [
    { id: "a", name: "A社支援", area: "client", status: "active", aliases: ["定例"] },
    { id: "b", name: "株式会社ベータ", area: "client", status: "active", aliases: ["B社"] },
    { id: "c", name: "C社", area: "client", status: "active" },
    { id: "gyura", name: "ギュラギュラ", area: "community", status: "active" },
  ],
};
const T = "2026-12-07"; // 月曜
const I = s => interpret(s, data, { today: T });

test("norm", () => {
  assert.equal(norm("Ｂ社 カタカナ"), "b社かたかな");
  assert.equal(norm("二時間半"), "2時間半");
  assert.equal(norm("三十分"), "30分");
});

test("durations", () => {
  assert.equal(findDuration("2時間半").hours, 2.5);
  assert.equal(findDuration("1時間30分").hours, 1.5);
  assert.equal(findDuration("90分").hours, 1.5);
  assert.equal(findDuration("二時間").hours, 2);
  assert.equal(findDuration("半日").hours, 4);
  const r = findDuration("9時から11時半まで");
  assert.deepEqual([r.start, r.end, r.hours], ["09:00", "11:30", 2.5]);
  const p = findDuration("午後1時から3時");
  assert.deepEqual([p.start, p.end], ["13:00", "15:00"]);
  assert.equal(findDuration("10時から1時").end, "13:00");
  assert.equal(findDuration("見積もり返す"), null);
});

test("due dates", () => {
  assert.equal(findDue("金曜まで", T).date, "2026-12-11");
  assert.equal(findDue("来週の水曜", T).date, "2026-12-16");
  assert.equal(findDue("明日", T).date, "2026-12-08");
  assert.equal(findDue("12月20日までに", T).date, "2026-12-20");
  assert.equal(findDue("1/5", T).date, "2027-01-05");
});

test("projects", () => {
  assert.equal(findProject("B社の資料", data).project, "b");
  assert.equal(findProject("びーしゃの資料", data).project, "b");
  assert.equal(findProject("ベータの件", data).project, "b");
  assert.equal(findProject("定例やった", data).project, "a");
  assert.equal(findProject("いまからA社", data).project, "a");
  assert.equal(findProject("ぎゅらぎゅら", data).project, "gyura");
  const k = findProject("保育園のお迎え", data);
  assert.equal(k.area, "kids"); assert.equal(k.project, null);
});

test("interpret", () => {
  assert.deepEqual(I("終わり"), { kind: "timer.stop" });
  assert.equal(I("いまからB社").kind, "timer.start");
  assert.equal(I("いまからB社").project, "b");
  const e = I("午前はA社支援で2時間半、定例とレポート");
  assert.equal(e.kind, "entry"); assert.equal(e.project, "a"); assert.equal(e.hours, 2.5);
  const y = I("昨日子どもと公園1時間");
  assert.equal(y.kind, "entry"); assert.equal(y.date, "2026-12-06"); assert.equal(y.area, "kids");
  const t = I("B社に見積もり返すの、金曜まで");
  assert.equal(t.kind, "task"); assert.equal(t.project, "b"); assert.equal(t.due, "2026-12-11");
  assert.equal(t.title, "B社に見積もり返す");
  assert.equal(I("来週どこかで散髪").kind, "inbox");
  assert.equal(I("予防接種の予約").kind, "task");
  assert.equal(I("牛乳").kind, "inbox");
  assert.equal(I("世界に向けて発信する必要あるかって思うんだよね、AIにだらだら話すのだっていいわけで").kind, "journal");
  assert.equal(I("B社に見積もり返すの、金曜まで").kind, "task");
});

test("move a task", () => {
  const d = { ...data, tasks: [{ id: "t1", title: "B社に見積もり返す", status: "next", due: "2026-12-11" }] };
  assert.deepEqual(interpret("見積もりを来週水曜に", d, { today: T }), { kind: "task.move", id: "t1", due: "2026-12-16" });
  assert.equal(interpret("見積もりを来週水曜に", data, { today: T }).kind !== "task.move", true);
});

test("journal", () => {
  assert.deepEqual(I("日記、今日は公園でよく笑った"), { kind: "journal", type: "diary", text: "今日は公園でよく笑った", date: T });
  assert.deepEqual(I("メモ、コミュニティは運営より場の温度が大事かも"), { kind: "journal", type: "note", text: "コミュニティは運営より場の温度が大事かも", date: T });
  assert.equal(I("考え 昨日の件は急がなくていい").date, T);
  assert.equal(I("発信しなくても自分の考えは貯めておくほうがいいと最近よく思うんだよね").kind, "journal");
  assert.equal(I("牛乳").kind, "inbox");
  assert.equal(I("日記 昨日は疲れた").date, "2026-12-06");
});

test("fixes need a last item", () => {
  const last = { kind: "entry" };
  assert.deepEqual(interpret("それB社じゃなくてC社", data, { today: T, last }), { kind: "fix", patch: { project: "c", area: undefined } });
  assert.deepEqual(interpret("それ1時間じゃなくて2時間", data, { today: T, last }).patch, { hours: 2 });
  assert.equal(interpret("取り消し", data, { today: T }).kind, "undo");
});
