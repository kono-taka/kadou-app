// 話した文（音声入力の結果）を「タイマー操作・時間の記録・タスク・受け箱・直し」に振り分ける。
// AI は使わず、プロジェクト名と別名の辞書、時間・日付の言い回しのルールで判定する（第1段階）。
import * as K from "./kadou.js";

// ---------- 文字の正規化 ----------
const KANJI_NUM = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function kanjiToNum(s) {
  // 「十五」「二十」「三十分」などを数字に
  return s.replace(/[〇零一二三四五六七八九十]+/g, m => {
    if (!/十/.test(m)) return m.split("").map(c => KANJI_NUM[c]).join("");
    const [a, b] = m.split("十");
    return String((a ? KANJI_NUM[a] ?? 1 : 1) * 10 + (b ? KANJI_NUM[b] ?? 0 : 0));
  });
}
export function norm(s) {
  return kanjiToNum(String(s || "")
    .normalize("NFKC")                                     // 全角英数→半角、半角カナ→全角
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)) // カタカナ→ひらがな
    .toLowerCase()
    .replace(/[\s、。,.!！?？「」]/g, ""));
}
// 音声認識で英字が読みに化けることへの対策（「びーしゃ」→「b社」）
const LETTER_READ = { えー: "a", えい: "a", びー: "b", しー: "c", でぃー: "d", いー: "e", えふ: "f", じー: "g", えいち: "h", あい: "i", じぇー: "j", けー: "k", える: "l", えむ: "m", えぬ: "n", おー: "o", ぴー: "p", きゅー: "q", あーる: "r", えす: "s", てぃー: "t", ゆー: "u", ぶい: "v", だぶりゅー: "w", えっくす: "x", わい: "y", ぜっと: "z" };
function letterVariants(n) {
  const out = new Set([n]);
  for (const [r, l] of Object.entries(LETTER_READ)) {
    if (n.includes(r + "しゃ")) out.add(n.replaceAll(r + "しゃ", l + "社"));
  }
  return [...out];
}

// ---------- 辞書（プロジェクト名・別名・領域のことば） ----------
const AREA_WORDS = {
  kids: ["育児", "子ども", "子供", "こども", "保育園", "幼稚園", "学校", "お迎え", "送り", "寝かしつけ", "お風呂", "公園", "宿題"],
  home: ["家事", "料理", "ごはん", "ご飯", "買い物", "洗濯", "掃除", "片付け", "片づけ", "皿洗い", "ゴミ"],
  health: ["健康", "運動", "ジム", "ランニング", "散歩", "病院", "通院", "歯医者", "ストレッチ", "筋トレ", "睡眠", "昼寝"],
  learn: ["学び", "読書", "勉強", "本を読", "調べもの", "講座", "セミナー"],
  me: ["自分時間", "休憩", "趣味", "散髪", "ゲーム", "映画", "ひとり"],
  people: ["人との時間", "飲み", "ランチ", "友達", "友人", "会食", "仲間"],
  business: ["自分の事業", "事業", "営業", "経理", "確定申告", "請求"],
  community: ["活動", "コミュニティ", "ボランティア"],
};
// プロジェクトの候補語: 名前、別名、「株式会社」などを除いた短い名前
function projectWords(p) {
  const names = [p.name, ...(p.aliases || [])];
  const short = p.name.replace(/(株式会社|有限会社|合同会社|\(株\)|（株）|さん|様)/g, "").trim();
  if (short && short !== p.name) names.push(short);
  // 「A社支援」「B社案件」→「A社」でも呼べるように
  const co = p.name.match(/^(.+?社)./);
  if (co) names.push(co[1]);
  return [...new Set(names.map(norm).filter(w => w.length >= 1))];
}
// 文の中に出てくるプロジェクトを探す（長い語を優先）。見つからなければ領域のことばから領域を返す
export function findProject(text, data) {
  const variants = letterVariants(norm(text));
  let best = null;
  for (const p of data.projects || []) {
    if (p.status === "done") continue;
    for (const w of projectWords(p)) {
      if (w.length < 2 && !/^[a-z0-9]$/.test(w)) continue;
      if (variants.some(v => v.includes(w)) && (!best || w.length > best.len)) best = { project: p, len: w.length, word: w };
    }
  }
  if (best) return { project: best.project.id, word: best.word };
  for (const [area, words] of Object.entries(AREA_WORDS)) {
    const w = words.find(x => variants.some(v => v.includes(norm(x))));
    if (w) {
      // その領域のプロジェクトが1つだけならそれ、なければ領域名のプロジェクト（必要なら作る）
      const inArea = (data.projects || []).filter(p => p.area === area && p.status !== "done");
      if (inArea.length === 1) return { project: inArea[0].id, word: norm(w) };
      const named = inArea.find(p => p.id === area);
      return { project: named ? named.id : null, area, word: norm(w) };
    }
  }
  return null;
}

