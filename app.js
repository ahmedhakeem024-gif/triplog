import { firebaseConfig } from './config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, updatePassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { DEFAULT_PRICES } from './prices.js';
import { DICT, CENTER_EN } from './i18n.js';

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
  ['lMsg', 'msg', 'myMsg', 'uMsg', 'aMsg', 'recMsg', 'priceMsg', 'setMsg', 'pwMsg'].forEach(i => { $(i).textContent = ''; $(i).className = 'msg' });
  if (ME) $('who').textContent = whoLine();
  fillCenters(); drawPrices(); calc(); drawMine(); drawUsers(); drawAdmin(); drawRec(); fillMapOpts();
  if (!$('receipt').hidden && lastReceipt) showReceipt(lastReceipt);
}
$('langBtn').addEventListener('click', () => { LANG = LANG === 'ar' ? 'en' : 'ar'; ls.set('ohf_lang', LANG); applyLang() });

/* ---------- firebase ---------- */
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

let P = DEFAULT_PRICES, ME = null, ROLE = null, mine = [], pool = [], users = [], picked = [], recRows = [], recHead = [], recOut = [], unsub = [], lastReceipt = null, recMonth = '';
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
    ME = { email, name: a.data().name || email }; ROLE = ['admin', 'viewer'].includes(a.data().role) ? a.data().role : 'employee';
  } catch (e) { showLogin(true); setMsg('lMsg', 'err', tr('verifyFail')); return }
  showLogin(false); start();
});
function showLogin(on) { $('t-login').hidden = !on; $('nav').hidden = on; if (on) document.querySelectorAll('main section:not(#t-login)').forEach(s => s.hidden = true); else show('new') }

function start() {
  const canView = ROLE === 'admin' || ROLE === 'viewer';
  $('adminTab').hidden = !canView; $('usersPanel').hidden = ROLE !== 'admin'; $('pricesPanel').hidden = ROLE !== 'admin';
  $('emp').value = ME.name; $('prog').value = $('prog').value || S.prog || ''; $('pcode').value = $('pcode').value || S.code || '';
  $('who').textContent = whoLine();
  unsub.push(onSnapshot(doc(db, 'config', 'prices'), s => { if (s.exists()) { const Q = fromDoc(s.data()); if (Q.dest.length) P = Q } fillCenters(); drawPrices(); calc(); drawAdmin() }, () => { }));
  unsub.push(onSnapshot(query(collection(db, 'trips'), where('email', '==', ME.email)), s => { mine = s.docs.map(d => ({ id: d.id, ...d.data() })); drawMine() }, () => { }));
  if (ROLE === 'admin') unsub.push(onSnapshot(collection(db, 'allowed'), s => { users = s.docs.map(d => ({ id: d.id, ...d.data() })); drawUsers() }, () => { }));
  if (canView) subMonth();
}
let monthUnsub = null;
function subMonth() { if (monthUnsub) monthUnsub(); monthUnsub = onSnapshot(query(collection(db, 'trips'), where('month', '==', $('aMonth').value)), s => { pool = s.docs.map(d => ({ id: d.id, ...d.data() })); drawAdmin() }, () => setMsg('aMsg', 'err', tr('readFail'))); unsub.push(() => monthUnsub && monthUnsub()) }

const whoLine = () => ME.name + ' – ' + ME.email + (ROLE === 'admin' ? tr('roleTag') : ROLE === 'viewer' ? tr('viewTag') : '');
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
function formTrip() { return { req: $('req').value.trim(), date: $('date').value, emp: $('emp').value.trim(), prog: $('prog').value.trim(), pcode: $('pcode').value.trim(), ctype: +$('ctype').value, carNo: $('carNo').value.trim(), driver: $('driver').value.trim(), t1: $('t1').value, t2: $('t2').value, o1: $('o1').value, o2: $('o2').value, mode: $('mode').value, after: +$('after').value || 0, places: picked.map(i => ({ c: P.dest[i][0], n: P.dest[i][1] })), sameArea: $('sameArea').checked, notes: $('notes').value.trim() } }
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

