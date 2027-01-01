import { firebaseConfig } from './config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { DEFAULT_PRICES } from './prices.js';

const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.round(+n || 0).toLocaleString('en-US');
const TYPES = ['Sedan', 'SUV', 'ميكروباص'];
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = () => ymd(new Date());
const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d } catch { return d } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch { return false } } };

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

let P = DEFAULT_PRICES, ME = null, ROLE = null, mine = [], pool = [], users = [], picked = [], recRows = [], recHead = [], recOut = [], unsub = [];
let S = ls.get('ohf_settings', { prog: '', code: '' });

/* ---------- auth ---------- */
const LINK_KEY = 'ohf_signin_email';
$('lSend').addEventListener('click', async () => {
  const email = $('lEmail').value.trim().toLowerCase(), m = $('lMsg');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { m.className = 'msg err'; m.textContent = 'اكتب إيميل صحيح.'; return }
  $('lSend').disabled = true;
  try {
    await sendSignInLinkToEmail(auth, email, { url: location.origin + location.pathname, handleCodeInApp: true });
    ls.set(LINK_KEY, email); m.className = 'msg ok'; m.textContent = 'اتبعت لينك الدخول على ' + email + '. افتح الإيميل من الموبايل ده واضغط اللينك (بص في الـ Spam لو ما لقيتوش).';
  } catch (e) { m.className = 'msg err'; m.textContent = 'ما اتبعتش اللينك: ' + (e.code || e.message) }
  finally { $('lSend').disabled = false }
});
if (isSignInWithEmailLink(auth, location.href)) {
  const email = ls.get(LINK_KEY, '') || '';
  if (email) {
    signInWithEmailLink(auth, email, location.href).then(() => { history.replaceState(null, '', location.pathname) }).catch(e => { $('lMsg').className = 'msg err'; $('lMsg').textContent = 'اللينك ده انتهى أو اتستخدم قبل كده. اطلب لينك جديد.' });
  } else {
    $('lMsg').className = 'msg err'; $('lMsg').textContent = 'افتح اللينك من نفس الموبايل اللي طلبته منه، أو اكتب إيميلك واطلب لينك جديد.';
  }
}
$('logout').addEventListener('click', () => signOut(auth));

onAuthStateChanged(auth, async user => {
  unsub.forEach(f => f()); unsub = [];
  if (!user) { ME = null; ROLE = null; showLogin(true); return }
  const email = (user.email || '').toLowerCase();
  try {
    const a = await getDoc(doc(db, 'allowed', email));
    if (!a.exists()) { await signOut(auth); showLogin(true); $('lMsg').className = 'msg err'; $('lMsg').textContent = 'الإيميل ' + email + ' مش متضاف. كلم مسؤول المتابعة يضيفه.'; return }
    ME = { email, name: a.data().name || email }; ROLE = a.data().role === 'admin' ? 'admin' : 'employee';
  } catch (e) { showLogin(true); $('lMsg').className = 'msg err'; $('lMsg').textContent = 'مش قادر أتأكد من الإيميل. اتأكد من النت وجرب تاني.'; return }
  showLogin(false); start();
});
function showLogin(on) { $('t-login').hidden = !on; $('nav').hidden = on; if (on) document.querySelectorAll('main section:not(#t-login)').forEach(s => s.hidden = true); else show('new') }