// ---------- 時間の言い回し ----------
// 「2時間半」「1時間30分」「90分」「1.5時間」「半日」「1日」「9時から11時半」
export function findDuration(text, hpd = 8) {
  const n = norm(text);
  const clock = "(?:午前|午後)?(\\d{1,2})(?:時|:)(半|(\\d{1,2})分?)?";
  let m = n.match(new RegExp(clock + "(?:から|~|〜|ー|-)" + clock + "(?:まで)?"));
  if (m) {
    const ampm1 = n.slice(m.index).startsWith("午後"), seg2 = m[0].split(/から|~|〜|ー|-/)[1] || "";
    let h1 = Number(m[1]), h2 = Number(m[4]);
    const m1 = m[2] === "半" ? 30 : Number(m[3] || 0), m2 = m[5] === "半" ? 30 : Number(m[6] || 0);
    if (ampm1 && h1 < 12) h1 += 12;
    if ((seg2.startsWith("午後") || (ampm1 && h2 < 12) || h2 < h1) && h2 < 12) h2 += 12;
    const start = K.fromMin(h1 * 60 + m1), end = K.fromMin(h2 * 60 + m2);
    return { hours: K.spanHours(start, end), start, end, match: m[0] };
  }
  m = n.match(/(\d+(?:\.\d+)?)時間(半|(\d{1,2})分)?/);
  if (m) return { hours: Number(m[1]) + (m[2] === "半" ? 0.5 : Number(m[3] || 0) / 60), match: m[0] };
  m = n.match(/(\d{1,3})分/);
  if (m && !/\d{1,2}時\d{1,2}分/.test(n)) return { hours: Number(m[1]) / 60, match: m[0] };
  if (/半日/.test(n)) return { hours: hpd / 2, match: "半日" };
  m = n.match(/(\d(?:\.\d)?)日(?:分|間|相当)/);
  if (m) return { hours: Number(m[1]) * hpd, match: m[0] };
  return null;
}