/* ---------- save trip ---------- */
$('tripForm').addEventListener('submit', async e => {
  e.preventDefault(); const t = formTrip(); const err = s => setMsg('msg', 'err', s);
  if (!ME) return err(tr('needLogin'));
  if (t.mode === 'day' && !t.places.length) return err(tr('needPlace'));
  if (t.o1 && t.o2 && +t.o2 < +t.o1) return err(tr('odoErr'));
  if (!ePad.inked) return err(tr('needEsig'));
  if (!dPad.inked) return err(tr('needSig'));
  const c = compute(t), ref = 'TR-' + t.date.slice(2).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const trip = { ...t, ref, month: t.date.slice(0, 7), email: ME.email, cost: Math.round(c.total), why: c.why, esig: ePad.data(), sig: dPad.data(), created: Date.now(), status: 'new', hasForm: !!FORM };
  $('save').disabled = true;
  // both writes are issued at once so that, offline, both are queued on the device
  const w = Promise.all([...(FORM ? [setDoc(doc(db, 'forms', ref), { ...FORM, email: ME.email, ref })] : []), setDoc(doc(db, 'trips', ref), trip)]);
  const res = await Promise.race([w.then(() => 'ok', e => e), new Promise(r => setTimeout(() => r('queued'), 5000))]);
  $('save').disabled = false;
  if (res !== 'ok' && res !== 'queued') return err(tr('saveFail', res.code || res.message || res));
  setMsg('msg', 'ok', res === 'ok' ? tr('savedOk') : tr('savedQ'));
  showReceipt(trip);
  ['req', 'carNo', 'driver', 't1', 't2', 'o1', 'o2', 'notes'].forEach(i => $(i).value = ''); $('after').value = 0; $('sameArea').checked = false; picked = []; drawVillages(); dPad.clear(); ePad.clear(); FORM = null; $('formFile').value = ''; $('formInfo').textContent = ''; calc();
});

