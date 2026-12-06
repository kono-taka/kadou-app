// node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import * as K from "../kadou.js";

const C = (id, name, contract_type, amount, active = true) => ({ id, name, contract_type, amount, active, note: "" });

test("parseHours", () => {
  for (const s of ["1.5", "1:30", "90m", "1h30m", "1時間30分"]) assert.equal(K.parseHours(s), 1.5);
  assert.equal(K.parseHours("2h"), 2);
  assert.throws(() => K.parseHours("abc"));
});

test("week report", () => {
  const data = {
    settings: { hours_per_day: 8 },
    clients: [C("a", "Acme", "hours_per_week", 1), C("b", "Beta", "days_per_week", 1), C("g", "Gamma", "days_per_week", 2)],
    logs: [
      { id: "1", date: "2026-12-02", client: "a", hours: 1.5 }, { id: "2", date: "2026-12-02", client: "b", hours: 4 },
      { id: "3", date: "2026-12-06", client: "b", hours: 4 }, { id: "4", date: "2026-12-07", client: "b", hours: 8 },
    ],
  };
  const r = K.report(data, "week", "2026-12-02", "2026-12-02");
  const by = Object.fromEntries(r.rows.map(x => [x.name, x]));
  assert.equal(r.start, "2026-11-30");
  assert.equal(by.Acme.actual, 1.5); assert.equal(by.Beta.actual, 8); assert.equal(by.Beta.ratio, 1);
  assert.equal(by.Gamma.planned, 16); assert.equal(by.Beta.pace_planned, 4.8);
});

test("month conversion & archive", () => {
  const data = { settings: {}, clients: [C("a", "Acme", "hours_per_week", 7), C("m", "Mon", "hours_per_month", 31), C("x", "Old", "hours_per_week", 1, false)], logs: [] };
  const m = Object.fromEntries(K.report(data, "month", "2026-12-15").rows.map(x => [x.name, x]));
  assert.equal(m.Acme.planned, 31); assert.equal(m.Mon.planned, 31); assert.equal(m.Old, undefined);
  const w = Object.fromEntries(K.report(data, "week", "2026-12-15").rows.map(x => [x.name, x]));
  assert.equal(w.Mon.planned, 7);
  assert.deepEqual(K.periodRange("month", "2026-02-10"), ["2026-02-01", "2026-02-28"]);
  assert.equal(K.shiftPeriod("month", "2026-01-01", -1), "2025-12-01");
  assert.equal(K.history(data, "week", "2026-12-15", 8).length, 8);
});

test("CSV round trip compatible with Python", () => {
  const text = 'id,date,client,hours,memo\n1,2026-12-01,a,1.5,"定例, 議事録"\n2,2026-12-02,a,2,"引用""あり"""\n';
  const logs = K.parseLogs(text);
  assert.equal(logs[0].memo, "定例, 議事録"); assert.equal(logs[1].memo, '引用"あり"');
  assert.equal(K.serializeLogs(logs), text);
  assert.deepEqual(K.parseLogs("id,date,client,hours,memo\n"), []);
});
