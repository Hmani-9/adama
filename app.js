/* عمارة العدامة — صفحة وحدة، البيانات في Supabase ومحمية بكلمة سر لكل شخص */
(function () {
"use strict";

var CFG = window.ADAMA_CONFIG || {};
var BUILDING = CFG.building || "العدامة";
var PIN_KEY = "adama-pin", CACHE_KEY = "adama-cache";
var EMPTY = { v: 1, units: [], tenants: [], contracts: [], schedule: [], payments: [], expenses: [], account: [], push: [] };
var AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
var EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var FREQ = { 1: "دفعة سنوية", 2: "دفعتين بالسنة", 4: "كل ٣ شهور", 12: "شهري" };
var CATEGORIES = ["صيانة", "كهرباء", "مياه", "نظافة", "حارس", "تأمين", "رسوم حكومية", "أخرى"];
var SOON_DAYS = 30;

var S = clone(EMPTY), BASE = null, VER = 0, PIN = null, USER = "", ROLE = "";
var ready = false, dirty = false, inflight = false, net = "ok", authErr = "", flushT = null, flash = null;

/* ---------------- أدوات عامة ---------------- */
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function nid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function num(v) { if (v == null) return null; var s = String(v).replace(/[٠-٩]/g, function (d) { return "٠١٢٣٤٥٦٧٨٩".indexOf(d); }).replace(/,/g, "").trim(); if (!s) return null; var n = Number(s); return isFinite(n) ? n : null; }
function money(n) { n = Number(n) || 0; return n.toLocaleString("en-US", { maximumFractionDigits: 2 }); }
function M(n) { return '<span class="num">' + money(n) + "</span>"; }
function todayISO() { try { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date()); } catch (e) { return new Date().toISOString().slice(0, 10); } }
function nowStamp() { return new Date().toISOString(); }
function pad(n) { return (n < 10 ? "0" : "") + n; }
/* التواريخ القديمة مكتوبة بأكثر من صيغة: 2026-09-01 أو 1/9/2026 أو 21-10-2026 */
function pd(v) {
  if (!v) return null; var s = String(v).trim(), m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return m[1] + "-" + pad(+m[2]) + "-" + pad(+m[3]);
  if ((m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/))) return m[3] + "-" + pad(+m[2]) + "-" + pad(+m[1]);
  return null;
}
function dnum(iso) { var p = iso.split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5; }
function daysBetween(a, b) { return Math.round(dnum(b) - dnum(a)); }
function addDays(iso, n) { var d = new Date((dnum(iso) + n) * 864e5); return d.toISOString().slice(0, 10); }
function addMonths(iso, n) {
  var p = iso.split("-"), y = +p[0], m = +p[1] - 1 + n, d = +p[2];
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return y + "-" + pad(m + 1) + "-" + pad(Math.min(d, last));
}
function ardate(v) { var iso = pd(v); if (!iso) return v ? esc(v) : "—"; var p = iso.split("-"); return +p[2] + " " + AR_MONTHS[+p[1] - 1] + " " + p[0]; }
function hijri(v) {
  var iso = pd(v); if (!iso) return "";
  try { var p = iso.split("-"); return new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]))).replace(/\s?هـ$/, "هـ"); } catch (e) { return ""; }
}
function daysText(days) {
  if (days == null) return ""; if (days === 0) return "اليوم";
  var n = Math.abs(days);
  if (n === 1) return days > 0 ? "بكرة" : "متأخر يوم";
  if (n === 2) return days > 0 ? "بعد يومين" : "متأخر يومين";
  var w = n <= 10 ? n + " أيام" : n + " يوم";
  return days > 0 ? "بعد " + w : "متأخر " + w;
}
function byNum(a, b) { var x = parseFloat(a), y = parseFloat(b); if (isFinite(x) && isFinite(y) && x !== y) return x - y; return String(a).localeCompare(String(b)); }
function find(list, id) { for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) return list[i]; return null; }
function sum(arr, f) { var t = 0; arr.forEach(function (x) { t += Number(f ? f(x) : x) || 0; }); return t; }

/* ---------------- منطق البيانات ---------------- */
function contractsOf(unitId) { return S.contracts.filter(function (c) { return String(c.unit_id) === String(unitId); }).sort(function (a, b) { return (b.n || 0) - (a.n || 0); }); }
function latestContract(unitId) { return contractsOf(unitId)[0] || null; }
function paidOn(sid) { return sum(S.payments.filter(function (p) { return String(p.schedule_id) === String(sid); }), function (p) { return p.amount; }); }

function inst(s) {
  var c = find(S.contracts, s.contract_id) || {}, t = find(S.tenants, c.tenant_id) || {}, u = find(S.units, c.unit_id) || {};
  var freq = Math.max(parseInt(c.freq, 10) || 1, 1), amount = (Number(c.annual_rent) || 0) / freq;
  var paidAmt = paidOn(s.id), isPaid = s.status === "Paid";
  var paid = isPaid && paidAmt <= 0 ? amount : paidAmt;
  var remaining = isPaid ? 0 : Math.max(Math.round((amount - paid) * 100) / 100, 0);
  var due = pd(s.due), days = due ? daysBetween(todayISO(), due) : null;
  var state = isPaid ? "paid" : days == null ? "unknown" : days < 0 ? "late" : days === 0 ? "today" : days <= SOON_DAYS ? "soon" : "later";
  return { id: s.id, s: s, n: s.n, contract: c, contract_id: c.id, tenant: t.name || "", phone: t.phone || "", unit: String(u.number || ""), unit_id: u.id,
    due: due, days: days, state: state, amount: amount, paid: paid, paidAmt: paidAmt, remaining: remaining, partial: !isPaid && paidAmt > 0 };
}
function installments(onlyDue, contractId) {
  return S.schedule.filter(function (s) { return (!onlyDue || s.status !== "Paid") && (contractId == null || String(s.contract_id) === String(contractId)); })
    .map(inst).filter(function (i) { return i.contract && i.contract.id != null && !(i.contract.vacated && i.state !== "paid" && i.due && i.due > i.contract.vacated); })
    .sort(function (a, b) { return (a.due || "9999").localeCompare(b.due || "9999") || byNum(a.unit, b.unit); });
}
function unitsInfo() {
  var due = installments(true), late = {}, next = {};
  due.forEach(function (i) { if (i.state === "late") (late[i.contract_id] = late[i.contract_id] || []).push(i); if (!next[i.contract_id]) next[i.contract_id] = i; });
  var today = todayISO();
  return S.units.slice().sort(function (a, b) { return byNum(a.number, b.number); }).map(function (u) {
    var c = latestContract(u.id); if (c && c.vacated) c = null;
    var t = c ? find(S.tenants, c.tenant_id) || {} : {}, l = c ? late[c.id] || [] : [];
    var end = c ? pd(c.end) : null;
    return { id: u.id, number: String(u.number), c: c, occupied: !!c, tenant: t.name || "", phone: t.phone || "", tenant_id: c ? c.tenant_id : null,
      rent: c ? Number(c.annual_rent) || 0 : 0, freq: c ? c.freq : null, start: c ? c.start : null, end: c ? c.end : null,
      endDays: end ? daysBetween(today, end) : null, lateCount: l.length, lateAmount: sum(l, function (i) { return i.remaining; }), next: c ? next[c.id] || null : null };
  });
}
function summary() {
  var y = todayISO().slice(0, 4), due = installments(true);
  var late = due.filter(function (i) { return i.state === "late"; }), soon = due.filter(function (i) { return i.state === "today" || i.state === "soon"; });
  var units = unitsInfo(), yearInst = installments(false).filter(function (i) { return (i.due || "").slice(0, 4) === y; });
  return {
    year: y, yearInst: yearInst,
    totalRent: sum(units, function (u) { return u.rent; }),
    yearDue: sum(yearInst, function (i) { return i.amount; }), collectedYear: sum(yearInst, function (i) { return i.paid; }),
    yearLeft: sum(yearInst, function (i) { return i.remaining; }),
    oldLate: sum(late.filter(function (i) { return (i.due || "") < y; }), function (i) { return i.remaining; }),
    expensesAll: sum(S.expenses, function (e) { return e.amount; }),
    late: late, lateAmount: sum(late, function (i) { return i.remaining; }),
    soon: soon, soonAmount: sum(soon, function (i) { return i.remaining; }),
    units: units, unitsTotal: units.length, unitsOccupied: units.filter(function (u) { return u.occupied; }).length
  };
}
function monthSpent() { var m = todayISO().slice(0, 7); return sum(S.expenses.filter(function (e) { return (pd(e.date) || "").slice(0, 7) === m; }), function (e) { return e.amount; }); }
function stampOf(at, d) { if (at) return at; var iso = pd(d); return iso ? iso + "T23:59:59" : "0000"; }
function accountBalance() {
  var sets = S.account.filter(function (a) { return a.kind === "set"; }).sort(function (a, b) { return (b.at || "").localeCompare(a.at || ""); });
  var last = sets[0] || null, base = last ? Number(last.amount) || 0 : 0, since = last ? last.at : "0000", moves = [];
  S.payments.forEach(function (p) {
    var st = stampOf(p.at, p.date); if (st <= since) return;
    var c = find(S.contracts, p.contract_id) || {}, t = find(S.tenants, c.tenant_id) || {}, u = find(S.units, c.unit_id) || {};
    moves.push({ at: st, label: "إيجار شقة " + (u.number || "") + " – " + (t.name || ""), amount: Number(p.amount) || 0, kind: "rent" });
  });
  S.expenses.forEach(function (e) { var st = stampOf(e.at, e.date); if (st > since) moves.push({ at: st, label: "مصروف: " + e.category, amount: -(Number(e.amount) || 0), kind: "expense" }); });
  S.account.forEach(function (a) { if ((a.kind === "in" || a.kind === "out") && (a.at || "") > since) moves.push({ at: a.at, label: a.note || (a.kind === "in" ? "إيداع" : "سحب"), amount: (a.kind === "in" ? 1 : -1) * (Number(a.amount) || 0), kind: a.kind }); });
  moves.sort(function (a, b) { return b.at.localeCompare(a.at); });
  return { balance: Math.round((base + sum(moves, function (m) { return m.amount; })) * 100) / 100, base: base, baseAt: last ? last.at : null, baseBy: last ? last.by : null, hasBase: !!last,
    rentIn: sum(moves.filter(function (m) { return m.kind === "rent"; }), function (m) { return m.amount; }),
    spent: -sum(moves.filter(function (m) { return m.kind === "expense"; }), function (m) { return m.amount; }),
    manual: sum(moves.filter(function (m) { return m.kind === "in" || m.kind === "out"; }), function (m) { return m.amount; }), moves: moves.slice(0, 30) };
}
function monthlySeries() {
  var t = todayISO(), first = addMonths(t.slice(0, 7) + "-01", -11), keys = [], col = {}, spent = {};
  for (var i = 0; i < 12; i++) { var k = addMonths(first, i).slice(0, 7); keys.push(k); col[k] = 0; spent[k] = 0; }
  S.payments.forEach(function (p) { var k = (pd(p.date) || "").slice(0, 7); if (k in col) col[k] += Number(p.amount) || 0; });
  S.expenses.forEach(function (e) { var k = (pd(e.date) || "").slice(0, 7); if (k in spent) spent[k] += Number(e.amount) || 0; });
  var max = 1; keys.forEach(function (k) { max = Math.max(max, col[k], spent[k]); });
  return { months: keys.map(function (k) { return { key: k, y: +k.slice(0, 4), m: +k.slice(5, 7), col: col[k], spent: spent[k] }; }), max: max,
    totalCol: sum(keys, function (k) { return col[k]; }), totalSpent: sum(keys, function (k) { return spent[k]; }) };
}
function nextN(list) { var m = 0; list.forEach(function (x) { m = Math.max(m, Number(x.n) || 0); }); return m + 1; }
function makeSchedule(contractId, firstDue, freq) {
  var step = 12 / freq;
  for (var i = 0; i < freq; i++) S.schedule.push({ id: nid(), contract_id: contractId, n: i + 1, due: addMonths(firstDue, step * i), status: "Due" });
}

