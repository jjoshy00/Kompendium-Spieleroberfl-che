// Heimvariante (E-01, Schritt 2): Anmeldung mit dem normalen Kompendium-Konto, danach Ansicht der Charaktere.
// Ablauf: Name + Passwort → verschlüsseltes Anmeldepaket aus diesem Repository holen (Datei = Prüfsumme des Namens)
// → mit dem Passwort entschlüsseln (PBKDF2 + AES-GCM) → enthält Gist-Kennung und Spiel-Schlüssel → Gist lesen.
// Das Paket bleibt auf diesem Gerät gespeichert (das Passwort nicht).
const REPO = 'jjoshy00/Kompendium-Spieleroberfl-che';
const STORE = 'kompendium-zuhause';
const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function sha256hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function repoFile(path) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, { headers: { accept: 'application/vnd.github.raw+json' }, cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub antwortet nicht (${res.status}). Bitte später noch einmal versuchen.`);
  return res.json();
}

async function openBundle(name, password) {
  const file = (await sha256hex('kompendium:' + name.trim().toLowerCase())).slice(0, 32);
  const bundle = await repoFile(`zuhause/konten/${file}.json`);
  if (!bundle) throw new Error('Für diesen Namen gibt es noch keinen Zugang. Melde dich einmal am Tisch an (im Kompendium beim Spielleiter), danach klappt es hier.');
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(bundle.salt), iterations: bundle.iterations, hash: 'SHA-256' },
    raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(bundle.iv) }, key, b64(bundle.data));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('Name oder Passwort falsch. (Wurde dein Passwort neu gesetzt, melde dich zuerst einmal am Tisch an.)');
  }
}

async function readGist(session) {
  const res = await fetch(`https://api.github.com/gists/${session.gist}`, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${session.token}` }, cache: 'no-store',
  });
  if (res.status === 401 || res.status === 404) throw Object.assign(new Error('Der Zugang ist nicht mehr gültig. Bitte neu anmelden.'), { relogin: true });
  if (!res.ok) throw new Error(`GitHub antwortet nicht (${res.status}).`);
  const data = await res.json();
  const read = async (name, empty) => {
    const file = data.files[name];
    if (!file) return empty;
    const text = file.truncated ? await (await fetch(file.raw_url)).text() : file.content;
    try { return JSON.parse(text); } catch { return empty; }
  };
  return { table: await read('tisch.json', { charaktere: [] }), home: await read('zuhause.json', {}) };
}

async function writeHome(session, home) {
  const res = await fetch(`https://api.github.com/gists/${session.gist}`, {
    method: 'PATCH',
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${session.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ files: { 'zuhause.json': { content: JSON.stringify(home, null, 1) } } }),
  });
  if (!res.ok) throw new Error(`Speichern fehlgeschlagen (GitHub ${res.status}). Bitte noch einmal versuchen.`);
}

const loadSession = () => { try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch { return null; } };
const saveSession = (s) => { try { s ? localStorage.setItem(STORE, JSON.stringify(s)) : localStorage.removeItem(STORE); } catch { /* privat */ } };

function showLogin(error) {
  document.body.classList.remove('wide');
  app.innerHTML = `
    <h1>Zuhause</h1>
    <p>Melde dich mit deinem Kompendium-Konto an (Name und Passwort wie am Tisch). Auf diesem Gerät musst du das nur einmal machen.</p>
    ${error ? `<p class="error">${esc(error)}</p>` : ''}
    <form class="login">
      <label>Name<input name="name" autocomplete="username" required></label>
      <label>Passwort<input name="pw" type="password" autocomplete="current-password" required></label>
      <button>Anmelden</button>
    </form>
    <p><a class="back" href="../">Zurück</a></p>`;
  app.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = app.querySelector('button'); btn.disabled = true; btn.textContent = 'Prüfe …';
    try {
      const s = await openBundle(String(f.get('name')), String(f.get('pw')));
      saveSession(s);
      await showSheet(s);
    } catch (err) { showLogin(err.message); }
  });
}


// ---------- Bogen mit Bearbeiten ----------
// zuhause.json im Gist: { v: 1, charaktere: { <id>: { basis, skill: {attr: n}, slots: {itemId: slot|null}, notizen?, geaendert } } }
// `basis` = Stand vom Tisch, auf dem die Änderungen beruhen. Der Spielleiter übernimmt sie beim Abgleich.
const SLOTS = [['head', 'Kopf'], ['torso', 'Torso'], ['hands', 'Handschuhe'], ['legs', 'Hose'], ['feet', 'Schuhe'],
  ['acc1', 'Accessoire'], ['acc2', 'Accessoire'], ['mystery', 'Mystery'], ['main', 'Haupthand'], ['off', 'Nebenhand']];