function start() {
  $('adminTab').hidden = ROLE !== 'admin';
  $('emp').value = ME.name; $('prog').value = $('prog').value || S.prog || ''; $('pcode').value = $('pcode').value || S.code || '';
  $('who').textContent = ME.name + ' – ' + ME.email + (ROLE === 'admin' ? ' (مسؤول متابعة)' : '');
  unsub.push(onSnapshot(doc(db, 'config', 'prices'), s => { if (s.exists()) { const Q = fromDoc(s.data()); if (Q.dest.length) P = Q } fillCenters(); drawPrices(); calc(); drawAdmin() }, () => {}));
  unsub.push(onSnapshot(query(collection(db, 'trips'), where('email', '==', ME.email)), s => { mine = s.docs.map(d => ({ id: d.id, ...d.data() })); drawMine() }, () => {}));
  if (ROLE === 'admin') {
    unsub.push(onSnapshot(collection(db, 'allowed'), s => { users = s.docs.map(d => ({ id: d.id, ...d.data() })); drawUsers() }, () => {}));
    subMonth();
  }
}
let monthUnsub = null;
function subMonth() { if (monthUnsub) monthUnsub(); monthUnsub = onSnapshot(query(collection(db, 'trips'), where('month', '==', $('aMonth').value)), s => { pool = s.docs.map(d => ({ id: d.id, ...d.data() })); drawAdmin() }, () => { $('aMsg').textContent = 'ما قدرتش أقرا الرحلات.' }); unsub.push(() => monthUnsub && monthUnsub()) }

/* ---------- tabs ---------- */
function show(t) { document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.t === t)); document.querySelectorAll('main section').forEach(s => s.hidden = s.id !== 't-' + t); if (t === 'set') { $('sProg').value = S.prog || ''; $('sCode').value = S.code || '' } }
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.t)));
$('saveSet').addEventListener('click', () => { S = { prog: $('sProg').value.trim(), code: $('sCode').value.trim() }; ls.set('ohf_settings', S); $('prog').value = S.prog; $('pcode').value = S.code; $('setMsg').className = 'msg ok'; $('setMsg').textContent = 'اتحفظ.' });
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
  o.data = () => { const w = 220, h = Math.round(220 * cv.height / cv.width), c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(cv, 0, 0, w, h); return c.toDataURL('image/jpeg', 0.55) };
  return o
}
const dPad = pad('sig'), ePad = pad('esig');
$('clearSig').addEventListener('click', dPad.clear); $('clearEsig').addEventListener('click', ePad.clear);