/* ---------------- المزامنة مع Supabase ---------------- */
function isObj(o) { return o && typeof o === "object" && !Array.isArray(o); }
function idArr(a) { return Array.isArray(a) && a.every(function (x) { return isObj(x) && x.id != null; }); }
/* دمج تعديلين صاروا بنفس الوقت (أنت وأخوك) بدون ما يضيع شي */
function merge3(b, m, t) {
  if (same(m, b)) return t; if (same(t, b)) return m;
  if (isObj(m) && isObj(t)) { var o = {}, ks = {}; [b || {}, m, t].forEach(function (x) { Object.keys(x).forEach(function (k) { ks[k] = 1; }); });
    Object.keys(ks).forEach(function (k) { var v = merge3(isObj(b) ? b[k] : undefined, m[k], t[k]); if (v !== undefined) o[k] = v; }); return o; }
  if (idArr(m) && idArr(t)) { var bm = {}, mm = {}, tm = {}; (idArr(b) ? b : []).forEach(function (x) { bm[x.id] = x; }); m.forEach(function (x) { mm[x.id] = x; }); t.forEach(function (x) { tm[x.id] = x; });
    var out = [], seen = {}; t.concat(m).forEach(function (x) { var id = x.id; if (seen[id]) return; seen[id] = 1; if (bm[id] && (!mm[id] || !tm[id])) return; out.push(mm[id] && tm[id] ? merge3(bm[id], mm[id], tm[id]) : (mm[id] || tm[id])); }); return out; }
  return m;
}
function hdr() { var h = { "Content-Type": "application/json", apikey: CFG.key }; if (!/^sb_/.test(CFG.key || "")) h.Authorization = "Bearer " + CFG.key; return h; }
function rpc(fn, body) {
  return fetch(String(CFG.url).replace(/\/+$/, "") + "/rest/v1/rpc/" + fn, { method: "POST", headers: hdr(), body: JSON.stringify(body), cache: "no-store" })
    .then(function (r) { return r.text().then(function (t) { var j = null; try { j = JSON.parse(t); } catch (e) {} if (!r.ok) { var er = new Error((j && (j.message || j.hint)) || ("HTTP " + r.status)); er.bad = /bad_pin/.test(t); er.ro = /read_only/.test(t); throw er; } return j; }); });
}
function normalize(d) { d = isObj(d) ? d : {}; Object.keys(EMPTY).forEach(function (k) { if (d[k] == null) d[k] = clone(EMPTY[k]); }); return d; }
function cache() { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ data: BASE, version: VER, user: USER })); } catch (e) {} }
function busy() { var a = document.activeElement; return a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); }
function load(first) {
  if (!PIN || !CFG.url) return Promise.resolve();
  return rpc("adama_get", { p_pin: PIN }).then(function (j) {
    net = "ok"; authErr = ""; USER = j.user || USER; ROLE = j.role || ROLE;
    if (!dirty && !inflight && (first || j.version !== VER || !ready)) { S = normalize(j.data); BASE = clone(S); VER = j.version; cache(); ready = true; if (!busy() || first) render(); else status(); }
    else { ready = true; status(); }
  }, function (e) { if (e.bad) { logout("كلمة السر غلط"); return; } net = "offline"; if (!ready) setTimeout(function () { load(true); }, 5000); render(); });
}
function save() { dirty = true; status(); clearTimeout(flushT); flushT = setTimeout(flush, 400); }
function flush() {
  if (inflight || !dirty) return; if (!ready) { flushT = setTimeout(flush, 800); return; }
  inflight = true; var snap = clone(S); status();
  rpc("adama_save", { p_pin: PIN, p_data: snap, p_version: VER }).then(function (j) {
    inflight = false; net = "ok";
    if (j && j.conflict) { var mine = S; S = normalize(merge3(BASE, mine, j.data)); BASE = clone(normalize(j.data)); VER = j.version; dirty = true; if (!busy()) render(); flush(); return; }
    VER = j.version; BASE = snap; cache(); if (same(S, snap)) dirty = false; else flush(); status();
  }, function (e) { inflight = false; if (e.bad) { logout("كلمة السر تغيّرت، دخّلها من جديد"); return; } if (e.ro) { dirty = false; toast("هالحساب للقراءة بس"); load(true); return; } net = "offline"; status(); flushT = setTimeout(flush, 5000); });
}
function logout(msg) {
  PIN = null; USER = ""; authErr = msg || ""; ready = false; BASE = null; VER = 0; dirty = false;
  try { localStorage.removeItem(PIN_KEY); localStorage.removeItem(CACHE_KEY); } catch (e) {}
  S = clone(EMPTY); go("#/"); render();
}
function login(p) {
  authErr = "";
  PIN = p; return rpc("adama_get", { p_pin: p }).then(function (j) {
    try { localStorage.setItem(PIN_KEY, p); } catch (e) {}
    USER = j.user || ""; ROLE = j.role || ""; S = normalize(j.data); BASE = clone(S); VER = j.version; cache(); ready = true; net = "ok"; render(); checkPush();
  }, function (e) { PIN = null; authErr = e.bad ? "كلمة السر غلط" : "ما قدرت أتصل. تأكد من الإنترنت وجرّب مرة ثانية."; render(); });
}
function status() {
  var el = document.getElementById("save"); if (!el) return; var t, on = false;
  if (net === "offline") { t = dirty ? "ما فيه اتصال، بيحفظ لما يرجع" : "ما فيه اتصال"; on = true; }
  else if (dirty || inflight) { t = "جاري الحفظ…"; on = true; } else t = "محفوظ ✓";
  el.textContent = t; el.className = on ? "save on" : "save";
}
function toast(msg) { var el = document.getElementById("toast"); if (!el) return; el.textContent = msg; el.className = "toast on"; clearTimeout(toast.t); toast.t = setTimeout(function () { el.className = "toast"; }, 2400); }

/* ---------------- التنقل ---------------- */
function route() {
  var h = location.hash.replace(/^#\/?/, ""), q = {}, i = h.indexOf("?");
  if (i >= 0) { h.slice(i + 1).split("&").forEach(function (kv) { var p = kv.split("="); if (p[0]) q[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ""); }); h = h.slice(0, i); }
  var parts = h.split("/").filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || "home", id: parts[1], q: q };
}
function go(h) { if (location.hash !== h) location.hash = h; else render(); }
function setFlash(msg, kind) { flash = { msg: msg, kind: kind || "ok" }; }