const CAT_SLOTS = { head: ['head'], torso: ['torso'], hands: ['hands'], legs: ['legs'], feet: ['feet'], accessory: ['acc1', 'acc2'],
  weapon: ['main', 'off'], shield: ['off', 'main'], mystery: ['mystery'] };
const slotName = (k) => SLOTS.find((s) => s[0] === k)?.[1] ?? k;

let rules = null;
let state = null; // { session, table, home, drafts: {id: change}, open: id|null, msg, error }
const attrList = () => rules?.rules?.attributes ?? [];
const attrName = (k) => attrList().find((a) => a.key === k)?.short ?? k.toUpperCase();
const money = (copper) => {
  const g = Math.floor(copper / 10000), s = Math.floor(copper / 100) % 100, k = copper % 100;
  return [g && `${g} GM`, s && `${s} SM`, k && `${k} KM`].filter(Boolean).join(' ') || '0 KM';
};
const clone = (x) => JSON.parse(JSON.stringify(x));
const draftOf = (c) => state.drafts[c.id] ?? (state.drafts[c.id] = clone(state.home.charaktere?.[c.id] ?? { skill: {}, slots: {} }));
const isEmpty = (d) => !Object.values(d.skill ?? {}).some(Boolean) && !Object.keys(d.slots ?? {}).length && d.notizen === undefined;
const savedOf = (c) => state.home.charaktere?.[c.id] ?? { skill: {}, slots: {} };
const dirty = (c) => JSON.stringify(draftOf(c)) !== JSON.stringify(savedOf(c));

/** Charakter mit den Änderungen von zuhause (Items, die es am Tisch nicht mehr gibt, fallen weg). */
function applied(c) {
  const d = draftOf(c);
  const items = c.items.map((i) => ({ ...i, slot: Object.prototype.hasOwnProperty.call(d.slots, i.id) ? d.slots[i.id] : i.slot }));
  const spent = Object.values(d.skill).reduce((a, b) => a + b, 0);
  const sumBonus = (list) => { const r = {}; list.filter((i) => i.slot).forEach((i) => Object.entries(i.props.bonuses ?? {}).forEach(([k, v]) => { r[k] = (r[k] ?? 0) + v; })); return r; };
  const before = sumBonus(c.items), after = sumBonus(items);
  const attributes = {};
  for (const k of Object.keys(c.attributes)) attributes[k] = c.attributes[k] + (d.skill[k] ?? 0) + (after[k] ?? 0) - (before[k] ?? 0);
  const gearChanged = Object.keys(d.slots).length > 0;
  return { ...c, items, attributes, skillPoints: c.skillPoints - spent, notes: d.notizen ?? c.notes ?? '', gearChanged };
}

/** Anlegen wie am Tisch (vereinfacht): Verdrängtes wandert ins Inventar, Zweihänder nur für Krieger. */
function equip(c, cur, item, wanted) {
  const allowed = CAT_SLOTS[item.props.category] ?? [];
  if (!allowed.length) throw new Error('Dieses Item kann nicht angelegt werden.');
  if (item.quantity > 1) throw new Error('Gestapelte Items können nicht angelegt werden.');
  if (item.locked) throw new Error('Für dieses Item läuft am Tisch gerade eine Anfrage.');
  if (item.props.twoHanded && c.classInfo && c.classInfo.parentKey !== 'krieger') throw new Error('Zweihandwaffen können nur Krieger führen.');
  const others = cur.items.filter((i) => i.slot && i.id !== item.id);
  const inSlot = (s) => others.find((i) => i.slot === s);
  const twoHander = others.find((i) => i.slot === 'main' && i.props.twoHanded);
  const slot = item.props.twoHanded ? 'main' : (wanted ?? allowed.find((s) => !inSlot(s) && !(s === 'off' && twoHander)) ?? allowed[0]);
  const displaced = new Set();
  if (inSlot(slot)) displaced.add(inSlot(slot));
  if (item.props.twoHanded && inSlot('off')) displaced.add(inSlot('off'));
  if (slot === 'off' && twoHander) displaced.add(twoHander);
  const used = cur.items.filter((i) => !i.slot).length;
  if (used - (item.slot ? 0 : 1) + displaced.size > c.inventorySize) throw new Error('Nicht genug Platz im Inventar zum Tauschen.');
  const result = { [item.id]: slot };
  displaced.forEach((i) => { result[i.id] = null; });
  return result;
}

