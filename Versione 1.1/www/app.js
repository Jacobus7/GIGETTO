'use strict';
/* ---------- Sicurezza e robustezza ---------- */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function safe(fn, nome) { return (...args) => { try { return fn(...args); } catch (e) { console.error('[' + nome + ']', e); } }; }
function verificaDati() {
  const L = window.LINEA;
  if (!L || !Array.isArray(L.track) || !Array.isArray(L.stations) || L.stations.length < 2) throw new Error('dati linea non validi');
  L.track.forEach(p => { if (!Array.isArray(p) || p.length !== 2 || !isFinite(p[0]) || !isFinite(p[1])) throw new Error('tracciato non valido'); });
  L.stations.forEach((s, i) => { if (i && s.km <= L.stations[i - 1].km) throw new Error('fermate non in ordine'); });
  return L;
}
const LN = verificaDati();
const ST = LN.stations, KM = LN.trackKm, TRK = LN.track, TOT = KM[KM.length - 1];
const DIST_OK = 5000, AVVISO_M = 400, AVVISO_MIN = 5, FINESTRA_CONFERMA = 25, RAGGIO_CONFERMA = 1500;

/* ---------- Archiviazione locale (solo sul dispositivo) ---------- */
const store = {
  get(k, def) { try { const v = localStorage.getItem(k); return v === null ? def : JSON.parse(v); } catch (e) { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

/* ---------- Geografia ---------- */
function xy(lat, lng) { const k = Math.cos(44.6 * Math.PI / 180); return { x: lng * 111320 * k, y: lat * 110574 }; }
const TXY = TRK.map(([lo, la]) => xy(la, lo));
function hav(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function projectTrack(lat, lng) {
  const p = xy(lat, lng);
  let best = { d: Infinity, km: 0 };
  for (let i = 0; i < TXY.length - 1; i++) {
    const a = TXY[i], b = TXY[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    if (d < best.d) best = { d, km: KM[i] + t * (KM[i + 1] - KM[i]) };
  }
  return best;
}
function latlngAtKm(x) {
  x = Math.max(0, Math.min(TOT, x));
  let lo = 0, hi = KM.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (KM[m] <= x) lo = m; else hi = m; }
  const seg = KM[hi] - KM[lo], t = seg ? (x - KM[lo]) / seg : 0;
  return { lat: TRK[lo][1] + t * (TRK[hi][1] - TRK[lo][1]), lng: TRK[lo][0] + t * (TRK[hi][0] - TRK[lo][0]) };
}

/* ---------- Calendario e orari ---------- */
const PROVA = new URLSearchParams(location.search).has('prova');
let OFFSET_PROVA = PROVA ? store.get('ag-prova-off', 0) : 0;   // minuti, solo modalità prova
function rome(date = new Date(Date.now() + OFFSET_PROVA * 6e4)) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false });
  const o = {};
  f.formatToParts(date).forEach(p => o[p.type] = p.value);
  return { y: +o.year, m: +o.month, d: +o.day, wd: o.weekday, min: (+o.hour % 24) * 60 + (+o.minute) + (+o.second) / 60 };
}
const FESTE = new Set(['1-1', '1-6', '4-25', '5-1', '6-2', '8-15', '11-1', '12-8', '12-25', '12-26']);
const PASQUETTA = new Set(['2026-4-6', '2027-3-29']);
function isFesta(r) { return r.wd === 'Sun' || FESTE.has(r.m + '-' + r.d) || PASQUETTA.has(r.y + '-' + r.m + '-' + r.d); }
function orarioValido(r) { const n = r.y * 10000 + r.m * 100 + r.d; return n >= 20261213 && n <= 20271211; }
function corseDelGiorno(r) {
  const S = isFesta(r) ? LN.schedule.festivi : LN.schedule.feriali;
  const out = [];
  ['MS', 'SM'].forEach(dir => S[dir].forEach(t => out.push({ dir, t })));
  return out;
}
function kmAtTime(t, T) {
  for (let i = 0; i < t.length - 1; i++) {
    const a = t[i], b = t[i + 1];
    if (a !== b && T >= Math.min(a, b) && T <= Math.max(a, b)) { const f = (T - a) / (b - a); return ST[i].km + f * (ST[i + 1].km - ST[i].km); }
  }
  return null;
}
function timeAtKm(t, x) {
  for (let i = 0; i < t.length - 1; i++) {
    const k0 = ST[i].km, k1 = ST[i + 1].km;
    if (k0 !== k1 && x >= Math.min(k0, k1) && x <= Math.max(k0, k1)) { const f = (x - k0) / (k1 - k0); return t[i] + f * (t[i + 1] - t[i]); }
  }
  return null;
}

/* ---------- Formattazione ---------- */
const hm = m => { const x = Math.floor(m) % 1440; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
const fmtDist = m => m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km';
const rel = diff => {
  if (diff < 0.5) return 'ora';
  if (diff < 1) return '< 1 min';
  if (diff < 60) return 'tra ' + Math.round(diff) + ' min';
  return 'tra ' + (diff / 60).toFixed(1).replace('.', ',') + ' h';
};
const dirLabel = dir => dir === 'MS' ? 'verso Sassuolo' : 'verso Modena';
const same = (a, b) => a && b && a.lat === b.lat && a.lng === b.lng;
const $ = id => document.getElementById(id);

/* ---------- Stato ---------- */
let crossings = [], me = null, selected = null, manual = false;
let delay = 0;                 // ritardo medio appreso dalle conferme (min)
const notified = new Set();
let splashHidden = false;
let currentStile = 'chiaro';
let distHist = [], ultimoAvviso = store.get('ag-ultimo-avviso', 0);
const VELOCITA_MIN = 0.8, LIMITE_AVVISI_MS = 20 * 60e3;   // m/s; un avviso ogni 20 minuti al massimo
let posHist = [];

/* ---------- Ritardo appreso dalle conferme dell'utente ---------- */
function ritardoAppreso() {
  const d = store.get('ag-conferme', []).map(o => o.d).filter(x => typeof x === 'number' && isFinite(x)).slice(-20).sort((a, b) => a - b);
  if (d.length < 3) return { valore: 0, n: d.length };
  const m = d[Math.floor(d.length / 2)];
  return { valore: Math.max(-3, Math.min(20, Math.round(m))), n: d.length };
}
function aggiornaRitardo() { delay = ritardoAppreso().valore; }
function registraRisposta(key, risposta, delta) {
  const risp = store.get('ag-risposte', {});
  const lim = Date.now() - 3 * 864e5;
  Object.keys(risp).forEach(k => { if (risp[k].t < lim) delete risp[k]; });
  if (risposta === 'si') risp[key] = { r: 'si', t: Date.now() };
  else risp[key] = { r: 'rinvia', t: Date.now(), until: Date.now() + 3 * 60e3 };
  store.set('ag-risposte', risp);
  if (risposta === 'si' && typeof delta === 'number') {
    const obs = store.get('ag-conferme', []);
    obs.push({ d: Math.max(-5, Math.min(30, Math.round(delta))), t: Date.now() });
    store.set('ag-conferme', obs.slice(-40));
  }
  aggiornaRitardo();
}
function rispostaValida(key) {
  const r = store.get('ag-risposte', {})[key];
  if (!r) return false;
  if (r.r === 'si') return true;
  return r.r === 'rinvia' && r.until > Date.now();
}

/* ---------- Passaggi ---------- */
function tutteLeCorse(x) {
  const now = rome(); const out = [];
  for (let off = 0; off <= 1; off++) {
    const r = off ? rome(new Date(Date.now() + OFFSET_PROVA * 6e4 + 864e5)) : now;
    corseDelGiorno(r).forEach(({ dir, t }) => {
      const tc = timeAtKm(t, x);
      if (tc !== null) out.push({ dir, sched: tc + off * 1440, abs: tc + off * 1440 + delay });
    });
  }
  return out;
}
function prossimi(x, now) { return tutteLeCorse(x).filter(p => p.abs >= now.min - 0.5).sort((a, b) => a.abs - b.abs); }
function daConfermare(x, now) { return tutteLeCorse(x).filter(p => p.sched <= now.min + 0.5 && p.sched >= now.min - FINESTRA_CONFERMA).sort((a, b) => b.sched - a.sched); }
const chiave = (p, km) => p.dir + '|' + Math.round(p.sched) + '|' + Math.round(km);

/* ---------- Mappa ---------- */
const MAPBOX_TOKEN = 'pk.eyJ1IjoiZ2lhY29tb2ZlcnJhcmkzNzkiLCJhIjoiY215M2IxczdtMG5lNDMwbzFsNmJ4ZjJrdyJ9.tGoSxsTVIT564ztw304e3A';
const STILI = { chiaro: 'mapbox/light-v11', strade: 'mapbox/streets-v12', scuro: 'mapbox/dark-v11', satellite: 'mapbox/satellite-streets-v12' };
const map = L.map('map', { zoomControl: false, attributionControl: false }).setView([44.6, 10.87], 12);
let baseLayer = null;
function setStile(k) {
  if (!Object.prototype.hasOwnProperty.call(STILI, k)) k = 'chiaro';
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = L.tileLayer(`https://api.mapbox.com/styles/v1/${STILI[k]}/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`, { tileSize: 256, maxZoom: 19 }).addTo(map);
  currentStile = k;
  document.querySelectorAll('#stile button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  store.set('pl-stile', k);
}
document.querySelectorAll('#stile button').forEach(b => b.addEventListener('click', () => setStile(b.dataset.k)));
map.on('zoomend', () => $('map').classList.toggle('lo', map.getZoom() < 13));

const latlngs = TRK.map(([lo, la]) => [la, lo]);
L.polyline(latlngs, { color: '#ffffff', weight: 9, opacity: .9, lineCap: 'round', lineJoin: 'round' }).addTo(map);
L.polyline(latlngs, { color: '#1d4fc4', weight: 5, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(map);
map.fitBounds(L.latLngBounds(latlngs), { paddingTopLeft: [20, 90], paddingBottomRight: [20, Math.round(window.innerHeight * 0.4)] });
ST.forEach(s => L.circleMarker([s.lat, s.lng], { radius: 6, color: '#fff', weight: 2.5, fillColor: '#1d4fc4', fillOpacity: 1 })
  .bindTooltip(s.name, { permanent: true, direction: 'top', offset: [0, -8], className: 'st-lbl' }).addTo(map));

const trainLayer = L.layerGroup().addTo(map);
const focusLayer = L.layerGroup().addTo(map);
const crossLayer = L.layerGroup().addTo(map);
let meMarker = null, focusKey = '';
function disegnaFocus() {
  const key = selected ? selected.lat + ',' + selected.lng + '|' + (me ? me.lat.toFixed(4) + ',' + me.lng.toFixed(4) : '-') : '';
  if (key === focusKey) return;
  focusKey = key;
  focusLayer.clearLayers();
  if (!selected) return;
  const pts = [];
  for (let i = 0; i < KM.length; i++) if (Math.abs(KM[i] - selected.km) <= 250) pts.push([TRK[i][1], TRK[i][0]]);
  if (pts.length > 1) L.polyline(pts, { color: '#f5b800', weight: 8, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(focusLayer);
  if (me) L.polyline([[me.lat, me.lng], [selected.lat, selected.lng]], { color: '#1a73e8', weight: 3, dashArray: '6 8', opacity: .9 }).addTo(focusLayer);
}
function drawCrossings() {
  crossLayer.clearLayers();
  crossings.forEach(c => L.marker([c.lat, c.lng], { icon: L.divIcon({ className: '', html: '<div class="pl">✕</div>', iconSize: [22, 22], iconAnchor: [11, 11] }) })
    .on('click', () => pick(c)).addTo(crossLayer));
}

/* ---------- Treni stimati (movimento fluido) ---------- */
const trainMarkers = new Map();
function treniInServizio(now) {
  const T = now.min - delay;
  const out = [];
  corseDelGiorno(now).forEach(({ dir, t }) => {
    const x = kmAtTime(t, T);
    if (x === null) return;
    let next = -1;
    if (dir === 'MS') { for (let i = 0; i < ST.length; i++) if (ST[i].km > x) { next = i; break; } }
    else { for (let i = ST.length - 1; i >= 0; i--) if (ST[i].km < x) { next = i; break; } }
    out.push({ id: dir + '-' + t[0], dir, p: latlngAtKm(x), prossima: next >= 0 ? ST[next].name : null, orario: next >= 0 ? t[next] + delay : null });
  });
  return out;
}
function disegnaTreni() {
  const now = rome(), visti = new Set();
  treniInServizio(now).forEach(tr => {
    visti.add(tr.id);
    const testo = `<b>Treno ${dirLabel(tr.dir)}</b><br>` + (tr.prossima ? `Prossima fermata: ${esc(tr.prossima)} alle ${hm(tr.orario)}` : 'In arrivo al capolinea') +
      (delay ? `<br>Ritardo stimato: +${delay} min` : '') + '<br><span style="color:#6b7a72">Posizione stimata dall\'orario</span>';
    let m = trainMarkers.get(tr.id);
    if (!m) {
      m = L.marker([tr.p.lat, tr.p.lng], { icon: L.divIcon({ className: '', html: `<div class="tr ${tr.dir}">${tr.dir === 'MS' ? '→' : '←'}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }), zIndexOffset: 500 })
        .addTo(trainLayer).bindPopup(testo);
      trainMarkers.set(tr.id, m);
    } else { m.setLatLng([tr.p.lat, tr.p.lng]); m.setPopupContent(testo); }
  });
  trainMarkers.forEach((m, id) => { if (!visti.has(id)) { trainLayer.removeLayer(m); trainMarkers.delete(id); } });
}

/* ---------- Passaggi a livello (OpenStreetMap, con cache) ---------- */
async function loadCrossings() {
  const KEY = 'pl-linea-v2';
  const cache = store.get(KEY, null);
  if (cache && Array.isArray(cache.items) && Date.now() - cache.t < 7 * 864e5) return cache.items;
  const bbox = '44.53,10.77,44.67,10.96';
  const q = `[out:json][timeout:25];(node["railway"="level_crossing"](${bbox});way["railway"="level_crossing"](${bbox}););out center;`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let j;
  try {
    const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: ctrl.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    j = await r.json();
  } finally { clearTimeout(timer); }
  if (!j || !Array.isArray(j.elements)) throw new Error('risposta non valida');
  const items = [];
  j.elements.slice(0, 500).forEach(e => {
    const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
    if (typeof lat !== 'number' || typeof lng !== 'number') return;
    const p = projectTrack(lat, lng);
    if (p.d <= 80) items.push({ lat, lng, km: p.km, name: String((e.tags && (e.tags.name || e.tags.ref)) || 'Passaggio a livello').slice(0, 80) });
  });
  items.sort((a, b) => a.km - b.km);
  store.set(KEY, { t: Date.now(), items });
  return items;
}

/* ---------- Geolocalizzazione ---------- */
function setStatus(t) { $('status').textContent = t; }
function startGeo() {
  if (!navigator.geolocation) return setStatus('Il dispositivo non supporta la geolocalizzazione: scegli il passaggio dall\'elenco.');
  navigator.geolocation.watchPosition(p => {
    me = { lat: p.coords.latitude, lng: p.coords.longitude };
    posHist.push({ lat: me.lat, lng: me.lng, t: Date.now() }); posHist = posHist.slice(-4);
    if (!startGeo.fatto) { startGeo.fatto = true; if (projectTrack(me.lat, me.lng).d < 3000) map.setView([me.lat, me.lng], 14); }
    setStatus(''); update();
  }, err => {
    const neg = err && err.code === 1;
    setStatus(neg ? 'Posizione negata: scegli il passaggio dall\'elenco o abilita la posizione nelle impostazioni.' : 'Posizione non disponibile al momento: riprovo.');
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}
function nearby() {
  if (me) return crossings.map(c => ({ ...c, dist: hav(me, c) })).sort((a, b) => a.dist - b.dist);
  return crossings.map(c => ({ ...c, dist: null }));
}
function pick(c) { manual = true; selected = c; update(); }
function chipsRender(list) {
  const el = $('chips'); el.innerHTML = '';
  list.slice(0, 5).forEach(c => {
    const b = document.createElement('button');
    b.className = 'chip' + (same(c, selected) ? ' on' : '');
    b.textContent = (c.name || 'Passaggio') + (c.dist != null ? ' · ' + fmtDist(c.dist) : '');
    b.onclick = () => pick(c);
    el.appendChild(b);
  });
}

/* ---------- Conferme del passaggio ---------- */
function aggiornaConferma(now, dist) {
  const box = $('confirm');
  if (!selected || dist === null || dist > RAGGIO_CONFERMA) { box.hidden = true; return; }
  const cand = daConfermare(selected.km, now).find(p => !rispostaValida(chiave(p, selected.km)));
  if (!cand) { box.hidden = true; return; }
  box.hidden = false;
  box.dataset.key = chiave(cand, selected.km);
  box.dataset.sched = String(cand.sched);
  $('confirmTxt').textContent = `Il treno delle ${hm(cand.sched)} ${dirLabel(cand.dir)} è passato da ${selected.name}?`;
}
$('si').addEventListener('click', () => {
  const box = $('confirm');
  const delta = rome().min - Number(box.dataset.sched);
  registraRisposta(box.dataset.key, 'si', delta);
  toast('Grazie: la stima si adegua alle tue conferme.');
  update();
});
$('no').addEventListener('click', () => {
  registraRisposta($('confirm').dataset.key, 'rinvia');
  $('confirm').hidden = true;
  toast('Ti chiederò di nuovo tra qualche minuto.');
  update();
});

/* ---------- Notifiche di prossimità ---------- */
function nativo() { return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()); }
function pluginNotifiche() { return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications) || null; }
async function chiediPermesso() {
  const LNp = pluginNotifiche();
  if (nativo() && LNp) { const r = await LNp.requestPermissions(); return r.display === 'granted'; }
  if ('Notification' in window) {
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    return (await Notification.requestPermission()) === 'granted';
  }
  return false;
}
function hashCode(s) { let h = 0; for (let i = 0; i < s.length; i++) { h = ((h << 5) - h) + s.charCodeAt(i); h |= 0; } return h; }
async function mostraNotifica(titolo, testo, key) {
  const LNp = pluginNotifiche();
  if (nativo() && LNp) {
    const id = (Math.abs(hashCode(key)) % 2000000000) + 1;
    await LNp.schedule({ notifications: [{ id, title: titolo, body: testo, schedule: { at: new Date(Date.now() + 300) } }] }).catch(e => console.error(e));
    return;
  }
  if ('Notification' in window && Notification.permission === 'granted') new Notification(titolo, { body: testo });
}
// Stai andando verso il passaggio? Distanza in calo e velocità sufficiente.
function staAvvicinando(dist) {
  const ora = Date.now();
  distHist.push({ d: dist, t: ora }); distHist = distHist.filter(x => ora - x.t < 120e3);
  if (distHist.length < 3 || posHist.length < 2) return false;
  const a = distHist[0], b = distHist[distHist.length - 1];
  const p1 = posHist[posHist.length - 2], p2 = posHist[posHist.length - 1];
  const v = hav(p1, p2) / Math.max(1, (p2.t - p1.t) / 1000);
  return (a.d - b.d) >= 15 && v >= VELOCITA_MIN;
}
function controllaAvvisi(next, diff, dist) {
  if (!$('avvisi').checked || dist === null || dist > AVVISO_M || !selected) return;
  if (diff <= 0 || diff > AVVISO_MIN) return;
  if (!staAvvicinando(dist)) return;                    // solo se l'utente si sta muovendo verso il passaggio
  if (Date.now() - ultimoAvviso < LIMITE_AVVISI_MS) return;   // limite di frequenza
  const key = chiave(next, selected.km);
  if (notified.has(key)) return;
  notified.add(key);
  ultimoAvviso = Date.now(); store.set('ag-ultimo-avviso', ultimoAvviso);
  const titolo = 'Il treno potrebbe arrivare tra circa ' + Math.max(1, Math.round(diff)) + ' min';
  const testo = `${selected.name}: treno ${dirLabel(next.dir)} alle ${hm(next.abs)}. La previsione può cambiare.`;
  mostraNotifica(titolo, testo, key);
  toast(titolo);
}
$('avvisi').addEventListener('change', async () => {
  if ($('avvisi').checked) {
    const ok = await chiediPermesso();
    if (!ok) { $('avvisi').checked = false; toast('Notifiche non consentite: abilitale nelle impostazioni del telefono.'); return; }
    store.set('ag-avvisi', true);
  } else store.set('ag-avvisi', false);
});

/* ---------- Toast, tema, pannello, splash ---------- */
let toastTimer = null;
function toast(testo) {
  const el = $('toast'); el.textContent = testo; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3800);
}
function applicaTema(notte, salva = true) {
  document.body.classList.toggle('night', notte);
  const b = $('tema'); b.textContent = notte ? '☀' : '☾'; b.setAttribute('aria-pressed', String(notte));
  $('handle').setAttribute('aria-expanded', String(!$('sheet').classList.contains('collapsed')));
  if (salva) store.set('ag-tema', notte ? 'notte' : 'giorno');
  if (notte && currentStile === 'chiaro') setStile('scuro');
  if (!notte && currentStile === 'scuro') setStile('chiaro');
}
$('tema').addEventListener('click', () => applicaTema(!document.body.classList.contains('night')));
$('handle').addEventListener('click', () => {
  const s = $('sheet'); s.classList.toggle('collapsed');
  $('handle').setAttribute('aria-expanded', String(!s.classList.contains('collapsed')));
});
$('info-btn').addEventListener('click', () => { const d = $('info'); if (d.showModal) d.showModal(); else d.setAttribute('open', ''); });
$('info-close').addEventListener('click', () => { const d = $('info'); if (d.close) d.close(); else d.removeAttribute('open'); });
function hideSplash() {
  if (splashHidden) return;
  splashHidden = true;
  const s = $('splash'); s.classList.add('hide');
  setTimeout(() => s.remove(), 500);
}

/* ---------- Aggiornamento principale ---------- */
function update() {
  const now = rome();
  $('clock').textContent = hm(now.min);
  const ok = orarioValido(now);

  if (me) {
    if (!meMarker) meMarker = L.marker([me.lat, me.lng], { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(map);
    else meMarker.setLatLng([me.lat, me.lng]);
  }
  const near = nearby();
  if (!manual || !selected) selected = near[0] || null;
  chipsRender(near);
  disegnaFocus();

  const label = $('label'), name = $('name'), big = $('big'), meta = $('meta'), list = $('list');
  const learned = ritardoAppreso();
  $('learned').textContent = learned.n < 3
    ? 'Ritardo: nessuna stima ancora. Conferma i passaggi per migliorarla.'
    : (learned.valore ? `Ritardo stimato: +${learned.valore} min (da ${learned.n} conferme)` : `In orario secondo le tue conferme (${learned.n})`);

  if (!ok) { label.textContent = 'Orario non disponibile'; name.textContent = ''; big.textContent = '—'; meta.textContent = 'Il calendario non copre questa data.'; list.innerHTML = ''; $('confirm').hidden = true; hideSplash(); return; }
  if (!selected) { label.textContent = crossings.length ? 'Nessun passaggio selezionato' : 'Carico i passaggi a livello…'; name.textContent = ''; big.textContent = '—'; meta.textContent = ''; list.innerHTML = ''; $('confirm').hidden = true; hideSplash(); return; }

  const dist = me ? hav(me, selected) : null;
  label.textContent = dist !== null && dist <= DIST_OK ? 'Passaggio più vicino a te' : 'Passaggio selezionato';
  name.textContent = selected.name;
  meta.textContent = (dist !== null ? 'A ' + fmtDist(dist) : 'Posizione non disponibile') + ' · km ' + (selected.km / 1000).toFixed(1).replace('.', ',');

  aggiornaConferma(now, dist);
  const pas = prossimi(selected.km, now);
  if (!pas.length) { big.textContent = '—'; big.classList.remove('warn'); list.innerHTML = '<li><span class="d">Nessun altro passaggio previsto</span></li>'; hideSplash(); return; }

  const next = pas[0], diff = next.abs - now.min;
  if (diff < 0.5) { big.textContent = 'Ora'; big.classList.add('warn'); }
  else if (diff < 1) { big.textContent = '< 1 min'; big.classList.add('warn'); }
  else if (diff < 60) { big.textContent = Math.round(diff) + ' min'; big.classList.toggle('warn', diff <= AVVISO_MIN); }
  else { big.textContent = hm(next.abs); big.classList.remove('warn'); }
  meta.textContent = 'Treno ' + dirLabel(next.dir) + ' alle ' + hm(next.abs) + ' · stima da orario TPER';
  list.innerHTML = pas.slice(0, 6).map(p => `<li><span class="t">${hm(p.abs)}</span><span class="d">${dirLabel(p.dir)}</span><span class="r">${rel(p.abs - now.min)}</span></li>`).join('');

  controllaAvvisi(next, diff, dist);
  hideSplash();
}

/* ---------- Avvio ---------- */
const updateSafe = safe(update, 'update');
const treniSafe = safe(disegnaTreni, 'treni');
const temaIniziale = store.get('ag-tema', null);
setStile(store.get('pl-stile', null) || 'chiaro');
applicaTema(temaIniziale ? temaIniziale === 'notte' : (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches), false);
$('avvisi').checked = store.get('ag-avvisi', false) === true;
loadCrossings()
  .then(items => { crossings = items; drawCrossings(); updateSafe(); })
  .catch(() => {
    if (PROVA) {
      crossings = [[3, 'Fornaci'], [7, 'Formigine'], [8, 'Fiorano']].map(([i, nome]) => { const km = ST[i].km + 300, p = latlngAtKm(km); return { lat: p.lat, lng: p.lng, km, name: nome + ' (prova)' }; });
      drawCrossings(); updateSafe();
      setStatus('Modalità prova: passaggi di esempio (OpenStreetMap non raggiungibile).');
    } else setStatus('Impossibile caricare i passaggi a livello. Controlla la connessione.');
  });
startGeo();
aggiornaRitardo();
updateSafe(); treniSafe();
setInterval(() => { if (!document.hidden) updateSafe(); }, 1000);
setInterval(() => { if (!document.hidden) treniSafe(); }, 500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { updateSafe(); treniSafe(); } });
setTimeout(hideSplash, 1400);
setTimeout(hideSplash, 6000);
window.addEventListener('error', e => console.error('[errore]', e.message));
if (PROVA) {
  $('prova').hidden = false;
  const aggiornaPannello = () => {
    const t = new Date(Date.now() + OFFSET_PROVA * 6e4);
    $('pOra').textContent = hm(rome(t).min);
    $('pOff').value = OFFSET_PROVA;
    $('pInfo').textContent = me ? 'Posizione simulata attiva.' : 'Clicca la mappa per simulare la tua posizione.';
  };
  $('pOff').addEventListener('input', () => { OFFSET_PROVA = +$('pOff').value; store.set('ag-prova-off', OFFSET_PROVA); aggiornaPannello(); update(); });
  $('pReset').addEventListener('click', () => { OFFSET_PROVA = 0; store.set('ag-prova-off', 0); aggiornaPannello(); update(); });
  map.on('click', e => { me = { lat: e.latlng.lat, lng: e.latlng.lng }; posHist.push({ ...me, t: Date.now() }); posHist = posHist.slice(-4); manual = false; update(); });
  setInterval(aggiornaPannello, 1000);
}

/* ---------- Service worker ---------- */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW non registrato', err));
}