/* ---------- receipt ---------- */
const placesTxt = t => t.mode === 'hour' ? tr('hourPlace') : (t.places || []).map(p => p.n).join(tr('sep'));
function receiptText(t) { return [tr('rcTitle'), tr('rcRef', t.ref), tr('rcReq', t.req), tr('rcDate', t.date, t.t1, t.t2), tr('rcCar', tyName(t.ctype) + (t.carNo ? ' ' + t.carNo : '')), tr('rcDrv', t.driver), tr('rcEmp', t.emp), tr('rcPl', placesTxt(t)), t.o1 && t.o2 ? tr('rcOdo', t.o1, t.o2, +t.o2 - +t.o1) : '', tr('rcCost', fmt(t.cost))].filter(Boolean).join('\n') }
function showReceipt(t) { lastReceipt = t; const tx = receiptText(t); $('rRef').textContent = t.ref; $('rTxt').textContent = tx; $('rTxt').dir = LANG === 'ar' ? 'rtl' : 'ltr'; $('rWa').href = 'https://wa.me/?text=' + encodeURIComponent(tx); $('rNote').textContent = tr('rNote'); $('receipt').hidden = false; $('receipt').scrollIntoView({ block: 'nearest' }) }
$('rCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('rTxt').textContent); $('rNote').textContent = tr('copied') } catch { $('rNote').textContent = tr('copyFail') } });
$('tripForm').addEventListener('input', () => $('receipt').hidden = true);

/* ---------- my trips ---------- */
const stTag = t => t.status === 'reviewed' ? `<span class="tag ok">${esc(tr('stRev'))}</span>` : `<span class="tag warn">${esc(tr('stNew'))}</span>`;
const fig = ([k, v]) => `<div class="fig"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
function drawMine() {
  const mo = $('month').value, L = mine.filter(t => (t.date || '').startsWith(mo)).sort((a, b) => (a.date + a.t1).localeCompare(b.date + b.t1)), tot = L.reduce((s, t) => s + (+t.cost || 0), 0);
  $('myFigs').innerHTML = [[tr('figTrips'), L.length], [tr('figTot'), money(tot)]].map(fig).join('');
  $('myTable').tBodies[0].innerHTML = L.map(t => `<tr><td class="n">${esc(t.date)}</td><td>${esc(t.ref)}<br><span class="note">${esc(t.req)}</span></td><td>${esc(tyName(t.ctype))} ${esc(t.carNo)}<br><span class="note">${esc(t.driver)}</span></td><td>${esc(placesTxt(t))}</td><td class="n"><span dir="ltr">${esc(t.t1)}–${esc(t.t2)}</span></td><td class="n">${esc(fmt(t.cost))}</td><td>${stTag(t)}</td><td><button class="lk" data-ref="${esc(t.ref)}">${esc(tr('resend'))}</button></td></tr>`).join('') || `<tr><td colspan="8">${esc(tr('noTrips'))}</td></tr>`;
  labelCells($('myTable'))
}
$('month').addEventListener('input', drawMine);
$('myTable').addEventListener('click', e => { const b = e.target.closest('button[data-ref]'); if (!b) return; const t = mine.find(x => x.ref === b.dataset.ref); if (t) { show('new'); showReceipt(t) } });

/* ---------- admin: users ---------- */
function drawUsers() {
  if (!ME) return;
  $('uTable').tBodies[0].innerHTML = users.sort((a, b) => a.id.localeCompare(b.id)).map(u => `<tr><td><span dir="ltr">${esc(u.id)}</span></td><td>${esc(u.name)}</td><td>${esc(tr(u.role === 'admin' ? 'roleAdm' : u.role === 'viewer' ? 'roleView' : 'roleEmp'))}</td><td>${u.id === ME.email ? '' : `<button class="lk" data-u="${esc(u.id)}">${esc(tr('del'))}</button>`}</td></tr>`).join('') || `<tr><td colspan="4">${esc(tr('noUsers'))}</td></tr>`;
  labelCells($('uTable'))
}
$('uAdd').addEventListener('click', async () => {
  const email = $('uEmail').value.trim().toLowerCase();
  if (!/^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(email)) return setMsg('uMsg', 'err', tr('emailBad'));
  try { await setDoc(doc(db, 'allowed', email), { name: $('uName').value.trim() || email, role: $('uRole').value, added: Date.now() }); setMsg('uMsg', 'ok', tr('added', email)); $('uEmail').value = ''; $('uName').value = '' }
  catch (e) { setMsg('uMsg', 'err', tr('addFail', e.code || e.message)) }
});
let uArm = null;
$('uTable').addEventListener('click', async e => { const b = e.target.closest('button[data-u]'); if (!b) return; const id = b.dataset.u; if (uArm !== id) { uArm = id; b.textContent = tr('confirm'); return } uArm = null; try { await deleteDoc(doc(db, 'allowed', id)) } catch (err) { setMsg('uMsg', 'err', tr('delFail')) } });

/* ---------- admin: trips ---------- */
const adminTrips = () => { const q = $('aq').value.trim(); return pool.filter(t => !q || [t.req, t.ref, t.emp, t.driver, t.carNo, placesTxt(t)].join(' ').includes(q)).map(t => ({ ...t, calc: compute(t) })).sort((a, b) => (a.date + a.t1).localeCompare(b.date + b.t1)) };
function drawAdmin() {
  if (ROLE !== 'admin' && ROLE !== 'viewer') return;
  const L = adminTrips(), tot = L.reduce((s, t) => s + t.calc.total, 0), byT = [0, 1, 2].map(i => L.filter(t => +t.ctype === i).reduce((s, t) => s + t.calc.total, 0));
  $('aFigs').innerHTML = [[tr('figCount'), L.length], [tr('figTot'), money(tot)], [tr('figVat'), money(tot * 1.14)], [tr('figNoForm'), L.filter(t => !t.hasForm).length], [tyName(0), fmt(byT[0])], [tyName(1), fmt(byT[1])], [tyName(2), fmt(byT[2])]].map(fig).join('');
  const img = (s, l, t) => typeof s === 'string' && s.startsWith('data:image/') ? '<span class="note">' + esc(l) + '</span><img class="sigimg" alt="' + esc(l) + '" data-cap="' + esc(l + ' – ' + t.ref + (t.req ? ' / ' + t.req : '')) + '" src="' + esc(s) + '">' : '';
  $('aTable').tBodies[0].innerHTML = L.map(t => `<tr><td class="n">${esc(t.date)}</td><td>${esc(t.ref)}<br><span class="note">${esc(t.req)}</span></td><td>${esc(t.emp)}<br><span class="note">${esc(t.prog)}${t.pcode ? ' – ' + esc(t.pcode) : ''}</span></td><td>${esc(tyName(t.ctype))} ${esc(t.carNo)}<br><span class="note">${esc(t.driver)}</span></td><td>${esc(placesTxt(t))}</td><td class="n"><span dir="ltr">${esc(t.t1)}–${esc(t.t2)}</span>${t.o1 && t.o2 ? '<br><span class="note">' + esc(+t.o2 - +t.o1) + ' ' + esc(tr('km')) + '</span>' : ''}</td><td class="n"><b>${esc(fmt(t.calc.total))}</b><br><span class="note">${esc(t.calc.why)}</span></td><td>${img(t.esig, tr('sigEmp') + ': ' + (t.emp || ''), t)}${img(t.sig, tr('sigDrv') + ': ' + (t.driver || ''), t)}</td><td>${t.hasForm ? `<button class="lk" data-form="${esc(t.id)}">${esc(tr('viewForm'))}</button>` : `<span class="tag bad">${esc(tr('noForm'))}</span>`}${ROLE === 'admin' ? `<br><button class="lk" data-attach="${esc(t.id)}">${esc(tr(t.hasForm ? 'replaceForm' : 'attachForm'))}</button>` : ''}</td><td>${stTag(t)}</td><td>${ROLE === 'admin' ? `<button class="lk" data-rev="${esc(t.id)}">${esc(tr(t.status === 'reviewed' ? 'unRev' : 'markRev'))}</button><button class="lk" data-del="${esc(t.id)}">${esc(tr('del'))}</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="11">${esc(tr('noTrips'))}</td></tr>`;
  labelCells($('aTable'))
}
$('aTable').addEventListener('click', e => { const im = e.target.closest('img.sigimg'); if (!im) return; $('sigBig').src = im.src; $('sigCap').textContent = im.dataset.cap || ''; $('sigView').hidden = false });
$('sigView').addEventListener('click', () => $('sigView').hidden = true);
let attachFor = null;
$('aTable').addEventListener('click', e => { const b = e.target.closest('button[data-attach]'); if (!b) return; attachFor = b.dataset.attach; $('adminForm').value = ''; $('adminForm').click() });
$('adminForm').addEventListener('change', async e => {
  const f = e.target.files[0], t = pool.find(x => x.id === attachFor); if (!f || !t) return;
  let F; try { F = await prepForm(f) } catch (x) { return setMsg('aMsg', 'err', tr(x === 'big' ? 'formBig' : 'formBad')) }
  try { await setDoc(doc(db, 'forms', t.id), { ...F, email: t.email, ref: t.ref, addedBy: ME.email }); await updateDoc(doc(db, 'trips', t.id), { hasForm: true }); setMsg('aMsg', 'ok', tr('formAttached', t.ref)) }
  catch (err) { setMsg('aMsg', 'err', tr('actFail', err.code || err.message)) }
});
$('aTable').addEventListener('click', async e => {
  const b = e.target.closest('button[data-form]'); if (!b) return; const w = window.open('', '_blank');
  try {
    const s = await getDoc(doc(db, 'forms', b.dataset.form)); if (!s.exists()) throw 0; const F = s.data();
    const blob = await (await fetch(F.data)).blob(), u = URL.createObjectURL(blob);
    if (w) w.location.href = u; else location.href = u;
  } catch { if (w) w.close(); setMsg('aMsg', 'err', tr('formLoad')) }
});
addEventListener('keydown', e => { if (e.key === 'Escape') $('sigView').hidden = true });
$('aMonth').addEventListener('input', () => { if (ROLE === 'admin' || ROLE === 'viewer') subMonth() }); $('aq').addEventListener('input', drawAdmin);
let delArm = null;
$('aTable').addEventListener('click', async e => {
  const r = e.target.closest('button[data-rev]'), d = e.target.closest('button[data-del]');
  try {
    if (r) { const t = pool.find(x => x.id === r.dataset.rev); await updateDoc(doc(db, 'trips', t.id), { status: t.status === 'reviewed' ? 'new' : 'reviewed' }) }
    if (d) { const id = d.dataset.del; if (delArm !== id) { delArm = id; d.textContent = tr('confirm'); return } delArm = null; await deleteDoc(doc(db, 'trips', id)) }
  } catch (err) { setMsg('aMsg', 'err', tr('actFail', err.code || err.message)) }
});
function download(name, text, type) { const b = new Blob([text], { type }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1500) }
function csv(rows) { return '\ufeff' + rows.map(r => r.map(v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v }).join(',')).join('\n') }
$('expAll').addEventListener('click', () => { const L = adminTrips(); download('TripLog' + $('aMonth').value + '.csv', csv([tr('csvAll'), ...L.map(t => [t.date, t.ref, t.req, t.emp, t.email, t.prog, t.pcode, tyName(t.ctype), t.carNo, t.driver, t.t1, t.t2, t.o1, t.o2, t.o1 && t.o2 ? +t.o2 - +t.o1 : '', placesTxt(t), Math.round(t.calc.base), Math.round(t.calc.extra), Math.round(t.calc.after), Math.round(t.calc.total), t.calc.why, t.hasForm ? '✓' : tr('noForm'), tr(t.status === 'reviewed' ? 'stRev' : 'stNew'), t.notes])]), 'text/csv') });
$('expCo').addEventListener('click', () => {
  const L = adminTrips(), tot = L.reduce((s, t) => s + t.calc.total, 0), mo = $('aMonth').value, E = Array(11).fill('');
  const rows = [[tr('stmtTitle', P.supplier || '', mo)], [], tr('csvCo')];
  L.forEach((t, i) => rows.push([i + 1, t.ref, t.req, t.date, t.t1, t.t2, tyName(t.ctype), t.carNo, t.driver, placesTxt(t), t.o1 && t.o2 ? +t.o2 - +t.o1 : '', t.calc.why, Math.round(t.calc.total)]));
  rows.push([], [...E, tr('stTot'), Math.round(tot)], [...E, tr('stVat'), (tot * 0.14).toFixed(2)], [...E, tr('stGrand'), (tot * 1.14).toFixed(2)]);
  download('Statement' + mo + '.csv', csv(rows), 'text/csv')
});

