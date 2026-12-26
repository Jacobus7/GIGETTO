'use strict';
/* ---------- Sicurezza e robustezza ---------- */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Esegue una funzione senza far morire il ciclo in caso di errore
function safe(fn, nome) {
  return (...args) => { try { return fn(...args); } catch (e) { console.error('[' + nome + ']', e); } };
}
// Verifica che i dati di data.js siano coerenti prima di usarli
function verificaDati() {
  const L = window.LINEA;
  if (!L || !Array.isArray(L.track) || !Array.isArray(L.stations) || L.stations.length < 2) throw new Error('dati linea non validi');
  L.track.forEach(p => { if (!Array.isArray(p) || p.length !== 2 || !isFinite(p[0]) || !isFinite(p[1])) throw new Error('tracciato non valido'); });
  L.stations.forEach((s, i) => { if (i && s.km <= L.stations[i - 1].km) throw new Error('fermate non in ordine'); });
  return L;
}

/* ---------- Dati ---------- */
const LN = verificaDati();
const ST = LN.stations;           // fermate con km lungo il tracciato
const KM = LN.trackKm;            // km progressivi di ogni vertice del tracciato
const TRK = LN.track;             // [lon, lat]
const TOT = KM[KM.length - 1];
const DIST_OK = 5000;             // raggio massimo per proporre passaggi (m)

/* ---------- Utilità geografiche ---------- */
function xy(lat, lng) {
  const k = Math.cos(44.6 * Math.PI / 180);
  return { x: lng * 111320 * k, y: lat * 110574 };
}
const TXY = TRK.map(([lo, la]) => xy(la, lo));

function hav(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Proietta un punto sul tracciato: restituisce km lungo la linea e distanza dal binario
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

// Coordinate geografiche di un punto a km x sul tracciato
function latlngAtKm(x) {
  x = Math.max(0, Math.min(TOT, x));
  let lo = 0, hi = KM.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (KM[m] <= x) lo = m; else hi = m; }
  const seg = KM[hi] - KM[lo], t = seg ? (x - KM[lo]) / seg : 0;
  return {
    lat: TRK[lo][1] + t * (TRK[hi][1] - TRK[lo][1]),
    lng: TRK[lo][0] + t * (TRK[hi][0] - TRK[lo][0])
  };
}

/* ---------- Calendario e orari ---------- */
// Ora di Roma, con giorno della settimana e minuti (frazionari)
function rome(date = new Date()) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Rome', year: 'numeric', month: 'numeric', day: 'numeric',
    weekday: 'short', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false
  });
  const o = {};
  f.formatToParts(date).forEach(p => o[p.type] = p.value);
  return { y: +o.year, m: +o.month, d: +o.day, wd: o.weekday,
           min: (+o.hour % 24) * 60 + (+o.minute) + (+o.second) / 60 };
}

const FESTE = new Set(['1-1', '1-6', '4-25', '5-1', '6-2', '8-15', '11-1', '12-8', '12-25', '12-26']);
const PASQUETTA = new Set(['2026-4-6', '2027-3-29']);
function isFesta(r) {
  return r.wd === 'Sun' || FESTE.has(r.m + '-' + r.d) || PASQUETTA.has(r.y + '-' + r.m + '-' + r.d);
}
function orarioValido(r) {
  const n = r.y * 10000 + r.m * 100 + r.d;
  return n >= 20261213 && n <= 20271211;
}

// Tutte le corse del giorno: dir 'MS' (verso Sassuolo) o 'SM' (verso Modena)
// t[i] = minuti dalla mezzanotte alla fermata i (ordine ST)
function corseDelGiorno(r) {
  const S = isFesta(r) ? LN.schedule.festivi : LN.schedule.feriali;
  const out = [];
  ['MS', 'SM'].forEach(dir => S[dir].forEach(t => out.push({ dir, t })));
  return out;
}

