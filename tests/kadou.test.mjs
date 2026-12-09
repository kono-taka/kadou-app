// node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import * as K from "../kadou.js";

const P = (id, area, contract = null, status = "active") => ({ id, name: id.toUpperCase(), area, status, contract });
const E = (id, date, project, hours, extra = {}) => ({ id, date, project, task: "", hours, start: "", end: "", memo: "", source: "manual", while: false, with: "", ...extra });
const base = () => ({ settings: { hours_per_day: 8, awake_hours_per_day: 16 }, areas: K.DEFAULT_AREAS, projects: [], tasks: [], inbox: [], timer: null, entries: [] });

test("parseHours / spanHours", () => {
  for (const s of ["1.5", "1:30", "90m", "1h30m", "1時間30分"]) assert.equal(K.parseHours(s), 1.5);
  assert.throws(() => K.parseHours("abc"));
  assert.equal(K.spanHours("09:00", "11:30"), 2.5);
  assert.equal(K.spanHours("23:00", "01:00"), 2);
});

test("contract report keeps old rules", () => {
  const d = base();
  d.projects = [P("a", "client", { type: "hours_per_week", amount: 1 }), P("b", "client", { type: "days_per_week", amount: 1 }),
    P("m", "client", { type: "hours_per_month", amount: 31 }), P("kids", "kids")];
  d.entries = [E("1", "2026-12-02", "a", 1.5), E("2", "2026-12-02", "b", 4), E("3", "2026-12-06", "b", 4), E("4", "2026-12-07", "b", 8), E("5", "2026-12-02", "kids", 3)];
  const r = K.contractReport(d, "week", "2026-12-02", "2026-12-02");
  const by = Object.fromEntries(r.rows.map(x => [x.project, x]));
  assert.equal(r.start, "2026-11-30");
  assert.equal(by.a.actual, 1.5); assert.equal(by.b.actual, 8); assert.equal(by.b.ratio, 1);
  assert.equal(by.b.pace_planned, 4.8); assert.equal(by.m.planned, 7.03); assert.equal(by.kids, undefined);
  assert.equal(K.contractReport(d, "week", "2026-12-15", "2026-12-15").rows.find(x => x.project === "m").planned, 7);
  const m = Object.fromEntries(K.contractReport(d, "month", "2026-12-15", "2026-12-15").rows.map(x => [x.project, x]));
  assert.equal(m.m.planned, 31);
  assert.equal(Math.round(m.a.planned * 100) / 100, 4.43);
});

test("contract period limits", () => {
  const d = base();
  d.projects = [P("a", "client", { type: "hours_per_week", amount: 5, start: "2026-12-07" })];
  assert.equal(K.contractReport(d, "week", "2026-12-02", "2026-12-02").rows.length, 0);
  assert.equal(K.contractReport(d, "week", "2026-12-08", "2026-12-08").rows[0].planned, 5);
  assert.equal(K.contractReport(d, "day", "2026-12-08", "2026-12-08").rows[0].planned, 1);
});

test("area summary", () => {
  const d = base();
  d.projects = [P("a", "client"), P("kids", "kids")];
  d.entries = [E("1", "2026-12-07", "a", 2), E("2", "2026-12-07", "kids", 3, { while: true }), E("3", "2026-12-08", "zzz", 1)];
  const s = K.areaSummary(d, "2026-12-07", "2026-12-13", "2026-12-08");
  assert.equal(s.total, 6); assert.equal(s.other, 1); assert.equal(s.while, 3);
  assert.equal(s.awake, 32); assert.equal(s.unrecorded, 26);
  assert.equal(s.areas.find(a => a.id === "kids").hours, 3);
});

test("entries CSV round trip", () => {
  const es = [E("b", "2026-12-02", "a", 1.5, { start: "09:00", end: "10:30", memo: "定例, 議事録", while: true, with: "Aさん" }), E("a", "2026-12-01", "a", 2, { memo: '引用"あり"' })];
  const text = K.serializeEntries(es);
  assert.equal(text.split("\n")[0], K.ENTRY_FIELDS.join(","));
  assert.ok(text.split("\n")[1].startsWith("a,2026-12-01"));
  const back = K.parseEntries(text);
  assert.deepEqual(back.find(e => e.id === "b"), es[0]);
  assert.equal(back.find(e => e.id === "a").memo, '引用"あり"');
});

test("ops: apply to file text and to data", () => {
  let t = null;
  t = K.applyOp({ type: "task.add", task: { id: "t1", title: "x", status: "next" } }, t);
  t = K.applyOp({ type: "task.add", task: { id: "t1", title: "x", status: "next" } }, t); // 二重送信
  assert.equal(JSON.parse(t).length, 1);
  t = K.applyOp({ type: "task.update", id: "t1", patch: { status: "done" } }, t);
  assert.equal(JSON.parse(t)[0].status, "done");
  assert.throws(() => K.applyOp({ type: "task.update", id: "nope", patch: {} }, t));
  assert.throws(() => K.applyOp({ type: "project.add", project: { id: "p2", name: "A" } }, K.json([{ id: "p1", name: "A" }])));
  // 他の端末の変更を残したまま自分の変更を足す
  const other = K.serializeEntries([E("o", "2026-12-01", "a", 1)]);
  const merged = K.parseEntries(K.applyOp({ type: "entry.add", entry: E("m", "2026-12-02", "a", 2) }, other));
  assert.deepEqual(merged.map(e => e.id), ["o", "m"]);
  assert.equal(K.opFile({ type: "entry.delete", id: "m", date: "2026-12-02" }), "entries/2026-12.csv");
  let d = base();
  d = K.applyOpToData(d, { type: "entry.add", entry: E("x", "2026-11-30", "a", 1) });
  d = K.applyOpToData(d, { type: "entry.add", entry: E("y", "2026-12-01", "a", 2) });
  d = K.applyOpToData(d, { type: "entry.update", id: "y", date: "2026-12-01", patch: { hours: 3 } });
  assert.equal(d.entries.length, 2); assert.equal(d.entries.find(e => e.id === "y").hours, 3);
  d = K.applyOpToData(d, { type: "timer.set", timer: { project: "a", start: "2026-12-01T09:00" } });
  assert.equal(d.timer.project, "a");
  d = K.applyOpToData(d, { type: "timer.set", timer: null });
  assert.equal(d.timer, null);
});