/* ---------- reconciliation ---------- */
const norm = s => String(s ?? '').trim().toLowerCase().replace(/[\s\-_/]+/g, '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const nName = s => String(s ?? '').trim().toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[\s.\-_]+/g, '');
const ST = { ok: 'ok', name: 'warn', date: 'bad', noTrip: 'bad', noReq: 'bad' };
function toDate(v) {
  if (v instanceof Date) return ymd(v); if (typeof v === 'number' && v > 20000) { const d = new Date(Math.round((v - 25569) * 864e5)); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0') }
  const s = String(v ?? '').trim(); let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0'); m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0'); return s
}
let rawHead = [];
function fillMapOpts() {
  if (!rawHead.length) return;
  recHead = rawHead.map((h, i) => h || tr('colN', i + 1));
  // guesses are tried in order, so the OHF car-request system's own headers (Bill, Visit Date, Employee, Direction) win
  const guess = res => { for (const re of res) { const g = recHead.findIndex(h => re.test(h)); if (g >= 0) return g } return -1 };
  const opts = (sel, res, opt) => { const keep = $(sel).value; $(sel).innerHTML = (opt ? `<option value="-1">${esc(tr('none'))}</option>` : '') + recHead.map((h, i) => `<option value="${i}">${esc(h)}</option>`).join(''); const g = guess(res); $(sel).value = keep !== '' && [...$(sel).options].some(o => o.value === keep) ? keep : g >= 0 ? g : (opt ? -1 : 0) };
  opts('mReq', [/^bill$/i, /bill/i, /رقم الطلب|رقم طلب/, /request/i, /^req/i]); opts('mDate', [/visit\s*date/i, /تاريخ الزيارة|تاريخ المأمورية/, /^date$/i, /تاريخ/, /date/i]); opts('mEmp', [/^employee$/i, /employee/i, /موظف/, /requester/i, /name/i, /اسم/]); opts('mPlace', [/^direction$/i, /direction/i, /وجهة|جهة/, /end\s*place/i, /destination|place/i, /مكان/], true)
}
$('recFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true }); const a = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true });
    const hi = a.findIndex(r => r.filter(x => String(x).trim()).length >= 2); rawHead = (a[hi] || []).map(h => String(h).trim()); recRows = a.slice(hi + 1).filter(r => r.some(x => String(x).trim()));
    ['mReq', 'mDate', 'mEmp', 'mPlace'].forEach(i => $(i).innerHTML = ''); fillMapOpts();
    $('mapBox').hidden = false; $('runRec').disabled = false; setMsg('recMsg', 'ok', tr('recRead', recRows.length))
  } catch (err) { setMsg('recMsg', 'err', tr('recFail')) }
});
$('runRec').addEventListener('click', () => {
  const mo = $('aMonth').value, ri = +$('mReq').value, di = +$('mDate').value, ei = +$('mEmp').value, pi = +$('mPlace').value;
  const reqs = recRows.map(r => ({ req: String(r[ri] ?? '').trim(), date: toDate(r[di]), emp: String(r[ei] ?? '').trim(), place: pi >= 0 ? String(r[pi] ?? '') : '' })).filter(r => r.date.startsWith(mo));
  const T = adminTrips(), used = new Set(); recOut = [];
  for (const r of reqs) {
    let t = r.req && T.find(x => !used.has(x.ref) && norm(x.req) === norm(r.req)), how = 'req'; if (!t) { t = T.find(x => !used.has(x.ref) && x.date === r.date && nName(x.emp) === nName(r.emp)); how = 'name' }
    if (t) { used.add(t.ref); recOut.push({ st: t.date !== r.date ? 'date' : how === 'name' ? 'name' : 'ok', r, t }) } else recOut.push({ st: 'noTrip', r, t: null })
  }
  for (const t of T) if (!used.has(t.ref)) recOut.push({ st: 'noReq', r: null, t });
  recOut.sort((a, b) => (a.st === 'ok') - (b.st === 'ok'));
  recMonth = mo; recOut.nReq = reqs.length; recOut.nLog = T.length; drawRec();
  $('expRec').disabled = !recOut.length; setMsg('recMsg', 'ok', tr('recDone', mo))
});
function drawRec() {
  if (!recMonth) return;
  const cnt = k => recOut.filter(x => x.st === k).length;
  $('recFigs').innerHTML = [[tr('figReqs'), recOut.nReq], [tr('figLogs'), recOut.nLog], [tr('figMatched'), cnt('ok') + cnt('name')], [tr('st_noTrip'), cnt('noTrip')], [tr('st_noReq'), cnt('noReq')], [tr('st_date'), cnt('date')]].map(fig).join('');
  $('recTable').tBodies[0].innerHTML = recOut.map(({ st, r, t }) => `<tr><td><span class="tag ${ST[st]}">${esc(tr('st_' + st))}</span></td><td>${esc(r?.req || t?.req || '')}</td><td class="n">${esc(r?.date || '')}</td><td class="n">${esc(t?.date || '')}</td><td>${esc(r?.emp || t?.emp || '')}</td><td>${esc(r?.place || '')}</td><td>${esc(t ? placesTxt(t) : '')}</td><td class="n">${t ? esc(fmt(compute(t).total)) : ''}</td></tr>`).join('') || `<tr><td colspan="8">${esc(tr('noData'))}</td></tr>`;
  labelCells($('recTable'))
}
$('expRec').addEventListener('click', () => download('Reconciliation' + recMonth + '.csv', csv([[tr('thSt'), tr('thReqNo'), tr('thReqDate'), tr('thLogDate'), tr('thEmp'), tr('thReqPl'), tr('thLogPl'), tr('thCost')], ...recOut.map(({ st, r, t }) => [tr('st_' + st), r?.req || t?.req || '', r?.date || '', t?.date || '', r?.emp || t?.emp || '', r?.place || '', t ? placesTxt(t) : '', t ? Math.round(compute(t).total) : ''])]), 'text/csv'));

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
