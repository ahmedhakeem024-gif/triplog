import { firebaseConfig } from './config.js?v=25';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, updatePassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { DEFAULT_PRICES } from './prices.js?v=25';
import { DICT, CENTER_EN } from './i18n.js?v=25';

const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.round(+n || 0).toLocaleString('en-US');
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = () => ymd(new Date());
const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d } catch { return d } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch { return false } } };

/* ---------- language ---------- */
let LANG = ls.get('ohf_lang', 'ar') === 'en' ? 'en' : 'ar';
const tr = (k, ...a) => { const s = DICT[LANG][k] ?? DICT.ar[k] ?? k; return typeof s === 'string' ? s.replace(/\{(\d)\}/g, (_, i) => a[+i] ?? '') : s };
const money = n => tr('money', fmt(n));
const tyName = i => tr('ty' + (+i || 0));
const cName = c => LANG === 'en' ? (CENTER_EN[c] || c) : c;
function setMsg(id, cls, text) { const m = $(id); m.className = 'msg ' + cls; m.textContent = text }
function labelCells(tbl) { const h = [...tbl.tHead.rows[0].cells].map(c => c.textContent); [...tbl.tBodies[0].rows].forEach(r => [...r.cells].forEach((c, i) => { if (h[i]) c.dataset.l = h[i] })) }
function applyLang() {
  document.documentElement.lang = LANG; document.documentElement.dir = LANG === 'ar' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-tx]').forEach(e => e.textContent = tr(e.dataset.tx));
  document.querySelectorAll('[data-ph]').forEach(e => e.placeholder = tr(e.dataset.ph));
  $('langBtn').textContent = tr('langBtn'); document.title = tr('title');
  ['lMsg', 'msg', 'myMsg', 'uMsg', 'aMsg', 'priceMsg', 'setMsg', 'pwMsg', 'cmpMsg', 'bkUpMsg', 'bkMsg', 'bkEditMsg'].forEach(i => { $(i).textContent = ''; $(i).className = 'msg' });
  if (ME) $('who').textContent = whoLine();
  fillCenters(); drawPrices(); calc(); drawMine(); drawUsers(); drawAdmin(); drawWeek(); fillPick();
  if (!$('receipt').hidden && lastReceipt) showReceipt(lastReceipt);
}
$('langBtn').addEventListener('click', () => { LANG = LANG === 'ar' ? 'en' : 'ar'; ls.set('ohf_lang', LANG); applyLang() });

/* ---------- firebase ---------- */
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

let myBk = [], wkBk = [], wkTrips = [], pickedBk = null;
let P = DEFAULT_PRICES, ME = null, ROLE = null, mine = [], pool = [], users = [], picked = [], unsub = [], lastReceipt = null;
let S = ls.get('ohf_settings', { prog: '', code: '' });

/* ---------- auth ---------- */
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('lEmail').value.trim().toLowerCase(), pw = $('lPass').value;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setMsg('lMsg', 'err', tr('emailBad'));
  if (!pw) return setMsg('lMsg', 'err', tr('pwMissing'));
  $('lSend').disabled = true; setMsg('lMsg', '', '');
  try { await signInWithEmailAndPassword(auth, email, pw); $('lPass').value = '' }
  catch (err) {
    const c = err.code || '';
    setMsg('lMsg', 'err', /invalid-credential|wrong-password|user-not-found|invalid-email|user-disabled/.test(c) ? tr('loginBad') : /too-many-requests/.test(c) ? tr('loginMany') : /network/.test(c) ? tr('loginNet') : tr('loginFail', c || err.message))
  } finally { $('lSend').disabled = false }
});
$('logout').addEventListener('click', () => signOut(auth));

onAuthStateChanged(auth, async user => {
  unsub.forEach(f => f()); unsub = [];
  if (!user) { ME = null; ROLE = null; showLogin(true); return }
  const email = (user.email || '').toLowerCase();
  try {
    const a = await getDoc(doc(db, 'allowed', email));
    if (!a.exists()) { await signOut(auth); showLogin(true); setMsg('lMsg', 'err', tr('notAllowed', email)); return }
    ME = { email, name: a.data().name || email }; ROLE = ['admin', 'viewer', 'company'].includes(a.data().role) ? a.data().role : 'employee';
  } catch (e) { showLogin(true); setMsg('lMsg', 'err', tr('verifyFail')); return }
  showLogin(false); start();
});
function showLogin(on) { $('t-login').hidden = !on; $('nav').hidden = on; if (on) document.querySelectorAll('main section:not(#t-login)').forEach(s => s.hidden = true); else show(ROLE === 'company' ? 'book' : ROLE === 'viewer' ? 'admin' : 'new') }

function start() {
  const canView = ROLE === 'admin' || ROLE === 'viewer';
  $('adminTab').hidden = !canView; $('usersPanel').hidden = ROLE !== 'admin'; $('pricesPanel').hidden = ROLE !== 'admin'; $('payeePanel').hidden = ROLE !== 'admin'; $('payReq').hidden = ROLE !== 'admin' && ROLE !== 'viewer';
  const co = ROLE === 'company', noTrips = co || ROLE === 'viewer'; $('newTab').hidden = noTrips; $('mineTab').hidden = noTrips; $('bookTab').hidden = !(canView || co);
  $('bkUpPanel').hidden = ROLE !== 'admin'; $('bkAdd').hidden = ROLE !== 'admin';
  $('emp').value = ME.name; $('prog').value = $('prog').value || S.prog || ''; $('pcode').value = $('pcode').value || S.code || '';
  $('who').textContent = whoLine();
  unsub.push(onSnapshot(doc(db, 'config', 'prices'), s => { if (s.exists()) { const Q = fromDoc(s.data()); if (Q.dest.length) P = Q } fillCenters(); drawPrices(); calc(); drawAdmin() }, () => { }));
  unsub.push(onSnapshot(query(collection(db, 'trips'), where('email', '==', ME.email)), { includeMetadataChanges: true }, s => { mine = s.docs.map(d => ({ id: d.id, ...d.data(), _pend: !!(d.metadata && d.metadata.hasPendingWrites) })); drawMine(); fillPick() }, () => { }));
  unsub.push(onSnapshot(doc(db, 'config', 'payee'), s => { PAYEE = s.exists() ? s.data() : {}; fillPayee() }, () => { }));
  if (ROLE === 'admin') unsub.push(onSnapshot(collection(db, 'allowed'), s => { users = s.docs.map(d => ({ id: d.id, ...d.data() })); drawUsers() }, () => { }));
  if (canView) subMonth();
  if (canView || co) subWeek();
  if (!co) unsub.push(onSnapshot(query(collection(db, 'bookings'), where('email', '==', ME.email)), s => { myBk = s.docs.map(d => ({ id: d.id, ...d.data() })); fillPick() }, () => { }));
}
let monthUnsub = null, PAYEE = {};
function subMonth() { if (monthUnsub) monthUnsub(); monthUnsub = onSnapshot(query(collection(db, 'trips'), where('month', '==', $('aMonth').value)), s => { pool = s.docs.map(d => ({ id: d.id, ...d.data() })); fillProgs(); drawAdmin() }, () => setMsg('aMsg', 'err', tr('readFail'))); unsub.push(() => monthUnsub && monthUnsub()) }

const whoLine = () => ME.name + ' – ' + ME.email + (ROLE === 'admin' ? tr('roleTag') : ROLE === 'viewer' ? tr('viewTag') : ROLE === 'company' ? tr('coTag') : '');
/* ---------- tabs & settings ---------- */
function show(t) { document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.t === t)); document.querySelectorAll('main section').forEach(s => s.hidden = s.id !== 't-' + t); if (t === 'set') { $('sProg').value = S.prog || ''; $('sCode').value = S.code || '' } }
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.t)));
$('saveSet').addEventListener('click', () => { S = { prog: $('sProg').value.trim(), code: $('sCode').value.trim() }; ls.set('ohf_settings', S); $('prog').value = S.prog; $('pcode').value = S.code; setMsg('setMsg', 'ok', tr('saved')) });
$('pwBtn').addEventListener('click', async () => {
  const a = $('pw1').value, b = $('pw2').value;
  if (a.length < 8) return setMsg('pwMsg', 'err', tr('pwShort'));
  if (a !== b) return setMsg('pwMsg', 'err', tr('pwMismatch'));
  try { await updatePassword(auth.currentUser, a); $('pw1').value = $('pw2').value = ''; setMsg('pwMsg', 'ok', tr('pwOk')) }
  catch (e) { setMsg('pwMsg', 'err', /requires-recent-login/.test(e.code || '') ? tr('pwRecent') : tr('pwFail', e.code || e.message)) }
});
$('date').value = today(); $('month').value = today().slice(0, 7); $('aMonth').value = today().slice(0, 7);

/* ---------- signature pads ---------- */
function pad(id) {
  const cv = $(id), cx = cv.getContext('2d'), o = { inked: false, drawing: false };
  o.size = () => { const r = cv.getBoundingClientRect(); if (!r.width) return; cv.width = r.width * devicePixelRatio; cv.height = r.height * devicePixelRatio; cx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); cx.lineWidth = 2.2; cx.lineCap = 'round'; cx.strokeStyle = '#111'; o.inked = false };
  o.ro = new ResizeObserver(o.size); o.ro.observe(cv);
  const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] };
  cv.addEventListener('pointerdown', e => { o.drawing = true; cv.setPointerCapture(e.pointerId); const [x, y] = pt(e); cx.beginPath(); cx.moveTo(x, y) });
  cv.addEventListener('pointermove', e => { if (!o.drawing) return; const [x, y] = pt(e); cx.lineTo(x, y); cx.stroke(); o.inked = true });
  addEventListener('pointerup', () => o.drawing = false);
  o.clear = () => { cx.clearRect(0, 0, cv.width, cv.height); o.inked = false };
  o.data = () => { const w = 420, h = Math.round(220 * cv.height / cv.width), c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(cv, 0, 0, w, h); return c.toDataURL('image/jpeg', 0.6) };
  return o
}
const dPad = pad('sig'), ePad = pad('esig');
$('clearSig').addEventListener('click', dPad.clear); $('clearEsig').addEventListener('click', ePad.clear);

/* ---------- destinations & cost ---------- */
const centers = () => [...new Set(P.dest.map(d => d[0]))];
function fillCenters() { const keep = $('center').value; $('center').innerHTML = centers().map(c => `<option value="${esc(c)}">${esc(cName(c))}</option>`).join(''); if (keep && centers().includes(keep)) $('center').value = keep; drawVillages() }
function drawVillages() { const c = $('center').value; $('villages').innerHTML = P.dest.map((d, i) => [d, i]).filter(([d]) => d[0] === c).map(([d, i]) => `<button type="button" class="chip" data-i="${i}" aria-pressed="${picked.includes(i)}" dir="rtl">${esc(d[1])}</button>`).join('') }
$('center').addEventListener('change', drawVillages);
$('villages').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; const i = +b.dataset.i; picked = picked.includes(i) ? picked.filter(x => x !== i) : [...picked, i]; b.setAttribute('aria-pressed', picked.includes(i)); calc() });
$('mode').addEventListener('change', () => { const h = $('mode').value === 'hour'; $('destBox').hidden = h; $('afterWrap').hidden = h; calc() });
function hoursBetween(a, b) { if (!a || !b) return 0; const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); let m = (h2 * 60 + m2) - (h1 * 60 + m1); if (m < 0) m += 1440; return m / 60 }
function compute(t, PP = P) {
  const out = { base: 0, extra: 0, after: 0, total: 0, why: '', hours: hoursBetween(t.t1, t.t2), extraH: 0, afterH: 0 }; const ty = +t.ctype || 0;
  const hr = PP.dest.find(d => d[1].includes('الساعة الفردية'));
  if (t.mode === 'hour') { const n = Math.ceil(out.hours - 1e-9); out.base = (hr ? hr[2 + ty] : 0) * n; out.why = tr('whyHour', n); out.total = out.base; return out }
  const ds = (t.places || []).map(p => PP.dest.find(d => d[0] === p.c && d[1] === p.n)).filter(Boolean);
  if (ds.length) {
    const top = ds.reduce((a, b) => b[2 + ty] > a[2 + ty] ? b : a), mx = top[2 + ty], cs = new Set(ds.map(d => d[0]));
    if (ds.length === 1) { out.base = mx; out.why = tr('whyOne', top[1]) }
    else if (cs.size > 1) { out.base = mx * 1.2; out.why = tr('whyMulti', top[1]) }
    else if (t.sameArea) { out.base = mx; out.why = tr('whySame', top[1]) }
    else { out.base = mx * 1.1; out.why = tr('whyVill', cName(top[0]), top[1]) }
  }
  out.extraH = Math.max(0, Math.ceil(out.hours - 8 - 1e-9)); out.extra = out.extraH * (PP.extraHour?.[ty] || 0);
  out.afterH = +t.after || 0; out.after = out.afterH * (hr ? hr[2 + ty] : 0); out.total = out.base + out.extra + out.after; return out
}
let GPS = ls.get('ohf_gps', {});
if (GPS.start && Date.now() - GPS.start.at > 36 * 3600e3) GPS = {};
const hm = ms => { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') };
const mapUrl = g => 'https://maps.google.com/?q=' + g.lat + ',' + g.lng;
const gpsCell = t => { const g = t.gps || {}; return g.start || g.end ? [['gpsStartL', g.start], ['gpsEndL', g.end]].map(([k, v]) => v ? `<a class="lk" href="${esc(mapUrl(v))}" target="_blank" rel="noopener">📍 ${esc(tr(k))} ${esc(hm(v.at))}</a>` : `<span class="tag warn">${esc(tr(k))}: —</span>`).join(' ') : `<span class="tag warn">${esc(tr('gpsNone'))}</span>` };
const gpsTxt = t => { const g = t.gps || {}; const f = v => v ? hm(v.at) + ' – \u2066' + v.lat + ', ' + v.lng + ' (±' + v.acc + ' m)\u2069' : '—'; return g.start || g.end ? tr('gpsStartL') + ': ' + f(g.start) + '\n' + tr('gpsEndL') + ': ' + f(g.end) : tr('gpsNone') };
function drawGps() { const f = g => g ? tr('gpsAt', hm(g.at), g.acc) : '—'; $('gpsNote').textContent = tr('gpsStartL') + ': ' + f(GPS.start) + '   ·   ' + tr('gpsEndL') + ': ' + f(GPS.end); $('gpsNote').className = 'note' }
function fix() { return new Promise((res, rej) => { if (!navigator.geolocation) return rej(new Error(tr('gpsNo'))); navigator.geolocation.getCurrentPosition(p => res({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy), at: Date.now() }), e => rej(new Error(e.code === 1 ? tr('gpsDenied') : tr('gpsNo'))), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }) }) }
async function takeGps(which) {
  const b = $(which === 'start' ? 'gpsStart' : 'gpsEnd'); b.disabled = true; $('gpsNote').textContent = tr('gpsWait');
  try { const g = await fix(); GPS[which] = g; if (which === 'start') delete GPS.end; ls.set('ohf_gps', GPS); drawGps() }
  catch (e) { $('gpsNote').textContent = e.message; $('gpsNote').className = 'msg err' } finally { b.disabled = false }
}
$('gpsStart').addEventListener('click', () => takeGps('start')); $('gpsEnd').addEventListener('click', () => takeGps('end'));
drawGps();
function formTrip() { return { req: $('req').value.trim(), date: $('date').value, emp: $('emp').value.trim(), prog: normCode($('prog').value), pcode: normCode($('pcode').value), ctype: +$('ctype').value, carNo: $('carNo').value.trim(), driver: $('driver').value.trim(), dPhone: $('dPhone').value.trim(), fromPl: $('fromPl').value.trim(), toPl: $('toPl').value.trim(), t1: $('t1').value, t2: $('t2').value, o1: $('o1').value, o2: $('o2').value, mode: $('mode').value, after: +$('after').value || 0, places: picked.map(i => ({ c: P.dest[i][0], n: P.dest[i][1] })), sameArea: $('sameArea').checked, notes: $('notes').value.trim() } }
function calc() {
  const c = compute(formTrip()); $('total').textContent = money(c.total); $('sup').textContent = tr('supBy', P.supplier || '');
  $('breakdown').innerHTML = [[tr('base'), fmt(c.base)], [tr('extraH', c.extraH), fmt(c.extra)], [tr('afterH', c.afterH), fmt(c.after)], [tr('dur'), tr('hrs', c.hours.toFixed(1))]].map(([k, v]) => `<b>${esc(k)}</b><span>${esc(v)}</span>`).join('');
  $('why').textContent = c.why; $('picked').textContent = picked.length ? tr('pickedL', picked.map(i => P.dest[i][1] + ' (' + cName(P.dest[i][0]) + ')').join(tr('sep'))) : tr('noPicked')
}
document.querySelectorAll('#tripForm input,#tripForm select').forEach(e => e.addEventListener('input', calc));