test("timer to entry rounds to 15 minutes", () => {
  const t = { project: "a", task: "", start: "2026-12-07T09:05" };
  const e = K.timerToEntry(t, "2026-12-07", "10:12", "id");
  assert.equal(e.hours, 1); assert.equal(e.start, "09:05"); assert.equal(e.source, "timer");
  assert.equal(K.timerToEntry(t, "2026-12-07", "09:08", "id"), null);
  assert.equal(K.timerToEntry({ ...t, start: "2026-12-07T23:30" }, "2026-12-08", "00:30", "id").hours, 1);
});

test("today / next tasks / recent projects", () => {
  const d = base();
  d.projects = [P("a", "client"), P("b", "home"), P("old", "home", null, "done")];
  d.tasks = [
    { id: "1", title: "予定", status: "scheduled", date: "2026-12-07" },
    { id: "2", title: "期限", status: "next", due: "2026-12-08" },
    { id: "3", title: "5分", status: "next", estimate: 5 },
    { id: "4", title: "90分", status: "next", estimate: 90 },
    { id: "5", title: "未来", status: "scheduled", date: "2026-12-20" },
  ];
  assert.deepEqual(K.todayTasks(d, "2026-12-07").map(t => t.id), ["1", "2"]);
  assert.deepEqual(K.nextTasks(d, 30).map(t => t.id), ["2", "1", "3", "5"]);
  assert.deepEqual(K.taskSpan({ due: "2026-12-08" }), { start: "2026-12-08", end: "2026-12-08", startOnly: false, dueOnly: true });
  assert.deepEqual(K.taskSpan({ start: "2026-12-09", due: "2026-12-08" }).start, "2026-12-08");
  assert.equal(K.taskSpan({}), null);
  d.entries = [E("1", "2026-12-01", "b", 1), E("2", "2026-12-05", "old", 1)];
  assert.deepEqual(K.recentProjects(d).map(p => p.id), ["b", "a"]);
});

test("dates", () => {
  assert.deepEqual(K.periodRange("month", "2026-02-10"), ["2026-02-01", "2026-02-28"]);
  assert.equal(K.shiftPeriod("month", "2026-01-01", -1), "2025-12-01");
  assert.deepEqual(K.monthsBetween("2026-11-20", "2027-01-03"), ["2026-11", "2026-12", "2027-01"]);
  assert.equal(K.periodLabel("day", "2026-12-07"), "12/7（月）");
});

test("nested projects roll up to the company", () => {
  const d = base();
  d.projects = [
    { id: "co", name: "会社", area: "client", status: "active", contract: { type: "hours_per_week", amount: 8 } },
    { id: "pa", name: "パートナー開拓", status: "active", parent: "co" },
    { id: "ro", name: "ロココ", status: "active", parent: "pa" },
    { id: "x", name: "別", area: "home", status: "active", parent: "x" },
  ];
  d.entries = [E("1", "2026-12-07", "co", 1), E("2", "2026-12-08", "ro", 2), E("3", "2026-12-08", "x", 1)];
  const pm = K.projectById(d);
  assert.equal(K.rootOf(pm, "ro"), "co");
  assert.deepEqual(K.pathOf(pm, "ro"), ["co", "pa", "ro"]);
  assert.equal(K.rootOf(pm, "x"), "x");
  assert.deepEqual([...K.underOf(d, "pa")].sort(), ["pa", "ro"]);
  assert.equal(K.contractReport(d, "week", "2026-12-07", "2026-12-08").rows[0].actual, 3);
  const sum = K.areaSummary(d, "2026-12-07", "2026-12-13", "2026-12-08");
  assert.equal(sum.areas.find(a => a.id === "client").hours, 3);
  assert.equal(sum.projects.find(x => x.id === "ro").name, "会社 › パートナー開拓 › ロココ");
});

test("contract: base (6h/day) and ceiling (8h/day)", () => {
  const d = base();
  d.settings = { hours_per_day: 6, hours_per_day_max: 8 };
  d.projects = [
    { id: "p", name: "週2日", area: "client", status: "active", contract: { type: "days_per_week", amount: 2 } },
    { id: "h", name: "週4時間", area: "client", status: "active", contract: { type: "hours_per_week", amount: 4 } },
  ];
  const rep = hrs => { d.entries = [E("1", "2026-12-07", "p", hrs), E("2", "2026-12-07", "h", 5)]; return K.contractReport(d, "week", "2026-12-07", "2026-12-09").rows; };
  let [p, hh] = rep(11);
  assert.deepEqual([p.planned, p.ceiling, p.level], [12, 16, "under"]);
  assert.deepEqual([hh.planned, hh.ceiling, hh.level], [4, 4, "over"]);
  d.entries = [E("2", "2026-12-07", "h", 4)];
  assert.equal(K.contractReport(d, "week", "2026-12-07", "2026-12-09").rows[0].level, "under");
  assert.equal(rep(12)[0].level, "base");
  assert.equal(rep(16)[0].level, "base");
  assert.equal(rep(16.5)[0].level, "over");
});