/* ---------------- قطع الواجهة ---------------- */
var ICON = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  units: '<rect x="4" y="2.5" width="16" height="19" rx="2"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21.5v-3h4v3"/>',
  payments: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>',
  expenses: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z"/>',
  more: '<path d="M4 19V10M10 19V5M16 19v-7M22 19H2"/>'
};
function svg(p, s) { return '<svg width="' + (s || 22) + '" height="' + (s || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + p + "</svg>"; }
function nav(active) {
  var items = [["home", "#/", "الرئيسية"], ["units", "#/units", "الشقق"], ["payments", "#/payments", "الدفعات"], ["expenses", "#/expenses", "المصروفات"], ["more", "#/more", "التقارير"]];
  return '<nav class="nav"><div class="in">' + items.map(function (it) { return '<a href="' + it[1] + '" class="' + (active === it[0] ? "on" : "") + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICON[it[0]] + "</svg>" + it[2] + "</a>"; }).join("") + "</div></nav>";
}
function back(href, label) { return '<a class="back" href="' + href + '">→ ' + esc(label) + "</a>"; }
function instItem(i, showPay) {
  return '<li class="item ' + i.state + '"><div class="badge-unit">' + esc(i.unit) + '</div><div class="main"><div class="title">' + esc(i.tenant) + '</div><div class="meta">' + ardate(i.due) + '</div>' +
    '<div class="meta"><span class="tag ' + i.state + '">' + daysText(i.days) + "</span>" + (i.partial ? ' <span class="tag partial">دفع جزء</span>' : "") + "</div></div>" +
    '<div class="end"><div class="amount">' + M(i.remaining) + " <small>ر.س</small></div>" + (i.partial ? '<div class="meta">من ' + M(i.amount) + "</div>" : "") +
    (showPay ? '<a class="btn small ghost" href="#/pay/' + encodeURIComponent(i.id) + '">تسجيل دفعة</a>' : "") + "</div></li>";
}
function seg(name, cur) {
  return '<div class="seg">' + [["1", "دفعة وحدة"], ["2", "دفعتين"], ["4", "4 دفعات"]].map(function (o) { return '<input type="radio" name="' + name + '" id="f' + o[0] + '" value="' + o[0] + '"' + (String(cur || "4") === o[0] ? " checked" : "") + '><label for="f' + o[0] + '">' + o[1] + "</label>"; }).join("") + "</div>";
}

function building(units) {
  var n = units.length; if (!n) return "";
  var cols = n <= 8 ? 2 : n <= 15 ? 3 : 4, floors = Math.ceil(n / cols), W = 300, bx = 50, bw = 200, ww = (bw - 24 - (cols - 1) * 14) / cols, wh = 40, fh = 58, rh = 26, gh = 54;
  var H = rh + floors * fh + gh + 10, gy = rh + floors * fh, counts = { ok: 0, soon: 0, late: 0, vacant: 0 }, o = [];
  o.push('<svg class="facade" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="واجهة العمارة"><defs><linearGradient id="wall" x1="0" y1="0" x2="1" y2="0"><stop offset="0" class="wall-a"/><stop offset="1" class="wall-b"/></linearGradient></defs>');
  o.push('<ellipse cx="' + W / 2 + '" cy="' + (H - 8) + '" rx="' + (bw / 2 + 34) + '" ry="7" class="shadow"/>');
  var tw = bw / 10; for (var t = 0; t < 10; t++) o.push('<path class="wall-trim" d="M' + (bx + t * tw) + " " + rh + " L" + (bx + t * tw + tw / 2) + " " + (rh - 14) + " L" + (bx + (t + 1) * tw) + " " + rh + ' Z"/>');
  o.push('<rect x="' + bx + '" y="' + rh + '" width="' + bw + '" height="' + (gy + gh - rh) + '" fill="url(#wall)" class="wall"/><rect x="' + (bx - 6) + '" y="' + (rh - 2) + '" width="' + (bw + 12) + '" height="7" rx="2" class="wall-trim"/>');
  for (var f = 0; f < floors; f++) o.push('<rect x="' + bx + '" y="' + (rh + (f + 1) * fh - 4) + '" width="' + bw + '" height="3" class="wall-line"/>');
  units.forEach(function (u, idx) {
    var fl = Math.floor(idx / cols), col = idx % cols, x = Math.round((bx + 12 + col * (ww + 14)) * 10) / 10, y = rh + (floors - 1 - fl) * fh + 12, w = Math.round(ww * 10) / 10;
    var st = !u.occupied ? "vacant" : u.lateCount ? "late" : u.next && (u.next.state === "today" || u.next.state === "soon") ? "soon" : "ok"; counts[st]++;
    o.push('<a href="#/unit/' + encodeURIComponent(u.id) + '" class="win ' + st + '"><rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + wh + '" rx="7"/><rect x="' + (x + 4) + '" y="' + (y + 4) + '" width="' + (w - 8) + '" height="5" rx="2.5" class="glint"/><text x="' + (x + w / 2) + '" y="' + (y + wh / 2 + 7) + '" text-anchor="middle">' + esc(u.number) + "</text></a>");
  });
  var dx = W / 2;
  o.push('<path class="door" d="M' + (dx - 18) + " " + (gy + gh) + " V" + (gy + 22) + " A18 18 0 0 1 " + (dx + 18) + " " + (gy + 22) + " V" + (gy + gh) + ' Z"/>');
  o.push('<path class="door-frame" d="M' + (dx - 23) + " " + (gy + gh) + " V" + (gy + 21) + " A23 23 0 0 1 " + (dx + 23) + " " + (gy + 21) + " V" + (gy + gh) + '" fill="none"/>');
  [-1, 1].forEach(function (sd) { var px = dx + sd * 58 - 7; o.push('<path class="wall-trim" d="M' + px + " " + (gy + 24) + ' l7 -10 l7 10 z"/><path class="wall-trim" d="M' + px + " " + (gy + 36) + ' l7 -10 l7 10 z"/>'); });
  [[24, 1], [W - 24, -1]].forEach(function (pf) {
    o.push('<g class="palm" transform="translate(' + pf[0] + " " + (H - 10) + ") scale(" + pf[1] + ' 1)"><path d="M0 0 C2 -20 1 -40 -2 -62" class="trunk" fill="none"/><path d="M-2 -62 C-14 -66 -24 -60 -28 -50 C-18 -58 -10 -60 -2 -60Z"/><path d="M-2 -62 C8 -70 20 -68 26 -58 C16 -62 6 -62 -2 -60Z"/><path d="M-2 -62 C-8 -74 -4 -84 4 -88 C0 -80 -1 -72 -1 -62Z"/><path d="M-2 -62 C-16 -72 -28 -70 -34 -64 C-22 -66 -12 -66 -2 -61Z"/><path d="M-2 -62 C10 -60 18 -52 20 -42 C14 -52 6 -58 -2 -60Z"/></g>');
  });
  o.push("</svg>");
  o.push('<div class="legend"><span><i class="ok"></i>منتظم ' + counts.ok + '</span><span><i class="soon"></i>قريب ' + counts.soon + '</span><span><i class="late"></i>متأخر ' + counts.late + '</span><span><i class="vacant"></i>فاضية ' + counts.vacant + "</span></div>");
  return o.join("");
}

/* ---------------- الشاشات ---------------- */
function loginView() {
  var win = ""; [40, 90].forEach(function (y) { [64, 160].forEach(function (x) { win += '<g class="win ok"><rect x="' + x + '" y="' + y + '" width="76" height="36" rx="7"/><rect x="' + (x + 4) + '" y="' + (y + 4) + '" width="68" height="5" rx="2.5" class="glint"/></g>'; }); });
  var teeth = ""; for (var t = 0; t < 10; t++) teeth += '<path class="wall-trim" d="M' + (50 + t * 20) + " 26 L" + (60 + t * 20) + " 12 L" + (70 + t * 20) + ' 26 Z"/>';
  return '<div class="login"><svg class="facade" viewBox="0 0 300 200" aria-hidden="true"><defs><linearGradient id="wall" x1="0" y1="0" x2="1" y2="0"><stop offset="0" class="wall-a"/><stop offset="1" class="wall-b"/></linearGradient></defs><ellipse cx="150" cy="192" rx="134" ry="7" class="shadow"/>' + teeth +
    '<rect x="50" y="26" width="200" height="164" fill="url(#wall)" class="wall"/><rect x="44" y="24" width="212" height="7" rx="2" class="wall-trim"/>' + win + '<path class="door" d="M132 190 V158 A18 18 0 0 1 168 158 V190 Z"/></svg>' +
    '<h1 class="w-title login-title"><span class="w-small">عمارة</span> ' + esc(BUILDING) + "</h1><p>دخّل كلمة السر حقتك عشان تتابع الشقق والدفعات</p>" +
    (!CFG.url || !CFG.key ? '<div class="flash error">الصفحة ناقصها إعداد قاعدة البيانات (config.js).</div>' : "") +
    '<form data-form="login"><div class="field"><label>كلمة السر</label><input type="password" name="pin" autocomplete="current-password" required></div>' +
    (authErr ? '<div class="flash error">' + esc(authErr) + "</div>" : "") + '<button class="btn block">دخول</button></form></div>';
}

function homeView() {
  var s = summary(), a = accountBalance(), h = +new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Riyadh" }).format(new Date());
  var greet = (h >= 4 && h < 12 ? "صباح الخير" : "مساء الخير") + " يا " + USER;
  var pct = s.yearDue ? Math.min(s.collectedYear / s.yearDue * 100, 100) : 0, t = todayISO();
  var nAl = alertCount(s);
  var o = '<header class="welcome"><div class="w-logout"><a class="icon-btn bell" href="#/alerts" title="التنبيهات" aria-label="التنبيهات' + (nAl ? " (" + nAl + ")" : "") + '">' + svg(BELL, 20) + (nAl ? '<span class="badge">' + nAl + "</span>" : "") + '</a><a class="icon-btn" href="#/more" title="الإعدادات">' + svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 20) + '</a></div>' +
    '<div class="w-greet">' + greet.split(" ").map(function (w, i) { return '<span style="animation-delay:' + (i * 0.12) + 's">' + esc(w) + "</span>"; }).join(" ") + "</div>" +
    '<h1 class="w-title"><span class="w-small">عمارة</span> ' + esc(BUILDING) + '</h1><div class="w-date">' + ardate(t) + " <i></i> " + hijri(t) + '</div><div id="save" class="save"></div></header>';
  o += '<section class="hero"><a class="hero-more" href="#/collected">التفاصيل ←</a><div class="label">المحصّل من إيجارات ' + s.year + '</div><div class="big">' + M(s.collectedYear) + ' <small>ر.س</small></div><div class="progress"><span style="width:' + pct + '%"></span></div>' +
    '<div class="hero-sub">من أصل ' + M(s.yearDue) + " ر.س مستحقة في " + s.year + (s.yearLeft > 0 ? "، باقي " + M(s.yearLeft) : "، كلها انحصلت 👌") +
    (s.oldLate > 0 ? '<br>ومتأخرات من سنوات قبل: <a href="#/payments">' + M(s.oldLate) + " ر.س</a>" : "") + "</div>" +
    '<div class="row"><div class="pill"><div class="label">الإيجار السنوي</div><b class="num">' + money(s.totalRent) + '</b></div><a class="pill" href="#/expenses"><div class="label">كل المصروفات</div><b class="num">' + money(s.expensesAll) + "</b></a></div></section>";
  o += '<a class="balance-widget" href="#/account"><div class="bw-top"><span class="bw-label">' + svg('<path d="M3 10 12 4l9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>', 18) + ' رصيدنا في الحساب</span><span class="bw-edit">تعديل ←</span></div>' +
    '<div class="bw-amount">' + M(a.balance) + ' <small>ر.س</small></div><div class="bw-sub">' +
    (a.hasBase ? "آخر تحديث يدوي " + ardate(a.baseAt.slice(0, 10)) + (a.baseBy ? " (" + esc(a.baseBy) + ")" : "") + (a.rentIn || a.spent ? "، وبعده دخل " + M(a.rentIn) + " إيجارات وطلع " + M(a.spent) + " مصروفات" : "")
      : "محسوب من الإيجارات ناقص المصروفات. اضغط وحدّد الرصيد الفعلي من البنك.") + "</div></a>";
  if (s.units.length) o += '<section class="card building-card"><h2>حالة الشقق <a class="link" href="#/units">التفاصيل</a></h2>' + building(s.units) + "</section>";
  o += '<div class="stats"><a class="stat late" href="#/payments"><span class="label">متأخرات (' + s.late.length + ")</span><b>" + M(s.lateAmount) + ' <small>ر.س</small></b></a>' +
    '<a class="stat soon" href="#/payments"><span class="label">تستحق خلال 30 يوم (' + s.soon.length + ")</span><b>" + M(s.soonAmount) + ' <small>ر.س</small></b></a>' +
    '<a class="stat" href="#/units"><span class="label">الشقق المؤجرة</span><b><span class="num">' + s.unitsOccupied + " / " + s.unitsTotal + '</span></b></a>' +
    '<a class="stat" href="#/expenses?period=month"><span class="label">مصروفات هالشهر</span><b>' + M(monthSpent()) + " <small>ر.س</small></b></a></div>";
  var ending = s.units.filter(function (u) { return u.occupied && u.endDays != null && u.endDays <= 60; }).sort(function (a, b) { return a.endDays - b.endDays; });
  if (ending.length) o += '<section class="card"><h2>عقود قربت تنتهي</h2><ul class="list">' + ending.map(function (u) { var st = u.endDays < 0 ? "late" : "soon";
    return '<li class="item ' + st + '"><div class="badge-unit">' + esc(u.number) + '</div><div class="main"><div class="title">' + esc(u.tenant) + '</div><div class="meta">ينتهي ' + ardate(u.end) + '</div><div class="meta"><span class="tag ' + st + '">' + (u.endDays < 0 ? "انتهى" : "باقي " + daysText(u.endDays).replace("بعد ", "")) + '</span></div></div><div class="end"><a class="btn small" href="#/renew/' + encodeURIComponent(u.id) + '">تجديد</a></div></li>'; }).join("") + "</ul></section>";
  o += '<section class="card"><h2>المتأخرين <a class="link" href="#/payments">الكل</a></h2>' + (s.late.length ? '<ul class="list">' + s.late.slice(0, 5).map(function (i) { return instItem(i, true); }).join("") + "</ul>" : '<div class="empty">ما فيه أحد متأخر 👌</div>') + "</section>";
  o += '<section class="card"><h2>الدفعات الجاية</h2>' + (s.soon.length ? '<ul class="list">' + s.soon.slice(0, 6).map(function (i) { return instItem(i, false); }).join("") + "</ul>" : '<div class="empty">ما فيه دفعات خلال الشهر الجاي</div>') + "</section>";
  if (!S.units.length) o += '<section class="card"><div class="empty">ما فيه بيانات للحين. أضف الشقق من صفحة الشقق، أو استورد بياناتك من صفحة التقارير ← الإعدادات.</div></section>';
  return o;
}

function unitsView() {
  var us = unitsInfo();
  return '<div class="top"><div><h1>الشقق</h1><div class="sub">' + us.filter(function (u) { return u.occupied; }).length + " مؤجرة من " + us.length + '</div></div></div><div class="units">' +
    us.map(function (u) {
      var tag = u.lateCount ? '<span class="tag late">متأخر ' + M(u.lateAmount) + "</span>" : u.next ? '<span class="tag ' + u.next.state + '">' + daysText(u.next.days) + "</span>" : '<span class="tag paid">مسدد</span>';
      return '<a class="unit' + (u.lateCount ? " late" : "") + (u.occupied ? "" : " vacant") + '" href="#/unit/' + encodeURIComponent(u.id) + '"><div class="no"><small>شقة</small> ' + esc(u.number) + "</div>" +
        (u.occupied ? '<div class="who">' + esc(u.tenant) + "</div>" + tag + '<div class="muted">' + M(u.rent) + " ر.س / سنة</div>" : '<span class="tag vacant">فاضية</span><div class="muted">اضغط لإضافة مستأجر</div>') + "</a>";
    }).join("") + '</div><section class="card" style="margin-top:14px"><h2>إضافة شقة</h2><form data-form="unit-add" class="actions"><input name="number" placeholder="رقم الشقة" style="flex:1" required><button class="btn">إضافة</button></form></section>';
}

function unitView(id) {
  var u = unitsInfo().filter(function (x) { return String(x.id) === String(id); })[0];
  if (!u) return back("#/units", "الشقق") + '<div class="card empty">الشقة مو موجودة</div>';
  var o = back("#/units", "الشقق") + '<div class="top"><div><h1>شقة ' + esc(u.number) + '</h1><div class="sub">' + (u.occupied ? esc(u.tenant) : "فاضية") + "</div></div>" +
    (u.occupied ? '<a class="icon-btn" href="#/rent/' + encodeURIComponent(u.id) + '" title="تعديل">' + svg('<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', 20) + "</a>" : "") + "</div>";
  if (!u.occupied) return o + '<section class="card"><div class="empty">ما فيه عقد على هالشقة</div><a class="btn block" href="#/rent/' + encodeURIComponent(u.id) + '?new=1">+ إضافة مستأجر وعقد</a></section>' +
    '<button class="btn danger block" data-act="unit-del" data-id="' + esc(u.id) + '">حذف الشقة</button>';
  var ending = u.endDays != null && u.endDays <= 60;
  o += '<section class="card"><div class="kv"><div><span>الإيجار السنوي</span><b>' + M(u.rent) + ' ر.س</b></div><div><span>طريقة الدفع</span><b>' + (FREQ[u.freq] || esc(u.freq)) + '</b></div>' +
    '<div><span>بداية العقد</span><b>' + ardate(u.start) + '</b></div><div><span>نهاية العقد</span><b>' + ardate(u.end) + "</b>" + (ending ? ' <span class="tag ' + (u.endDays < 0 ? "late" : "soon") + '">' + (u.endDays < 0 ? "انتهى" : "باقي " + daysText(u.endDays).replace("بعد ", "")) + "</span>" : "") + "</div></div>" +
    (ending ? '<a class="btn block" style="margin-top:14px" href="#/renew/' + encodeURIComponent(u.id) + '">↻ تجديد العقد لنفس المستأجر</a>' : "") +
    (u.phone ? '<div class="actions" style="margin-top:14px"><a class="btn small ghost" href="tel:' + esc(u.phone) + '">📞 اتصال</a></div>' : "") + "</section>";
  o += '<section class="card timeline"><h2>جدول الدفعات</h2><ul class="list">' + installments(false, u.c.id).map(function (i) {
    return '<li class="item ' + i.state + '"><span class="dot"></span><div class="main"><div class="title">الدفعة ' + esc(i.n) + '</div><div class="meta">' + ardate(i.due) + "</div>" +
      (i.state !== "paid" ? '<div class="meta"><span class="tag ' + i.state + '">' + daysText(i.days) + "</span>" + (i.partial ? ' <span class="tag partial">باقي ' + M(i.remaining) + "</span>" : "") + "</div>" : "") + "</div>" +
      '<div class="end"><div class="amount">' + M(i.amount) + " <small>ر.س</small></div>" + (i.state === "paid" ? '<span class="tag paid">مدفوعة</span>' : '<a class="btn small ' + (i.state === "late" ? "danger" : "ghost") + '" href="#/pay/' + encodeURIComponent(i.id) + '">تسجيل دفعة</a>') + "</div></li>";
  }).join("") + "</ul></section>";
  var pays = S.payments.filter(function (p) { return String(p.contract_id) === String(u.c.id); }).sort(function (a, b) { return (pd(b.date) || "").localeCompare(pd(a.date) || ""); });
  if (pays.length) o += '<section class="card"><h2>المدفوعات المسجلة</h2><ul class="list">' + pays.map(function (p) { return '<li class="item"><a class="main" href="#/receipt/' + encodeURIComponent(p.id) + '"><div class="title">' + M(p.amount) + ' ر.س</div><div class="meta">' + ardate(p.date) + '</div></a><a class="btn small ghost" href="#/receipt/' + encodeURIComponent(p.id) + '">🧾 الإيصال</a></li>'; }).join("") + "</ul></section>";
  var hist = contractsOf(u.id);
  if (hist.length > 1) o += '<section class="card"><h2>سجل العقود</h2><ul class="list">' + hist.map(function (c, k) { var t = find(S.tenants, c.tenant_id) || {}; return '<li class="item"><div class="main"><div class="title">' + esc(t.name) + '</div><div class="meta">' + ardate(c.start) + " ← " + ardate(c.end) + '</div></div><div class="end"><div class="amount">' + M(c.annual_rent) + " <small>ر.س</small></div>" + (k === 0 ? '<span class="tag paid">الحالي</span>' : "") + "</div></li>"; }).join("") + "</ul></section>";
  o += '<div class="actions" style="flex-direction:column">' + (!ending ? '<a class="btn ghost block" href="#/renew/' + encodeURIComponent(u.id) + '">↻ تجديد العقد لنفس المستأجر</a>' : "") +
    '<a class="btn ghost block" href="#/rent/' + encodeURIComponent(u.id) + '?new=1">مستأجر جديد لهالشقة</a><button class="btn ghost block" data-act="vacate" data-id="' + esc(u.id) + '">إخلاء الشقة (المستأجر طلع)</button></div>';
  return o;
}

function rentView(id, isNew) {
  var u = unitsInfo().filter(function (x) { return String(x.id) === String(id); })[0]; if (!u) return unitView(id);
  var editing = u.occupied && !isNew, f = editing ? { name: u.tenant, phone: u.phone, rent: u.rent, freq: u.freq, start: pd(u.start) || "", end: pd(u.end) || "" } : { freq: 4, start: todayISO(), end: addDays(addMonths(todayISO(), 12), -1), first: todayISO() };
  return back("#/unit/" + encodeURIComponent(u.id), "شقة " + u.number) + '<div class="top"><h1>' + (editing ? "تعديل العقد" : "عقد جديد") + '</h1></div><form class="card" data-form="rental" data-id="' + esc(u.id) + '" data-edit="' + (editing ? 1 : 0) + '">' +
    '<div class="field"><label>اسم المستأجر</label><input name="name" value="' + esc(f.name || "") + '" required></div>' +
    '<div class="field"><label>الجوال (اختياري)</label><input name="phone" type="tel" inputmode="tel" value="' + esc(f.phone || "") + '" placeholder="05xxxxxxxx"></div>' +
    '<div class="field"><label>الإيجار السنوي (ريال)</label><input name="rent" inputmode="decimal" value="' + esc(f.rent || "") + '" required></div>' +
    (editing ? '<input type="hidden" name="freq" value="' + esc(f.freq) + '"><p class="hint" style="margin:-4px 2px 12px">عدد الدفعات وجدولها ما يتغير هنا. لو تبي جدول جديد استخدم «تجديد العقد».</p>' : '<div class="field"><label>عدد الدفعات بالسنة</label>' + seg("freq", f.freq) + "</div>") +
    '<div class="grid2"><div class="field"><label>بداية العقد</label><input type="date" name="start" value="' + esc(f.start) + '"></div><div class="field"><label>نهاية العقد</label><input type="date" name="end" value="' + esc(f.end) + '"></div></div>' +
    (editing ? "" : '<div class="field"><label>تاريخ أول دفعة</label><input type="date" name="first" value="' + esc(f.first) + '" required></div>') + '<button class="btn block">حفظ</button></form>';
}

function renewView(id) {
  var u = unitsInfo().filter(function (x) { return String(x.id) === String(id); })[0]; if (!u || !u.occupied) return unitView(id);
  var end = pd(u.end), start = end ? addDays(end, 1) : todayISO(), nend = addDays(addMonths(start, 12), -1);
  return back("#/unit/" + encodeURIComponent(u.id), "شقة " + u.number) + '<div class="top"><div><h1>تجديد العقد</h1><div class="sub">' + esc(u.tenant) + " · العقد الحالي ينتهي " + ardate(u.end) + "</div></div></div>" +
    '<form class="card" data-form="renew" data-id="' + esc(u.id) + '"><div class="field"><label>الإيجار السنوي الجديد (ريال)</label><input name="rent" inputmode="decimal" value="' + esc(u.rent || "") + '" required></div>' +
    '<div class="field"><label>عدد الدفعات بالسنة</label>' + seg("freq", u.freq || 4) + "</div>" +
    '<div class="grid2"><div class="field"><label>بداية العقد الجديد</label><input type="date" name="start" value="' + start + '"></div><div class="field"><label>نهايته</label><input type="date" name="end" value="' + nend + '"></div></div>' +
    '<div class="field"><label>تاريخ أول دفعة</label><input type="date" name="first" value="' + start + '" required></div><p class="hint">العقد القديم يبقى محفوظ في سجل الشقة، وأي دفعة متأخرة عليه تبقى ظاهرة.</p><button class="btn block">تجديد وإنشاء جدول الدفعات</button></form>';
}

function paymentsView(q) {
  var due = installments(true), late = due.filter(function (i) { return i.state === "late"; }), tab = q.tab === "paid" ? "paid" : "due", all = q.all === "1";
  var o = '<div class="top"><h1>الدفعات</h1></div><div class="tabs"><a href="#/payments?tab=due" class="' + (tab === "due" ? "on" : "") + '">المستحقة ' + (late.length ? '<span class="count">' + late.length + "</span>" : "") + '</a><a href="#/payments?tab=paid" class="' + (tab === "paid" ? "on" : "") + '">المستلمة</a></div>';
  if (tab === "paid") {
    var pays = S.payments.slice().sort(function (a, b) { return (pd(b.date) || "").localeCompare(pd(a.date) || "") || String(b.at || "").localeCompare(String(a.at || "")); }).slice(0, 80);
    return o + '<section class="card"><ul class="list">' + (pays.length ? pays.map(function (p) { var c = find(S.contracts, p.contract_id) || {}, t = find(S.tenants, c.tenant_id) || {}, u = find(S.units, c.unit_id) || {};
      return '<li class="item"><div class="badge-unit">' + esc(u.number) + '</div><a class="main" href="#/receipt/' + encodeURIComponent(p.id) + '"><div class="title">' + esc(t.name) + '</div><div class="meta">' + ardate(p.date) + ' · 🧾 الإيصال</div></a><div class="end amount">' + M(p.amount) + " <small>ر.س</small></div></li>"; }).join("") : '<div class="empty">ما فيه مدفوعات مسجلة</div>') + "</ul></section>";
  }
  var up = due.filter(function (i) { return i.state !== "late"; });
  if (!all) { var seen = {}; up = up.filter(function (i) { if (seen[i.contract_id]) return false; seen[i.contract_id] = 1; return true; }); }
  return o + '<div class="section-title">متأخرة</div><section class="card">' + (late.length ? '<ul class="list">' + late.map(function (i) { return instItem(i, true); }).join("") + "</ul>" : '<div class="empty">ما فيه متأخرات 👌</div>') + "</section>" +
    '<div class="section-title" style="display:flex;justify-content:space-between">الجاية <a style="color:var(--brand)" href="#/payments?tab=due' + (all ? "" : "&all=1") + '">' + (all ? "أقرب دفعة لكل شقة" : "عرض كل الجدول") + "</a></div>" +
    '<section class="card">' + (up.length ? '<ul class="list">' + up.map(function (i) { return instItem(i, true); }).join("") + "</ul>" : '<div class="empty">ما فيه دفعات جاية</div>') + "</section>";
}

function payView(id) {
  var s = find(S.schedule, id); if (!s) return back("#/payments", "رجوع") + '<div class="card empty">الدفعة مو موجودة</div>';
  var i = inst(s);
  return back("#/unit/" + encodeURIComponent(i.unit_id), "شقة " + i.unit) + '<div class="top"><div><h1>تسجيل دفعة</h1><div class="sub">شقة ' + esc(i.unit) + " · " + esc(i.tenant) + "</div></div></div>" +
    '<section class="card"><div class="kv" style="margin-bottom:16px"><div><span>الدفعة</span><b>رقم ' + esc(i.n) + '</b></div><div><span>تاريخ الاستحقاق</span><b>' + ardate(i.due) + '</b> <span class="tag ' + i.state + '">' + daysText(i.days) + "</span></div>" +
    '<div><span>قيمة الدفعة</span><b>' + M(i.amount) + " ر.س</b></div><div><span>" + (i.partial ? "الباقي" : "المطلوب") + "</span><b>" + M(i.remaining) + " ر.س</b></div></div>" +
    (i.partial ? '<div class="flash ok" style="font-weight:500">انسجل منها ' + M(i.paid) + " ريال قبل.</div>" : "") +
    (i.state === "paid" ? '<div class="flash ok">هالدفعة مسددة بالكامل.</div>' :
    '<form data-form="pay" data-id="' + esc(s.id) + '"><div class="field"><label>المبلغ المستلم (ريال)</label><input name="amount" inputmode="decimal" value="' + (Math.round(i.remaining * 100) / 100) + '" required><div class="hint">لو استلمت جزء بس، اكتب المبلغ اللي استلمته والباقي يبقى ظاهر عليه.</div></div>' +
    '<div class="field"><label>تاريخ الاستلام</label><input type="date" name="date" value="' + todayISO() + '"></div><button class="btn block">تأكيد الاستلام وإصدار الإيصال ✔︎</button></form>') + "</section>";
}

function receiptView(id) {
  var p = find(S.payments, id); if (!p) return back("#/payments?tab=paid", "رجوع") + '<div class="card empty">الإيصال مو موجود</div>';
  var c = find(S.contracts, p.contract_id) || {}, t = find(S.tenants, c.tenant_id) || {}, u = find(S.units, c.unit_id) || {}, s = p.schedule_id ? find(S.schedule, p.schedule_id) : null, i = s ? inst(s) : null;
  var no = ("00000" + (p.no || "")).slice(-5);
  return '<div class="no-print">' + back("#/unit/" + encodeURIComponent(u.id), "شقة " + u.number) + '</div><div class="top"><div><h1>إيصال رقم <span class="num">' + no + '</span></h1><div class="sub">' + esc(t.name) + " · شقة " + esc(u.number) + "</div></div></div>" +
    '<section class="receipt-card"><div class="r-head"><span>عمارة ' + esc(BUILDING) + '</span><span>إيصال استلام</span></div><div class="r-amount">' + M(p.amount) + ' <small>ريال</small></div><div class="r-date">' + ardate(p.date) + " · " + hijri(p.date) + "</div>" +
    '<div class="r-rows"><div><span>المستأجر</span><b>' + esc(t.name) + "</b></div><div><span>الشقة</span><b>" + esc(u.number) + "</b></div>" +
    (i ? "<div><span>الدفعة</span><b>رقم " + esc(i.n) + "</b></div><div><span>الاستحقاق</span><b>" + ardate(i.due) + "</b></div>" + (i.remaining > 0 ? '<div><span>الباقي</span><b class="late-text">' + M(i.remaining) + " ريال</b></div>" : '<div><span>الحالة</span><b class="ok-text">مسددة بالكامل</b></div>') : "") +
    (p.by ? "<div><span>استلمها</span><b>" + esc(p.by) + "</b></div>" : "") + "</div></section>" +
    '<section class="card no-print"><div class="send-grid"><button class="btn" data-act="print">' + svg('<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z"/>', 18) + " حفظ PDF أو طباعة</button>" +
    '<button class="btn ghost" data-act="share-receipt" data-id="' + esc(p.id) + '">مشاركة كنص</button>' +
    '<button class="btn danger" data-act="pay-del" data-id="' + esc(p.id) + '">حذف الدفعة (لو انسجلت غلط)</button></div><p class="hint">الإيصال لكم أنتم، وما ينرسل للمستأجر أي شي. في الطباعة اختر «حفظ كـ PDF».</p></section>';
}

function expensesView(q) {
  var t = todayISO(), y = t.slice(0, 4), period = ["all", "month", "year", "custom"].indexOf(q.period) >= 0 ? q.period : "all", start = null, end = null;
  if (period === "month") { start = t.slice(0, 7) + "-01"; end = addDays(addMonths(start, 1), -1); }
  else if (period === "year") { start = y + "-01-01"; end = y + "-12-31"; }
  else if (period === "custom") { start = pd(q.from); end = pd(q.to); if (start && end && start > end) { var x = start; start = end; end = x; } }
  var all = S.expenses.slice().sort(function (a, b) { return (pd(b.date) || "0000").localeCompare(pd(a.date) || "0000"); });
  var undated = all.filter(function (e) { return !pd(e.date); });
  var rows = period === "all" ? all : all.filter(function (e) { var d = pd(e.date); return d && (!start || d >= start) && (!end || d <= end); });
  var total = sum(rows, function (e) { return e.amount; }), cats = {};
  rows.forEach(function (e) { cats[e.category] = (cats[e.category] || 0) + (Number(e.amount) || 0); });
  var catList = Object.keys(cats).map(function (k) { return [k, cats[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
  var label = period === "all" ? "كل المصروفات من البداية" : period === "month" ? "مصروفات هالشهر" : period === "year" ? "مصروفات " + y : start && end ? "من " + ardate(start) + " إلى " + ardate(end) : start ? "من " + ardate(start) : end ? "لين " + ardate(end) : "اختر الفترة";
  var o = '<div class="top"><h1>المصروفات</h1><a class="icon-btn" href="#/expense/new" title="إضافة"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></a></div>' +
    '<div class="tabs"><a href="#/expenses?period=all" class="' + (period === "all" ? "on" : "") + '">الكل</a><a href="#/expenses?period=month" class="' + (period === "month" ? "on" : "") + '">هالشهر</a><a href="#/expenses?period=year" class="' + (period === "year" ? "on" : "") + '">' + y + '</a><a href="#/expenses?period=custom" class="' + (period === "custom" ? "on" : "") + '">فترة</a></div>';
  if (period === "custom") o += '<form class="card range-form" data-form="range"><div class="range-row"><label>من<input type="date" name="from" value="' + esc(start || "") + '"></label><label>إلى<input type="date" name="to" value="' + esc(end || "") + '"></label></div><button class="btn block">اعرض</button></form>';
  o += '<section class="card exp-total"><div class="label">' + label + '</div><div class="big">' + M(total) + ' <small>ر.س</small></div><div class="muted">' + rows.length + " مصروف</div></section>";
  if (catList.length) o += '<section class="card"><h2>حسب النوع</h2>' + catList.map(function (c) { return '<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;font-size:.9rem"><span>' + esc(c[0]) + "</span><b>" + M(c[1]) + '</b></div><div class="bar"><span style="width:' + (total ? c[1] / total * 100 : 0) + '%"></span></div></div>'; }).join("") + "</section>";
  if (period === "all" && undated.length) o += '<section class="card note-card"><h2>مصروفات بدون تاريخ (' + undated.length + ')</h2><p class="muted" style="margin:0">مجموعها <b>' + M(sum(undated, function (e) { return e.amount; })) + "</b> ر.س. محسوبة في «الكل»، بس ما تطلع إذا اخترت شهر أو سنة أو فترة لأن البرنامج ما يدري متى انصرفت. اضغط على أي واحد منها وحط تاريخه.</p></section>";
  o += '<section class="card"><h2>' + (period === "all" ? "كل المصروفات" : "المصروفات في هالفترة") + '</h2><ul class="list">' + (rows.length ? rows.map(function (e) { var u = e.unit_id ? find(S.units, e.unit_id) : null;
    return '<li class="item"><a class="main" href="#/expense/' + encodeURIComponent(e.id) + '"><div class="title">' + esc(e.category) + (u ? " · شقة " + esc(u.number) : "") + '</div><div class="meta">' + (pd(e.date) ? ardate(e.date) : '<span class="tag late">بدون تاريخ</span>') + (e.desc ? " · " + esc(e.desc) : "") + '</div></a><div class="end amount">' + M(e.amount) + " <small>ر.س</small></div></li>"; }).join("") : '<div class="empty">ما فيه مصروفات في هالفترة</div>') + "</ul></section>";
  return o;
}

function expenseView(id) {
  var e = id === "new" ? null : find(S.expenses, id), cur = e ? e.category : "", custom = cur && CATEGORIES.indexOf(cur) < 0;
  return back("#/expenses", "المصروفات") + '<div class="top"><h1>' + (e ? "تعديل مصروف" : "مصروف جديد") + '</h1></div><form class="card" data-form="expense" data-id="' + esc(e ? e.id : "") + '">' +
    '<div class="field"><label>النوع</label><div class="chips">' + CATEGORIES.map(function (c, k) { return '<input type="radio" name="category" id="c' + k + '" value="' + c + '"' + (cur === c || (c === "أخرى" && custom) ? " checked" : "") + '><label for="c' + k + '">' + c + "</label>"; }).join("") + "</div></div>" +
    '<div class="field"><label>نوع آخر (لو اخترت أخرى)</label><input name="other" value="' + esc(custom ? cur : "") + '"></div>' +
    '<div class="grid2"><div class="field"><label>المبلغ (ريال)</label><input name="amount" inputmode="decimal" value="' + esc(e ? e.amount : "") + '" required></div><div class="field"><label>التاريخ</label><input type="date" name="date" value="' + esc(e ? pd(e.date) || "" : todayISO()) + '"></div></div>' +
    '<div class="field"><label>ملاحظة (اختياري)</label><input name="desc" value="' + esc(e ? e.desc || "" : "") + '"></div><button class="btn block">حفظ</button></form>' +
    (e ? '<button class="btn danger block" data-act="exp-del" data-id="' + esc(e.id) + '">حذف المصروف</button>' : "");
}

function accountView() {
  var a = accountBalance();
  return back("#/", "الرئيسية") + '<div class="top"><div><h1>رصيدنا في الحساب</h1><div class="sub">الحساب المشترك للعمارة</div></div></div>' +
    '<section class="balance-widget static"><div class="bw-top"><span class="bw-label">الرصيد الحالي</span></div><div class="bw-amount">' + M(a.balance) + ' <small>ر.س</small></div><div class="bw-sub">' +
    (a.hasBase ? "آخر رصيد حددتوه " + M(a.base) + " بتاريخ " + ardate(a.baseAt.slice(0, 10)) + (a.rentIn || a.spent || a.manual ? "، وبعده دخل " + M(a.rentIn) + " إيجارات وطلع " + M(a.spent) + " مصروفات" + (a.manual ? "، و" + (a.manual > 0 ? "إيداعات " : "سحوبات ") + M(Math.abs(a.manual)) : "") : "") + "."
      : "للحين محسوب من كل الإيجارات ناقص كل المصروفات المسجلة. حدّد الرصيد الفعلي تحت عشان يصير دقيق.") + "</div></section>" +
    '<section class="card"><h2>تحديد الرصيد من البنك</h2><p class="hint" style="margin:-6px 0 12px">اكتب الرصيد اللي في الحساب الحين. بعدها كل إيجار تسجله ينضاف، وكل مصروف ينخصم تلقائياً.</p><form data-form="acc-set" class="actions"><input name="amount" inputmode="decimal" placeholder="الرصيد الحالي" style="flex:1" required><button class="btn">حفظ</button></form></section>' +
    '<section class="card"><h2>إيداع أو سحب يدوي</h2><p class="hint" style="margin:-6px 0 12px">مثلاً: سحبتوا أرباح، أو حطيتوا مبلغ من برا.</p><form data-form="acc-move"><div class="seg" style="grid-template-columns:1fr 1fr;margin-bottom:10px"><input type="radio" name="kind" id="m-out" value="out" checked><label for="m-out">سحب −</label><input type="radio" name="kind" id="m-in" value="in"><label for="m-in">إيداع +</label></div>' +
    '<div class="grid2"><div class="field"><input name="amount" inputmode="decimal" placeholder="المبلغ" required></div><div class="field"><input name="note" placeholder="ملاحظة (اختياري)"></div></div><button class="btn ghost block">تسجيل</button></form></section>' +
    '<section class="card"><h2>آخر الحركات</h2><ul class="list">' + (a.moves.length ? a.moves.map(function (m) { return '<li class="item"><div class="main"><div class="title">' + esc(m.label) + '</div><div class="meta">' + ardate(m.at.slice(0, 10)) + '</div></div><div class="end amount ' + (m.amount >= 0 ? "pos" : "neg") + '"><span class="num">' + (m.amount >= 0 ? "+" : "−") + money(Math.abs(m.amount)) + "</span></div></li>"; }).join("") : '<div class="empty">ما فيه حركات بعد آخر تحديث للرصيد</div>') + "</ul></section>";
}


/* ---------------- تفاصيل المحصّل ---------------- */
function collectedView() {
  var s = summary(), groups = {}, order = [];
  s.yearInst.forEach(function (i) { var k = String(i.contract_id); if (!groups[k]) { groups[k] = { unit: i.unit, unit_id: i.unit_id, tenant: i.tenant, list: [] }; order.push(k); } groups[k].list.push(i); });
  order.sort(function (a, b) { return byNum(groups[a].unit, groups[b].unit); });
  var o = back("#/", "الرئيسية") + '<div class="top"><div><h1>المحصّل في ' + s.year + '</h1><div class="sub">كل الدفعات اللي موعدها في ' + s.year + "، وكم انحصل منها</div></div></div>" +
    '<section class="card"><div class="kv"><div><span>المستحق في ' + s.year + "</span><b>" + M(s.yearDue) + ' ر.س</b></div><div><span>انحصل</span><b style="color:var(--ok)">' + M(s.collectedYear) + ' ر.س</b></div>' +
    '<div><span>الباقي</span><b style="color:var(--late)">' + M(s.yearLeft) + " ر.س</b></div></div>" +
    '<p class="hint" style="margin:12px 0 0">الحساب: نجمع كل دفعة موعدها في ' + s.year + " (إيجار السنة ÷ عدد الدفعات)، والمحصّل هو اللي انسجل عليها. الدفعات المتأخرة من سنوات قبل ما تدخل هنا.</p></section>";
  if (!order.length) return o + '<section class="card"><div class="empty">ما فيه دفعات موعدها في ' + s.year + "</div></section>";
  o += '<section class="card"><h2>حسب الشقة</h2><ul class="list">' + order.map(function (k) {
    var g = groups[k], due = sum(g.list, function (i) { return i.amount; }), paid = sum(g.list, function (i) { return i.paid; }), left = sum(g.list, function (i) { return i.remaining; });
    var tags = g.list.map(function (i) { return '<span class="tag ' + i.state + '">' + ardate(i.due).replace(" " + s.year, "") + (i.state === "paid" ? " ✓" : i.partial ? " (جزء)" : "") + "</span>"; }).join(" ");
    return '<li class="item' + (left > 0 && g.list.some(function (i) { return i.state === "late"; }) ? " late" : "") + '"><a class="badge-unit" href="#/unit/' + encodeURIComponent(g.unit_id) + '">' + esc(g.unit) + '</a><div class="main"><div class="title">' + esc(g.tenant) + '</div><div class="meta">' + g.list.length + " دفعات · مستحق " + M(due) + '</div><div class="meta">' + tags + "</div></div>" +
      '<div class="end"><div class="amount" style="color:var(--ok)">' + M(paid) + "</div>" + (left > 0 ? '<div class="meta">باقي ' + M(left) + "</div>" : '<span class="tag paid">مكتملة</span>') + "</div></li>";
  }).join("") + "</ul></section>";
  return o;
}

/* ---------------- التنبيهات ---------------- */
var BELL = '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>';
var ALERT_DAYS = 14, PUSH = { checked: false, endpoint: null, busy: false };
function endingSoon(units) { return units.filter(function (u) { return u.occupied && u.endDays != null && u.endDays <= 60; }).sort(function (a, b) { return a.endDays - b.endDays; }); }
function alertCount(s) { return s.late.length + s.soon.filter(function (i) { return i.days <= ALERT_DAYS; }).length + endingSoon(s.units).filter(function (u) { return u.endDays <= 30; }).length; }
function isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); }
function standalone() { return (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true; }
function pushSupported() { return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window; }
function b64u(str) { var p = "=".repeat((4 - str.length % 4) % 4), b = atob((str + p).replace(/-/g, "+").replace(/_/g, "/")), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
function swReg() { return navigator.serviceWorker.register("sw.js", { scope: "./" }).then(function () { return navigator.serviceWorker.ready; }); }
function checkPush() {
  if (!pushSupported()) { PUSH.checked = true; return; }
  swReg().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
    PUSH.checked = true; PUSH.endpoint = sub ? sub.endpoint : null;
    /* لو الاشتراك موجود بالجهاز بس انمسح من البيانات، نرجّعه */
    if (sub && ready && ROLE !== "bot" && !S.push.some(function (x) { return x.endpoint === sub.endpoint; })) addSub(sub);
    if (route().name === "alerts") render();
  }, function () { PUSH.checked = true; });
}
function addSub(sub) {
  var j = sub.toJSON();
  S.push = S.push.filter(function (x) { return x.endpoint !== j.endpoint; });
  S.push.push({ id: nid(), user: USER, endpoint: j.endpoint, keys: j.keys, ua: isIOS() ? "iPhone" : (navigator.userAgent.match(/Android|Mac|Windows/) || ["جهاز"])[0], at: nowStamp() });
  save();
}
function enablePush() {
  if (!CFG.vapid) { toast("ناقص إعداد الإشعارات"); return; }
  PUSH.busy = true; render();
  Notification.requestPermission().then(function (perm) {
    if (perm !== "granted") throw new Error("denied");
    return swReg().then(function (reg) {
      return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(CFG.vapid) }).then(function (sub) {
        addSub(sub); PUSH.endpoint = sub.endpoint;
        return reg.showNotification("تم تفعيل التنبيهات ✓", { body: "بيوصلك إشعار الصبح لما تقرب الإيجارات أو يتأخر أحد", icon: "icon.png", lang: "ar", dir: "rtl", tag: "adama-test" });
      });
    });
  }).then(function () { PUSH.busy = false; setFlash("تم تفعيل الإشعارات على هالجهاز"); render(); },
    function (e) { PUSH.busy = false; render(); toast(e && e.message === "denied" ? "رفضت الإذن. فعّله من إعدادات الجوال ← الإشعارات" : "ما قدرت أفعّل الإشعارات"); });
}
function disablePush() {
  swReg().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
    var ep = sub ? sub.endpoint : PUSH.endpoint;
    S.push = S.push.filter(function (x) { return x.endpoint !== ep; }); save(); PUSH.endpoint = null;
    return sub ? sub.unsubscribe() : true;
  }).then(function () { setFlash("انقفلت الإشعارات على هالجهاز"); render(); }, function () { toast("ما قدرت أقفلها"); });
}
function testPush() {
  swReg().then(function (reg) { return reg.showNotification("عمارة " + BUILDING, { body: "هذا إشعار تجربة. التنبيهات الحقيقية توصل كل يوم الساعة ٩ الصبح.", icon: "icon.png", lang: "ar", dir: "rtl", tag: "adama-test" }); });
}
function pushCard() {
  var o = '<section class="card"><h2>إشعارات الجوال</h2>';
  if (!pushSupported()) {
    o += isIOS() && !standalone() ? '<p class="hint" style="margin:0">عشان توصلك الإشعارات على الآيفون: افتح الرابط من <b>سفاري</b> ← زر المشاركة ← <b>إضافة إلى الشاشة الرئيسية</b>، بعدها افتح التطبيق من الأيقونة وارجع لهالصفحة.</p>'
      : '<p class="hint" style="margin:0">هالمتصفح ما يدعم الإشعارات. على الآيفون لازم تكون نسخة iOS ‏16.4 أو أحدث، والتطبيق مضاف للشاشة الرئيسية.</p>';
  } else if (!CFG.vapid) {
    o += '<p class="hint" style="margin:0">الإشعارات ناقصها إعداد.</p>';
  } else if (Notification.permission === "denied") {
    o += '<p class="hint" style="margin:0">الإشعارات مقفلة لهالتطبيق. افتح <b>الإعدادات</b> في الجوال ← <b>الإشعارات</b> ← <b>العدامة</b> وفعّلها، وارجع هنا.</p>';
  } else if (!PUSH.checked) {
    o += '<p class="hint" style="margin:0">جاري التحقق…</p>';
  } else if (PUSH.endpoint) {
    o += '<p class="hint" style="margin:-4px 0 12px">مفعّلة على هالجهاز ✓ كل يوم الساعة ٩ الصبح يوصلك إشعار إذا فيه إيجار قرّب (قبل أسبوعين، وأسبوع، و٣ أيام، ويوم) أو أحد تأخر أو عقد قرّب ينتهي.</p>' +
      '<div class="send-grid"><button class="btn ghost" data-act="push-test">إشعار تجربة</button><button class="btn ghost" data-act="push-off">إيقاف</button></div>';
  } else {
    o += '<p class="hint" style="margin:-4px 0 12px">فعّلها ويوصلك إشعار على الجوال كل ما قرّب موعد إيجار أو تأخر أحد. كل واحد يفعّلها من جواله.</p>' +
      '<button class="btn block" data-act="push-on"' + (PUSH.busy ? " disabled" : "") + ">" + svg(BELL, 18) + (PUSH.busy ? " جاري التفعيل…" : " فعّل الإشعارات") + "</button>";
  }
  if (S.push.length) o += '<p class="hint" style="margin:12px 0 0">مفعّلة على ' + S.push.length + " " + (S.push.length === 1 ? "جهاز" : "أجهزة") + ": " + esc(S.push.map(function (x) { return x.user + " (" + x.ua + ")"; }).join("، ")) + "</p>";
  return o + "</section>";
}
function alertsView() {
  var s = summary(), upcoming = s.soon.filter(function (i) { return i.days <= ALERT_DAYS; }), ending = endingSoon(s.units);
  var o = back("#/", "الرئيسية") + '<div class="top"><div><h1>التنبيهات</h1><div class="sub">المتأخرين واللي يستحق خلال أسبوعين</div></div></div>' + pushCard();
  o += '<section class="card"><h2>متأخرين (' + s.late.length + ")</h2>" + (s.late.length ? '<ul class="list">' + s.late.map(function (i) { return instItem(i, true); }).join("") + "</ul>" : '<div class="empty">ما فيه أحد متأخر 👌</div>') + "</section>";
  o += '<section class="card"><h2>إيجارات قربت (' + upcoming.length + ")</h2>" + (upcoming.length ? '<ul class="list">' + upcoming.map(function (i) { return instItem(i, true); }).join("") + "</ul>" : '<div class="empty">ما فيه إيجارات خلال أسبوعين</div>') + "</section>";
  if (ending.length) o += '<section class="card"><h2>عقود قربت تنتهي</h2><ul class="list">' + ending.map(function (u) { var st = u.endDays < 0 ? "late" : "soon";
    return '<li class="item ' + st + '"><div class="badge-unit">' + esc(u.number) + '</div><div class="main"><div class="title">' + esc(u.tenant) + '</div><div class="meta">ينتهي ' + ardate(u.end) + '</div></div><div class="end"><span class="tag ' + st + '">' + (u.endDays < 0 ? "انتهى" : "باقي " + daysText(u.endDays).replace("بعد ", "")) + "</span></div></li>"; }).join("") + "</ul></section>";
  return o;
}