/* ---------- approval form attachment ---------- */
// Kept in its own Firestore document (forms/{ref}) so trip lists stay light; photos are shrunk before upload.
let FORM = null;
const readURL = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f) });
async function shrink(f) {
  const url = await readURL(f), im = new Image(); await new Promise((ok, no) => { im.onload = ok; im.onerror = no; im.src = url });
  let w = im.naturalWidth, h = im.naturalHeight; const k = Math.min(1, 1600 / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h);
  let q = 0.72, out = c.toDataURL('image/jpeg', q); while (out.length > 900000 && q > 0.35) { q -= 0.1; out = c.toDataURL('image/jpeg', q) } return out
}
// returns { data, name, type } or throws 'big' / 'bad'
async function prepForm(f) {
  let data;
  try { if (f.type === 'application/pdf') { if (f.size > 680000) throw 'big'; data = await readURL(f) } else data = await shrink(f) }
  catch (e) { throw e === 'big' ? 'big' : 'bad' }
  if (data.length > 950000) throw 'big';
  return { data, name: f.name, type: f.type === 'application/pdf' ? 'pdf' : 'img' }
}
$('formFile').addEventListener('change', async e => {
  const f = e.target.files[0]; FORM = null; $('formInfo').textContent = ''; if (!f) return;
  try { FORM = await prepForm(f); $('formInfo').textContent = tr('formReady', f.name); setMsg('msg', '', '') }
  catch (x) { e.target.value = ''; setMsg('msg', 'err', tr(x === 'big' ? 'formBig' : 'formBad')) }
});

const normCode = v => String(v || '').trim().replace(/\s+/g, ' ').toUpperCase();
/* ---------- save trip ---------- */
$('tripForm').addEventListener('submit', async e => {
  e.preventDefault(); const t = formTrip(); const err = s => setMsg('msg', 'err', s);
  if (!ME) return err(tr('needLogin'));
  if (!t.prog) return err(tr('needProg'));
  if (!t.pcode) return err(tr('needPcode'));
  if (t.mode === 'day' && !t.places.length) return err(tr('needPlace'));
  if (t.o1 && t.o2 && +t.o2 < +t.o1) return err(tr('odoErr'));
  if (t.dPhone && !/^\+?[\d\s-]{7,15}$/.test(t.dPhone)) return err(tr('dPhoneBad'));
  if (pickedBk && digits(pickedBk.bill) && digits(t.req) !== digits(pickedBk.bill)) { const o = myBk.find(x => digits(x.bill) === digits(t.req)); if (o) { pickedBk = o; fillPick() } else return err(tr('billMismatch', t.req, pickedBk.bill)) }
  if (!ePad.inked) return err(tr('needEsig'));
  if (!dPad.inked) return err(tr('needSig'));
  const c = compute(t), ref = 'TR-' + t.date.slice(2).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const trip = { ...t, gps: { start: GPS.start || null, end: GPS.end || null }, ref, month: t.date.slice(0, 7), email: ME.email, cost: Math.round(c.total), why: c.why, esig: ePad.data(), sig: dPad.data(), created: Date.now(), status: 'new', hasForm: !!FORM };
  if (pickedBk) { trip.booking = pickedBk.id; if (!FORM && pickedBk.hasForm) { trip.hasForm = true; trip.formId = pickedBk.id; trip.autoCheck = judge(trip, { bill: pickedBk.bill, date: pickedBk.date, car: +pickedBk.ctype === 2 ? 'Microbus' : 'Limousine', t1: pickedBk.t1, t2: pickedBk.t2 }) } }
  $('save').disabled = true;
  // both writes are issued at once so that, offline, both are queued on the device
  const w = Promise.all([...(FORM ? [setDoc(doc(db, 'forms', ref), { ...FORM, email: ME.email, ref })] : []), setDoc(doc(db, 'trips', ref), trip)]);
  const res = await Promise.race([w.then(() => 'ok', e => e), new Promise(r => setTimeout(() => r('queued'), 5000))]);
  $('save').disabled = false;
  if (res !== 'ok' && res !== 'queued') return err(tr('saveFail', res.code || res.message || res));
  GPS = {}; ls.set('ohf_gps', GPS); drawGps();
  if (res === 'queued') w.catch(e2 => setMsg('msg', 'err', tr('saveLate', trip.ref, e2.code || e2.message || e2)));
  setMsg('msg', 'ok', res === 'ok' ? tr('savedOk') : tr('savedQ'));
  showReceipt(trip);
  ['req', 'carNo', 'driver', 'dPhone', 'fromPl', 'toPl', 't1', 't2', 'o1', 'o2', 'notes'].forEach(i => $(i).value = ''); $('after').value = 0; $('sameArea').checked = false; picked = []; drawVillages(); dPad.clear(); ePad.clear(); FORM = null; $('formFile').value = ''; $('formInfo').textContent = ''; pickedBk = null; fillPick(); calc();
});

/* ---------- receipt ---------- */
const placesTxt = t => t.mode === 'hour' ? tr('hourPlace') : (t.places || []).map(p => p.n).join(tr('sep'));
const iso = v => v ? '\u2068' + v + '\u2069' : '';
function receiptText(t) { return [tr('rcTitle'), tr('rcRef', t.ref), tr('rcReq', t.req), tr('rcDate', t.date, t.t1, t.t2), t.fromPl ? tr('rcFrom', t.fromPl) : '', t.toPl ? tr('rcTo', t.toPl) : '', tr('rcCar', tyName(t.ctype)), t.carNo ? tr('carNo') + ': ' + iso(t.carNo) : '', t.prog ? tr('prog') + ': ' + iso(t.prog) : '', t.pcode ? tr('pcode') + ': ' + iso(t.pcode) : '', tr('rcDrv', t.driver), t.dPhone ? tr('rcDPh', t.dPhone) : '', tr('rcEmp', t.emp), tr('rcPl', placesTxt(t)), t.o1 && t.o2 ? tr('rcOdo', t.o1, t.o2, +t.o2 - +t.o1) : '', tr('rcCost', fmt(t.cost))].filter(Boolean).join('\n') }
function showReceipt(t) { lastReceipt = t; const tx = receiptText(t); $('rRef').textContent = t.ref; $('rTxt').textContent = tx; $('rTxt').dir = LANG === 'ar' ? 'rtl' : 'ltr'; $('rWa').href = 'https://wa.me/?text=' + encodeURIComponent(tx); $('rNote').textContent = tr('rNote'); $('receipt').hidden = false; $('receipt').scrollIntoView({ block: 'nearest' }) }
$('rCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('rTxt').textContent); $('rNote').textContent = tr('copied') } catch { $('rNote').textContent = tr('copyFail') } });
// the trip log as a PDF: shared straight to WhatsApp (or any app) on phones, downloaded elsewhere
$('rPdf').addEventListener('click', async () => {
  const t = lastReceipt; if (!t) return; const btn = $('rPdf'); btn.disabled = true; $('rNote').textContent = tr('pdfWorking', 1, 1);
  try {
    await loadPdfLib(); const out = await PDFLib.PDFDocument.create(), F = FORM || await getForm(t);
    await addCanvas(out, await tripSheet(t, F)); if (F) await addForm(out, F);
    const name = 'TripLog' + String(t.req || t.ref).replace(/[^\w-]+/g, '') + '.pdf', file = new File([await out.save()], name, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: t.ref, text: tr('pdfShareTxt', t.ref, t.req || '') }) } catch (e) { if (e.name !== 'AbortError') throw e } }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 300) }
    $('rNote').textContent = tr('pdfReady')
  } catch (e) { $('rNote').textContent = tr('pdfFail', e.message || e) } finally { btn.disabled = false }
});
$('tripForm').addEventListener('input', () => $('receipt').hidden = true);