// ---------- 日付の言い回し ----------
const WEEK = { 月: 0, 火: 1, 水: 2, 木: 3, 金: 4, 土: 5, 日: 6 };
// 記録の日付（「昨日」「おととい」）
export function findPastDate(text, today) {
  const n = norm(text);
  if (/おととい|一昨日/.test(n)) return K.addDays(today, -2);
  if (/昨日|きのう/.test(n)) return K.addDays(today, -1);
  return today;
}
// 期限・予定（「金曜まで」「明日」「12/10」「来週」）
export function findDue(text, today) {
  const n = norm(text);
  let m = n.match(/(\d{1,2})[\/月](\d{1,2})日?/);
  if (m) {
    const y = Number(today.slice(0, 4));
    let d = `${y}-${String(m[1]).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`;
    if (d < K.addDays(today, -60)) d = `${y + 1}` + d.slice(4);
    return { date: d, match: m[0] };
  }
  if (/明後日|あさって/.test(n)) return { date: K.addDays(today, 2), match: "あさって" };
  if (/明日|あした/.test(n)) return { date: K.addDays(today, 1), match: "明日" };
  if (/今日中|今日まで/.test(n)) return { date: today, match: "今日" };
  m = n.match(/(来週|再来週|今週)?(?:の)?([月火水木金土日])曜/);
  if (m) {
    const wd = WEEK[m[2]], cur = K.weekday(today);
    let diff = wd - cur;
    if (m[1] === "来週") diff += 7; else if (m[1] === "再来週") diff += 14; else if (diff < 0) diff += 7;
    return { date: K.addDays(today, diff), match: m[0] };
  }
  if (/来週/.test(n)) return { date: K.addDays(today, 7 - K.weekday(today) + 4), soft: true, match: "来週" }; // 来週の金曜を目安
  if (/今週中/.test(n)) return { date: K.addDays(today, 4 - K.weekday(today) < 0 ? 0 : 4 - K.weekday(today)), match: "今週中" };
  return null;
}

// ---------- 文の種類 ----------
const STOP_RE = /^(終わり|おわり|終了|しゅうりょう|ストップ|すとっぷ|止めて|とめて|止める|とめる|おしまい|休憩)(です|します|した|!)?$/;
const START_RE = /(いまから|今から|これから|はじめ|始め|開始|スタート|すたーと|やります|入ります|取りかかる|取り掛かる)/;
const UNDO_RE = /^(取り消し|とりけし|やっぱりなし|やっぱなし|今のなし|いまのなし|キャンセル|きゃんせる|削除して)$/;
const FIX_RE = /(?:それ|今の|いまの)?(?:は)?(.+?)(?:じゃなくて|じゃなく|ではなく|じゃない)(.+?)(?:だった|です|に直して|にして)?$/;
const TASK_HINTS = /(まで|までに|する|やる|しないと|しなきゃ|返す|送る|連絡|電話|予約|申し込|提出|払う|買う|確認|準備|作る|書く|調べ|手続き|頼む|お願い|メール)/;
const DONE_HINTS = /(した|やった|終わった|済んだ|行った|対応した|書いた|作った)$/;