function moreView() {
  var s = monthlySeries();
  return '<div class="top"><h1>التقارير</h1></div><section class="card"><h2>آخر 12 شهر</h2><div class="chart-legend"><span><i class="c-in"></i>المحصّل <b>' + M(s.totalCol) + '</b></span><span><i class="c-out"></i>المصروفات <b>' + M(s.totalSpent) + "</b></span></div>" +
    '<div class="chart" role="img" aria-label="المحصل والمصروفات شهرياً">' + s.months.map(function (m) { return '<div class="col" title="' + AR_MONTHS[m.m - 1] + " " + m.y + '"><div class="bars"><span class="b-in" style="height:' + (m.col / s.max * 100).toFixed(1) + '%"></span><span class="b-out" style="height:' + (m.spent / s.max * 100).toFixed(1) + '%"></span></div><div class="lbl">' + EN_MONTHS[m.m - 1] + "</div></div>"; }).join("") + "</div>" +
    '<ul class="list chart-table">' + (s.months.slice().reverse().filter(function (m) { return m.col || m.spent; }).map(function (m) { return '<li class="item"><div class="main"><div class="title">' + AR_MONTHS[m.m - 1] + " " + m.y + '</div></div><div class="end"><div class="amount" style="color:var(--ok)">' + M(m.col) + "</div>" + (m.spent ? '<div class="meta">مصروفات ' + M(m.spent) + "</div>" : "") + "</div></li>"; }).join("") || '<div class="empty">ما فيه حركة مالية بآخر سنة</div>') + "</ul></section>" +
    '<section class="card"><h2>نسخة احتياطية</h2><p class="hint" style="margin:-6px 0 12px">البيانات محفوظة أونلاين، بس حلو تنزّل نسخة عندك كل فترة.</p><div class="send-grid"><button class="btn ghost" data-act="backup">تنزيل نسخة احتياطية</button>' +
    '<label class="btn ghost" style="margin:0">استيراد بيانات من ملف<input type="file" accept=".json,application/json" data-act="import" hidden></label></div><p class="hint">الاستيراد يستبدل كل البيانات الحالية بالملف. استخدمه لنقل بياناتك من البرنامج القديم أو لاسترجاع نسخة.</p></section>' +
    '<button class="btn ghost block" data-act="logout">تسجيل خروج (' + esc(USER) + ")</button>";
}