// Km del treno al minuto T (null se non è in servizio su quel tratto)
function kmAtTime(t, T) {
  for (let i = 0; i < t.length - 1; i++) {
    const a = t[i], b = t[i + 1];
    if (a !== b && T >= Math.min(a, b) && T <= Math.max(a, b)) {
      const f = (T - a) / (b - a);
      return ST[i].km + f * (ST[i + 1].km - ST[i].km);
    }
  }
  return null;
}

// Minuto di passaggio del treno al km x
function timeAtKm(t, x) {
  for (let i = 0; i < t.length - 1; i++) {
    const k0 = ST[i].km, k1 = ST[i + 1].km;
    if (k0 !== k1 && x >= Math.min(k0, k1) && x <= Math.max(k0, k1)) {
      const f = (x - k0) / (k1 - k0);
      return t[i] + f * (t[i + 1] - t[i]);
    }
  }
  return null;
}

/* ---------- Formattazione ---------- */
const hm = m => {
  const x = Math.floor(m) % 1440;
  return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0');
};
const fmtDist = m => m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km';
const rel = diff => {
  if (diff < 0.5) return 'ora';
  if (diff < 1) return '< 1 min';
  if (diff < 60) return 'tra ' + Math.round(diff) + ' min';
  return 'tra ' + (diff / 60).toFixed(1).replace('.', ',') + ' h';
};
const dirLabel = dir => dir === 'MS' ? 'verso Sassuolo' : 'verso Modena';
const same = (a, b) => a && b && a.lat === b.lat && a.lng === b.lng;

/* ---------- Stato ---------- */
let crossings = [];     // passaggi a livello sulla linea
let me = null;          // posizione utente
let selected = null;    // passaggio scelto
let manual = false;     // true se scelto a mano
let delay = 0;          // ritardo globale in minuti
let notifyOn = false;
const notified = new Set();
let firstFix = true;