function setSlots(c, changes) {
  const d = draftOf(c);
  for (const [id, slot] of Object.entries(changes)) {
    const orig = c.items.find((i) => String(i.id) === String(id))?.slot ?? null;
    if (slot === orig) delete d.slots[id]; else d.slots[id] = slot;
  }
}

function render() {
  const { session, table } = state;
  const when = table.stand ? new Date(table.stand).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '?';
  const anyDirty = table.charaktere.some(dirty);
  app.innerHTML = `
    <h1>Zuhause</h1>
    <div class="bar"><span>Angemeldet als <b>${esc(session.konto)}</b></span><button class="secondary" data-a="logout">Abmelden</button></div>
    <p class="small">Stand vom Tisch: ${esc(when)}. Was du hier änderst, übernimmt der Spielleiter beim nächsten Treffen.</p>
    ${state.error ? `<p class="error">${esc(state.error)}</p>` : ''}${state.msg ? `<p class="ok">${esc(state.msg)}</p>` : ''}
    ${table.charaktere.length ? table.charaktere.map(card).join('') : '<p>Noch keine Charaktere. Lege sie am Tisch an oder bitte den Spielleiter um Zugriff.</p>'}
    ${anyDirty ? '<div class="savebar"><span>Ungespeicherte Änderungen</span><button data-a="save">Speichern</button></div>' : ''}
    <p><a class="back" href="../">Zurück</a></p>`;
}

function card(c0) {
  const c = applied(c0);
  const locked = c0.homeLocked;
  const d = draftOf(c0);
  const saved = savedOf(c0);
  const pendingTable = !isEmpty(saved);
  const item = (i, where) => `${esc(i.props.name)}${i.quantity > 1 ? ` × ${i.quantity}` : ''}
      ${locked ? '' : where === 'slot' ? `<button class="mini" data-a="off" data-c="${c0.id}" data-i="${i.id}">ablegen</button>`
        : (CAT_SLOTS[i.props.category] && i.quantity === 1) ? (CAT_SLOTS[i.props.category].length > 1 && !i.props.twoHanded
          ? CAT_SLOTS[i.props.category].map((s) => `<button class="mini" data-a="on" data-c="${c0.id}" data-i="${i.id}" data-s="${s}">${esc(slotName(s))}</button>`).join('')
          : `<button class="mini" data-a="on" data-c="${c0.id}" data-i="${i.id}">anlegen</button>`) : ''}`;
  const bySlot = SLOTS.map(([k, n]) => { const i = c.items.find((x) => x.slot === k); return i ? `<li class="it"><span class="small">${esc(n)}:</span> ${item(i, 'slot')}</li>` : ''; }).join('');
  const bag = c.items.filter((i) => !i.slot);
  const attr = (a) => {
    const k = a.key, v = c.attributes[k] ?? 0, plus = d.skill[k] ?? 0;
    const btn = locked ? '' : `<span class="pm"><button class="mini" data-a="minus" data-c="${c0.id}" data-k="${k}" ${plus ? '' : 'disabled'}>−</button><button class="mini" data-a="plus" data-c="${c0.id}" data-k="${k}" ${c.skillPoints > 0 ? '' : 'disabled'}>+</button></span>`;
    return `<div class="stat${v !== (c0.attributes[k] ?? 0) ? ' changed' : ''}">${esc(a.short ?? k)}<b>${v}${plus ? ` <small>(+${plus})</small>` : ''}</b>${btn}</div>`;
  };
  return `<section class="card">
    <h2>${esc(c.name)}</h2>
    <div class="small">Stufe ${c.level}${c.classInfo ? ` · ${esc(c.classInfo.name ?? '')}` : ''}${c.villageName ? ` · in ${esc(c.villageName)}` : ''}</div>
    ${locked ? '<p class="lock">Vom Spielleiter gesperrt: zuhause nur ansehen.</p>' : ''}
    ${pendingTable ? '<p class="note">Gespeicherte Änderungen von zuhause warten auf den Spielleiter.</p>' : ''}
    <div class="grid">
      <div class="stat">Lebenspunkte<b>${c.hpCurrent} / ${c.hpMax}</b></div>
      <div class="stat">Rüstung<b>${c.gearChanged || Object.keys(d.skill).length ? '<small>neu am Tisch</small>' : `${c.physArmor} | ${c.magicArmor}`}</b></div>
      <div class="stat">Geld<b>${money(c.gold)}</b></div>
      <div class="stat${c.skillPoints ? ' changed' : ''}">Skillpunkte<b>${c.skillPoints}</b></div>
    </div>
    <div class="grid">${attrList().filter((a) => a.key in c.attributes).map(attr).join('')}</div>
    <h3>Ausrüstung</h3>${bySlot ? `<ul>${bySlot}</ul>` : '<p class="small">nichts angelegt</p>'}
    <h3>Inventar (${bag.length} / ${c.inventorySize})</h3>${bag.length ? `<ul>${bag.map((i) => `<li class="it">${item(i, 'bag')}</li>`).join('')}</ul>` : '<p class="small">leer</p>'}
    <h3>Notizen</h3>
    <textarea data-a="notes" data-c="${c0.id}" rows="4" ${locked ? 'readonly' : ''} placeholder="Eigene Notizen …">${esc(c.notes)}</textarea>
    ${!locked && dirty(c0) ? `<p><button class="secondary" data-a="reset" data-c="${c0.id}">Änderungen an ${esc(c.name)} verwerfen</button></p>` : ''}
  </section>`;
}