/* ---------------- الرسم ---------------- */
function render() {
  var root = document.getElementById("root"), r = route(), body, active = r.name;
  if (!PIN) { root.innerHTML = '<main class="wrap">' + loginView() + '</main><div id="toast" class="toast"></div>'; return; }
  if (!ready) { root.innerHTML = '<main class="wrap"><div class="card empty" style="margin-top:40vh">' + (net === "offline" ? "ما قدرت أتصل بالإنترنت. بحاول مرة ثانية بعد شوي…" : "جاري التحميل…") + '</div></main>'; return; }
  switch (r.name) {
    case "units": body = unitsView(); break;
    case "unit": body = unitView(r.id); active = "units"; break;
    case "rent": body = rentView(r.id, r.q.new === "1"); active = "units"; break;
    case "renew": body = renewView(r.id); active = "units"; break;
    case "payments": body = paymentsView(r.q); break;
    case "pay": body = payView(r.id); active = "payments"; break;
    case "receipt": body = receiptView(r.id); active = "payments"; break;
    case "expenses": body = expensesView(r.q); break;
    case "expense": body = expenseView(r.id); active = "expenses"; break;
    case "account": body = accountView(); active = "home"; break;
    case "more": body = moreView(); break;
    case "collected": body = collectedView(); active = "home"; break;
    case "alerts": body = alertsView(); active = "home"; break;
    default: body = homeView(); active = "home";
  }
  var fl = flash ? '<div class="flash ' + flash.kind + '">' + esc(flash.msg) + "</div>" : ""; flash = null;
  var bar = net === "offline" ? '<div class="flash error">ما فيه اتصال بالإنترنت. تشوف آخر نسخة محفوظة، وتعديلاتك بتنحفظ أول ما يرجع الاتصال.</div>' : "";
  root.innerHTML = '<main class="wrap">' + bar + fl + body + (r.name === "home" ? "" : '<div id="save" class="save"></div>') + "</main>" + nav(active) + '<div id="toast" class="toast"></div>';
  status();
}