/* ---------- Mappa ---------- */
const map = L.map('map', { zoomControl: false }).setView([44.6, 10.87], 12);
const MAPBOX_TOKEN = 'pk.eyJ1IjoiZ2lhY29tb2ZlcnJhcmkzNzkiLCJhIjoiY215M2IxczdtMG5lNDMwbzFsNmJ4ZjJrdyJ9.tGoSxsTVIT564ztw304e3A';
const STILI = {
  chiaro: 'mapbox/light-v11',
  strade: 'mapbox/streets-v12',
  scuro: 'mapbox/dark-v11',
  satellite: 'mapbox/satellite-streets-v12'
};
let baseLayer = null;
function setStile(k) {
  if (!Object.prototype.hasOwnProperty.call(STILI, k)) k = 'chiaro';
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = L.tileLayer(`https://api.mapbox.com/styles/v1/${STILI[k]}/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`, {
    tileSize: 256, maxZoom: 19,
    attribution: '© <a href="https://www.mapbox.com/about/maps/">Mapbox</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  document.querySelectorAll('#stile button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  try { localStorage.setItem('pl-stile', k); } catch (e) {}
}
document.querySelectorAll('#stile button').forEach(b => b.addEventListener('click', () => setStile(b.dataset.k)));
setStile(localStorage.getItem('pl-stile') || 'chiaro');
map.on('zoomend', () => document.getElementById('map').classList.toggle('lo', map.getZoom() < 13));

const latlngs = TRK.map(([lo, la]) => [la, lo]);
L.polyline(latlngs, { color: '#ffffff', weight: 9, opacity: .9, lineCap: 'round', lineJoin: 'round' }).addTo(map);
L.polyline(latlngs, { color: '#0b6e4f', weight: 5, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(map);
map.fitBounds(L.latLngBounds(latlngs), { paddingTopLeft: [20, 90], paddingBottomRight: [20, Math.round(window.innerHeight * 0.5)] });

ST.forEach(s => L.circleMarker([s.lat, s.lng], {
  radius: 6, color: '#fff', weight: 2.5, fillColor: '#0b6e4f', fillOpacity: 1
}).bindTooltip(s.name, { permanent: true, direction: 'top', offset: [0, -8], className: 'st-lbl' }).addTo(map));

const trainLayer = L.layerGroup().addTo(map);
const focusLayer = L.layerGroup().addTo(map);
let focusKey = '';
// Evidenzia il binario vicino al passaggio scelto e la linea verso l'utente
function disegnaFocus() {
  const key = selected ? selected.lat + ',' + selected.lng + '|' + (me ? me.lat.toFixed(4) + ',' + me.lng.toFixed(4) : '-') : '';
  if (key === focusKey) return;
  focusKey = key;
  focusLayer.clearLayers();
  if (!selected) return;
  const pts = [];
  for (let i = 0; i < KM.length; i++) if (Math.abs(KM[i] - selected.km) <= 250) pts.push([TRK[i][1], TRK[i][0]]);
  if (pts.length > 1) L.polyline(pts, { color: '#e0a100', weight: 8, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(focusLayer);
  if (me) L.polyline([[me.lat, me.lng], [selected.lat, selected.lng]], { color: '#1a73e8', weight: 3, dashArray: '6 8', opacity: .9 }).addTo(focusLayer);
}
const crossLayer = L.layerGroup().addTo(map);
let meMarker = null;

function drawCrossings() {
  crossLayer.clearLayers();
  crossings.forEach(c => {
    L.marker([c.lat, c.lng], {
      icon: L.divIcon({ className: '', html: '<div class="pl">✕</div>', iconSize: [22, 22], iconAnchor: [11, 11] })
    }).on('click', () => pick(c)).addTo(crossLayer);
  });
}

/* ---------- Passaggi a livello da OpenStreetMap ---------- */
async function loadCrossings() {
  const KEY = 'pl-linea-v2';
  try {
    const cache = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (cache && Array.isArray(cache.items) && Date.now() - cache.t < 7 * 864e5) return cache.items;
  } catch (e) {}

  const bbox = '44.53,10.77,44.67,10.96';
  const q = `[out:json][timeout:25];(node["railway"="level_crossing"](${bbox});way["railway"="level_crossing"](${bbox}););out center;`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let j;
  try {
    const r = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST', body: 'data=' + encodeURIComponent(q), signal: ctrl.signal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    j = await r.json();
  } finally { clearTimeout(timer); }
  if (!j || !Array.isArray(j.elements)) throw new Error('risposta non valida');

  // Tiene solo i passaggi che stanno sul binario (entro 80 m dal tracciato)
  const items = [];
  j.elements.slice(0, 500).forEach(e => {
    const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
    if (typeof lat !== 'number' || typeof lng !== 'number') return;
    const p = projectTrack(lat, lng);
    if (p.d <= 80) items.push({ lat, lng, km: p.km, name: String((e.tags && (e.tags.name || e.tags.ref)) || 'Passaggio a livello').slice(0, 80) });
  });
  items.sort((a, b) => a.km - b.km);
  try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), items })); } catch (e) {}
  return items;
}

/* ---------- Geolocalizzazione ---------- */
function startGeo() {
  if (!navigator.geolocation) return setStatus('Il tuo dispositivo non supporta la geolocalizzazione: scegli il passaggio dall\'elenco.');
  navigator.geolocation.watchPosition(p => {
    me = { lat: p.coords.latitude, lng: p.coords.longitude };
    if (firstFix) {
      firstFix = false;
      if (projectTrack(me.lat, me.lng).d < 3000) map.setView([me.lat, me.lng], 14);
    }
    setStatus('');
    update();
  }, err => {
    const neg = err && err.code === 1;
    setStatus(neg ? 'Accesso alla posizione negato: scegli il passaggio dall\'elenco o abilita la posizione nelle impostazioni.' : 'Posizione non disponibile al momento: riprovo.');
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}

function setStatus(t) { document.getElementById('status').textContent = t; }

/* ---------- Logica principale ---------- */
function nearby() {
  if (me) return crossings.map(c => ({ ...c, dist: hav(me, c) })).sort((a, b) => a.dist - b.dist);
  return crossings.map(c => ({ ...c, dist: null }));
}

function pick(c) {
  manual = true;
  selected = c;
  update();
}

// Prossimi passaggi al km x (oggi e domani), in minuti dalla mezzanotte di oggi
function passaggi(x) {
  const now = rome();
  const out = [];
  for (let off = 0; off <= 1; off++) {
    const r = off ? rome(new Date(Date.now() + 864e5)) : now;
    corseDelGiorno(r).forEach(({ dir, t }) => {
      const tc = timeAtKm(t, x);
      if (tc !== null) out.push({ dir, abs: tc + delay + off * 1440 });
    });
  }
  return out.filter(p => p.abs >= now.min - 0.5).sort((a, b) => a.abs - b.abs);
}

function chipsRender(list) {
  const el = document.getElementById('chips');
  el.innerHTML = '';
  list.slice(0, 5).forEach(c => {
    const b = document.createElement('button');
    b.className = 'chip' + (same(c, selected) ? ' on' : '');
    b.textContent = (c.name || 'Passaggio') + (c.dist != null ? ' · ' + fmtDist(c.dist) : '');
    b.onclick = () => pick(c);
    el.appendChild(b);
  });
}

function update() {
  const now = rome();
  document.getElementById('clock').textContent = hm(now.min);
  const ok = orarioValido(now);


  // Utente
  if (me) {
    if (!meMarker) meMarker = L.marker([me.lat, me.lng], { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(map);
    else meMarker.setLatLng([me.lat, me.lng]);
  }

  // Scelta del passaggio
  const near = nearby();
  if (!manual || !selected) selected = near[0] || null;
  chipsRender(near);

  const label = document.getElementById('label');
  const name = document.getElementById('name');
  const big = document.getElementById('big');
  const meta = document.getElementById('meta');
  const list = document.getElementById('list');
  const bigEl = big;

  if (!ok) {
    label.textContent = 'Orario non disponibile';
    name.textContent = '';
    big.textContent = '—';
    meta.textContent = 'Il calendario caricato non copre questa data.';
    list.innerHTML = '';
    return;
  }
  if (!selected) {
    label.textContent = crossings.length ? 'Nessun passaggio selezionato' : 'Carico i passaggi a livello…';
    name.textContent = '';
    big.textContent = '—';
    meta.textContent = '';
    list.innerHTML = '';
    return;
  }

  disegnaFocus();
  const pas = passaggi(selected.km);
  label.textContent = selected.dist != null && selected.dist <= DIST_OK
    ? 'Passaggio più vicino a te'
    : 'Passaggio selezionato';
  name.textContent = selected.name;
  meta.textContent = (selected.dist != null ? 'A ' + fmtDist(selected.dist) + ' da te' : 'Posizione non disponibile') + ' · km ' + (selected.km / 1000).toFixed(1).replace('.', ',') + ' dalla stazione di Modena';

  if (!pas.length) {
    big.textContent = '—';
    bigEl.classList.remove('warn');
    list.innerHTML = '<li><span class="d">Nessun altro passaggio previsto</span></li>';
    return;
  }

  const next = pas[0];
  const diff = next.abs - now.min;
  if (diff < 0.5) { big.textContent = 'Ora'; big.classList.add('warn'); }
  else if (diff < 1) { big.textContent = '< 1 min'; big.classList.add('warn'); }
  else if (diff < 60) { big.textContent = Math.round(diff) + ' min'; big.classList.toggle('warn', diff <= 5); }
  else { big.textContent = hm(next.abs); big.classList.remove('warn'); }
  meta.textContent = 'Treno ' + dirLabel(next.dir) + ' alle ' + hm(next.abs) + (delay ? ' (con ritardo di ' + delay + ' min)' : '');

  list.innerHTML = pas.slice(0, 5).map(p =>
    `<li><span class="t">${hm(p.abs)}</span><span class="d">${dirLabel(p.dir)}</span><span class="r">${rel(p.abs - now.min)}</span></li>`
  ).join('');

  // Avviso 5 minuti prima
  if (notifyOn && diff > 0 && diff <= 5) {
    const key = next.abs + next.dir;
    if (!notified.has(key) && 'Notification' in window && Notification.permission === 'granted') {
      notified.add(key);
      new Notification('Passaggio a livello tra ' + Math.round(diff) + ' min', {
        body: selected.name + ' · treno ' + dirLabel(next.dir) + ' alle ' + hm(next.abs)
      });
    }
  }
}

/* ---------- Treni stimati in movimento ---------- */
const trainMarkers = new Map();

// Stato stimato di ogni corsa in servizio adesso
function treniInServizio(now) {
  const T = now.min - delay;
  const out = [];
  corseDelGiorno(now).forEach(({ dir, t }) => {
    const x = kmAtTime(t, T);
    if (x === null) return;
    // prossima fermata nel senso di marcia
    let next = -1;
    if (dir === 'MS') { for (let i = 0; i < ST.length; i++) if (ST[i].km > x) { next = i; break; } }
    else { for (let i = ST.length - 1; i >= 0; i--) if (ST[i].km < x) { next = i; break; } }
    out.push({
      id: dir + '-' + t[0],
      dir,
      p: latlngAtKm(x),
      prossima: next >= 0 ? ST[next].name : null,
      orario: next >= 0 ? t[next] + delay : null
    });
  });
  return out;
}

function disegnaTreni() {
  const now = rome();
  const visti = new Set();
  treniInServizio(now).forEach(tr => {
    visti.add(tr.id);
    const testo = `<b>Treno ${dirLabel(tr.dir)}</b><br>` +
      (tr.prossima ? `Prossima fermata: ${esc(tr.prossima)} alle ${hm(tr.orario)}` : 'In arrivo al capolinea') +
      (delay ? `<br>Ritardo ipotizzato: +${delay} min` : '') +
      '<br><span style="color:#6b7a72">Posizione stimata dall\'orario</span>';
    let m = trainMarkers.get(tr.id);
    if (!m) {
      m = L.marker([tr.p.lat, tr.p.lng], {
        icon: L.divIcon({ className: '', html: `<div class="tr ${tr.dir}">${tr.dir === 'MS' ? '→' : '←'}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
        zIndexOffset: 500
      }).addTo(trainLayer).bindPopup(testo);
      trainMarkers.set(tr.id, m);
    } else {
      m.setLatLng([tr.p.lat, tr.p.lng]);
      m.setPopupContent(testo);
    }
  });
  trainMarkers.forEach((m, id) => {
    if (!visti.has(id)) { trainLayer.removeLayer(m); trainMarkers.delete(id); }
  });
}

/* ---------- Controlli ---------- */
const delayInput = document.getElementById('delay');
delayInput.addEventListener('input', () => {
  delay = +delayInput.value;
  document.getElementById('delayVal').textContent = delay > 0 ? '+' + delay : delay;
  update();
});

const notifyBtn = document.getElementById('notify');
notifyBtn.addEventListener('click', async () => {
  if (!notifyOn) {
    if ('Notification' in window && Notification.permission !== 'granted') {
      const p = await Notification.requestPermission();
      if (p !== 'granted') return setStatus('Notifiche non consentite: puoi abilitarle nelle impostazioni del browser.');
    }
    notifyOn = true;
    notifyBtn.classList.add('on');
    notifyBtn.textContent = '🔔 Avviso attivo (5 min prima)';
  } else {
    notifyOn = false;
    notifyBtn.classList.remove('on');
    notifyBtn.textContent = '🔔 Avvisami 5 minuti prima';
  }
});

/* ---------- Avvio ---------- */
loadCrossings()
  .then(items => { crossings = items; drawCrossings(); update(); })
  .catch(() => setStatus('Impossibile caricare i passaggi a livello. Controlla la connessione e riprova.'));

startGeo();
const updateSafe = safe(update, 'update');
const treniSafe = safe(disegnaTreni, 'treni');
setInterval(() => { if (!document.hidden) updateSafe(); }, 1000);
setInterval(() => { if (!document.hidden) treniSafe(); }, 500);
updateSafe(); treniSafe();
document.addEventListener('visibilitychange', () => { if (!document.hidden) { updateSafe(); treniSafe(); } });
window.addEventListener('error', e => console.error('[errore]', e.message));

/* ---------- Service worker (solo su http/https) ---------- */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW non registrato', err));
}