/* ---------- my trips ---------- */
const stTag = t => t.status === 'reviewed' ? `<span class="tag ok">${esc(tr('stRev'))}</span>` : `<span class="tag warn">${esc(tr('stNew'))}</span>`;
const chkTag = t => !t.formCheck && t.autoCheck ? autoTag(t) : t.formCheck === 'ok' ? `<span class="tag ok">${esc(tr('chkOk'))}</span>` : t.formCheck === 'bad' ? `<span class="tag bad">${esc(tr('chkBad'))}</span>${t.formCheckNote ? '<br><span class="note">' + esc(t.formCheckNote) + '</span>' : ''}` : `<span class="tag warn">${esc(tr('chkNone'))}</span>`;
const fig = ([k, v]) => `<div class="fig"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
function drawMine() {
  const pend = mine.filter(t => t._pend).length; $('myPend').hidden = !pend; $('myPend').textContent = tr('pendNote', pend);
  const mo = $('month').value, L = mine.filter(t => (t.date || '').startsWith(mo)).sort((a, b) => (a.date + a.t1).localeCompare(b.date + b.t1)), tot = L.reduce((s, t) => s + (+t.cost || 0), 0);
  $('myFigs').innerHTML = [[tr('figTrips'), L.length], [tr('figTot'), money(tot)]].map(fig).join('');
  $('myTable').tBodies[0].innerHTML = L.map(t => `<tr><td class="n">${esc(t.date)}</td><td>${esc(t.ref)}<br><span class="note">${esc(t.req)}</span></td><td>${esc(tyName(t.ctype))} ${esc(t.carNo)}<br><span class="note">${esc(t.driver)}</span></td><td>${esc(placesTxt(t))}</td><td class="n"><span dir="ltr">${esc(t.t1)}–${esc(t.t2)}</span></td><td class="n">${esc(fmt(t.cost))}</td><td>${t._pend ? `<span class="tag bad">${esc(tr('pend'))}</span>` : stTag(t)}</td><td><button class="lk" data-ref="${esc(t.ref)}">${esc(tr('resend'))}</button></td></tr>`).join('') || `<tr><td colspan="8">${esc(tr('noTrips'))}</td></tr>`;
  labelCells($('myTable'))
}
$('month').addEventListener('input', drawMine);
$('myTable').addEventListener('click', e => { const b = e.target.closest('button[data-ref]'); if (!b) return; const t = mine.find(x => x.ref === b.dataset.ref); if (t) { show('new'); showReceipt(t) } });

/* ---------- admin: users ---------- */
function drawUsers() {
  if (!ME) return;
  $('uTable').tBodies[0].innerHTML = users.sort((a, b) => a.id.localeCompare(b.id)).map(u => `<tr><td><span dir="ltr">${esc(u.id)}</span></td><td>${esc(u.name)}${u.alias ? `<br><small class="note" dir="auto">${esc(u.alias)}</small>` : ''}</td><td>${esc(tr(u.role === 'admin' ? 'roleAdm' : u.role === 'viewer' ? 'roleView' : u.role === 'company' ? 'roleCo' : 'roleEmp'))}</td><td><button class="lk" data-e="${esc(u.id)}">${esc(tr('edit'))}</button>${u.id === ME.email ? '' : ` <button class="lk" data-u="${esc(u.id)}">${esc(tr('del'))}</button>`}</td></tr>`).join('') || `<tr><td colspan="4">${esc(tr('noUsers'))}</td></tr>`;
  labelCells($('uTable'))
}
$('uAdd').addEventListener('click', async () => {
  const email = $('uEmail').value.trim().toLowerCase();
  if (!/^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(email)) return setMsg('uMsg', 'err', tr('emailBad'));
  try { const old = users.find(u => u.id === email); await setDoc(doc(db, 'allowed', email), { name: $('uName').value.trim() || email, role: $('uRole').value, alias: $('uAlias').value.trim(), added: old?.added || Date.now() }); setMsg('uMsg', 'ok', tr(old ? 'updated' : 'added', email)); $('uEmail').value = ''; $('uName').value = ''; $('uAlias').value = '' }
  catch (e) { setMsg('uMsg', 'err', tr('addFail', e.code || e.message)) }
});
let uArm = null;
$('uTable').addEventListener('click', async e => { const ed = e.target.closest('button[data-e]'); if (ed) { const u = users.find(x => x.id === ed.dataset.e); if (u) { $('uEmail').value = u.id; $('uName').value = u.name || ''; $('uRole').value = u.role || 'employee'; $('uAlias').value = u.alias || ''; $('uEmail').scrollIntoView({ block: 'center' }) } return } const b = e.target.closest('button[data-u]'); if (!b) return; const id = b.dataset.u; if (uArm !== id) { uArm = id; b.textContent = tr('confirm'); return } uArm = null; try { await deleteDoc(doc(db, 'allowed', id)) } catch (err) { setMsg('uMsg', 'err', tr('delFail')) } });

/* ---------- admin: trips ---------- */
const inPeriod = t => { const p = $('aPeriod').value, d = +String(t.date || '').slice(8, 10); return p === 'h1' ? d <= 15 : p === 'h2' ? d >= 16 : true };
const perLabel = () => $('aMonth').value + ($('aPeriod').value === 'h1' ? ' (1-15)' : $('aPeriod').value === 'h2' ? ' (16-' + new Date(+$('aMonth').value.slice(0, 4), +$('aMonth').value.slice(5, 7), 0).getDate() + ')' : '');
const perFile = () => $('aMonth').value + ($('aPeriod').value === 'h1' ? 'H1' : $('aPeriod').value === 'h2' ? 'H2' : '') + ($('aProg').value ? $('aProg').value.replace(/[^\w-]+/g, '') : '');
function fillProgs() { const sel = $('aProg'), cur = sel.value, L = [...new Set(pool.map(t => normCode(t.prog)).filter(Boolean))].sort(); sel.innerHTML = `<option value="">${esc(tr('allProg'))}</option>` + L.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join(''); sel.value = L.includes(cur) ? cur : '' }
const adminTrips = () => { const q = $('aq').value.trim(), pg = $('aProg').value; return pool.filter(t => inPeriod(t) && (!pg || normCode(t.prog) === pg)).filter(t => !q || [t.req, t.ref, t.emp, t.driver, t.carNo, placesTxt(t)].join(' ').includes(q)).map(t => ({ ...t, calc: compute(t) })).sort((a, b) => (a.date + a.t1).localeCompare(b.date + b.t1)) };
function drawAdmin() {
  if (ROLE !== 'admin' && ROLE !== 'viewer') return;
  const L = adminTrips(), tot = L.reduce((s, t) => s + t.calc.total, 0), byT = [0, 1, 2].map(i => L.filter(t => +t.ctype === i).reduce((s, t) => s + t.calc.total, 0));
  $('aFigs').innerHTML = [[tr('figCount'), L.length], [tr('figTot'), money(tot)], [tr('figVat'), money(tot * 1.14)], [tr('figNoForm'), L.filter(t => !t.hasForm).length], [tr('figUnchecked'), L.filter(t => t.hasForm && !t.formCheck).length], [tr('figBad'), L.filter(t => t.formCheck === 'bad').length], [tyName(0), fmt(byT[0])], [tyName(1), fmt(byT[1])], [tyName(2), fmt(byT[2])]].map(fig).join('');
  const img = (s, l, t) => typeof s === 'string' && s.startsWith('data:image/') ? '<span class="note">' + esc(l) + '</span><img class="sigimg" alt="' + esc(l) + '" data-cap="' + esc(l + ' – ' + t.ref + (t.req ? ' / ' + t.req : '')) + '" src="' + esc(s) + '">' : '';
  $('aTable').tBodies[0].innerHTML = L.map(t => `<tr><td class="n">${esc(t.date)}</td><td>${esc(t.ref)}<br><span class="note">${esc(t.req)}</span>${t.booking ? '' : `<br><span class="tag warn">${esc(tr('noBk'))}</span>`}<br>${gpsCell(t)}</td><td>${esc(t.emp)}<br><span class="note">${esc(t.prog)}${t.pcode ? ' – ' + esc(t.pcode) : ''}</span></td><td>${esc(tyName(t.ctype))} ${esc(t.carNo)}<br><span class="note">${esc(t.driver)}${t.dPhone ? ' – <span dir="ltr">' + esc(t.dPhone) + '</span>' : ''}</span></td><td>${esc(placesTxt(t))}</td><td class="n"><span dir="ltr">${esc(t.t1)}–${esc(t.t2)}</span>${t.fromPl || t.toPl ? '<br><span class="note">' + esc([t.fromPl, t.toPl].filter(Boolean).join(' ← ')) + '</span>' : ''}${t.o1 && t.o2 ? '<br><span class="note">' + esc(+t.o2 - +t.o1) + ' ' + esc(tr('km')) + '</span>' : ''}</td><td class="n"><b>${esc(fmt(t.calc.total))}</b><br><span class="note">${esc(t.calc.why)}</span></td><td>${img(t.esig, tr('sigEmp') + ': ' + (t.emp || ''), t)}${img(t.sig, tr('sigDrv') + ': ' + (t.driver || ''), t)}</td><td>${t.hasForm ? `${chkTag(t)}<br><button class="lk" data-form="${esc(t.id)}">${esc(tr('viewForm'))}</button>` : `<span class="tag bad">${esc(tr('noForm'))}</span>`}${ROLE === 'admin' ? `<br><button class="lk" data-attach="${esc(t.id)}">${esc(tr(t.hasForm ? 'replaceForm' : 'attachForm'))}</button>` : ''}</td><td>${stTag(t)}</td><td><button class="lk" data-pdf="${esc(t.id)}">${esc(tr('pdfOne'))}</button>${ROLE === 'admin' ? `<button class="lk" data-rev="${esc(t.id)}">${esc(tr(t.status === 'reviewed' ? 'unRev' : 'markRev'))}</button><button class="lk" data-del="${esc(t.id)}">${esc(tr('del'))}</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="11">${esc(tr('noTrips'))}</td></tr>`;
  labelCells($('aTable'))
}
$('aTable').addEventListener('click', e => { const im = e.target.closest('img.sigimg'); if (!im) return; $('sigBig').src = im.src; $('sigCap').textContent = im.dataset.cap || ''; $('sigView').hidden = false });
$('sigView').addEventListener('click', () => $('sigView').hidden = true);
let attachFor = null;
$('aTable').addEventListener('click', e => { const b = e.target.closest('button[data-attach]'); if (!b) return; attachFor = b.dataset.attach; $('adminForm').value = ''; $('adminForm').click() });
$('adminForm').addEventListener('change', async e => {
  const f = e.target.files[0], t = pool.find(x => x.id === attachFor); if (!f || !t) return;
  let F; try { F = await prepForm(f) } catch (x) { return setMsg('aMsg', 'err', tr(x === 'big' ? 'formBig' : 'formBad')) }
  try { await setDoc(doc(db, 'forms', t.id), { ...F, email: t.email, ref: t.ref, addedBy: ME.email }); await updateDoc(doc(db, 'trips', t.id), { hasForm: true, formId: t.id, autoCheck: null }); setMsg('aMsg', 'ok', tr('formAttached', t.ref)); autoCheck({ ...t, hasForm: true }, { ...F }).then(() => drawAdmin()).catch(() => { }) }
  catch (err) { setMsg('aMsg', 'err', tr('actFail', err.code || err.message)) }
});
let cmpTrip = null, cmpURL = null, cmpForm = null;
async function openCompare(t) {
  cmpTrip = t; cmpForm = null; $('cmpForm').innerHTML = ''; $('cmpOpen').hidden = true; setMsg('cmpMsg', '', ''); $('cmpNote').value = t.formCheckNote || ''; $('ocrNote').textContent = ''; drawOcr(t);
  $('cmpActs').hidden = !(ROLE === 'admin' || ROLE === 'viewer');
  $('cmpFacts').innerHTML = [[tr('fBill'), t.req], [tr('date'), t.date], [tr('ptStart'), [t.fromPl, t.t1].filter(Boolean).join(' – ')], [tr('ptEnd'), [t.toPl, t.t2].filter(Boolean).join(' – ')], [tr('ctype'), tyName(t.ctype) + (t.carNo ? ' ' + t.carNo : '')], [tr('thPl'), placesTxt(t)], [tr('emp'), t.emp], [tr('driver'), t.driver + (t.dPhone ? ' – ' + t.dPhone : '')], [tr('thSt'), t.formCheck ? tr(t.formCheck === 'ok' ? 'chkOk' : 'chkBad') + (t.formCheckBy ? ' – ' + tr('chkBy', t.formCheckBy) : '') : tr('chkNone')]].map(([k, v]) => `<b>${esc(k)}</b><span>${esc(v)}</span>`).join('');
  $('cmp').hidden = false;
  try {
    const s = await getDoc(doc(db, 'forms', t.formId || t.id)); if (!s.exists()) throw 0; const F = s.data();
    if (cmpURL) URL.revokeObjectURL(cmpURL); cmpURL = URL.createObjectURL(await (await fetch(F.data)).blob()); cmpForm = F;
    $('cmpOpen').href = cmpURL; $('cmpOpen').hidden = false;
    if (F.type === 'pdf') { try { const c = await formCanvas(F, 1.8); if (cmpTrip === t) $('cmpForm').innerHTML = `<img alt="" src="${c.toDataURL('image/jpeg', 0.85)}">` } catch { $('cmpForm').innerHTML = `<iframe title="PDF" src="${cmpURL}#view=FitH"></iframe>` } }
    else $('cmpForm').innerHTML = `<img alt="" src="${cmpURL}">`;
    if (!t.autoCheck && (ROLE === 'admin' || ROLE === 'viewer')) runOcr(t, F)
  } catch { setMsg('cmpMsg', 'err', tr('formLoad')) }
}
$('aTable').addEventListener('click', e => { const b = e.target.closest('button[data-form]'); if (!b) return; const t = pool.find(x => x.id === b.dataset.form); if (t) openCompare(t) });
$('cmpClose').addEventListener('click', () => $('cmp').hidden = true);
$('cmp').addEventListener('click', e => { if (e.target === $('cmp')) $('cmp').hidden = true });
async function saveCheck(v) {
  const note = $('cmpNote').value.trim(); if (v === 'bad' && !note) return setMsg('cmpMsg', 'err', tr('cmpNeedNote'));
  try { await updateDoc(doc(db, 'trips', cmpTrip.id), { formCheck: v, formCheckNote: note, formCheckBy: ME.name, formCheckAt: Date.now() }); setMsg('cmpMsg', 'ok', tr('cmpSaved')); setTimeout(() => $('cmp').hidden = true, 700) }
  catch (err) { setMsg('cmpMsg', 'err', tr('actFail', err.code || err.message)) }
}
$('cmpOk').addEventListener('click', () => saveCheck('ok')); $('cmpBad').addEventListener('click', () => saveCheck('bad'));
addEventListener('keydown', e => { if (e.key === 'Escape') { $('sigView').hidden = true; $('cmp').hidden = true } });
$('aMonth').addEventListener('input', () => { if (ROLE === 'admin' || ROLE === 'viewer') subMonth() }); $('aq').addEventListener('input', drawAdmin); $('aProg').addEventListener('change', drawAdmin); $('aPeriod').addEventListener('change', drawAdmin);
let delArm = null;
$('aTable').addEventListener('click', async e => {
  const r = e.target.closest('button[data-rev]'), d = e.target.closest('button[data-del]');
  try {
    if (r) { const t = pool.find(x => x.id === r.dataset.rev); await updateDoc(doc(db, 'trips', t.id), { status: t.status === 'reviewed' ? 'new' : 'reviewed' }) }
    if (d) { const id = d.dataset.del; if (delArm !== id) { delArm = id; d.textContent = tr('confirm'); return } delArm = null; await deleteDoc(doc(db, 'trips', id)) }
  } catch (err) { setMsg('aMsg', 'err', tr('actFail', err.code || err.message)) }
});
// Excel files are built with ExcelJS (bundled, loaded on first export): Arial, header band, borders,
// right-to-left in Arabic, frozen header, landscape and fit-to-width when printed.
let exLoad = null;
const loadExcel = () => exLoad || (exLoad = new Promise((ok, no) => { if (window.ExcelJS) return ok(); const s = document.createElement('script'); s.src = 'exceljs.min.js'; s.onload = ok; s.onerror = () => { exLoad = null; no() }; document.head.appendChild(s) }));
async function saveXlsx(name, { title, sub, head, rows, widths, totals = [], wrap = [], money = [] }) {
  try { await loadExcel() } catch { return setMsg('aMsg', 'err', tr('actFail', 'Excel')) }
  const n = head.length, F = { name: 'Arial', size: 10 }, line = { style: 'thin', color: { argb: 'FFB9B3AA' } }, box = { top: line, left: line, bottom: line, right: line };
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(LANG === 'ar' ? 'الكشف' : 'Statement', {
    views: [{ rightToLeft: LANG === 'ar', state: 'frozen', ySplit: 4 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4', margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } }
  });
  ws.columns = widths.map(w => ({ width: w }));
  ws.mergeCells(1, 1, 1, n); Object.assign(ws.getCell(1, 1), { value: title, font: { ...F, size: 14, bold: true }, alignment: { horizontal: 'center' } });
  ws.mergeCells(2, 1, 2, n); Object.assign(ws.getCell(2, 1), { value: sub, font: { ...F, color: { argb: 'FF6B655D' } }, alignment: { horizontal: 'center' } });
  const hr = ws.getRow(4); hr.values = head; hr.height = 30;
  hr.eachCell(c => Object.assign(c, { font: { ...F, bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B365D' } }, alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }, border: box }));
  rows.forEach((r, k) => {
    const row = ws.addRow(r);
    for (let c = 1; c <= n; c++) { const cell = row.getCell(c); cell.font = F; cell.border = box; cell.alignment = { vertical: 'top', wrapText: wrap.includes(c), horizontal: typeof cell.value === 'number' ? 'center' : undefined }; if (money.includes(c) && typeof cell.value === 'number') cell.numFmt = '#,##0'; if (k % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F2EE' } } }
  });
  if (totals.length) { ws.addRow([]); totals.forEach(([label, v, last]) => { const row = ws.addRow([]); ws.mergeCells(row.number, 1, row.number, n - 1); Object.assign(row.getCell(1), { value: label, font: { ...F, bold: true, size: last ? 11 : 10 }, alignment: { horizontal: LANG === 'ar' ? 'left' : 'right' } }); Object.assign(row.getCell(n), { value: v, numFmt: '#,##0.00', font: { ...F, bold: true, size: last ? 11 : 10 }, border: box, fill: last ? { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7E4DF' } } : undefined }) }) }
  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1500)
}
const km = t => t.o1 && t.o2 ? +t.o2 - +t.o1 : '';
const chkTxt = t => t.hasForm ? tr(t.formCheck === 'ok' ? 'chkOk' : t.formCheck === 'bad' ? 'chkBad' : 'chkNone') : '';
$('expAll').addEventListener('click', () => {
  const L = adminTrips(), mo = perLabel();
  saveXlsx('TripLog' + perFile() + '.xlsx', {
    title: tr('logTitle', mo), sub: tr('tripsN', L.length), head: tr('csvAll'),
    rows: L.map(t => [t.date, t.ref, t.req, t.emp, t.email, t.prog, t.pcode, tyName(t.ctype), t.carNo, t.driver, t.dPhone || '', t.fromPl || '', t.t1, t.toPl || '', t.t2, t.o1 ? +t.o1 : '', t.o2 ? +t.o2 : '', km(t), placesTxt(t), Math.round(t.calc.base), Math.round(t.calc.extra), Math.round(t.calc.after), Math.round(t.calc.total), t.calc.why, t.hasForm ? '✓' : tr('noForm'), chkTxt(t), t.formCheckNote || '', tr(t.status === 'reviewed' ? 'stRev' : 'stNew'), t.notes, t.gps && t.gps.start ? mapUrl(t.gps.start) : '', t.gps && t.gps.end ? mapUrl(t.gps.end) : '']),
    widths: [11, 16, 11, 20, 26, 14, 16, 14, 11, 16, 14, 22, 7, 22, 7, 10, 10, 9, 30, 10, 10, 12, 11, 30, 11, 15, 24, 12, 24], wrap: [4, 12, 14, 19, 24, 27, 29], money: [20, 21, 22, 23]
  })
});
$('expCo').addEventListener('click', () => {
  const L = adminTrips(), tot = L.reduce((s, t) => s + t.calc.total, 0), mo = perLabel();
  saveXlsx('Statement' + perFile() + '.xlsx', {
    title: tr('stmtTitle', P.supplier || '', mo), sub: tr('tripsN', L.length), head: tr('csvCo'),
    rows: L.map((t, i) => [i + 1, t.ref, t.req, t.date, t.t1, t.t2, tyName(t.ctype), t.carNo, t.driver + (t.dPhone ? ' – ' + t.dPhone : ''), t.emp, placesTxt(t), km(t), t.calc.why, Math.round(t.calc.total)]),
    widths: [5, 17, 13, 11, 7, 7, 15, 11, 16, 20, 30, 10, 32, 13], wrap: [9, 10, 11, 13], money: [14],
    totals: [[tr('stTot'), Math.round(tot)], [tr('stVat'), Math.round(tot * 14) / 100], [tr('stGrand'), Math.round(tot * 114) / 100, true]]
  })
});


/* ---------- PDF: trip log sheet + approval form in one file ---------- */
// Pages are drawn on a canvas (the browser shapes Arabic correctly) and joined with pdf-lib,
// which also copies the pages of an attached PDF form as they are.
let plLoad = null;
const loadPdfLib = () => plLoad || (plLoad = new Promise((ok, no) => { if (window.PDFLib) return ok(); const s = document.createElement('script'); s.src = 'pdf-lib.min.js'; s.onload = ok; s.onerror = () => { plLoad = null; no(new Error('pdf-lib')) }; document.head.appendChild(s) }));
const FONT = 'Arial, Tahoma, "Segoe UI", "Noto Sans Arabic", sans-serif';
const loadImg = src => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src });
const bytesOf = async url => new Uint8Array(await (await fetch(url)).arrayBuffer());
function page(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.direction = LANG === 'ar' ? 'rtl' : 'ltr'; g.textBaseline = 'middle'; return { c, g } }
function font(g, size, bold) { g.font = (bold ? 'bold ' : '') + size + 'px ' + FONT }
function lines(g, s, maxW, max = 99) {
  const out = []; String(s ?? '').split('\n').forEach(par => { let cur = ''; par.split(/\s+/).forEach(wd => { const t = cur ? cur + ' ' + wd : wd; if (g.measureText(t).width <= maxW || !cur) cur = t; else { out.push(cur); cur = wd } }); out.push(cur) });
  if (out.length > max) { out.length = max; let l = out[max - 1]; while (l && g.measureText(l + '…').width > maxW) l = l.slice(0, -1); out[max - 1] = l + '…' } return out
}
// x positions are given left-to-right; in Arabic the layout is mirrored
const RX = (W, x, w) => LANG === 'ar' ? W - x - w : x;
function cellText(g, s, x, y, w, h, { size = 24, bold = false, color = '#141210', align = 'start', max = 3, pad = 12 } = {}) {
  font(g, size, bold); g.fillStyle = color; const L = lines(g, s, w - pad * 2, max), lh = size * 1.35, y0 = y + h / 2 - (L.length - 1) * lh / 2;
  const a = align === 'center' ? 'center' : (LANG === 'ar') === (align === 'start') ? 'right' : 'left'; g.textAlign = a;
  const tx = a === 'center' ? x + w / 2 : a === 'right' ? x + w - pad : x + pad; L.forEach((l, i) => g.fillText(l, tx, y0 + i * lh));
}
async function tripSheet(t, F) {
  const W = 1240, H = 1754, M = 80, { c, g } = page(W, H), c0 = compute(t), ink = '#141210', navy = '#1B365D', ln = '#9a938a';
  // header
  g.fillStyle = navy; g.fillRect(0, 0, W, 10);
  cellText(g, 'مؤسسة أم حبيبة', W / 2, 40, W / 2 - M + 0, 50, { size: 30, bold: true, align: LANG === 'ar' ? 'start' : 'end', pad: 0 });
  cellText(g, 'Om Habibeh Foundation', M, 40, W / 2 - M, 50, { size: 28, bold: true, align: LANG === 'ar' ? 'end' : 'start', pad: 0 });
  g.direction = LANG === 'ar' ? 'rtl' : 'ltr';
  cellText(g, tr('logSheet'), M, 110, W - 2 * M, 60, { size: 40, bold: true, align: 'center', pad: 0 });
  g.strokeStyle = ink; g.lineWidth = 3; g.strokeRect(W / 2 - 190, 180, 380, 56); cellText(g, t.ref, W / 2 - 190, 180, 380, 56, { size: 28, bold: true, align: 'center' });
  // details table
  const rows = [[tr('fBill'), t.req], [tr('date'), t.date], [tr('emp'), t.emp], [tr('prog'), iso(t.prog) || '—'], [tr('pcode'), iso(t.pcode) || '—'], [tr('ctype'), tyName(t.ctype)], [tr('carNo'), iso(t.carNo) || '—'], [tr('driver'), t.driver], ...(t.dPhone ? [[tr('dPhone'), t.dPhone]] : []), [tr('ptStart'), [t.fromPl, t.t1].filter(Boolean).join(' – ')], [tr('ptEnd'), [t.toPl, t.t2].filter(Boolean).join(' – ')], [tr('dur'), tr('hrs', c0.hours.toFixed(1))], [tr('gpsH'), gpsTxt(t)]];
  if (t.o1 || t.o2) rows.push([tr('o1'), t.o1 || '—'], [tr('o2'), t.o2 || '—'], [tr('distance'), km(t) !== '' ? km(t) + ' ' + tr('km') : '—']);
  rows.push([tr('modeH'), tr(t.mode === 'hour' ? 'modeHour' : 'modeDay')]);
  if (t.mode !== 'hour') { rows.push([tr('thPl'), (t.places || []).map(p => p.n + ' (' + cName(p.c) + ')').join(tr('sep'))]); if ((t.places || []).length > 1) rows.push([tr('sameAreaL'), tr(t.sameArea ? 'yes' : 'no')]); if (+t.after) rows.push([tr('after'), t.after]) }
  rows.push([tr('calcWhy'), c0.why], [tr('thCost'), money(c0.total) + (LANG === 'ar' ? ' (غير شامل الضريبة)' : ' (excl. VAT)')]);
  if (t.notes) rows.push([tr('notes'), t.notes]);
  let y = 270; const LW = 390, TW = W - 2 * M; g.lineWidth = 1.5; g.strokeStyle = ln;
  for (const [k, v] of rows) {
    font(g, 24); const n = Math.min(3, lines(g, v, TW - LW - 24).length), h = Math.max(54, 20 + n * 33);
    g.fillStyle = '#f1efeb'; g.fillRect(RX(W, M, LW), y, LW, h); g.strokeRect(M, y, TW, h); g.beginPath(); const sx = LANG === 'ar' ? W - M - LW : M + LW; g.moveTo(sx, y); g.lineTo(sx, y + h); g.stroke();
    cellText(g, k, RX(W, M, LW), y, LW, h, { size: 23, bold: true, max: 2 }); cellText(g, v ?? '', RX(W, M + LW, TW - LW), y, TW - LW, h, { size: 24 }); y += h;
  }
  // signatures
  y += 30; cellText(g, tr('thSigs'), M, y, TW, 40, { size: 26, bold: true, pad: 0 }); y += 50;
  const bw = (TW - 30) / 2, bh = 230, sigs = [[tr('esigH'), t.esig, t.emp], [tr('sigH'), t.sig, t.driver]];
  for (let i = 0; i < 2; i++) {
    const [cap, src, who] = sigs[i], x = RX(W, M + i * (bw + 30), bw); g.strokeStyle = ln; g.strokeRect(x, y, bw, bh);
    cellText(g, cap + ': ' + (who || ''), x, y, bw, 44, { size: 21, bold: true, color: '#4a453f' });
    if (typeof src === 'string' && src.startsWith('data:image/')) { try { const im = await loadImg(src), k = Math.min((bw - 30) / im.width, (bh - 60) / im.height); g.drawImage(im, x + (bw - im.width * k) / 2, y + 48 + (bh - 52 - im.height * k) / 2, im.width * k, im.height * k) } catch { } }
  }
  y += bh + 30;
  // review box
  cellText(g, tr('revBox'), M, y, TW, 40, { size: 26, bold: true, pad: 0 }); y += 46;
  const rv = [[tr('thForm'), t.hasForm ? tr('attached') + (F ? ' – ' + tr('formNext') : '') : tr('noFormPage')], [tr('cmpH'), t.hasForm ? tr(t.formCheck === 'ok' ? 'chkOk' : t.formCheck === 'bad' ? 'chkBad' : 'chkNone') + (t.formCheckBy ? ' – ' + tr('chkBy', t.formCheckBy) : '') + (t.formCheckNote ? ' – ' + t.formCheckNote : '') : '—'], [tr('thSt'), tr(t.status === 'reviewed' ? 'stRev' : 'stNew')]];
  g.strokeStyle = ln; for (const [k, v] of rv) { g.fillStyle = '#f1efeb'; g.fillRect(RX(W, M, LW), y, LW, 54); g.strokeRect(M, y, TW, 54); cellText(g, k, RX(W, M, LW), y, LW, 54, { size: 22, bold: true, max: 1 }); cellText(g, v, RX(W, M + LW, TW - LW), y, TW - LW, 54, { size: 22, max: 2 }); y += 54 }
  // footer
  g.fillStyle = navy; g.fillRect(0, H - 10, W, 10);
  cellText(g, tr('genAt', new Date().toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })), M, H - 70, TW, 40, { size: 18, color: '#6b655d', align: 'center', pad: 0 });
  return c
}
function statementPages(L) {
  const W = 1754, H = 1240, M = 60, head = tr('csvCo'), cols = [44, 165, 115, 115, 70, 70, 130, 90, 135, 165, 0, 75, 0, 120], flex = W - 2 * M - cols.reduce((s, x) => s + x, 0);
  cols[10] = Math.round(flex * 0.5); cols[12] = flex - cols[10];
  const tot = L.reduce((s, t) => s + t.calc.total, 0), per = 17, pages = [], N = Math.max(1, Math.ceil(L.length / per));
  for (let p = 0; p < N; p++) {
    const { c, g } = page(W, H); g.fillStyle = '#1B365D'; g.fillRect(0, 0, W, 10);
    cellText(g, tr('stmtTitle', P.supplier || '', perLabel()), M, 30, W - 2 * M, 50, { size: 30, bold: true, align: 'center', pad: 0 });
    cellText(g, tr('tripsN', L.length), M, 78, W - 2 * M, 34, { size: 20, color: '#6b655d', align: 'center', pad: 0 });
    let y = 130, x = M; const rowH = 56;
    head.forEach((hd, i) => { const xx = RX(W, x, cols[i]); g.fillStyle = '#1B365D'; g.fillRect(xx, y, cols[i], 64); g.strokeStyle = '#fff'; g.strokeRect(xx, y, cols[i], 64); cellText(g, hd, xx, y, cols[i], 64, { size: 18, bold: true, color: '#fff', align: 'center', max: 2, pad: 6 }); x += cols[i] });
    y += 64;
    L.slice(p * per, p * per + per).forEach((t, k) => {
      const i0 = p * per + k, vals = [i0 + 1, t.ref, t.req, t.date, t.t1, t.t2, tyName(t.ctype), t.carNo, t.driver + (t.dPhone ? ' ' + t.dPhone : ''), t.emp, placesTxt(t), km(t), t.calc.why, fmt(t.calc.total)]; x = M;
      if (k % 2) { g.fillStyle = '#f4f2ee'; g.fillRect(M, y, W - 2 * M, rowH) }
      vals.forEach((v, i) => { const xx = RX(W, x, cols[i]); g.strokeStyle = '#b9b3aa'; g.strokeRect(xx, y, cols[i], rowH); cellText(g, v ?? '', xx, y, cols[i], rowH, { size: 17, max: 2, pad: 6, align: [0, 3, 4, 5, 11, 13].includes(i) ? 'center' : 'start', bold: i === 13 }); x += cols[i] });
      y += rowH;
    });
    if (p === N - 1) {
      y += 24; const lw = 360, vw = cols[13];
      [[tr('stTot'), fmt(tot)], [tr('stVat'), (tot * 0.14).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })], [tr('stGrand'), (tot * 1.14).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })]].forEach(([k, v], i) => {
        const vx = RX(W, W - M - vw, vw), kx = RX(W, W - M - vw - lw, lw); if (i === 2) { g.fillStyle = '#e7e4df'; g.fillRect(vx, y, vw, 50) } g.strokeStyle = '#b9b3aa'; g.strokeRect(vx, y, vw, 50);
        cellText(g, k, kx, y, lw, 50, { size: 19, bold: true, align: 'end' }); cellText(g, v, vx, y, vw, 50, { size: 19, bold: true, align: 'center' }); y += 50
      });
    }
    cellText(g, tr('pageN', p + 1, N), M, H - 50, W - 2 * M, 30, { size: 16, color: '#6b655d', align: 'center', pad: 0 });
    pages.push(c)
  }
  return pages
}
async function addCanvas(out, c, size) { const im = await out.embedJpg(await bytesOf(c.toDataURL('image/jpeg', 0.88))), land = c.width > c.height, sz = size || (land ? [841.89, 595.28] : [595.28, 841.89]), pg = out.addPage(sz); pg.drawImage(im, { x: 0, y: 0, width: sz[0], height: sz[1] }) }
async function addForm(out, F) {
  if (F.type === 'pdf') { const src = await PDFLib.PDFDocument.load(await bytesOf(F.data), { ignoreEncryption: true }); (await out.copyPages(src, src.getPageIndices())).forEach(p => out.addPage(p)); return }
  const bytes = await bytesOf(F.data), im = F.data.startsWith('data:image/png') ? await out.embedPng(bytes) : await out.embedJpg(bytes), pg = out.addPage([595.28, 841.89]), k = Math.min(555 / im.width, 800 / im.height);
  pg.drawImage(im, { x: (595.28 - im.width * k) / 2, y: (841.89 - im.height * k) / 2, width: im.width * k, height: im.height * k })
}
async function getForm(t) { if (!t.hasForm) return null; try { const s = await getDoc(doc(db, 'forms', t.formId || t.id)); return s.exists() ? s.data() : null } catch { return null } }
async function savePdf(out, name) { const b = new Blob([await out.save()], { type: 'application/pdf' }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 3000) }
async function tripPdf(t) {
  try {
    setMsg('aMsg', '', tr('pdfWorking', 1, 1)); await loadPdfLib(); const out = await PDFLib.PDFDocument.create(), F = await getForm(t);
    await addCanvas(out, await tripSheet(t, F)); if (F) await addForm(out, F);
    await savePdf(out, 'TripLog' + String(t.req || t.ref).replace(/[^\w-]+/g, '') + '.pdf'); setMsg('aMsg', 'ok', tr('pdfDone'))
  } catch (e) { setMsg('aMsg', 'err', tr('pdfFail', e.message || e)) }
}
$('aTable').addEventListener('click', e => { const b = e.target.closest('button[data-pdf]'); if (!b) return; const t = adminTrips().find(x => x.id === b.dataset.pdf); if (t) tripPdf(t) });
$('pdfMonth').addEventListener('click', async () => {
  const L = adminTrips(); if (!L.length) return setMsg('aMsg', 'err', tr('pdfNone'));
  const btn = $('pdfMonth'); btn.disabled = true;
  try {
    await loadPdfLib(); const out = await PDFLib.PDFDocument.create();
    for (const c of statementPages(L)) await addCanvas(out, c);
    for (let i = 0; i < L.length; i++) { setMsg('aMsg', '', tr('pdfWorking', i + 1, L.length)); const F = await getForm(L[i]); await addCanvas(out, await tripSheet(L[i], F)); if (F) await addForm(out, F) }
    await savePdf(out, 'TripPack' + perFile() + '.pdf'); setMsg('aMsg', 'ok', tr('pdfDone'))
  } catch (e) { setMsg('aMsg', 'err', tr('pdfFail', e.message || e)) } finally { btn.disabled = false }
});



/* ---------- payment request (one page per project code) ---------- */
function words(n) {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'], b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const h = x => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 < 20 ? a[x % 100] : b[Math.floor(x % 100 / 10)] + (x % 10 ? '-' + a[x % 10] : ''));
  if (!n) return 'Zero'; let out = [], i = 0; const u = ['', ' Thousand', ' Million', ' Billion'];
  while (n > 0) { const c = n % 1000; if (c) out.unshift(h(c) + u[i]); n = Math.floor(n / 1000); i++ } return out.join(' ')
}
const amountWords = v => { const p = Math.round(v * 100), e = Math.floor(p / 100), c = p % 100; return words(e) + ' Egyptian Pounds' + (c ? ' and ' + words(c) + ' Piasters' : '') + ' Only.' };
const n2 = v => (+v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function perRange() {
  const [yy, mm] = $('aMonth').value.split('-').map(Number), last = new Date(yy, mm, 0).getDate(), p = $('aPeriod').value, f = d => String(d).padStart(2, '0') + '/' + String(mm).padStart(2, '0') + '/' + yy;
  return p === 'h1' ? f(1) + ' – ' + f(15) : p === 'h2' ? f(16) + ' – ' + f(last) : f(1) + ' – ' + f(last)
}
// drawn on the OHF Payment Request layout (US Letter, coordinates in points as in the original form)
function payPage(prog, L) {
  const k = 2.5, { c, g } = page(612 * k, 792 * k), ink = '#000'; g.direction = 'ltr';
  const AR = 'Arial, "Liberation Sans", Helvetica, sans-serif', TM = '"Times New Roman", "Liberation Serif", Times, serif';
  const setF = (size, o = {}) => { g.font = (o.italic ? 'italic ' : '') + (o.bold ? 'bold ' : '') + (size * k) + 'px ' + (o.times ? TM : AR) };
  const W = (t, size, o = {}) => { setF(size, o); return g.measureText(t).width / k };
  const hl = (x1, y, x2, w = 0.7) => { g.fillStyle = ink; g.fillRect(x1 * k, (y - w / 2) * k, (x2 - x1) * k, w * k) };
  const T = (t, x, y, size = 9, o = {}) => { t = String(t ?? ''); setF(size, o); g.fillStyle = ink; g.textBaseline = 'middle'; g.textAlign = o.align || 'left'; g.fillText(t, x * k, y * k); const w = g.measureText(t).width / k, x0 = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x; if (o.ul) hl(x0, y + size * 0.55, x0 + w, 0.6); return x0 + w };
  const wrap = (t, size, o, maxW) => { setF(size, o); return lines(g, t, maxW * k, 3) };
  const box = (x1, y1, x2, y2, fill) => { if (fill) { g.fillStyle = fill; g.fillRect(x1 * k, y1 * k, (x2 - x1) * k, (y2 - y1) * k) } g.strokeStyle = ink; g.lineWidth = 0.75 * k; g.strokeRect(x1 * k, y1 * k, (x2 - x1) * k, (y2 - y1) * k) };
  const vat = PAYEE.vat === undefined || PAYEE.vat === '' ? 14 : +PAYEE.vat, wht = +PAYEE.wht || 0;
  const groups = {}; L.forEach(t => { const kk = normCode(t.pcode) || '—'; (groups[kk] = groups[kk] || []).push(t) });
  const sub = L.reduce((s2, t) => s2 + t.calc.total, 0), vv = Math.round(sub * vat) / 100, tot = sub + vv, wv = Math.round(sub * wht) / 100, net = tot - wv, rng = perRange();
  const n0 = v => (+v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const d = new Date(), today = String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
  g.strokeStyle = ink; g.lineWidth = 0.75 * k; g.strokeRect(24 * k, 24 * k, 564 * k, 744 * k);
  T('Om Habibeh Foundation', 306, 40, 14, { bold: true, align: 'center', ul: true });
  T('Payment Request', 306, 56, 14, { bold: true, align: 'center', ul: true });
  T('Pay to the Order of (Payee): ' + (PAYEE.payee || P.supplier || ''), 42, 79, 9, { bold: true });
  T(today, 549, 79, 9, { bold: true, align: 'right', ul: true }); T('Date: ', 549 - W(today, 9, { bold: true }), 79, 9, { bold: true, align: 'right' });
  let x = T('Amount: ', 42, 102, 9, { bold: true }); x = T(amountWords(net) + ' ', x, 102, 9, { ul: true }); x = T('(EGP', x, 102, 9, { bold: true }); x = T(n0(net), x, 102, 12, { bold: true }); T(')', x, 102, 12, { bold: true });
  x = T('Purpose of Payment: ', 42, 123, 9, { bold: true });
  wrap('Vehicle rental with drivers – ' + prog + ' – period ' + rng + ' (' + L.length + ' trips), as per the attached statement and trip logs.', 9, {}, 549 - x).forEach((ln, i) => T(ln, x, 123 + i * 11, 9));
  hl(41, 152, 571, 1.6);
  x = T('Requestor', 42, 168, 9, { bold: true, italic: true }); x = T(':  ', x, 168, 9, { bold: true }); T((ME && ME.name) || '', x, 167, 9, { bold: true }); hl(x, 172.5, 408, 0.6);
  T('Signature: ', 439, 168, 9, { bold: true }); hl(498, 172.5, 538, 0.6);
  T('√', 60, 193, 16, { times: true }); T('I hereby confirm receiving the service/goods in a good condition as requested.', 73, 193, 9, { bold: true });
  x = T('Special Note', 79, 207, 9); hl(x, 211.5, 553, 0.6);
  x = T('(Attach all applicable supporting documentation and references to invoice number & date):', 60, 228, 9, { bold: true }); hl(x + 2, 232.5, 560, 0.6);
  hl(41, 248, 571, 1.6);
  T('Indicate Form of Payment:   (', 42, 264, 9, { bold: true }); T(') Check', 186, 264, 9, { bold: true }); T('(', 295, 264, 9, { bold: true }); T(') Wire Transfer*', 367, 264, 9, { bold: true }); T('(', 475, 264, 9, { bold: true }); T(') Cash', 511, 264, 9, { bold: true });
  T('* If wire payment is requested, the following information is required, where applicable:', 42, 285, 9, { bold: true });
  const kv = (lab, v, xx, y) => { const e = T(lab + ' ', xx, y, 9, { bold: true }); T(v || '', e, y, 9, { bold: true }) };
  kv('Bank Name:', PAYEE.bank, 42, 308); kv('Bank Account Number:', PAYEE.acct, 305, 308);
  kv('Bank Address:', PAYEE.addr, 42, 330); kv('IBAN:', PAYEE.iban, 307, 330);
  kv('Name on Account:', PAYEE.acctName, 42, 350); kv('Bank ABA Number or SWIFT Code:', PAYEE.swift, 295, 350);
  T('Coding Information:', 42, 371, 9, { bold: true });
  const X = [42, 120, 191, 269, 319, 368, 496, 574], mid = i => (X[i] + X[i + 1]) / 2;
  const cellRow = (y1, y2, fill) => { for (let i = 0; i < 7; i++) box(X[i], y1, X[i + 1], y2, fill) };
  const multi = (t, i, y1, y2, size, o = {}) => { const Lx = wrap(t, size, o, X[i + 1] - X[i] - 6), lh = size * 1.12, y0 = (y1 + y2) / 2 - (Lx.length - 1) * lh / 2; Lx.forEach((ln, j) => T(ln, mid(i), y0 + j * lh, size, { ...o, align: 'center' })) };
  cellRow(377, 397, '#d9d9d9');
  ['Project code', 'Grant Code', 'Budget Line item', 'Cost element', 'Sub-line item', 'Description', 'Amount'].forEach((h, i) => multi(h, i, 377, 397, 9, { bold: true }));
  let y = 397;
  Object.keys(groups).sort().forEach(gc => { const G = groups[gc], am = G.reduce((s2, t) => s2 + t.calc.total, 0); cellRow(y, y + 27);
    multi(prog, 0, y, y + 27, 9); multi(gc, 1, y, y + 27, 9); multi(PAYEE.bline || '', 2, y, y + 27, 11); multi(PAYEE.cost || '', 3, y, y + 27, 9);
    multi('Vehicle rental with drivers – ' + G.length + ' trips (' + rng + ')', 5, y, y + 27, 8); T(n0(am), mid(6), y + 13.5, 10, { bold: true, align: 'center' }); y += 27 });
  cellRow(y, y + 16, '#e8e8e8'); T('Total', mid(0), y + 8, 11, { times: true, align: 'center' }); T(n0(sub), mid(6), y + 8, 12, { bold: true, align: 'center' }); y += 16;
  if (vat) { cellRow(y, y + 16); T('VAT ' + vat + '%', mid(0), y + 8, 9, { bold: true, align: 'center' }); T(n0(vv), mid(6), y + 8, 10, { bold: true, align: 'center' }); y += 16 }
  if (wht) { cellRow(y, y + 16); T('WHT ' + wht + '%', mid(0), y + 8, 9, { bold: true, align: 'center' }); T('(' + n0(wv) + ')', mid(6), y + 8, 10, { bold: true, align: 'center' }); y += 16 }
  if (!vat && !wht) { cellRow(y, y + 14); y += 14 }
  cellRow(y, y + 22); T('NET', mid(0), y + 11, 11, { bold: true, align: 'center' }); T(n0(net), mid(6), y + 11, 12, { bold: true, align: 'center' }); y += 22;
  y += 25;
  T('Department Head Approval', 42, y, 9); T('Name:', 162, y, 9); T('Signature:', 351, y, 9); hl(157, y + 9, 338); hl(404, y + 9, 575); T('Date:', 162, y + 18, 9);
  y += 41; T('Finance Reviewer:', 60, y, 9); T('Name', 162, y, 9); T('Signature:', 351, y, 9); hl(157, y + 5, 338); hl(404, y + 5, 575); T('Date', 162, y + 14, 9);
  y += 28; const B = [37, 157, 338, 575];
  [[y, y + 31], [y + 31, y + 54], [y + 54, y + 72]].forEach(([a1, a2], r) => { for (let i = 0; i < 3; i++) box(B[i], a1, B[i + 1], a2, i === 0 && r !== 1 ? '#f2f2f2' : null) });
  T('Approved By:', 42, y + 26, 9); T('CFO:', 162, y + 16, 9, { ul: true }); T('General Manager:', 354, y + 16, 9, { ul: true });
  T('Signature', 162, y + 43, 9); T('Signature', 352, y + 43, 9); T('Date approved:', 42, y + 67, 9);
  const yb = Math.max(y + 83, 739); T('Original – Finance', 572, yb, 9, { bold: true, align: 'right' }); T('Copy – Requesting Department', 572, yb + 11, 9, { bold: true, align: 'right' });
  return c
}
$('payReq').addEventListener('click', async () => {
  const L = adminTrips(); if (!L.length) return setMsg('aMsg', 'err', tr('pdfNone'));
  const btn = $('payReq'); btn.disabled = true;
  try {
    await loadPdfLib(); const out = await PDFLib.PDFDocument.create(), by = {};
    L.forEach(t => { const k = normCode(t.prog) || '—'; (by[k] = by[k] || []).push(t) });
    for (const k of Object.keys(by).sort()) { await addCanvas(out, payPage(k, by[k]), [612, 792]); for (const c of statementPages(by[k])) await addCanvas(out, c) }
    await savePdf(out, 'PaymentRequest' + perFile() + '.pdf'); setMsg('aMsg', 'ok', tr('payDone', Object.keys(by).length))
  } catch (e) { setMsg('aMsg', 'err', tr('pdfFail', e.message || e)) } finally { btn.disabled = false }
});
const PF = ['payee', 'bank', 'acct', 'iban', 'addr', 'swift', 'acctName', 'bline', 'cost', 'vat', 'wht'];
function fillPayee() { PF.forEach(k => { const el = $('py_' + k); if (el && document.activeElement !== el) el.value = PAYEE[k] ?? (k === 'vat' ? 14 : '') }) }
$('pySave').addEventListener('click', async () => { const D = {}; PF.forEach(k => D[k] = $('py_' + k).value.trim()); try { await setDoc(doc(db, 'config', 'payee'), D); setMsg('pyMsg', 'ok', tr('saved')) } catch (e) { setMsg('pyMsg', 'err', tr('pricesFail', e.code || e.message)) } });

/* ---------- automatic reading of the approval form (OCR) ---------- */
// The system's form PDF holds no text (it is drawn), so page 1 is rendered with pdf.js and read with
// Tesseract (English): request no., visit date, car type and requested times. The result is a
// suggestion stored as autoCheck; a person still confirms it with "Matches the form" / "Does not match".
const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error(src)); document.head.appendChild(s) });
let pdfjsLoad = null, ocrWorker = null;
const loadPdfjs = () => pdfjsLoad || (pdfjsLoad = loadScript('ocr/pdf.min.js').then(() => { pdfjsLib.GlobalWorkerOptions.workerSrc = 'ocr/pdf.worker.min.js' }).catch(e => { pdfjsLoad = null; throw e }));
async function formCanvas(F, scale = 2.6) {
  if (F.type === 'pdf') {
    await loadPdfjs(); const pdf = await pdfjsLib.getDocument({ data: await bytesOf(F.data) }).promise, pg = await pdf.getPage(1), vp = pg.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: g, viewport: vp }).promise; return c
  }
  const im = await loadImg(F.data), c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); return c
}
async function getOcr() {
  if (ocrWorker) return ocrWorker;
  if (!window.Tesseract) await loadScript('ocr/tesseract.min.js');
  ocrWorker = await Tesseract.createWorker('eng', 1, { workerPath: 'ocr/worker.min.js', corePath: 'ocr/', langPath: 'ocr', gzip: true, workerBlobURL: false });
  return ocrWorker
}
let araWorker = null;
async function getAra() {
  if (araWorker) return araWorker; await getOcr();
  araWorker = await Tesseract.createWorker(['ara', 'eng'], 1, { workerPath: 'ocr/worker.min.js', corePath: 'ocr/', langPath: 'ocr', gzip: true, workerBlobURL: false });
  await araWorker.setParameters({ tessedit_pageseg_mode: '7' }); return araWorker
}
const ocrWords = d => d.words?.length ? d.words : (d.blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => (p.lines || []).flatMap(l => l.words || [])));
// The Arabic values sit in the middle of their row: find the English label with the English pass, then read
// just that strip in Arabic (destination, start place, end place).
async function readArabic(cv, data) {
  const W = ocrWords(data), out = {}, w = await getAra(), strip1 = async (x0, y0, x1, y1, k) => {
    x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); const c = document.createElement('canvas'), wd = Math.max(1, Math.round(x1 - x0)), ht = Math.max(1, Math.round(y1 - y0)); c.width = wd * k; c.height = ht * k; const g2 = c.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(cv, x0, y0, wd, ht, 0, 0, wd * k, ht * k);
    const r = await w.recognize(c); return (r.data.text || '').replace(/\s+/g, ' ').trim()
  }, strip = async (x0, y0, x1, y1) => { const a = await strip1(x0, y0, x1, y1, 1); if (okText(a)) return a; const b = await strip1(x0, y0, x1, y1, 2); return okText(b) ? b : a };
  const right = cv.width * 0.80, left = cv.width * 0.19, find = re => W.find(x => re.test(x.text || '') && x.bbox.x0 < cv.width * 0.3);
  const dir = find(/^Direction$/i), u = dir ? dir.bbox.y1 - dir.bbox.y0 : cv.height / 120;
  // value strip of a labelled row: from the end of the English label to where the Arabic label starts
  const row = async (re, below = 1.3) => {
    const lab = find(re); if (!lab) return; const b = lab.bbox, same = W.filter(x => Math.abs(x.bbox.y0 - b.y0) < u * 0.8 && x.bbox.x0 < cv.width * 0.33), x1 = Math.max(b.x1, ...same.map(x => x.bbox.x1));
    return strip(Math.max(left, x1 + u * 0.6), b.y0 - u * 0.6, right, b.y1 + u * below)
  };
  out.dest = await row(/^Direction$/i); out.purpose = await row(/^Purpose$/i); out.pass = await row(/^Names$/i, 0.6); out.project = await row(/^Project$/i, 0.6);
  // start / end place: the value sits on the line above each "Time:" label (the "Place:" label itself is often missed)
  const times = W.filter(x => /^Time:?$/i.test(x.text || '')).sort((p, q) => p.bbox.y0 - q.bbox.y0);
  for (const [i, k] of [[0, 'from'], [1, 'to']]) { const t = times[i]; if (!t) continue; const b = t.bbox; out[k] = await strip(b.x1 + u * 2, b.y0 - u * 2.5, right - u * 3, b.y0 - u * 0.1) }
  // drop noise: edges that are not letters/digits, and results with no real word in them
  for (const k of Object.keys(out)) out[k] = okText(out[k]);
  return out
}
// keep a text read from the form only if it is made of real words; otherwise leave the field empty for a person to fill
const SHORT_AR = new Set(['في', 'من', 'عن', 'مع', 'أو', 'او', 'ثم', 'كل', 'حي', 'بر', 'يد', 'ست', 'دي']);
const goodTok = w => /^[\u0621-\u064A]{2,}$/.test(w) ? !/ة./.test(w) && !/(.)\1\1/.test(w) && !/^[ةىؤ]/.test(w) && !/^(.)\1/.test(w) && (w.length > 2 || SHORT_AR.has(w)) : /^[A-Za-z][a-z]{2,}$|^[A-Z]{2,}$|^\d{1,4}$/.test(w);
function okText(s) { s = String(s || '').replace(/[()"'«»:؛،,.\-–|\\/_]+/g, ' ').replace(/\s+/g, ' ').trim(); const T = s.split(' ').filter(Boolean); if (!T.length) return ''; const all = T.join('').length, good = T.filter(goodTok), gl = good.join('').length; return gl / all >= 0.8 && good.some(w => w.length >= 3) ? good.join(' ') : '' }
const normAr = s => String(s ?? '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ًٌٍَُِّْـ]/g, '').replace(/[^\u0600-\u06FFa-z0-9\s]/gi, ' ').replace(/\s+/g, ' ').trim();
// best destination in the contract price list for a text read from the form
function matchPlace(txt) {
  const T = normAr(txt).split(' ').filter(w => w.length > 1); if (!T.length) return null; let best = null, sc = 0;
  for (const d of P.dest) { if (d[1].includes('الساعة الفردية')) continue; const N = normAr(d[1] + ' ' + d[0]).split(' '), hit = T.filter(w => N.some(n => n === w || (w.length > 3 && (n.startsWith(w) || w.startsWith(n))))).length, s = hit / T.length + hit * 0.01; if (s > sc) { sc = s; best = d } }
  return best && sc >= 0.6 ? { c: best[0], n: best[1] } : null
}
const to24 = (h, m, ap) => { h = +h % 12 + (/p/i.test(ap) ? 12 : 0); return String(h).padStart(2, '0') + ':' + m };
const digits = s => String(s ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '');
function parseForm(txt) {
  const T = txt.replace(/[|]/g, ' '), r = {};
  let m = T.match(/Foundation\s+(\d{3,7})\b/i) || T.slice(0, 600).match(/(?:^|\s)(\d{3,7})(?=\s|$)/m); if (m) r.bill = m[1];
  m = T.match(/Date\s*of\s*visit\D{0,20}(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4})/i); if (m) r.date = m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  m = T.match(/Car\s*type\s+([A-Za-z]+)/i); if (m) r.car = m[1];
  const tm = [...T.matchAll(/(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)\b/gi)].map(x => to24(x[1], x[2], x[3])); if (tm[0]) r.t1 = tm[0]; if (tm[1]) r.t2 = tm[1];
  return r
}
function judge(t, f) {
  const diffs = []; let unread = false;
  if (!f.bill) unread = true; else if (!digits(t.req)) diffs.push('d_nobill'); else if (digits(t.req) !== digits(f.bill)) diffs.push('d_bill');
  if (!f.date) unread = true; else if (f.date !== t.date) diffs.push('d_date');
  if (f.car) { const mic = /micro|mini|bus/i.test(f.car); if (mic !== (+t.ctype === 2)) diffs.push('d_car') }
  if (f.place && t.mode !== 'hour' && (t.places || []).length && !(t.places || []).some(p => p.c === f.place.c && p.n === f.place.n)) diffs.push('d_dest');
  return { ...f, diffs, res: diffs.length ? 'diff' : unread ? 'unread' : 'ok', at: Date.now() }
}
async function autoCheck(t, F) {
  F = F || await getForm(t); if (!F) throw new Error('form');
  const w = await getOcr(), cv = await formCanvas(F), { data } = await w.recognize(cv), f = parseForm(data.text || '');
  try { Object.assign(f, await readArabic(cv, data)); if (f.dest) f.place = matchPlace(f.dest) } catch { }
  const r = judge(t, f);
  try { await updateDoc(doc(db, 'trips', t.id), { autoCheck: r }) } catch { }
  t.autoCheck = r; return r
}
const autoTag = t => { const a = t.autoCheck; if (!a) return ''; const k = a.res === 'ok' ? ['ok', 'ocrOk'] : a.res === 'diff' ? ['bad', 'ocrDiff'] : ['warn', 'ocrUnread']; return `<span class="tag ${k[0]}">${esc(tr(k[1]))}</span>${a.diffs?.length ? '<br><span class="note">' + esc(a.diffs.map(d => tr(d)).join(tr('sep'))) + '</span>' : ''}` };
function drawOcr(t) {
  const a = t.autoCheck; if (!a) { $('ocrOut').innerHTML = ''; return }
  const ok = (v, good) => v ? (good ? ' ✓' : ' ✗') : '';
  const rows = [[tr('oBill'), a.bill, t.req, a.bill && digits(a.bill) === digits(t.req)], [tr('oDate'), a.date, t.date, a.date === t.date], [tr('oCar'), a.car, tyName(t.ctype), a.car && !a.diffs.includes('d_car')], [tr('ptStart'), [a.from, a.t1].filter(Boolean).join(' – '), [t.fromPl, t.t1].filter(Boolean).join(' – '), null], [tr('ptEnd'), [a.to, a.t2].filter(Boolean).join(' – '), [t.toPl, t.t2].filter(Boolean).join(' – '), null], [tr('bkDest'), a.dest, placesTxt(t), a.place ? !a.diffs.includes('d_dest') : null]];
  $('ocrOut').innerHTML = `<div class="row" style="margin-top:6px">${autoTag(t)}</div><table class="ocrt"><thead><tr><th>${esc(tr('oField'))}</th><th>${esc(tr('oForm'))}</th><th>${esc(tr('oLog'))}</th></tr></thead><tbody>${rows.map(([k, f, l, g]) => `<tr><td>${esc(k)}</td><td dir="auto">${esc(f || tr('unread'))}${g === null ? '' : esc(ok(f, g))}</td><td dir="auto">${esc(l || '—')}</td></tr>`).join('')}</tbody></table>`;
  $('ocrNote').textContent = tr('ocrHint');
  if (a.res === 'diff' && !$('cmpNote').value) $('cmpNote').value = a.diffs.map(d => tr(d)).join(tr('sep'))
}
async function runOcr(t, F) {
  $('ocrRun').disabled = true; $('ocrNote').textContent = tr('ocrWorking');
  try { await autoCheck(t, F); if (cmpTrip === t) drawOcr(t) } catch { if (cmpTrip === t) $('ocrNote').textContent = tr('ocrFail') } finally { $('ocrRun').disabled = false }
}
$('ocrRun').addEventListener('click', () => cmpTrip && runOcr(cmpTrip, cmpForm));
$('ocrAll').addEventListener('click', async () => {
  const L = adminTrips().filter(t => t.hasForm && !t.autoCheck); if (!L.length) return setMsg('aMsg', 'ok', tr('ocrAllNone'));
  const b = $('ocrAll'); b.disabled = true; let n = 0;
  for (const t of L) { setMsg('aMsg', '', tr('ocrAllWorking', ++n, L.length)); try { await autoCheck(t) } catch { } }
  b.disabled = false; setMsg('aMsg', 'ok', tr('ocrAllDone', L.length)); drawAdmin()
});


/* ---------- weekly bookings ---------- */
// A booking = an approved car request for a coming day. The admin uploads the approval forms; the app reads
// each one (same OCR as the comparison), creates bookings/BK<bill>, and keeps the form in forms/BK<bill>.
// The company (role 'company') sees the week, confirms and fills in driver and vehicle; the employee picks
// the booking when logging the trip, so the trip carries the booking id and the same approval form.
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d) };
const weekStart = s => { const d = new Date(s + 'T12:00:00'); return addDays(s, -((d.getDay() + 1) % 7)) }; // weeks start on Saturday
const dayName = s => new Date(s + 'T12:00:00').toLocaleDateString(LANG === 'ar' ? 'ar-EG' : 'en-GB', { weekday: 'long' });
$('wkDate').value = weekStart(today());
let wkUnsub = [];
function subWeek() {
  wkUnsub.forEach(f => f()); wkUnsub = []; const s = weekStart($('wkDate').value || today()), e = addDays(s, 6); $('wkDate').value = s;
  wkUnsub.push(onSnapshot(query(collection(db, 'bookings'), where('date', '>=', s), where('date', '<=', e)), q => { wkBk = q.docs.map(d => ({ id: d.id, ...d.data() })); drawWeek() }, () => setMsg('bkMsg', 'err', tr('readFail'))));
  if (ROLE === 'admin' || ROLE === 'viewer' || ROLE === 'company') wkUnsub.push(onSnapshot(query(collection(db, 'trips'), where('date', '>=', s), where('date', '<=', e)), q => { wkTrips = q.docs.map(d => ({ id: d.id, ...d.data() })); drawWeek() }, () => { }));
  unsub.push(() => wkUnsub.forEach(f => f()));
}
$('wkDate').addEventListener('change', () => { if (ME) subWeek() });
$('wkPrev').addEventListener('click', () => { $('wkDate').value = addDays(weekStart($('wkDate').value || today()), -7); if (ME) subWeek() });
$('wkNext').addEventListener('click', () => { $('wkDate').value = addDays(weekStart($('wkDate').value || today()), 7); if (ME) subWeek() });
const bkTrip = b => wkTrips.find(t => t.booking === b.id) || wkTrips.find(t => digits(t.req) && digits(t.req) === digits(b.bill) && t.date === b.date);
const bkSorted = () => [...wkBk].sort((x, y) => (x.date + (x.t1 || '')).localeCompare(y.date + (y.t1 || '')));
function drawWeek() {
  if (!ME || !(ROLE === 'admin' || ROLE === 'viewer' || ROLE === 'company')) return;
  const ws = weekStart($('wkDate').value || today()); $('wkRange').textContent = tr('wkRange', '\u2066' + ws + '\u2069', '\u2066' + addDays(ws, 6) + '\u2069');
  const L = bkSorted(), staff = ROLE !== 'company', td = today();
  const miss = staff ? L.filter(b => b.date < td && !bkTrip(b)).length : 0;
  $('bkFigs').innerHTML = [[tr('figBk'), L.length], [tr('figBkNew'), L.filter(b => b.status !== 'confirmed').length], ...(staff ? [[tr('figBkMiss'), miss], [tr('figBkEmp'), L.filter(b => !b.email).length]] : [])].map(fig).join('');
  $('bkTable').tHead.rows[0].cells[8].hidden = false;
  $('bkTable').tBodies[0].innerHTML = L.map(b => {
    const t = bkTrip(b), co = b.status === 'confirmed' ? `<span class="tag ok">${esc(tr('bkOk'))}</span><br><span class="note">${esc(tr('driver'))}: ${esc([b.driver, b.dPhone].filter(Boolean).join(' – ') || '—')}<br>${esc(tr('carNo'))}: ${esc(b.carNo || '—')}</span>${b.companyNote ? '<br><span class="note">' + esc(b.companyNote) + '</span>' : ''}` : `<span class="tag warn">${esc(tr('bkNew'))}</span>`;
    const tl = t ? `<span class="tag ok">${esc(tr('bkLogged'))}</span><br><span class="note">${esc(t.ref)}</span><br><button class="lk" data-bktrip="${esc(t.id)}">${esc(tr('bkTripPdf'))}</button>` : b.date < td ? `<span class="tag bad">${esc(tr('bkMissed'))}</span>` : `<span class="note">${esc(tr('bkNotLogged'))}</span>`;
    return `<tr><td class="n">${esc(dayName(b.date))}<br><span class="note">${esc(b.date)}</span></td><td>${esc(b.bill)}</td><td>${b.emp ? esc(b.emp) : `<span class="tag bad">${esc(tr('bkNeedEmp'))}</span>`}${b.pass ? '<br><span class="note">' + esc(b.pass) + '</span>' : ''}</td><td>${esc(b.from || '')}<br><span class="note" dir="ltr">${esc(b.t1 || '')}</span></td><td>${esc(b.to || '')}<br><span class="note" dir="ltr">${esc(b.t2 || '')}</span></td><td>${esc(b.dest || '')}${b.purpose ? '<br><span class="note">' + esc(b.purpose) + '</span>' : ''}</td><td>${esc(tyName(b.ctype))}</td><td>${co}</td><td>${tl}</td><td>${b.hasForm ? `<button class="lk" data-bkform="${esc(b.id)}">${esc(tr('bkForm'))}</button>` : ''}${ROLE === 'admin' || ROLE === 'company' ? `<button class="lk" data-bkedit="${esc(b.id)}">${esc(tr(ROLE === 'company' && b.status !== 'confirmed' ? 'bkConfirm' : 'edit'))}</button>` : ''}</td></tr>`
  }).join('') || `<tr><td colspan="10">${esc(tr('bkNone'))}</td></tr>`;
  labelCells($('bkTable'))
}
// match the employee from the passenger names read on the form
const toks = s => normAr(String(s ?? '').toLowerCase().replace(/[_\-.,]/g, ' ')).split(/\s+/).filter(w => w.length > 2);
const aliases = u => [u.name, ...String(u.alias || '').split(/[،,;\n]+/)].map(x => x.trim()).filter(Boolean);
function matchEmp(line) { const L = toks(line); let best = null, sc = 0; for (const u of users) { if (u.role === 'company') continue; for (const nm of aliases(u)) { const n = toks(nm), s = n.filter(w => L.includes(w)).length; if (n.length && s > sc && s >= Math.min(2, n.length)) { best = u; sc = s } } } return best }
function parseExtra(txt) {
  const r = {}; let m = txt.match(/Names\s*of\s*passengers\s+([^\n]+)/i);
  if (m) { const keep = []; for (const w of m[1].trim().split(/\s+/)) { if (!/^[A-Za-z][A-Za-z_.\-]*$/.test(w)) break; keep.push(w) } if (keep.length) r.pass = keep.join(' ').replace(/_/g, ' – ') }
  m = txt.match(/Phone\s*Number\s+(\+?\d[\d ]{6,14}\d)/i); if (m) r.phone = m[1].replace(/\s/g, '');
  // English free text followed by unreadable Arabic: keep the words up to the last capitalised one
  const eng = line => { const w = []; for (const x of line.trim().split(/\s+/)) { if (!/^[A-Za-z0-9][A-Za-z0-9&'_.,\-\/]*$/.test(x)) break; w.push(x) } let k = w.length; while (k > 0 && !/^[A-Z0-9]/.test(w[k - 1])) k--; return (k > 2 ? w.slice(0, k) : w).join(' ') };
  m = txt.match(/Purpose\s*of\s*visit\s+([^\n]+)/i); if (m) r.purpose = eng(m[1]);
  m = txt.match(/^\s*Project\s+([^\n]+)/im); if (m) r.project = eng(m[1]);
  m = txt.match(/Date\s*of\s*book\w*\D{0,20}(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4})/i); if (m) r.bookDate = m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  return r
}
$('bkFiles').addEventListener('change', async e => {
  const files = [...e.target.files]; if (!files.length) return; const bad = []; let n = 0, done = 0;
  for (const f of files) {
    setMsg('bkUpMsg', '', tr('bkReading', ++n, files.length));
    try {
      const F = await prepForm(f), w = await getOcr(), cv = await formCanvas(F), { data } = await w.recognize(cv), txt = data.text || '', p = parseForm(txt), x = parseExtra(txt);
      let ar = {}; try { ar = await readArabic(cv, data) } catch { } if (x.pass && !matchEmp(x.pass) && !x.pass.split(/\s+/).every(w => w.length >= 4)) x.pass = ''; for (const k of ['purpose', 'project']) if (x[k]) x[k] = okText(x[k]); const place = ar.dest ? matchPlace(ar.dest) : null, u = matchEmp((ar.pass || '') + ' ' + (x.pass || ''));
      const bill = digits(p.bill), id = bill ? 'BK' + bill : 'BK' + Date.now().toString(36).toUpperCase();
      const { id: _i, ...old } = wkBk.find(b => b.id === id) || {};
      const B = { bill: p.bill || '', date: p.date || old.date || '', t1: p.t1 || old.t1 || '', t2: p.t2 || old.t2 || '', ctype: p.car ? (/micro|mini|bus/i.test(p.car) ? 2 : 0) : (old.ctype ?? 0), email: u?.id || old.email || '', emp: u?.name || old.emp || '', pass: old.pass || ar.pass || x.pass || '', phone: x.phone || old.phone || '', dest: old.dest || ar.dest || '', place: old.place || place || null, from: old.from || ar.from || '', to: old.to || ar.to || '', purpose: old.purpose || ar.purpose || x.purpose || '', project: old.project || ar.project || '', bookDate: old.bookDate || x.bookDate || '', hasForm: true, status: old.status || 'new', created: old.created || Date.now(), by: ME.email };
      await setDoc(doc(db, 'forms', id), { ...F, email: B.email || ME.email, ref: id });
      await setDoc(doc(db, 'bookings', id), { ...old, ...B }); done++;
      if (B.date && (B.date < weekStart($('wkDate').value) || B.date > addDays(weekStart($('wkDate').value), 6))) { $('wkDate').value = weekStart(B.date); subWeek() }
    } catch (err) { bad.push(f.name + (err === 'big' ? ' (' + tr('fileBig') + ')' : err === 'bad' ? ' (' + tr('fileBad') + ')' : '')) }
  }
  e.target.value = ''; setMsg('bkUpMsg', bad.length ? 'err' : 'ok', tr('bkUpDone', done) + (bad.length ? ' ' + tr('bkUpFail', bad.join(tr('sep'))) : ''))
});
let bkCur = null;
function openBk(b) {
  bkCur = b; const co = ROLE === 'company';
  $('bkEditH').textContent = b ? tr('bkEditH', b.bill || b.id) : tr('bkNewH');
  $('bEmp').innerHTML = `<option value="">—</option>` + users.filter(u => u.role !== 'company').sort((x, y) => (x.name || '').localeCompare(y.name || '')).map(u => `<option value="${esc(u.id)}">${esc(u.name || u.id)}</option>`).join('');
  const v = b || {}; $('bBill').value = v.bill || ''; $('bDate').value = v.date || $('wkDate').value; $('bT1').value = v.t1 || ''; $('bT2').value = v.t2 || ''; $('bFrom').value = v.from || ''; $('bTo').value = v.to || ''; $('bPurpose').value = v.purpose || ''; $('bProj').value = v.project || ''; $('bBook').value = v.bookDate || ''; $('bType').value = String(v.ctype ?? 0); $('bEmp').value = v.email || ''; $('bDest').value = v.dest || ''; $('bPass').value = v.pass || ''; $('bPhone').value = v.phone || '';
  $('bDrv').value = v.driver || ''; $('bDPh').value = v.dPhone || ''; $('bCar').value = v.carNo || ''; $('bCoNote').value = v.companyNote || '';
  $('bkAdminF').querySelectorAll('input,select').forEach(i => i.disabled = co); $('bkSave').hidden = co; $('bkDel').hidden = co || !b; $('bkConfirm').hidden = !co && !b;
  setMsg('bkEditMsg', '', ''); $('bkEdit').hidden = false
}
$('bkAdd').addEventListener('click', () => openBk(null));
$('bkClose').addEventListener('click', () => $('bkEdit').hidden = true);
$('bkEdit').addEventListener('click', e => { if (e.target === $('bkEdit')) $('bkEdit').hidden = true });
$('bkTable').addEventListener('click', async e => {
  const ed = e.target.closest('button[data-bkedit]'), fm = e.target.closest('button[data-bkform]'), tp = e.target.closest('button[data-bktrip]');
  if (tp) { const t = wkTrips.find(x => x.id === tp.dataset.bktrip); if (!t) return; tp.disabled = true; setMsg('bkMsg', '', tr('pdfWorking', 1, 1));
    try { await loadPdfLib(); const out = await PDFLib.PDFDocument.create(), F = await getForm(t); await addCanvas(out, await tripSheet(t, F)); if (F) await addForm(out, F); await savePdf(out, 'TripLog' + String(t.req || t.ref).replace(/[^\w-]+/g, '') + '.pdf'); setMsg('bkMsg', 'ok', tr('pdfDone')) }
    catch (er) { setMsg('bkMsg', 'err', tr('pdfFail', er.message || er)) } finally { tp.disabled = false } return }
  if (ed) openBk(wkBk.find(b => b.id === ed.dataset.bkedit));
  if (fm) { const w = window.open('', '_blank'); try { const s = await getDoc(doc(db, 'forms', fm.dataset.bkform)); if (!s.exists()) throw 0; const u = URL.createObjectURL(await (await fetch(s.data().data)).blob()); if (w) w.location.href = u; else location.href = u } catch { if (w) w.close(); setMsg('bkMsg', 'err', tr('formLoad')) } }
});
const coFields = () => ({ driver: $('bDrv').value.trim(), dPhone: $('bDPh').value.trim(), carNo: $('bCar').value.trim(), companyNote: $('bCoNote').value.trim() });
$('bkSave').addEventListener('click', async () => {
  const bill = $('bBill').value.trim(), date = $('bDate').value; if (!bill || !date) return setMsg('bkEditMsg', 'err', tr('bkNeedBill'));
  const u = users.find(x => x.id === $('bEmp').value), id = bkCur?.id || 'BK' + (digits(bill) || Date.now().toString(36).toUpperCase());
  const B = { bill, date, t1: $('bT1').value, t2: $('bT2').value, ctype: +$('bType').value, email: u?.id || '', emp: u?.name || '', dest: $('bDest').value.trim(), place: matchPlace($('bDest').value) || null, from: $('bFrom').value.trim(), to: $('bTo').value.trim(), purpose: $('bPurpose').value.trim(), project: $('bProj').value.trim(), bookDate: $('bBook').value, pass: $('bPass').value.trim(), phone: $('bPhone').value.trim(), ...coFields(), hasForm: !!bkCur?.hasForm, status: bkCur?.status || 'new', created: bkCur?.created || Date.now(), by: ME.email };
  try { await setDoc(doc(db, 'bookings', id), B); setMsg('bkEditMsg', 'ok', tr('bkSaved')); setTimeout(() => $('bkEdit').hidden = true, 600) } catch (err) { setMsg('bkEditMsg', 'err', tr('actFail', err.code || err.message)) }
});
$('bkConfirm').addEventListener('click', async () => {
  if (!bkCur) return;
  try { await updateDoc(doc(db, 'bookings', bkCur.id), { ...coFields(), status: 'confirmed', confirmedBy: ME.name, confirmedAt: Date.now() }); setMsg('bkEditMsg', 'ok', tr('bkConfirmed')); setTimeout(() => $('bkEdit').hidden = true, 600) } catch (err) { setMsg('bkEditMsg', 'err', tr('actFail', err.code || err.message)) }
});
let bkDelArm = false;
$('bkDel').addEventListener('click', async () => { if (!bkCur) return; if (!bkDelArm) { bkDelArm = true; $('bkDel').textContent = tr('confirm'); return } bkDelArm = false; $('bkDel').textContent = tr('del'); try { await deleteDoc(doc(db, 'bookings', bkCur.id)); $('bkEdit').hidden = true } catch (err) { setMsg('bkEditMsg', 'err', tr('actFail', err.code || err.message)) } });
// week PDF for the company: schedule table, then every approval form
function tablePages(title, sub, head, rows, cols) {
  const W = 1754, H = 1240, M = 50, flex = W - 2 * M - cols.reduce((s, x) => s + x, 0), C = cols.map(x => x || Math.round(flex / cols.filter(y => !y).length)), per = 14, N = Math.max(1, Math.ceil(rows.length / per)), out = [];
  for (let p = 0; p < N; p++) {
    const { c, g } = page(W, H); g.fillStyle = '#1B365D'; g.fillRect(0, 0, W, 10);
    cellText(g, title, M, 30, W - 2 * M, 50, { size: 30, bold: true, align: 'center', pad: 0 }); cellText(g, sub, M, 78, W - 2 * M, 34, { size: 20, color: '#6b655d', align: 'center', pad: 0 });
    let y = 130, x = M;
    head.forEach((hd, i) => { const xx = RX(W, x, C[i]); g.fillStyle = '#1B365D'; g.fillRect(xx, y, C[i], 64); g.strokeStyle = '#fff'; g.strokeRect(xx, y, C[i], 64); cellText(g, hd, xx, y, C[i], 64, { size: 18, bold: true, color: '#fff', align: 'center', max: 2, pad: 6 }); x += C[i] }); y += 64;
    rows.slice(p * per, p * per + per).forEach((r, k) => { x = M; if (k % 2) { g.fillStyle = '#f4f2ee'; g.fillRect(M, y, W - 2 * M, 66) } r.forEach((v, i) => { const xx = RX(W, x, C[i]); g.strokeStyle = '#b9b3aa'; g.strokeRect(xx, y, C[i], 66); cellText(g, v ?? '', xx, y, C[i], 66, { size: 17, max: 3, pad: 6, align: [0, 2, 3, 4, 5].includes(i) ? 'center' : 'start' }); x += C[i] }); y += 66 });
    cellText(g, tr('pageN', p + 1, N), M, H - 50, W - 2 * M, 30, { size: 16, color: '#6b655d', align: 'center', pad: 0 }); out.push(c)
  }
  return out
}
$('bkPdf').addEventListener('click', async () => {
  const L = bkSorted(); if (!L.length) return setMsg('bkMsg', 'err', tr('bkNone'));
  const s = weekStart($('wkDate').value), e = addDays(s, 6), btn = $('bkPdf'); btn.disabled = true;
  try {
    await loadPdfLib(); const out = await PDFLib.PDFDocument.create();
    const rows = L.map((b, i) => [i + 1, dayName(b.date), b.date, b.bill, [b.from, b.t1].filter(Boolean).join(' – '), [b.to, b.t2].filter(Boolean).join(' – '), b.dest, tyName(b.ctype), b.emp, b.pass, b.phone, tr(b.status === 'confirmed' ? 'bkOk' : 'bkNew'), [b.driver, b.dPhone, b.carNo].filter(Boolean).join(' – ')]);
    for (const c of tablePages(tr('bkWeekTitle', s, e), tr('tripsN', L.length), tr('bkCols'), rows, [40, 100, 110, 100, 0, 0, 0, 110, 140, 0, 120, 110, 170])) await addCanvas(out, c);
    for (let i = 0; i < L.length; i++) { setMsg('bkMsg', '', tr('pdfWorking', i + 1, L.length)); const F = await getForm({ hasForm: L[i].hasForm, id: L[i].id }); if (F) await addForm(out, F) }
    await savePdf(out, 'Week' + s + '.pdf'); setMsg('bkMsg', 'ok', tr('pdfDone'))
  } catch (err) { setMsg('bkMsg', 'err', tr('pdfFail', err.message || err)) } finally { btn.disabled = false }
});
// trip form: pick one of my bookings to fill in the details
function fillPick() {
  if (!ME || ROLE === 'company') { $('pickBox').hidden = true; return }
  const used = new Set(mine.map(t => t.booking).filter(Boolean)), lo = addDays(today(), -60), hi = addDays(today(), 14);
  const L = myBk.filter(b => (b.date >= lo && b.date <= hi && !used.has(b.id)) || b.id === pickedBk?.id).sort((x, y) => x.date.localeCompare(y.date));
  $('pickBox').hidden = !L.length && !pickedBk;
  const keep = pickedBk?.id || '';
  $('pickBk').innerHTML = `<option value="">${esc(tr('pickNone'))}</option>` + L.map(b => `<option value="${esc(b.id)}">${esc(b.date + ' – ' + (b.bill || '') + ' – ' + (b.t1 || '') + (b.dest ? ' – ' + b.dest : ''))}</option>`).join('');
  $('pickBk').value = L.some(b => b.id === keep) ? keep : ''; if (!$('pickBk').value) pickedBk = null;
  $('pickNote').textContent = pickedBk ? tr('pickNote') : ''
}
$('pickBk').addEventListener('change', () => {
  const b = myBk.find(x => x.id === $('pickBk').value) || null; pickedBk = b; $('pickNote').textContent = b ? tr('pickNote') : '';
  if (!b && lastBk) unapplyBk(); applyBk(b); calc()
});
// going back to "trip without a booking" empties what the booking had filled in (fields the employee changed stay)
let lastBk = null;
function unapplyBk() {
  const b = lastBk; lastBk = null;
  [['req', b.bill], ['carNo', b.carNo], ['driver', b.driver], ['dPhone', b.dPhone], ['fromPl', b.from], ['toPl', b.to], ['t1', b.t1], ['t2', b.t2]].forEach(([id, v]) => { if (v && $(id).value === String(v)) $(id).value = '' });
  if (b.date && $('date').value === b.date) $('date').value = today();
  $('pickNote').textContent = ''
}
// typing the request number finds its booking: the employee's own, or an unassigned one that is then linked to him
$('req').addEventListener('change', async () => {
  const n = digits($('req').value); if (!n || !ME || ROLE === 'company' || (pickedBk && digits(pickedBk.bill) === n)) return;
  let b = myBk.find(x => digits(x.bill) === n);
  if (!b) try {
    const ref = doc(db, 'bookings', 'BK' + n), s = await getDoc(ref);
    if (s.exists() && !s.data().email) { await updateDoc(ref, { email: ME.email, emp: ME.name || ME.email, claimedAt: Date.now() }); b = { id: 'BK' + n, ...s.data(), email: ME.email } }
  } catch { }
  if (b) { pickedBk = b; applyBk(b); fillPick(); $('pickNote').textContent = tr('billLinked', b.bill || n); calc() }
});
// project / grant codes written on the approval form (e.g. "OH_CSCB / HH26") fill the two code fields
function bkCodes(b) { const t = String(b.project || '') + ' ' + String(b.purpose || ''), p = t.match(/\bOH[_\-][A-Z0-9_&\-]+/i), g = t.match(/\b(?:HH|AKF|AECID|UNICEF)[_\-]?\d+\b/i); return { prog: p ? normCode(p[0]).replace(/-/g, '_') : '', pcode: g ? normCode(g[0]) : '' } }
function applyBk(b) {
  if (b) lastBk = b;
  if (b) { if (!b.from && !$('fromPl').value) $('fromPl').value = tr('ohfPrem'); if (!b.to && !$('toPl').value) $('toPl').value = tr('ohfPrem') }
  if (b) { const k = bkCodes(b); if (k.prog) $('prog').value = k.prog; if (k.pcode) $('pcode').value = k.pcode }
  if (b) { $('req').value = b.bill || ''; if (b.date) $('date').value = b.date; $('ctype').value = String(b.ctype ?? 0); if (b.carNo) $('carNo').value = b.carNo; if (b.driver) $('driver').value = b.driver; if (b.dPhone) $('dPhone').value = b.dPhone; if (b.from) $('fromPl').value = b.from; if (b.to) $('toPl').value = b.to; if (b.t1 && !$('t1').value) $('t1').value = b.t1; if (b.t2 && !$('t2').value) $('t2').value = b.t2;
    const pl = b.place || (b.dest ? matchPlace(b.dest) : null), i = pl ? P.dest.findIndex(d => d[0] === pl.c && d[1] === pl.n) : -1; if (i >= 0) { $('mode').value = 'day'; $('destBox').hidden = false; $('afterWrap').hidden = false; $('center').value = pl.c; if (!picked.includes(i)) picked = [...picked, i]; drawVillages() } }
}

/* ---------- prices ---------- */
// Firestore can't hold nested arrays, so rows are stored as objects.
function toDoc(Q) { return { supplier: Q.supplier || '', extraHour: Q.extraHour || [0, 0, 0], km: Q.km || [0, 0, 0], rows: Q.dest.map(d => ({ c: d[0], n: d[1], s: d[2], u: d[3], m: d[4] })) } }
function fromDoc(D) { return { supplier: D.supplier || '', extraHour: D.extraHour || [0, 0, 0], km: D.km || [0, 0, 0], dest: (D.rows || []).map(r => [r.c, r.n, +r.s || 0, +r.u || 0, +r.m || 0]) } }
function drawPrices() {
  $('pSup').value = P.supplier || ''; [0, 1, 2].forEach(i => $('pX' + i).value = P.extraHour?.[i] ?? '');
  $('priceTable').tBodies[0].innerHTML = P.dest.map((d, i) => `<tr><td>${esc(cName(d[0]))}</td><td dir="rtl">${esc(d[1])}</td>${[2, 3, 4].map(k => `<td><input type="number" data-i="${i}" data-k="${k}" value="${esc(d[k])}" style="min-width:86px"></td>`).join('')}</tr>`).join('')
}
async function savePrices(Q) { try { await setDoc(doc(db, 'config', 'prices'), toDoc(Q)); setMsg('priceMsg', 'ok', tr('pricesOk')) } catch (e) { setMsg('priceMsg', 'err', tr('pricesFail', e.code || e.message)) } }
$('savePrices').addEventListener('click', () => { const Q = JSON.parse(JSON.stringify(P)); Q.supplier = $('pSup').value.trim(); Q.extraHour = [0, 1, 2].map(i => +$('pX' + i).value || 0); document.querySelectorAll('#priceTable input').forEach(e => Q.dest[+e.dataset.i][+e.dataset.k] = +e.value || 0); savePrices(Q) });
$('resetPrices').addEventListener('click', () => savePrices(JSON.parse(JSON.stringify(DEFAULT_PRICES))));

applyLang();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