async function save() {
  const { session } = state;
  state.msg = null; state.error = null;
  try {
    // Frisch lesen, damit Änderungen von einem anderen Gerät an anderen Charakteren erhalten bleiben.
    const { table, home } = await readGist(session);
    const out = { v: 1, charaktere: { ...(home.charaktere ?? {}) } };
    for (const c of state.table.charaktere) {
      if (!dirty(c)) continue;
      const d = clone(draftOf(c));
      if (isEmpty(d)) delete out.charaktere[c.id];
      else out.charaktere[c.id] = { ...d, basis: state.table.stand, geaendert: new Date().toISOString() };
    }
    await writeHome(session, out);
    state.home = out; state.table = table; state.drafts = {};
    state.msg = 'Gespeichert. Der Spielleiter sieht die Änderungen beim nächsten Abgleich.';
  } catch (e) { state.error = e.message; }
  render();
}

app.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-a]');
  if (!b || !state) return;
  const c = state.table.charaktere.find((x) => String(x.id) === b.dataset.c);
  const a = b.dataset.a;
  state.error = null; state.msg = null;
  try {
    if (a === 'logout') { saveSession(null); state = null; showLogin(); return; }
    if (a === 'save') { b.disabled = true; b.textContent = 'Speichere …'; save(); return; }
    if (!c || c.homeLocked) return;
    const d = draftOf(c);
    if (a === 'plus' && applied(c).skillPoints > 0) d.skill[b.dataset.k] = (d.skill[b.dataset.k] ?? 0) + 1;
    if (a === 'minus') { d.skill[b.dataset.k] = Math.max(0, (d.skill[b.dataset.k] ?? 0) - 1); if (!d.skill[b.dataset.k]) delete d.skill[b.dataset.k]; }
    if (a === 'on' || a === 'off') {
      const cur = applied(c);
      const it = cur.items.find((i) => String(i.id) === b.dataset.i);
      if (a === 'on') setSlots(c, equip(c, cur, it, b.dataset.s));
      else {
        if (cur.items.filter((i) => !i.slot).length >= c.inventorySize) throw new Error('Kein Platz im Inventar.');
        setSlots(c, { [it.id]: null });
      }
    }
    // Verwerfen = alle Änderungen von zuhause an diesem Charakter weg (auch schon gespeicherte, nach „Speichern“).
    if (a === 'reset') state.drafts[c.id] = { skill: {}, slots: {} };
  } catch (err) { state.error = err.message; }
  render();
});
app.addEventListener('input', (e) => {
  const t = e.target;
  if (!state || t.dataset?.a !== 'notes') return;
  const c = state.table.charaktere.find((x) => String(x.id) === t.dataset.c);
  if (!c || c.homeLocked) return;
  const d = draftOf(c);
  if (t.value === (c.notes ?? '')) delete d.notizen; else d.notizen = t.value;
  if (!app.querySelector('.savebar')) { const pos = t.selectionStart; render(); const n = app.querySelector(`textarea[data-c="${c.id}"]`); n.focus(); n.setSelectionRange(pos, pos); }
});
window.addEventListener('beforeunload', (e) => { if (state?.table.charaktere.some(dirty)) e.preventDefault(); });

async function showSheet(session) {
  document.body.classList.add('wide');
  app.innerHTML = `<h1>Zuhause</h1><p class="small">Lade deine Charaktere …</p>`;
  try {
    const [{ table, home }, r] = await Promise.all([readGist(session), rules ? rules : repoFile('daten/regeln.json').catch(() => null)]);
    rules = r;
    state = { session, table, home, drafts: {}, msg: null, error: null };
    render();
  } catch (err) {
    if (err.relogin) { saveSession(null); showLogin(err.message); }
    else app.innerHTML = `<h1>Zuhause</h1><p class="error">${esc(err.message)}</p><p><a class="back" href="../">Zurück</a></p>`;
  }
}

const session = loadSession();
session ? showSheet(session) : showLogin();