/* ---------------- الأحداث ---------------- */
function formData(f) { var o = {}; Array.prototype.forEach.call(f.elements, function (el) { if (!el.name) return; if ((el.type === "radio" || el.type === "checkbox") && !el.checked) return; o[el.name] = el.value.trim(); }); return o; }
function canWrite() { if (ROLE === "bot") { toast("هالحساب للقراءة بس"); return false; } return true; }

document.addEventListener("submit", function (ev) {
  var f = ev.target, kind = f.getAttribute("data-form"); if (!kind) return; ev.preventDefault();
  var d = formData(f), id = f.getAttribute("data-id");
  if (kind === "login") { var b = f.querySelector("button"); b.disabled = true; b.textContent = "جاري الدخول…"; login(d.pin); return; }
  if (kind === "range") { go("#/expenses?period=custom&from=" + (d.from || "") + "&to=" + (d.to || "")); return; }
  if (!canWrite()) return;
  if (kind === "unit-add") {
    if (!d.number) return; if (S.units.some(function (u) { return String(u.number) === d.number; })) { toast("فيه شقة بنفس الرقم"); return; }
    S.units.push({ id: nid(), number: d.number }); save(); setFlash("انضافت شقة " + d.number); render(); return;
  }
  if (kind === "rental") {
    var rent = num(d.rent); if (!d.name || rent == null) { toast("اكتب اسم المستأجر والإيجار"); return; }
    var edit = f.getAttribute("data-edit") === "1", c = edit ? latestContract(id) : null;
    if (edit && c) { var t = find(S.tenants, c.tenant_id); if (t) { t.name = d.name; t.phone = d.phone || null; } c.annual_rent = rent; c.start = d.start || null; c.end = d.end || null; }
    else {
      if (!pd(d.first)) { toast("اختر تاريخ أول دفعة"); return; }
      var tid = nid(), cid = nid(), fq = parseInt(d.freq, 10) || 4;
      S.tenants.push({ id: tid, name: d.name, phone: d.phone || null });
      S.contracts.push({ id: cid, n: nextN(S.contracts), unit_id: (find(S.units, id) || {}).id, tenant_id: tid, annual_rent: rent, start: d.start || null, end: d.end || null, freq: fq });
      makeSchedule(cid, d.first, fq);
    }
    save(); setFlash("تم حفظ العقد"); go("#/unit/" + encodeURIComponent(id)); return;
  }
  if (kind === "renew") {
    var u = find(S.units, id), old = latestContract(id), r2 = num(d.rent); if (!u || !old || r2 == null || !pd(d.first)) { toast("كمّل البيانات"); return; }
    var nc = nid(), fq2 = parseInt(d.freq, 10) || 4;
    S.contracts.push({ id: nc, n: nextN(S.contracts), unit_id: u.id, tenant_id: old.tenant_id, annual_rent: r2, start: d.start || null, end: d.end || null, freq: fq2 });
    makeSchedule(nc, d.first, fq2); save(); setFlash("تم تجديد العقد وإنشاء جدول الدفعات"); go("#/unit/" + encodeURIComponent(id)); return;
  }
  if (kind === "pay") {
    var s = find(S.schedule, id), i = s ? inst(s) : null, amt = num(d.amount);
    if (!i || amt == null || amt <= 0) { toast("اكتب المبلغ"); return; }
    if (amt > i.remaining + 0.01) { toast("المبلغ أكثر من الباقي (" + money(i.remaining) + ")"); return; }
    var pid = nid();
    S.payments.push({ id: pid, no: nextNo(), contract_id: s.contract_id, schedule_id: s.id, amount: amt, date: pd(d.date) || todayISO(), by: USER, at: nowStamp() });
    if (i.paidAmt + amt >= i.amount - 0.01) s.status = "Paid";
    save(); go("#/receipt/" + encodeURIComponent(pid)); return;
  }
  if (kind === "expense") {
    var cat = d.category === "أخرى" && d.other ? d.other : d.category, a2 = num(d.amount);
    if (!cat || a2 == null) { toast("اختر النوع واكتب المبلغ"); return; }
    var e = id ? find(S.expenses, id) : null;
    if (e) { e.category = cat; e.amount = a2; e.date = d.date || null; e.desc = d.desc || null; }
    else S.expenses.push({ id: nid(), category: cat, amount: a2, date: d.date || todayISO(), desc: d.desc || null, by: USER, at: nowStamp() });
    save(); setFlash("تم حفظ المصروف"); go("#/expenses"); return;
  }
  if (kind === "acc-set" || kind === "acc-move") {
    var a3 = num(d.amount); if (a3 == null) { toast("اكتب المبلغ"); return; }
    S.account.push({ id: nid(), kind: kind === "acc-set" ? "set" : d.kind, amount: Math.abs(a3) * (kind === "acc-set" && a3 < 0 ? -1 : 1), note: d.note || null, by: USER, at: nowStamp() });
    save(); setFlash(kind === "acc-set" ? "تم تحديث الرصيد" : "تم التسجيل"); render(); return;
  }
});
function nextNo() { var m = 0; S.payments.forEach(function (p) { m = Math.max(m, Number(p.no) || 0); }); return m + 1; }