/* ---------- destinations & cost ---------- */
const centers = () => [...new Set(P.dest.map(d => d[0]))];
function fillCenters() { const keep = $('center').value; $('center').innerHTML = centers().map(c => `<option>${esc(c)}</option>`).join(''); if (keep && centers().includes(keep)) $('center').value = keep; drawVillages() }
function drawVillages() { const c = $('center').value; $('villages').innerHTML = P.dest.map((d, i) => [d, i]).filter(([d]) => d[0] === c).map(([d, i]) => `<button type="button" class="chip" data-i="${i}" aria-pressed="${picked.includes(i)}">${esc(d[1])}</button>`).join('') }
$('center').addEventListener('change', drawVillages);
$('villages').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; const i = +b.dataset.i; picked = picked.includes(i) ? picked.filter(x => x !== i) : [...picked, i]; b.setAttribute('aria-pressed', picked.includes(i)); calc() });
$('mode').addEventListener('change', () => { const h = $('mode').value === 'hour'; $('destBox').hidden = h; $('afterWrap').hidden = h; calc() });
function hoursBetween(a, b) { if (!a || !b) return 0; const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); let m = (h2 * 60 + m2) - (h1 * 60 + m1); if (m < 0) m += 1440; return m / 60 }
function compute(t, PP = P) {
  const out = { base: 0, extra: 0, after: 0, total: 0, why: '', hours: hoursBetween(t.t1, t.t2), extraH: 0, afterH: 0 }; const ty = +t.ctype || 0;
  const hr = PP.dest.find(d => d[1].includes('الساعة الفردية'));
  if (t.mode === 'hour') { const n = Math.ceil(out.hours - 1e-9); out.base = (hr ? hr[2 + ty] : 0) * n; out.why = n + ' ساعة × سعر الساعة داخل أسوان'; out.total = out.base; return out }
  const ds = (t.places || []).map(p => PP.dest.find(d => d[0] === p.c && d[1] === p.n)).filter(Boolean);
  if (ds.length) {
    const top = ds.reduce((a, b) => b[2 + ty] > a[2 + ty] ? b : a), mx = top[2 + ty], cs = new Set(ds.map(d => d[0]));
    if (ds.length === 1) { out.base = mx; out.why = 'سعر ' + top[1] }
    else if (cs.size > 1) { out.base = mx * 1.2; out.why = 'أكتر من مركز: ' + top[1] + ' (الأبعد) + 20%' }
    else if (t.sameArea) { out.base = mx; out.why = 'حيز إداري واحد: ' + top[1] + ' (الأبعد) فقط' }
    else { out.base = mx * 1.1; out.why = 'أكتر من قرية في ' + top[0] + ': ' + top[1] + ' (الأبعد) + 10%' }
  }
  out.extraH = Math.max(0, Math.ceil(out.hours - 8 - 1e-9)); out.extra = out.extraH * (PP.extraHour?.[ty] || 0);
  out.afterH = +t.after || 0; out.after = out.afterH * (hr ? hr[2 + ty] : 0); out.total = out.base + out.extra + out.after; return out
}
function formTrip() { return { req: $('req').value.trim(), date: $('date').value, emp: $('emp').value.trim(), prog: $('prog').value.trim(), pcode: $('pcode').value.trim(), act: $('act').value.trim(), ctype: +$('ctype').value, carNo: $('carNo').value.trim(), driver: $('driver').value.trim(), t1: $('t1').value, t2: $('t2').value, o1: $('o1').value, o2: $('o2').value, mode: $('mode').value, after: +$('after').value || 0, places: picked.map(i => ({ c: P.dest[i][0], n: P.dest[i][1] })), sameArea: $('sameArea').checked, notes: $('notes').value.trim() } }
function calc() {
  const c = compute(formTrip()); $('total').textContent = fmt(c.total) + ' ج'; $('sup').textContent = 'حسب أسعار: ' + (P.supplier || '');
  $('breakdown').innerHTML = [['السعر الأساسي', fmt(c.base)], ['ساعات إضافية (' + c.extraH + ')', fmt(c.extra)], ['داخل أسوان بعد المأمورية (' + c.afterH + ')', fmt(c.after)], ['المدة', c.hours.toFixed(1) + ' ساعة']].map(([k, v]) => `<b>${esc(k)}</b><span>${esc(v)}</span>`).join('');
  $('why').textContent = c.why; $('picked').textContent = picked.length ? 'المختار: ' + picked.map(i => P.dest[i][1] + ' (' + P.dest[i][0] + ')').join('، ') : 'لسه ما اخترتش أماكن.'
}
document.querySelectorAll('#tripForm input,#tripForm select').forEach(e => e.addEventListener('input', calc));

/* ---------- save trip ---------- */
$('tripForm').addEventListener('submit', async e => {
  e.preventDefault(); const m = $('msg'), t = formTrip(); const err = s => { m.className = 'msg err'; m.textContent = s };
  if (!ME) return err('لازم تسجل دخول الأول.');
  if (t.mode === 'day' && !t.places.length) return err('اختار مكان واحد على الأقل.');
  if (t.o1 && t.o2 && +t.o2 < +t.o1) return err('قراية العداد في الآخر أقل من الأول.');
  if (!ePad.inked) return err('لازم الموظف يوقع الأول.');
  if (!dPad.inked) return err('لازم السائق يوقع الأول.');
  const c = compute(t), ref = 'TR-' + t.date.slice(2).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const trip = { ...t, ref, month: t.date.slice(0, 7), email: ME.email, cost: Math.round(c.total), why: c.why, esig: ePad.data(), sig: dPad.data(), created: Date.now(), status: 'new' };
  $('save').disabled = true;
  const w = setDoc(doc(db, 'trips', ref), trip);
  const res = await Promise.race([w.then(() => 'ok', e => e), new Promise(r => setTimeout(() => r('queued'), 5000))]);
  $('save').disabled = false;
  if (res !== 'ok' && res !== 'queued') return err('ما اتحفظتش: ' + (res.code || res.message || res));
  m.className = 'msg ok'; m.textContent = res === 'ok' ? 'اتحفظت الرحلة ووصلت للمتابعة.' : 'اتحفظت على الموبايل، وهتترفع لوحدها أول ما النت يرجع.';
  showReceipt(trip);
  ['req', 'act', 'carNo', 'driver', 't1', 't2', 'o1', 'o2', 'notes'].forEach(i => $(i).value = ''); $('after').value = 0; $('sameArea').checked = false; picked = []; drawVillages(); dPad.clear(); ePad.clear(); calc();
});

