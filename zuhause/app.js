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

async function gist(session) {
  const res = await fetch(`https://api.github.com/gists/${session.gist}`, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${session.token}` }, cache: 'no-store',
  });
  if (res.status === 401 || res.status === 404) throw Object.assign(new Error('Der Zugang ist nicht mehr gültig. Bitte neu anmelden.'), { relogin: true });
  if (!res.ok) throw new Error(`GitHub antwortet nicht (${res.status}).`);
  const data = await res.json();
  const file = data.files['tisch.json'];
  if (!file) return { charaktere: [] };
  const text = file.truncated ? await (await fetch(file.raw_url)).text() : file.content;
  return JSON.parse(text);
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

let rules = null;
const attrName = (k) => rules?.rules?.attributes?.find((a) => a.key === k)?.short ?? k.toUpperCase();
const money = (copper) => {
  const g = Math.floor(copper / 10000), s = Math.floor(copper / 100) % 100, k = copper % 100;
  return [g && `${g} GM`, s && `${s} SM`, k && `${k} KM`].filter(Boolean).join(' ') || '0 KM';
};

function characterCard(c) {
  const equipped = c.items.filter((i) => i.slot);
  const bag = c.items.filter((i) => !i.slot);
  const item = (i) => `<li>${esc(i.props.name)}${i.quantity > 1 ? ` × ${i.quantity}` : ''}</li>`;
  return `<section class="card">
    <h2>${esc(c.name)}</h2>
    <div class="small">Stufe ${c.level}${c.classInfo ? ` · ${esc(c.classInfo.name ?? '')}` : ''}${c.villageName ? ` · in ${esc(c.villageName)}` : ''}</div>
    ${c.homeLocked ? '<p class="lock">Vom Spielleiter gesperrt: zuhause nur ansehen.</p>' : ''}
    <div class="grid">
      <div class="stat">Lebenspunkte<b>${c.hpCurrent} / ${c.hpMax}</b></div>
      <div class="stat">Rüstung<b>${c.physArmor} | ${c.magicArmor}</b></div>
      <div class="stat">Geld<b>${money(c.gold)}</b></div>
      ${c.skillPoints ? `<div class="stat">Skillpunkte<b>${c.skillPoints}</b></div>` : ''}
    </div>
    <div class="grid">${Object.entries(c.attributes).map(([k, v]) => `<div class="stat">${esc(attrName(k))}<b>${v}</b></div>`).join('')}</div>
    <h3>Ausrüstung</h3>${equipped.length ? `<ul>${equipped.map(item).join('')}</ul>` : '<p class="small">nichts angelegt</p>'}
    <h3>Inventar (${c.inventoryUsed} / ${c.inventorySize})</h3>${bag.length ? `<ul>${bag.map(item).join('')}</ul>` : '<p class="small">leer</p>'}
  </section>`;
}

async function showSheet(session) {
  document.body.classList.add('wide');
  app.innerHTML = `<h1>Zuhause</h1><p class="small">Lade deine Charaktere …</p>`;
  try {
    const [table, r] = await Promise.all([gist(session), rules ? rules : repoFile('daten/regeln.json').catch(() => null)]);
    rules = r;
    const when = table.stand ? new Date(table.stand).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '?';
    app.innerHTML = `
      <h1>Zuhause</h1>
      <div class="bar"><span>Angemeldet als <b>${esc(session.konto)}</b></span><button class="secondary" id="logout">Abmelden</button></div>
      <p class="small">Stand vom Tisch: ${esc(when)}. Bearbeiten (Skillpunkte, Ausrüstung, Notizen) kommt als Nächstes.</p>
      ${table.charaktere.length ? table.charaktere.map(characterCard).join('') : '<p>Noch keine Charaktere. Lege sie am Tisch an oder bitte den Spielleiter um Zugriff.</p>'}
      <p><a class="back" href="../">Zurück</a></p>`;
    app.querySelector('#logout').addEventListener('click', () => { saveSession(null); showLogin(); });
  } catch (err) {
    if (err.relogin) { saveSession(null); showLogin(err.message); }
    else app.innerHTML = `<h1>Zuhause</h1><p class="error">${esc(err.message)}</p><p><a class="back" href="../">Zurück</a></p>`;
  }
}

const session = loadSession();
session ? showSheet(session) : showLogin();