document.addEventListener("click", function (ev) {
  var el = ev.target.closest("[data-act]"); if (!el || el.tagName === "INPUT") return;
  var act = el.getAttribute("data-act"), id = el.getAttribute("data-id");
  if (act === "logout") { if (confirm("تسجّل خروج؟")) logout(); return; }
  if (act === "print") { window.print(); return; }
  if (act === "backup") { downloadBackup(); return; }
  if (act === "share-receipt") {
    var p = find(S.payments, id), c = find(S.contracts, p.contract_id) || {}, t = find(S.tenants, c.tenant_id) || {}, u = find(S.units, c.unit_id) || {};
    var txt = "إيصال استلام – عمارة " + BUILDING + "\nالمستأجر: " + t.name + "\nشقة " + u.number + "\nالمبلغ: " + money(p.amount) + " ريال\nالتاريخ: " + ardate(p.date) + (p.by ? "\nاستلمها: " + p.by : "");
    if (navigator.share) navigator.share({ text: txt }).catch(function () {}); else { try { navigator.clipboard.writeText(txt); toast("انسخ النص"); } catch (e) {} }
    return;
  }
  if (act === "push-test") { testPush(); return; }
  if (!canWrite()) return;
  if (act === "push-on") { enablePush(); return; }
  if (act === "push-off") { if (confirm("توقف الإشعارات على هالجهاز؟")) disablePush(); return; }
  if (act === "exp-del") { if (!confirm("تحذف هالمصروف؟")) return; S.expenses = S.expenses.filter(function (e) { return String(e.id) !== String(id); }); save(); setFlash("انحذف المصروف"); go("#/expenses"); return; }
  if (act === "pay-del") {
    if (!confirm("تحذف هالدفعة؟ القسط يرجع مستحق.")) return;
    var pp = find(S.payments, id); S.payments = S.payments.filter(function (x) { return String(x.id) !== String(id); });
    var ss = pp && pp.schedule_id ? find(S.schedule, pp.schedule_id) : null; if (ss) { var ii = inst(ss); if (ii.paidAmt < ii.amount - 0.01) ss.status = "Due"; }
    var cc = pp ? find(S.contracts, pp.contract_id) : null; save(); setFlash("انحذفت الدفعة"); go(cc ? "#/unit/" + encodeURIComponent(cc.unit_id) : "#/payments"); return;
  }
  if (act === "vacate") {
    if (!confirm("المستأجر طلع؟ الشقة بتصير فاضية، والعقد يبقى في السجل.")) return;
    var lc = latestContract(id); if (lc) lc.vacated = todayISO();
    save(); setFlash("صارت الشقة فاضية"); render(); return;
  }
  if (act === "unit-del") { if (!confirm("تحذف الشقة؟")) return; S.units = S.units.filter(function (u) { return String(u.id) !== String(id); }); save(); go("#/units"); return; }
});
document.addEventListener("change", function (ev) {
  var el = ev.target; if (el.getAttribute("data-act") !== "import" || !el.files || !el.files[0]) return;
  if (!canWrite()) return;
  var rd = new FileReader(); rd.onload = function () {
    try { var obj = JSON.parse(rd.result); if (!obj || !Array.isArray(obj.units) || !Array.isArray(obj.contracts)) throw 0;
      if (!confirm("بتستبدل كل البيانات الحالية بالملف (" + obj.units.length + " شقق، " + (obj.payments || []).length + " دفعات، " + (obj.expenses || []).length + " مصروفات). أكمل؟")) return;
      S = normalize(obj); save(); setFlash("تم استيراد البيانات"); go("#/"); } catch (e) { toast("الملف مو نسخة صحيحة"); }
  }; rd.readAsText(el.files[0]); el.value = "";
});
function downloadBackup() {
  var blob = new Blob([JSON.stringify(S, null, 1)], { type: "application/json" }), u = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = u; a.download = "adama-backup-" + todayISO() + ".json"; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(u); a.remove(); }, 500);
}
window.addEventListener("hashchange", function () { render(); window.scrollTo(0, 0); });
document.addEventListener("visibilitychange", function () { if (!document.hidden && PIN && !dirty) load(false); });
setInterval(function () { if (PIN && !document.hidden && !dirty && !inflight && !busy()) load(false); }, 30000);

/* ---------------- البداية ---------------- */
try { PIN = localStorage.getItem(PIN_KEY); var c0 = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); if (PIN && c0 && c0.data) { S = normalize(c0.data); BASE = clone(S); VER = c0.version; USER = c0.user || ""; ready = true; } } catch (e) {}
render();
if (PIN) load(true).then(checkPush); else checkPush();
window.__adama = { get S() { return S; } };
})();