export const JOURNAL_RE = /^(日記|にっき|ふりかえり|振り返り|メモ|めも|考え|かんがえ|思ったこと|おもったこと|アイデア|あいであ|つぶやき|ひとこと|一言)[、。,.:：\s]*(.+)$/s;
// text: 話した文、data: 現在のデータ、ctx: { today, now, last }
export function interpret(text, data, { today, now = "12:00", last = null } = {}) {
  const raw = String(text || "").trim();
  const n = norm(raw);
  const hpd = Number(data.settings?.hours_per_day ?? 8);
  if (!n) return null;

  if (UNDO_RE.test(n)) return { kind: "undo" };
  if (STOP_RE.test(n)) return { kind: "timer.stop" };

  // 直し: 「それB社じゃなくてC社」「それ1時間じゃなくて2時間」
  const fix = n.match(FIX_RE);
  if (fix && last) {
    const to = fix[2];
    const dur = findDuration(to, hpd);
    if (dur) return { kind: "fix", patch: { hours: dur.hours } };
    const p = findProject(to, data);
    if (p) return { kind: "fix", patch: { project: p.project, area: p.area } };
    if (/タスク|たすく/.test(to)) return { kind: "fix", to: "task" };
    if (/記録|きろく/.test(to)) return { kind: "fix", to: "entry" };
    if (/受け箱|うけばこ|メモ|めも/.test(to)) return { kind: "fix", to: "inbox" };
  }

  // 日程の変更: 「見積もりを来週水曜に」「請求書は12/10に変更」
  const mv = n.match(/^(.+?)(?:を|は)(.+?)(?:に|へ)(?:変更|へんこう|ずらす|ずらして|延期|えんき|移動|して|する|変えて|かえて|動かして)?(?:して|します|ください)?$/);
  if (mv) {
    const due = findDue(mv[2], today);
    const key = mv[1].replace(/^(それ|あの|例の)/, "");
    const open = (data.tasks || []).filter(t => t.status !== "done");
    const hit = key.length >= 2 && open.find(t => norm(t.title).includes(key)) || open.find(t => key.includes(norm(t.title)));
    if (due && hit) return { kind: "task.move", id: hit.id, due: due.date };
  }

  // 日記・考えごと: 「日記、今日は…」「メモ、…」「考え、…」ではじめる（そのまま残す）
  const j = raw.match(JOURNAL_RE);
  if (j && j[2].trim()) {
    const note = !/^(日記|にっき|ふりかえり|振り返り)/.test(j[1]);
    return { kind: "journal", type: note ? "note" : "diary", text: j[2].trim(), date: note ? today : findPastDate(j[2].slice(0, 6), today) };
  }

  const proj = findProject(raw, data);
  const dur = findDuration(raw, hpd);

  // タイマー開始: 「いまからB社」「B社はじめます」（時間の長さが入っていないとき）
  if (START_RE.test(n) && !dur && proj) return { kind: "timer.start", project: proj.project, area: proj.area, title: raw };

  // 時間の記録: 長さがあり、未来の期限っぽくない
  if (dur) {
    const date = findPastDate(raw, today);
    return {
      kind: "entry", project: proj?.project || null, area: proj?.area, hours: dur.hours,
      start: dur.start || "", end: dur.end || "", date, memo: memoFrom(raw, [dur.match]), title: raw,
    };
  }

  // タスク: 期限があるか、やることの言い回し
  const due = findDue(raw, today);
  // 長い話（40字以上で期限なし）はやることではなく考えごととして扱う
  const rambling = raw.length >= 40 && !(due && !due.soft);
  if (!rambling && ((due && !due.soft) || ((TASK_HINTS.test(n) || TASK_HINTS.test(raw)) && !DONE_HINTS.test(raw)))) {
    return { kind: "task", project: proj?.project || "", area: proj?.area, title: taskTitle(raw), due: due?.date || "", title_raw: raw };
  }
  // どれでもない話: まとまった文は考えごととしてメモに、短いことばは受け箱に
  if (raw.length >= 25 || /[。！？!?]/.test(raw.slice(0, -1))) return { kind: "journal", type: "note", text: raw, date: today };
  return { kind: "inbox", project: proj?.project || "", area: proj?.area, title: raw };
}

function memoFrom(raw, drop) {
  let s = raw;
  for (const d of drop) if (d) s = s.replace(new RegExp(d.split("").map(c => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*")), "");
  s = s.replace(/^(今日|きょう|昨日|きのう|おととい)(は|の)?/, "").replace(/(を|で|に)?(やった|した|やりました|しました|でした)$/, "");
  return s.replace(/^[、。\s]+|[、。\s]+$/g, "").trim();
}
function taskTitle(raw) {
  return raw.replace(/[、。]?\s*(来週|再来週|今週)?(の)?([月火水木金土日])曜日?(まで|までに)?[にで]?/g, "")
    .replace(/[、。]?\s*(明日|あした|明後日|あさって|今日中)(まで|までに)?[にで]?/g, "")
    .replace(/[、。]?\s*\d{1,2}[\/月]\d{1,2}日?(まで|までに)?[にで]?/g, "")
    .replace(/の$/, "").replace(/(しないと|しなきゃ|しないといけない)$/, "する").trim() || raw;
}

// 受け箱の文を、後でタスクにするときの初期値に
export function suggestFromText(text, data, today) {
  const r = interpret(text, data, { today }) || {};
  return { project: r.project || "", due: r.due || "", title: r.kind === "task" ? r.title : text };
}