/* ---------- receipt ---------- */
const placesTxt = t => t.mode === 'hour' ? 'بالساعة داخل أسوان' : (t.places || []).map(p => p.n).join('، ');
function receiptText(t) { return ['مؤسسة أم حبيبة – خط سير', 'رقم المرجع: ' + t.ref, 'رقم الطلب: ' + t.req, 'التاريخ: ' + t.date + '  من ' + t.t1 + ' إلى ' + t.t2, 'السيارة: ' + TYPES[t.ctype] + ' ' + (t.carNo || ''), 'السائق: ' + t.driver, 'الموظف: ' + t.emp, 'الأماكن: ' + placesTxt(t), t.o1 && t.o2 ? 'العداد: ' + t.o1 + ' → ' + t.o2 + ' (' + (+t.o2 - +t.o1) + ' كم)' : '', 'التكلفة: ' + fmt(t.cost) + ' ج قبل الضريبة'].filter(Boolean).join('\n') }
function showReceipt(t) { const tx = receiptText(t); $('rRef').textContent = t.ref; $('rTxt').textContent = tx; $('rWa').href = 'https://wa.me/?text=' + encodeURIComponent(tx); $('receipt').hidden = false; $('receipt').scrollIntoView({ block: 'nearest' }) }
$('rCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('rTxt').textContent); $('rNote').textContent = 'اتنسخ.' } catch { $('rNote').textContent = 'ما اتنسخش، علّم على النص وانسخه.' } });
$('tripForm').addEventListener('input', () => $('receipt').hidden = true);

/* ---------- my trips ---------- */
const stTag = t => t.status === 'reviewed' ? '<span class="tag ok">اتراجعت</span>' : '<span class="tag warn">جديدة</span>';
function drawMine() {
  const mo = $('month').value, L = mine.filter(t => (t.date || '').startsWith(mo)).sort((a, b) => (a.date + a.t1).localeCompare(b.date + b.t1)), tot = L.reduce((s, t) => s + (+t.cost || 0), 0);
  $('myFigs').innerHTML = [['رحلات الشهر', L.length], ['الإجمالي قبل الضريبة', fmt(tot) + ' ج']].map(([k, v]) => `<div class="fig"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  $('myTable').tBodies[0].innerHTML = L.map(t => `<tr><td class="n">${esc(t.date)}</td><td>${esc(t.ref)}<br><span class="note">${esc(t.req)}</span></td><td>${esc(TYPES[t.ctype])} ${esc(t.carNo)}<br><span class="note">${esc(t.driver)}</span></td><td>${esc(placesTxt(t))}</td><td class="n">${esc(t.t1)}–${esc(t.t2)}</td><td class="n">${esc(fmt(t.cost))}</td><td>${stTag(t)}</td><td><button class="lk" data-ref="${esc(t.ref)}">إعادة إرسال</button></td></tr>`).join('') || '<tr><td colspan="8">مفيش رحلات في الشهر ده.</td></tr>'
}
$('month').addEventListener('input', drawMine);
$('myTable').addEventListener('click', e => { const b = e.target.closest('button[data-ref]'); if (!b) return; const t = mine.find(x => x.ref === b.dataset.ref); if (t) { show('new'); showReceipt(t) } });

/* ---------- admin: users ---------- */
function drawUsers() {
  $('uTable').tBodies[0].innerHTML = users.sort((a, b) => a.id.localeCompare(b.id)).map(u => `<tr><td>${esc(u.id)}</td><td>${esc(u.name)}</td><td>${u.role === 'admin' ? 'مسؤول متابعة' : 'موظف'}</td><td>${u.id === ME.email ? '' : `<button class="lk" data-u="${esc(u.id)}">حذف</button>`}</td></tr>`).join('') || '<tr><td colspan="4">مفيش إيميلات.</td></tr>'
}
$('uAdd').addEventListener('click', async () => {
  const email = $('uEmail').value.trim().toLowerCase(), m = $('uMsg');
  if (!/^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(email)) { m.className = 'msg err'; m.textContent = 'اكتب إيميل صحيح.'; return }
  try { await setDoc(doc(db, 'allowed', email), { name: $('uName').value.trim() || email, role: $('uRole').value, added: Date.now() }); m.className = 'msg ok'; m.textContent = 'اتضاف ' + email + '. ابعتله لينك التطبيق وهو يدخل بإيميله.'; $('uEmail').value = ''; $('uName').value = '' }
  catch (e) { m.className = 'msg err'; m.textContent = 'ما اتضافش: ' + (e.code || e.message) }
});
let uArm = null;
$('uTable').addEventListener('click', async e => { const b = e.target.closest('button[data-u]'); if (!b) return; const id = b.dataset.u; if (uArm !== id) { uArm = id; b.textContent = 'اضغط تاني للتأكيد'; return } uArm = null; try { await deleteDoc(doc(db, 'allowed', id)) } catch (err) { $('uMsg').textContent = 'ما اتحذفش.' } });

/* ---------- admin: trips ---------- */
const adminTrips = () => { const q = $('aq').value.trim(); return pool.filter(t => !q || [t.req, t.ref, t.emp, t.driver, t.carNo, placesTxt(t)].join(' ').includes(q)).map(t => ({ ...t, calc: compute(t) })).sort((a, b) => (a.date + a.t1).localeCompare(b.date + b.t1)) };
function drawAdmin() {
  if (ROLE !== 'admin') return;
  const L = adminTrips(), tot = L.reduce((s, t) => s + t.calc.total, 0), byT = [0, 1, 2].map(i => L.filter(t => +t.ctype === i).reduce((s, t) => s + t.calc.total, 0));
  $('aFigs').innerHTML = [['عدد الرحلات', L.length], ['الإجمالي قبل الضريبة', fmt(tot) + ' ج'], ['شامل الضريبة 14%', fmt(tot * 1.14) + ' ج'], ['Sedan', fmt(byT[0])], ['SUV', fmt(byT[1])], ['ميكروباص', fmt(byT[2])]].map(([k, v]) => `<div class="fig"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  const img = (s, l) => typeof s === 'string' && s.startsWith('data:image/') ? '<span class="note">' + l + '</span><img class="sigimg" alt="" src="' + esc(s) + '">' : '';
  $('aTable').tBodies[0].innerHTML = L.map(t => `<tr><td class="n">${esc(t.date)}</td><td>${esc(t.ref)}<br><span class="note">${esc(t.req)}</span></td><td>${esc(t.emp)}<br><span class="note">${esc(t.prog)}${t.pcode ? ' – ' + esc(t.pcode) : ''}</span></td><td>${esc(TYPES[t.ctype])} ${esc(t.carNo)}<br><span class="note">${esc(t.driver)}</span></td><td>${esc(placesTxt(t))}</td><td class="n">${esc(t.t1)}–${esc(t.t2)}${t.o1 && t.o2 ? '<br><span class="note">' + esc(+t.o2 - +t.o1) + ' كم</span>' : ''}</td><td class="n"><b>${esc(fmt(t.calc.total))}</b><br><span class="note">${esc(t.calc.why)}</span></td><td>${img(t.esig, 'الموظف')}${img(t.sig, 'السائق')}</td><td>${stTag(t)}</td><td><button class="lk" data-rev="${esc(t.id)}">${t.status === 'reviewed' ? 'إلغاء المراجعة' : 'تمت المراجعة'}</button><button class="lk" data-del="${esc(t.id)}">حذف</button></td></tr>`).join('') || '<tr><td colspan="10">مفيش رحلات في الشهر ده.</td></tr>'
}
$('aMonth').addEventListener('input', () => { if (ROLE === 'admin') subMonth() }); $('aq').addEventListener('input', drawAdmin);
let delArm = null;
$('aTable').addEventListener('click', async e => {
  const r = e.target.closest('button[data-rev]'), d = e.target.closest('button[data-del]');
  try {
    if (r) { const t = pool.find(x => x.id === r.dataset.rev); await updateDoc(doc(db, 'trips', t.id), { status: t.status === 'reviewed' ? 'new' : 'reviewed' }) }
    if (d) { const id = d.dataset.del; if (delArm !== id) { delArm = id; d.textContent = 'اضغط تاني للتأكيد'; return } delArm = null; await deleteDoc(doc(db, 'trips', id)) }
  } catch (err) { $('aMsg').className = 'msg err'; $('aMsg').textContent = 'ما اتنفذش: ' + (err.code || err.message) }
});
function download(name, text, type) { const b = new Blob([text], { type }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1500) }
function csv(rows) { return '\ufeff' + rows.map(r => r.map(v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v }).join(',')).join('\n') }
$('expAll').addEventListener('click', () => { const L = adminTrips(); download('Trip Log ' + $('aMonth').value + '.csv', csv([['التاريخ', 'رقم المرجع', 'رقم الطلب', 'الموظف', 'الإيميل', 'البرنامج', 'كود البرنامج', 'كود النشاط', 'نوع السيارة', 'رقم السيارة', 'السائق', 'البداية', 'النهاية', 'العداد أول', 'العداد آخر', 'كم', 'الأماكن', 'السعر الأساسي', 'ساعات إضافية', 'داخل أسوان بعد المأمورية', 'الإجمالي', 'طريقة الحساب', 'الحالة', 'ملاحظات'], ...L.map(t => [t.date, t.ref, t.req, t.emp, t.email, t.prog, t.pcode, t.act, TYPES[t.ctype], t.carNo, t.driver, t.t1, t.t2, t.o1, t.o2, t.o1 && t.o2 ? +t.o2 - +t.o1 : '', placesTxt(t), Math.round(t.calc.base), Math.round(t.calc.extra), Math.round(t.calc.after), Math.round(t.calc.total), t.calc.why, t.status === 'reviewed' ? 'اتراجعت' : 'جديدة', t.notes])]), 'text/csv') });
$('expCo').addEventListener('click', () => {
  const L = adminTrips(), tot = L.reduce((s, t) => s + t.calc.total, 0), mo = $('aMonth').value, E = Array(11).fill('');
  const rows = [['كشف مأموريات ' + (P.supplier || '') + ' – مؤسسة أم حبيبة – شهر ' + mo], [], ['م', 'رقم المرجع', 'رقم الطلب', 'التاريخ', 'من', 'إلى', 'نوع السيارة', 'رقم السيارة', 'السائق', 'الأماكن', 'كم', 'طريقة الحساب', 'التكلفة (ج)']];
  L.forEach((t, i) => rows.push([i + 1, t.ref, t.req, t.date, t.t1, t.t2, TYPES[t.ctype], t.carNo, t.driver, placesTxt(t), t.o1 && t.o2 ? +t.o2 - +t.o1 : '', t.calc.why, Math.round(t.calc.total)]));
  rows.push([], [...E, 'الإجمالي قبل الضريبة', Math.round(tot)], [...E, 'ضريبة القيمة المضافة 14%', (tot * 0.14).toFixed(2)], [...E, 'الإجمالي', (tot * 1.14).toFixed(2)]);
  download('Statement ' + mo + '.csv', csv(rows), 'text/csv')
});

/* ---------- reconciliation ---------- */
const norm = s => String(s ?? '').trim().toLowerCase().replace(/[\s\-_/]+/g, '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const nName = s => String(s ?? '').trim().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ');
function toDate(v) {
  if (v instanceof Date) return ymd(v); if (typeof v === 'number' && v > 20000) { const d = new Date(Math.round((v - 25569) * 864e5)); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0') }
  const s = String(v ?? '').trim(); let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0'); m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0'); return s
}
$('recFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return; const m = $('recMsg');
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true }); const a = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true });
    const hi = a.findIndex(r => r.filter(x => String(x).trim()).length >= 2); recHead = (a[hi] || []).map((h, i) => String(h).trim() || ('عمود ' + (i + 1))); recRows = a.slice(hi + 1).filter(r => r.some(x => String(x).trim()));
    const opts = (sel, re, opt) => { $(sel).innerHTML = (opt ? '<option value="-1">— مفيش —</option>' : '') + recHead.map((h, i) => `<option value="${i}">${esc(h)}</option>`).join(''); const g = recHead.findIndex(h => re.test(h)); $(sel).value = g >= 0 ? g : (opt ? -1 : 0) };
    opts('mReq', /رقم|طلب|request|req|no|id/i); opts('mDate', /تاريخ|date|يوم/i); opts('mEmp', /موظف|اسم|name|employee|requester/i); opts('mPlace', /مكان|جهة|وجهة|destination|place/i, true);
    $('mapBox').hidden = false; $('runRec').disabled = false; m.className = 'msg ok'; m.textContent = 'اتقرا ' + recRows.length + ' طلب. راجع الأعمدة واضغط طابق.'
  } catch (err) { m.className = 'msg err'; m.textContent = 'ما قدرتش أقرا الملف.' }
});
$('runRec').addEventListener('click', () => {
  const mo = $('aMonth').value, ri = +$('mReq').value, di = +$('mDate').value, ei = +$('mEmp').value, pi = +$('mPlace').value;
  const reqs = recRows.map(r => ({ req: String(r[ri] ?? '').trim(), date: toDate(r[di]), emp: String(r[ei] ?? '').trim(), place: pi >= 0 ? String(r[pi] ?? '') : '' })).filter(r => r.date.startsWith(mo));
  const T = adminTrips(), used = new Set(); recOut = [];
  for (const r of reqs) {
    let t = r.req && T.find(x => !used.has(x.ref) && norm(x.req) === norm(r.req)), how = 'req'; if (!t) { t = T.find(x => !used.has(x.ref) && x.date === r.date && nName(x.emp) === nName(r.emp)); how = 'name' }
    if (t) { used.add(t.ref); recOut.push({ st: t.date !== r.date ? ['bad', 'اختلاف في التاريخ'] : how === 'name' ? ['warn', 'مطابق بالتاريخ والاسم (الرقم مختلف)'] : ['ok', 'مطابق'], r, t }) } else recOut.push({ st: ['bad', 'طلب من غير خط سير'], r, t: null })
  }
  for (const t of T) if (!used.has(t.ref)) recOut.push({ st: ['bad', 'خط سير من غير طلب'], r: null, t });
  const cnt = k => recOut.filter(x => x.st[1] === k).length;
  $('recFigs').innerHTML = [['طلبات الشهر', reqs.length], ['خطوط السير', T.length], ['مطابق', cnt('مطابق') + cnt('مطابق بالتاريخ والاسم (الرقم مختلف)')], ['طلب من غير خط سير', cnt('طلب من غير خط سير')], ['خط سير من غير طلب', cnt('خط سير من غير طلب')], ['اختلاف في التاريخ', cnt('اختلاف في التاريخ')]].map(([k, v]) => `<div class="fig"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  recOut.sort((a, b) => (a.st[0] === 'ok') - (b.st[0] === 'ok'));
  $('recTable').tBodies[0].innerHTML = recOut.map(({ st, r, t }) => `<tr><td><span class="tag ${st[0]}">${esc(st[1])}</span></td><td>${esc(r?.req || t?.req || '')}</td><td class="n">${esc(r?.date || '')}</td><td class="n">${esc(t?.date || '')}</td><td>${esc(r?.emp || t?.emp || '')}</td><td>${esc(r?.place || '')}</td><td>${esc(t ? placesTxt(t) : '')}</td><td class="n">${t ? esc(fmt(t.calc.total)) : ''}</td></tr>`).join('') || '<tr><td colspan="8">مفيش بيانات في الشهر ده.</td></tr>';
  $('expRec').disabled = !recOut.length; $('recMsg').className = 'msg ok'; $('recMsg').textContent = 'تمت المطابقة على شهر ' + mo + '.'
});
$('expRec').addEventListener('click', () => download('Reconciliation ' + $('aMonth').value + '.csv', csv([['الحالة', 'رقم الطلب', 'التاريخ في الطلب', 'التاريخ في خط السير', 'الموظف', 'المكان في الطلب', 'أماكن خط السير', 'التكلفة'], ...recOut.map(({ st, r, t }) => [st[1], r?.req || t?.req || '', r?.date || '', t?.date || '', r?.emp || t?.emp || '', r?.place || '', t ? placesTxt(t) : '', t ? Math.round(t.calc.total) : ''])]), 'text/csv'));

/* ---------- prices ---------- */
// Firestore can't hold nested arrays, so rows are stored as objects.
function toDoc(Q) { return { supplier: Q.supplier || '', extraHour: Q.extraHour || [0, 0, 0], km: Q.km || [0, 0, 0], rows: Q.dest.map(d => ({ c: d[0], n: d[1], s: d[2], u: d[3], m: d[4] })) } }
function fromDoc(D) { return { supplier: D.supplier || '', extraHour: D.extraHour || [0, 0, 0], km: D.km || [0, 0, 0], dest: (D.rows || []).map(r => [r.c, r.n, +r.s || 0, +r.u || 0, +r.m || 0]) } }
function drawPrices() {
  $('pSup').value = P.supplier || ''; [0, 1, 2].forEach(i => $('pX' + i).value = P.extraHour?.[i] ?? '');
  $('priceTable').tBodies[0].innerHTML = P.dest.map((d, i) => `<tr><td>${esc(d[0])}</td><td>${esc(d[1])}</td>${[2, 3, 4].map(k => `<td><input type="number" data-i="${i}" data-k="${k}" value="${esc(d[k])}" style="min-width:86px"></td>`).join('')}</tr>`).join('')
}
async function savePrices(Q) { try { await setDoc(doc(db, 'config', 'prices'), toDoc(Q)); $('priceMsg').className = 'msg ok'; $('priceMsg').textContent = 'اتحفظت الأسعار ووصلت لكل الموظفين.' } catch (e) { $('priceMsg').className = 'msg err'; $('priceMsg').textContent = 'ما اتحفظتش: ' + (e.code || e.message) } }
$('savePrices').addEventListener('click', () => { const Q = JSON.parse(JSON.stringify(P)); Q.supplier = $('pSup').value.trim(); Q.extraHour = [0, 1, 2].map(i => +$('pX' + i).value || 0); document.querySelectorAll('#priceTable input').forEach(e => Q.dest[+e.dataset.i][+e.dataset.k] = +e.value || 0); savePrices(Q) });
$('resetPrices').addEventListener('click', () => savePrices(JSON.parse(JSON.stringify(DEFAULT_PRICES))));

fillCenters(); drawPrices(); calc();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
