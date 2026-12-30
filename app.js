const STATUSES = ['untouched','progress','revision','done'];
const STATUS_LABEL = { untouched:'Untouched', progress:'In progress', revision:'Needs revision', done:'Done' };
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
// Calm mode counts as reduced motion for every script animation.
const calm = { get matches(){ return lessMotion.matches || document.documentElement.hasAttribute('data-calm'); } };

// ---- Theme + Dark-Mode Radial Ink Wipe ----
function applyTheme(theme){
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f4f2ec' : '#0d1015');
  document.querySelectorAll('.theme').forEach(b=>b.setAttribute('aria-checked', theme === 'light'));
}

function toggleTheme(e){
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'light' ? 'dark' : 'light';
  const commit = ()=>{
    localStorage.setItem('logbook-theme', next);
    applyTheme(next);
  };

  if(!document.startViewTransition || calm.matches){
    commit();
    return;
  }

  const btn = (e && e.currentTarget) || document.querySelector('.theme');
  const rect = btn ? btn.getBoundingClientRect() : null;
  const x = (e && e.clientX) ? e.clientX : rect ? rect.left + rect.width / 2 : innerWidth / 2;
  const y = (e && e.clientY) ? e.clientY : rect ? rect.top + rect.height / 2 : 32;
  const endR = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));

  const vt = document.startViewTransition(commit);
  vt.ready.then(()=>{
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endR}px at ${x}px ${y}px)`] },
      { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' }
    );
  }).catch(()=>{});
}
applyTheme(localStorage.getItem('logbook-theme') || 'dark');

// ---- Text Decode ----
function decodeText(el){
  if(!el || calm.matches || el.dataset.decoded) return;
  el.dataset.decoded = '1';
  const target = el.textContent;
  const glyphs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const totalFrames = 14;
  let frame = 0;
  const tick = ()=>{
    frame++;
    const progress = frame / totalFrames;
    const reveal = Math.floor(progress * target.length);
    let out = '';
    for(let i = 0; i < target.length; i++){
      const ch = target[i];
      if(ch === ' ' || i < reveal) out += ch;
      else out += glyphs[Math.floor(Math.random() * glyphs.length)];
    }
    el.textContent = out;
    if(frame < totalFrames) requestAnimationFrame(tick);
    else el.textContent = target;
  };
  requestAnimationFrame(tick);
}

// ---- Number Odometer ----
const odoCache = new Map();
function odometer(key, value){
  const str = String(value);
  const prev = odoCache.has(key) ? odoCache.get(key) : str;
  odoCache.set(key, str);
  if(calm.matches) return `<span class="num">${escapeHtml(str)}</span>`;

  const maxLen = Math.max(str.length, prev.length);
  const curPadded = str.padStart(maxLen, ' ');
  const prevPadded = prev.padStart(maxLen, ' ');
  const cols = [...curPadded].map((ch, idx)=>{
    const pCh = prevPadded[idx];
    if(!/\d/.test(ch)) return `<span>${ch === ' ' ? '' : escapeHtml(ch)}</span>`;
    const d = Number(ch);
    const pd = /\d/.test(pCh) ? Number(pCh) : d;
    const digits = '0123456789'.split('').map(n=>`<span>${n}</span>`).join('');
    return `<span class="odo-col" data-from="${pd}" data-to="${d}"><span class="odo-track" style="transform:translateY(calc(var(--odo-lh) * -${pd}))">${digits}</span></span>`;
  }).join('');
  return `<span class="num odo" aria-label="${escapeHtml(str)}">${cols}</span>`;
}

function animateOdometers(root = document){
  if(calm.matches) return;
  root.querySelectorAll('.odo-col').forEach(col=>{
    const to = Number(col.dataset.to);
    const track = col.firstElementChild;
    if(!track) return;
    requestAnimationFrame(()=>{
      track.style.transform = `translateY(calc(var(--odo-lh) * -${to}))`;
    });
  });
}

// ---- Checkmark SVG Helper ----
function checkSvg(){
  return `<svg viewBox="0 0 22 22" aria-hidden="true"><rect class="chk-box" x="1" y="1" width="20" height="20" rx="6"/><path class="chk-tick" d="M6.2 11.4l3.3 3.3 6.5-7"/></svg>`;
}

const GIST_FILENAME = 'logbook-data.json';
const GIST_DESCRIPTION = 'logbook-app-data (do not rename or delete)';
const LS_STATE = 'logbook-local-state';
const LS_DIRTY = 'logbook-dirty';
const LS_SETUP = 'logbook-setup';
let user = null;
let state = emptyState();
let activeTabId = null;
let overviewFilter = 'active';
let pendingTabType = 'subject';
let notesDebounceTimer = null;
let notesPending = false;
let fileHandle = null;
let fileWriteTimer = null, fileWriting = false, fileWriteQueued = false, fileError = false;
let fileBlocked = false;
let filePermNeeded = false;
let autoPermAsked = false;
let setupPhase = 'first';
let authFailed = false;
let diaryFilter = 'all';

let localRev = 0;
let syncRunning = false;
let syncQueued = false;
let lastSyncFailed = false;
let syncChain = Promise.resolve();

function emptyState(){ return { tabs: [], subjects: {}, notes: {}, diary: {}, deleted: {} }; }

function makeId(prefix){
  if(window.crypto && crypto.randomUUID) return prefix + crypto.randomUUID();
  return prefix + Date.now() + '-' + Math.random().toString(36).slice(2,8);
}

document.getElementById('today-date').textContent = new Date().toLocaleDateString(undefined,{ weekday:'short', month:'short', day:'numeric' });

// ---- Local storage ----
function saveLocal(){
  try{ localStorage.setItem(LS_STATE, JSON.stringify(state)); }
  catch(e){ console.error('local save failed', e); }
  if(fileHandle && !fileBlocked) scheduleFileWrite();
}
function loadLocal(){
  try{
    const t = localStorage.getItem(LS_STATE);
    if(!t) return null;
    return normalizeState(JSON.parse(t)).s;
  }catch(e){ console.error('local load failed', e); return null; }
}
function isDirty(){ return localStorage.getItem(LS_DIRTY) === '1'; }
function setDirty(v){
  if(v) localStorage.setItem(LS_DIRTY, '1');
  else localStorage.removeItem(LS_DIRTY);
}

// ---- Firebase backend (Auth + Firestore) ----
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyD0-GnHRgA9N3DM4QgpoiJIeXooJ8jeLj4',
  authDomain: 'buktracker.firebaseapp.com',
  projectId: 'buktracker',
  storageBucket: 'buktracker.firebasestorage.app',
  messagingSenderId: '174832475213',
  appId: '1:174832475213:web:dec381a813e0def9ddd004'
};
const FB_CDN = 'https://www.gstatic.com/firebasejs/13.5.0/';
const LS_LINK = 'logbook-google';
let authReady = false;
let fb = null, fbLoading = false, choosing = false;
function linked(){ return localStorage.getItem(LS_LINK) === '1'; }
function live(){ return !!user; }
async function loadFirebase(){
  if(fb || fbLoading || !navigator.onLine) return;
  fbLoading = true;
  try{
    const [app, au, fs] = await Promise.all(['app','auth','firestore-lite'].map(n => import(FB_CDN + 'firebase-' + n + '.js')));
    const a = app.initializeApp(FIREBASE_CONFIG);
    fb = { au, fs, auth: au.getAuth(a), db: fs.getFirestore(a) };
    au.onAuthStateChanged(fb.auth, async u => {
      await ready;                         // never sync before the device copy is loaded
      authReady = true;
      if(choosing) return;
      user = linked() ? u : user && u;
      renderSyncStatus();
      if(user) requestSync();
    });
  }catch(e){ console.error('firebase load failed', e); authReady = true; ready.then(renderSyncStatus); }
  fbLoading = false;
}
setTimeout(loadFirebase); addEventListener('online', loadFirebase);

// Must run directly from a click, or the browser blocks the popup.
async function connectGoogle(){
  const inApp = document.getElementById('app').classList.contains('active');
  const say = m => { if(inApp) toast(m); else document.getElementById('gate-status').textContent = m; };
  if(!navigator.onLine) return say(OFFLINE_MSG);
  if(!fb){ loadFirebase(); return say('Sign-in is still loading. Try again in a moment.'); }
  choosing = true;                         // hold auto-sync until the person has chosen
  busy(true);
  try{
    const u = (await fb.au.signInWithPopup(fb.auth, new fb.au.GoogleAuthProvider())).user;
    if(!state.tabs.length) state = loadLocal() || state;
    busy(true);
    const first = !(await timed(fb.fs.getDoc(fb.fs.doc(fb.db, 'users', u.uid)))).exists();
    busy(false);
    if(first){
      const picked = await askStart();     // first login for this account
      if(!picked){ await fb.au.signOut(fb.auth); return say('Sign-in cancelled. Nothing was uploaded.'); }
      if(picked !== 'fresh'){ state = mergeStates(state, picked); saveLocal(); rerenderIfIdle(); }
    }
    user = u;
  }catch(e){ console.error(e); return say('Sign-in did not finish (' + (e.code || e.message) + '). Try again.'); }
  finally{ choosing = false; busy(false); }
  setDirty(true);                          // merge this device into the cloud copy
  busy(true);
  const ok = await doSync();
  busy(false);
  if(!ok){ user = null; return say('Signed in, but sync failed. Check your Firestore rules.'); }
  localStorage.setItem(LS_LINK, '1');
  localStorage.setItem(LS_SETUP, 'google');
  localStorage.removeItem('logbook-gh-token');
  localStorage.removeItem('logbook-gist-id');
  renderSyncStatus();
  if(PAGE!=='subject'){
    if(inApp || setupPhase==='settings' || !FS_SUPPORTED){ location.href='subjects.html'; return; }
    sessionStorage.setItem('buk-go-subjects','1');
  }
  if(inApp) return;
  if(setupPhase === 'settings') openSettings();
  else if(FS_SUPPORTED){ prepFileGate(); showGate('file'); }
  else startApp();
}

function migrateOldShape(parsed){
  if(Array.isArray(parsed.tabs)) return null;
  if(!Array.isArray(parsed.physics) && !Array.isArray(parsed.maths) && !Array.isArray(parsed.book)) return null;

  const tabs = [];
  const subjects = {};
  const notes = {};

  if(Array.isArray(parsed.physics)){
    const id = makeId('t');
    tabs.push({ id, type:'subject', name:'Physics' });
    subjects[id] = parsed.physics;
  }
  if(Array.isArray(parsed.maths)){
    const id = makeId('t');
    tabs.push({ id, type:'subject', name:'Maths' });
    subjects[id] = parsed.maths;
  }
  if(Array.isArray(parsed.book)){
    const id = makeId('t');
    tabs.push({ id, type:'notes', name:'Book' });
    notes[id] = parsed.book.map(e => ({
      id: e.id || makeId('e'),
      timestamp: e.date ? (e.date + 'T12:00:00.000Z') : new Date().toISOString(),
      content: e.content || ''
    }));
  }
  return { tabs, subjects, notes, diary: {} };
}

function normalizeState(parsed){
  parsed = (parsed && typeof parsed === 'object') ? parsed : {};
  const migrated = migrateOldShape(parsed);
  const s = migrated || {
    tabs: Array.isArray(parsed.tabs) ? parsed.tabs : [],
    subjects: (parsed.subjects && typeof parsed.subjects === 'object') ? parsed.subjects : {},
    notes: (parsed.notes && typeof parsed.notes === 'object') ? parsed.notes : {},
    diary: (parsed.diary && typeof parsed.diary === 'object') ? parsed.diary : {}
  };
  if(!s.diary) s.diary = {};
  s.deleted = (!migrated && parsed.deleted && typeof parsed.deleted === 'object') ? parsed.deleted : {};
  s.tabs.forEach(t=>{
    if(t.type==='subject' && !Array.isArray(s.subjects[t.id])) s.subjects[t.id] = [];
    if(t.type==='notes' && !Array.isArray(s.notes[t.id])) s.notes[t.id] = [];
    if(t.type==='diary' && !Array.isArray(s.diary[t.id])) s.diary[t.id] = [];
  });
  return { s, migrated: !!migrated };
}

// Resolves to 'fresh', an imported state, or null (cancelled).
function askStart(){
  return new Promise(done=>{
    const had = state.tabs.length > 0, back = document.activeElement;
    const m = document.createElement('div');
    m.className = 'modal-overlay open';
    m.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="start-h"><h2 class="modal-title" id="start-h">Start your cloud logbook</h2>'
      + '<p>Do you have a Buk .json file to bring in?' + (had ? ' What is already on this device is kept either way.' : '') + '</p>'
      + '<div class="status-line" role="alert"></div><div class="modal-actions" style="flex-direction:column">'
      + '<button type="button" class="primary">Import a JSON file</button><button type="button">' + (had ? 'Use what is on this device' : 'Start fresh') + '</button><button type="button">Cancel</button></div>'
      + '<input type="file" accept=".json,application/json" hidden></div>';
    document.body.append(m);
    const main = document.getElementById('main'); main.inert = true;
    const [pick, fresh, cancel] = m.querySelectorAll('button'), file = m.querySelector('input');
    const end = v => { m.remove(); main.inert = false; back?.focus(); done(v); };
    pick.onclick = ()=> file.click();
    fresh.onclick = ()=> end('fresh');
    cancel.onclick = ()=> end(null);
    m.onkeydown = e => { e.stopPropagation(); if(e.key === 'Escape') end(null); };
    file.onchange = async ()=>{
      try{
        const x = normalizeState(JSON.parse(await file.files[0].text())).s;
        if(!x.tabs.length) throw new Error('empty');
        end(x);
      }catch(e){ m.querySelector('.status-line').textContent = 'That file has no Buk data. Choose another.'; file.value = ''; }
    };
    pick.focus();
  });
}

function cloudDoc(){ return fb.fs.doc(fb.db, 'users', user.uid); }
async function fetchRemote(){
  const snap = await fb.fs.getDoc(cloudDoc());
  if(!snap.exists()) setDirty(true);       // nothing in the cloud yet: upload, never wipe the device
  // Corrupt JSON throws here, so nothing gets overwritten.
  return normalizeState(snap.exists() ? JSON.parse(snap.data().json) : {});
}

// A transaction re-reads and merges, so two devices can't overwrite each other.
async function patchRemote(jsonText){
  const ref = cloudDoc();
  await fb.fs.runTransaction(fb.db, async tx => {
    const snap = await tx.get(ref);
    const remote = normalizeState(snap.exists() ? JSON.parse(snap.data().json) : {}).s;
    tx.set(ref, { json: JSON.stringify(mergeStates(JSON.parse(jsonText), remote)), updated: Date.now() });
  });
}
// A stalled connection must not leave sync stuck forever.
function timed(p, ms = 15000){
  let t;
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(()=> no(new Error('timeout')), ms); })]).finally(()=> clearTimeout(t));
}

function mergeChapter(prev, c, deleted){
  const win = (c.m || 0) > (prev.m || 0) ? c : prev;
  const lose = win === c ? prev : c;
  const out = Object.assign({}, win);
  const sm = new Map();
  [...(win.subtopics || []), ...(lose.subtopics || [])].forEach(x=>{
    if(deleted[x.id] && deleted[x.id] >= (x.m || 0)) return;
    const p = sm.get(x.id);
    if(!p || (x.m || 0) > (p.m || 0)) sm.set(x.id, x);
  });
  if(sm.size || win.subtopics) out.subtopics = [...sm.values()];
  return out;
}

function mergeStates(a, b){
  const deleted = Object.assign({}, b.deleted);
  for(const k in a.deleted) deleted[k] = Math.max(deleted[k] || 0, a.deleted[k]);

  const out = { tabs: [], subjects: {}, notes: {}, diary: {}, deleted };
  const seenTabs = new Set();
  [...b.tabs, ...a.tabs].forEach(t=>{
    if(seenTabs.has(t.id) || deleted[t.id]) return;
    seenTabs.add(t.id);
    out.tabs.push(t);
  });

  out.tabs=out.tabs.map(t=>{
    const newest=[...a.tabs,...b.tabs].filter(o=>o.id===t.id&&o.am).sort((p,q)=>q.am-p.am)[0];
    return newest?{...t,archived:newest.archived,am:newest.am}:t;
  });

  out.tabs.forEach(t=>{
    if(t.type === 'subject'){
      const map = new Map();
      [...(b.subjects[t.id] || []), ...(a.subjects[t.id] || [])].forEach(c=>{
        if(deleted[c.id] && deleted[c.id] >= (c.m || 0)) return;
        const prev = map.get(c.id);
        map.set(c.id, prev ? mergeChapter(prev, c, deleted) : c);
      });
      out.subjects[t.id] = [...map.values()];
    } else if(t.type === 'diary'){
      const map = new Map();
      [...((b.diary || {})[t.id] || []), ...((a.diary || {})[t.id] || [])].forEach(c=>{
        if(deleted[c.id] && deleted[c.id] >= (c.m || 0)) return;
        const prev = map.get(c.id);
        if(!prev || (c.m || 0) > (prev.m || 0)) map.set(c.id, c);
      });
      out.diary[t.id] = [...map.values()];
    } else {
      const map = new Map();
      [...(b.notes[t.id] || []), ...(a.notes[t.id] || [])].forEach(e=>{
        if(deleted[e.id]) return;
        if(!map.has(e.id)) map.set(e.id, e);
      });
      out.notes[t.id] = [...map.values()];
    }
  });
  return out;
}

// ---- Sync engine ----
async function doSync(){
  if(!live()){ renderSyncStatus(); return false; }
  if(!navigator.onLine){ renderSyncStatus(); return false; }
  syncRunning = true; lastSyncFailed = false; authFailed = false; renderSyncStatus();
  try{
    const remote = await timed(fetchRemote());
    const before = JSON.stringify(state);
    const dirty = isDirty();
    state = dirty ? mergeStates(state, remote.s) : remote.s;
    saveLocal();
    const changed = JSON.stringify(state) !== before;
    if(dirty || remote.migrated){
      const snapshot = JSON.stringify(state, null, 2);
      const rev = localRev;
      await timed(patchRemote(snapshot));
      if(localRev === rev) setDirty(false);
    }
    syncRunning = false;
    renderSyncStatus();
    if(changed) rerenderIfIdle();
    return true;
  }catch(e){
    console.error('sync failed', e);
    syncRunning = false;
    lastSyncFailed = true;
    authFailed = /:401$/.test(String((e && e.message) || ''));
    renderSyncStatus();
    return false;
  }
}

function requestSync(){
  if(!live()) return syncChain;
  if(syncQueued) return syncChain;
  if(syncRunning && !isDirty()) return syncChain;
  syncQueued = true;
  syncChain = syncChain.then(async ()=>{ syncQueued = false; await doSync(); });
  return syncChain;
}

function commitLocal(){
  localRev++;
  saveLocal();
  setDirty(true);
}

function writeState(){
  commitLocal();
  renderSyncStatus();
  return requestSync();
}

function rerenderIfIdle(){
  if(document.body.dataset.page === 'home') landing();
  const box = document.getElementById('views-container'), prev = activeTabId;
  const el = document.activeElement;
  if(el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) return;
  if(!document.getElementById('app').classList.contains('active')) return;
  if(activeTabId !== '__overview__' && !state.tabs.find(t=>t.id===activeTabId)){
    activeTabId = state.tabs.length ? state.tabs[0].id : null;
  }
  renderTabs();
  const drafts = [...box.querySelectorAll('input[id],textarea[id]')].map(e=>[e.id, e.value]);
  keepFocus(box, renderActiveView);
  if(prev === activeTabId) drafts.forEach(([i,v])=>{ const e = document.getElementById(i); if(e && v) e.value = v; });
}

function revealApp(){
  document.getElementById('gate').style.display = 'none';
  document.getElementById('app').classList.add('active');
  if(state.tabs.length > 0 && !activeTabId){
    activeTabId = state.tabs[0].id;
  }
  renderTabs();
  renderActiveView();
  renderSyncStatus();
}

function renderSyncStatus(){
  const note = document.getElementById('file-path-note');
  if(!note) return;
  const dirty = isDirty();
  const FAINT = 'var(--ink-faint)', AMBER = 'var(--amber)', CLAY = 'var(--clay)';
  const lines = [];
  const again = ' <button type="button" class="link-btn" onclick="connectGoogle()">Sign in with Google</button>';
  if(linked() || live()){
    if(syncRunning) lines.push([FAINT, 'Syncing…']);
    else if(!navigator.onLine) lines.push([AMBER, 'Offline. Changes are saved on this device.']);
    else if(!authReady) lines.push([FAINT, '<span class="skel" role="status" aria-label="Checking sign-in"></span>']);
    else if(!live()) lines.push([AMBER, 'Saved on this device. Sign in to sync.' + again]);
    else if(lastSyncFailed) lines.push([CLAY, 'Could not reach cloud sync. Will retry.']);
    else lines.push([FAINT, dirty ? 'Uploading…' : 'Synced.']);
  } else {
    lines.push([FAINT, 'Local only. Connect cloud sync any time from Sync settings.']);
  }
  if(fileHandle){
    const n = escapeHtml(fileHandle.name);
    if(fileBlocked) lines.push([CLAY, n + ' is not valid JSON, so it was left untouched. Fix it or choose another file in Sync settings.']);
    else if(filePermNeeded) lines.push([AMBER, '<button type="button" class="link-btn" onclick="regainFileAccess()">Click here</button> to allow saving to ' + n + ' again.']);
    else if(fileError) lines.push([CLAY, 'Could not write to ' + n + ' — check it still exists. Changes are still kept in browser storage.']);
    else lines.push([FAINT, 'Also saved to ' + n + ' on this computer.']);
  } else {
    lines.push([FAINT, FS_SUPPORTED ? 'Saved in this browser (no local file chosen).' : "Saved in this browser (this browser can't write a local file; Chrome, Edge or Brave can)."]);
  }
  note.innerHTML = lines.map(l=>'<div class="sync-line" style="--c:'+l[0]+'">'+l[1]+'</div>').join('');
}

function downloadBackup(){
  const blob = new Blob([JSON.stringify(state, null, 2)], { type:'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'logbook-backup-' + new Date().toISOString().slice(0,10) + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=> URL.revokeObjectURL(a.href), 1000);
}

// retry triggers
window.addEventListener('online', ()=>{ renderSyncStatus(); requestSync(); });
window.addEventListener('offline', renderSyncStatus);
document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState === 'visible') requestSync();
  else if(fileHandle){ flushNotes(); clearTimeout(fileWriteTimer); writeFileNow(); }
});
window.addEventListener('focus', ()=> requestSync());
setInterval(()=>{ if(isDirty() && !authFailed) requestSync(); }, 30000);

const OFFLINE_MSG = "You're offline. Continue locally and connect Google later from Sync settings.";

function showGate(which){
  ['choice','loading','form','file','settings'].forEach(n=>{
    document.getElementById('gate-'+n).style.display = (n === which) ? 'block' : 'none';
  });
}

// ---- Local file (File System Access API: Chrome / Edge / Brave) ----
const FS_SUPPORTED = !!(window.showSaveFilePicker && window.showOpenFilePicker);
const JSON_TYPES = [{ description:'Buk JSON', accept:{ 'application/json':['.json'] } }];

function idbOpen(){
  return new Promise((res, rej)=>{
    const r = indexedDB.open('logbook-fs', 1);
    r.onupgradeneeded = ()=> r.result.createObjectStore('h');
    r.onsuccess = ()=> res(r.result);
    r.onerror = ()=> rej(r.error);
  });
}
async function idbGet(k){
  const db = await idbOpen();
  return new Promise((res, rej)=>{
    const q = db.transaction('h').objectStore('h').get(k);
    q.onsuccess = ()=> res(q.result || null);
    q.onerror = ()=> rej(q.error);
  });
}
async function idbSet(k, v){
  const db = await idbOpen();
  return new Promise((res, rej)=>{
    const tx = db.transaction('h', 'readwrite');
    tx.objectStore('h').put(v, k);
    tx.oncomplete = ()=> res();
    tx.onerror = ()=> rej(tx.error);
  });
}
async function idbDel(k){
  const db = await idbOpen();
  return new Promise((res, rej)=>{
    const tx = db.transaction('h', 'readwrite');
    tx.objectStore('h').delete(k);
    tx.oncomplete = ()=> res();
    tx.onerror = ()=> rej(tx.error);
  });
}

async function filePerm(h, ask){
  const o = { mode:'readwrite' };
  if(await h.queryPermission(o) === 'granted') return true;
  if(!ask) return false;
  return (await h.requestPermission(o)) === 'granted';
}

async function readFileState(h){
  const f = await h.getFile();
  const text = await f.text();
  if(!text.trim()) return null;
  return normalizeState(JSON.parse(text)).s;
}

async function writeFileNow(){
  if(!fileHandle || fileBlocked || filePermNeeded) return;
  if(fileWriting){ fileWriteQueued = true; return; }
  fileWriting = true;
  try{
    do{
      fileWriteQueued = false;
      const w = await fileHandle.createWritable();
      await w.write(JSON.stringify(state, null, 2));
      await w.close();
    } while(fileWriteQueued);
    fileError = false;
  }catch(e){
    console.error('file write failed', e);
    if(e && e.name === 'NotAllowedError') filePermNeeded = true;
    else fileError = true;
  }
  fileWriting = false;
  renderSyncStatus();
}
function scheduleFileWrite(){
  if(!fileHandle) return;
  clearTimeout(fileWriteTimer);
  fileWriteTimer = setTimeout(writeFileNow, 300);
}

function isEmptyState(x){ return !x.tabs.length; }

function absorbFileState(fs){
  if(!fs) return false;
  const before = JSON.stringify(state);
  state = isEmptyState(state) ? fs : mergeStates(state, fs);
  return JSON.stringify(state) !== before;
}

async function adoptFile(h){
  const fromFile = await readFileState(h);
  fileHandle = h; fileBlocked = false; filePermNeeded = false; fileError = false;
  const changed = absorbFileState(fromFile);
  try{ await idbSet('fileHandle', h); }catch(e){ console.error('could not remember file', e); }
  if(changed) writeState(); else saveLocal();
}

function fileOpenError(e){
  console.error(e);
  return (e && e.name === 'SyntaxError')
    ? 'That file is not valid JSON, so it was left untouched. Fix it or pick another file.'
    : 'Could not open the file (moved, deleted, or access denied). Pick it again.';
}

function afterFileChosen(){
  if(setupPhase === 'settings'){ openSettings(); renderSyncStatus(); } else startApp();
}
async function pickNewFile(){
  const st = document.getElementById('file-status');
  st.style.color = 'var(--clay)'; st.textContent = '';
  try{
    const h = await window.showSaveFilePicker({ suggestedName:'logbook-data.json', types: JSON_TYPES });
    await adoptFile(h);
    afterFileChosen();
  }catch(e){
    if(e && e.name === 'AbortError') return;
    st.textContent = fileOpenError(e);
  }
}
async function pickExistingFile(){
  const st = document.getElementById('file-status');
  st.style.color = 'var(--clay)'; st.textContent = '';
  try{
    const [h] = await window.showOpenFilePicker({ types: JSON_TYPES, multiple:false });
    if(!(await filePerm(h, true))){ st.textContent = 'Write access was not granted, so the file cannot be used.'; return; }
    await adoptFile(h);
    afterFileChosen();
  }catch(e){
    if(e && e.name === 'AbortError') return;
    st.textContent = fileOpenError(e);
  }
}
function prepFileGate(){
  document.getElementById('file-status').textContent = '';
  document.getElementById('file-skip').textContent = setupPhase === 'settings' ? 'Cancel' : 'Skip — keep it in browser storage only';
}
function skipFile(){ if(setupPhase === 'settings') openSettings(); else startApp(); }
function backFromStep(){ if(setupPhase === 'settings') openSettings(); else showGate('choice'); }

function chooseOnline(){
  setupPhase = 'first';
  const status = document.getElementById('choice-status');
  status.textContent = '';
  if(!navigator.onLine){ status.style.color = 'var(--clay)'; status.textContent = OFFLINE_MSG; return; }
  document.getElementById('gate-status').textContent = '';
  showGate('form');
}
function chooseLocal(){
  setupPhase = 'first';
  localStorage.setItem(LS_SETUP, 'local');
  if(FS_SUPPORTED){ prepFileGate(); showGate('file'); } else startApp();
}

function openSettings(){
  flushNotes();
  setupPhase = 'settings';
  document.getElementById('app').classList.remove('active');
  document.getElementById('gate').style.display = 'block';
  refreshSettings();
  showGate('settings');
}
function closeSettings(){
  document.getElementById('gate').style.display = 'none';
  document.getElementById('app').classList.add('active');
  renderTabs(); renderActiveView(); renderSyncStatus();
}
function refreshSettings(){
  const g = linked();
  document.getElementById('set-gist-state').textContent = g
    ? 'Signed in with Google. Changes sync while you are online.'
    : 'Not connected — your Buk is saved on this device only.';
  document.getElementById('set-gist-btn').textContent = g ? 'Sign in again' : 'Sign in with Google';
  document.getElementById('set-gist-off').style.display = g ? '' : 'none';
  document.getElementById('set-file-state').textContent = fileHandle
    ? 'Saving to ' + fileHandle.name + ' on this computer.'
    : (FS_SUPPORTED ? 'No file chosen — saved in this browser only.' : "This browser can't write a local file (Chrome, Edge or Brave can) — saved in this browser only.");
  document.getElementById('set-file-btn').textContent = fileHandle ? 'Change file' : 'Choose file';
  document.getElementById('set-file-btn').style.display = FS_SUPPORTED ? '' : 'none';
  document.getElementById('set-file-off').style.display = fileHandle ? '' : 'none';
}
function settingsGoogle(){
  document.getElementById('gate-status').textContent = '';
  showGate('form');
}
function settingsFile(){ prepFileGate(); showGate('file'); }
function disconnectGoogle(){
  if(!confirm('Disconnect cloud sync? Your data stays on this device and in the cloud.')) return;
  localStorage.removeItem(LS_LINK);
  localStorage.setItem(LS_SETUP, 'local');
  user = null; authFailed = false;
  if(fb) fb.au.signOut(fb.auth);
  refreshSettings();
}
async function forgetFile(){
  if(!confirm('Stop saving to this file? The file itself is not deleted.')) return;
  try{ await idbDel('fileHandle'); }catch(e){}
  fileHandle = null; fileBlocked = false; filePermNeeded = false; fileError = false;
  refreshSettings();
}

async function regainFileAccess(){
  if(!fileHandle || !filePermNeeded) return;
  try{
    if(await filePerm(fileHandle, true)){
      filePermNeeded = false; fileError = false;
      try{
        if(absorbFileState(await readFileState(fileHandle))){ writeState(); rerenderIfIdle(); }
        else saveLocal();
      }catch(e){
        console.error(e);
        if(e && e.name === 'SyntaxError') fileBlocked = true; else fileError = true;
      }
    }
  }catch(e){ console.error(e); }
  renderSyncStatus();
}
document.addEventListener('click', ()=>{
  if(filePermNeeded && !autoPermAsked){ autoPermAsked = true; regainFileAccess(); }
}, true);

async function startApp(){
  showGate('loading');
  state = loadLocal() || emptyState();
  fileHandle = null; fileBlocked = false; filePermNeeded = false; fileError = false;
  let changed = false;
  if(FS_SUPPORTED){
    try{ fileHandle = await idbGet('fileHandle'); }catch(e){ console.error(e); }
    if(fileHandle){
      try{
        if(await filePerm(fileHandle, false)) changed = absorbFileState(await readFileState(fileHandle));
        else filePermNeeded = true;
      }catch(e){
        console.error(e);
        if(e && e.name === 'SyntaxError') fileBlocked = true; else fileError = true;
      }
    }
  }
  if(changed) commitLocal(); else saveLocal();
  revealApp();
  requestSync();
}

async function init(){
  if(!localStorage.getItem(LS_SETUP)){
    let hasFile = false;
    try{ hasFile = !!(await idbGet('fileHandle')); }catch(e){}
    if(hasFile || localStorage.getItem(LS_STATE)) localStorage.setItem(LS_SETUP, 'local');
  }
  if(!localStorage.getItem(LS_SETUP)){ showGate('choice'); return; }
  await startApp();
}

document.getElementById('new-tab-name').addEventListener('keydown', e=>{
  if(e.key === 'Enter' && !e.isComposing){ e.preventDefault(); confirmAddTab(); }
});

function renderTabs(){
  const bar = document.getElementById('tabs-bar');
  keepFocus(bar, ()=>{
    const all = [...state.tabs, { id:'__overview__', type:'overview', name:'Overview' }];
    bar.innerHTML = '<div class="tablist" role="tablist" aria-label="Workspace">' + all.map(t=>
      `<button type="button" role="tab" class="tab" id="tab-${escapeHtml(t.id)}" data-fk="tab-${escapeHtml(t.id)}" data-type="${escapeHtml(t.type)}" data-id="${escapeHtml(t.id)}" data-act="tab" aria-controls="views-container"><span class="dot"></span>${escapeHtml(t.name)}</button>`).join('')
      + '</div><button type="button" class="tab-add" data-act="addTab" data-fk="addTab">+ New tab</button>';
    markActiveTab();
  });
}

function markActiveTab(){
  const tabs = [...document.querySelectorAll('.tab')];
  const on = tabs.find(el=>el.dataset.id === activeTabId);
  tabs.forEach(el=>{
    el.setAttribute('aria-selected', el === on);
    el.tabIndex = el === (on || tabs[0]) ? 0 : -1;
  });
  if(on) document.getElementById('views-container').setAttribute('aria-labelledby', on.id);
}

function switchTab(id){
  activeTabId = id;
  markActiveTab();
  renderActiveView();
}

function currentTab(){
  return state.tabs.find(t=>t.id===activeTabId) || null;
}

function renderActiveView(){
  const container = document.getElementById('views-container');
  if(activeTabId === '__overview__'){
    container.innerHTML = `
      <div class="view active">
        ${segmented('ovFilter', '', overviewFilter, [['active','Active'],['progress','In progress'],['revision','Revision'],['done','Done'],['all','All']])}
        <div id="overview-content"></div>
      </div>
    `;
    renderOverview();
    return;
  }
  const tab = currentTab();
  if(!tab){
    container.innerHTML = '<div class="view active"><div class="empty">Pick a tab above, or create one with the + button.</div></div>';
    return;
  }
  if(tab.type === 'subject'){
    container.innerHTML = `
      <div class="view active">
        <div class="view-head">
          <h2 class="view-title type-subject">${escapeHtml(tab.name)}</h2>
          <button type="button" class="tab-delete" data-fk="delTab" data-act="delTab" data-t="${escapeHtml(tab.id)}">Delete tab</button>
        </div>
        <div class="summary" id="summary-current"></div>
        <div class="add-row">
          <input type="text" id="input-current" aria-label="Chapter name" placeholder="Chapter name" onkeydown="if(event.key==='Enter' && !event.isComposing){ event.preventDefault(); addChapter('${tab.id}'); }">
          <button type="button" onclick="addChapter('${tab.id}')">Add</button>
        </div>
        <div id="list-current"></div>
      </div>
    `;
    renderChapters(tab.id);
  } else if(tab.type === 'diary'){
    const enter = "if(event.key==='Enter' && !event.isComposing){ event.preventDefault(); addDiaryTask('" + tab.id + "'); }";
    container.innerHTML = `
      <div class="view active">
        <div class="view-head">
          <h2 class="view-title type-diary">${escapeHtml(tab.name)}</h2>
          <button type="button" class="tab-delete" data-fk="delTab" data-act="delTab" data-t="${escapeHtml(tab.id)}">Delete tab</button>
        </div>
        <div class="summary" id="summary-current"></div>
        <div class="add-row diary-add">
          <input type="text" id="diary-task" aria-label="Task" placeholder="Task from your teacher" onkeydown="${enter}">
          <input type="text" id="diary-subject" aria-label="Subject (optional)" list="diary-subjects" placeholder="Subject (optional)" onkeydown="${enter}">
          <input type="date" id="diary-due" aria-label="Due date (optional)" title="Due date (optional)" onkeydown="${enter}">
          <button type="button" onclick="addDiaryTask('${tab.id}')">Add</button>
          <datalist id="diary-subjects">${diarySubjectOptions(tab.id)}</datalist>
        </div>
        ${segmented('diaryFilter', tab.id, diaryFilter, [['all','All'],['pending','Pending'],['done','Done']])}
        <div id="list-current"></div>
      </div>
    `;
    renderDiary(tab.id);
  } else {
    container.innerHTML = `
      <div class="view active">
        <div class="view-head">
          <h2 class="view-title type-notes">${escapeHtml(tab.name)}</h2>
          <button type="button" class="tab-delete" data-fk="delTab" data-act="delTab" data-t="${escapeHtml(tab.id)}">Delete tab</button>
        </div>
        <div id="today-open-slot"></div>
        <div class="brief-box">
          <div class="brief-label">New entry</div>
          <div class="brief-sub">Write it before you sleep, or whenever an idea shows up. Every save adds a new entry — nothing here gets overwritten. Press Enter to save, Shift+Enter for a new line.</div>
          <textarea id="brief-input" aria-label="New entry" placeholder="Where things left off, what's next, the line you don't want to lose..." onkeydown="if(event.key==='Enter' && !event.shiftKey && !event.isComposing){ event.preventDefault(); saveBrief('${tab.id}'); }"></textarea>
          <div class="brief-foot">
            <span class="saved-tag" id="brief-saved-tag"></span>
            <button type="button" class="save-btn notes-save" onclick="saveBrief('${tab.id}')">Save entry</button>
          </div>
        </div>
        <div class="log-title">Past entries</div>
        <div id="book-log"></div>
      </div>
    `;
    renderNotes(tab.id);
  }
}

let modalReturn = null;
function openModal(id, focusSel){
  modalReturn = document.activeElement;
  const m = document.getElementById(id);
  m.classList.add('open');
  document.querySelectorAll('#main,.arrow').forEach(e=>e.inert = true);
  m.querySelector(focusSel).focus();
}
function closeModal(id){
  document.getElementById(id).classList.remove('open');
  document.querySelectorAll('#main,.arrow').forEach(e=>e.inert = false);
  const key = modalReturn?.dataset.fk;
  const back = modalReturn?.isConnected ? modalReturn : key && document.querySelector('[data-fk="'+CSS.escape(key)+'"]');
  if(back) back.focus();
  else document.querySelector('.tab[aria-selected="true"]')?.focus();
}
function openAddTab(){
  document.getElementById('new-tab-name').value = '';
  pickTabType('subject');
  openModal('add-tab-modal', 'input');
}
function closeAddTab(){ closeModal('add-tab-modal'); }
function pickTabType(type){
  pendingTabType = type;
  document.querySelectorAll('.type-opt').forEach(el=>{
    el.setAttribute('aria-pressed', el.dataset.type === type);
  });
}
function confirmAddTab(){
  const name = document.getElementById('new-tab-name').value.trim();
  if(!name){ return; }
  const id = makeId('t');
  state.tabs.push({ id, type: pendingTabType, name, m: Date.now() });
  if(pendingTabType === 'subject') state.subjects[id] = [];
  else if(pendingTabType === 'diary') state.diary[id] = [];
  else state.notes[id] = [];
  writeState();
  closeAddTab();
  activeTabId = id;
  renderTabs();
  renderActiveView();
  document.getElementById('tab-' + id)?.focus();
}

function deleteTab(id){
  const tab = state.tabs.find(t=>t.id===id);
  if(!tab) return;
  state.deleted[id] = Date.now();
  state.tabs = state.tabs.filter(t=>t.id!==id);
  delete state.subjects[id];
  delete state.notes[id];
  delete state.diary[id];
  writeState();
  activeTabId = state.tabs.length ? state.tabs[0].id : null;
  renderTabs();
  renderActiveView();
  document.querySelector('.tab[aria-selected="true"], .tab-add')?.focus();
}

function closeWarn(){
  closeModal('warn-modal');
}
function showWarn(subjectLabel){
  document.getElementById('warn-text').textContent =
    'Only one "' + subjectLabel + '" chapter can be "in progress" at once. Move the current one to done or revision first, or drop it back to untouched.';
  openModal('warn-modal', 'button');
}

function addChapter(tabId){
  const input = document.getElementById('input-current');
  const name = input.value.trim();
  if(!name) return;
  const arr = state.subjects[tabId];
  const dupe = arr.some(c=>c.name.trim().toLowerCase()===name.toLowerCase());
  if(dupe){
    const ok = confirm('You already have a chapter called "'+name+'" here. Add it again anyway?');
    if(!ok) return;
  }
  arr.push({ id: makeId('c'), name, status:'untouched', notes:'', m: Date.now() });
  writeState();
  input.value = '';
  renderChapters(tabId);
}

function setStatus(tabId, id, newStatus, selectEl){
  const arr = state.subjects[tabId];
  const ch = arr.find(c=>c.id===id);
  if(!ch || newStatus === ch.status) return;

  if(newStatus === 'progress'){
    const alreadyInProgress = arr.some(c=>c.id!==id && c.status==='progress');
    if(alreadyInProgress){
      const tab = state.tabs.find(t=>t.id===tabId);
      showWarn(tab ? tab.name : 'this subject');
      if(selectEl) selectEl.value = ch.status;
      return;
    }
  }

  ch.status = newStatus;
  ch.m = Date.now();
  writeState();
  renderChapters(tabId);
}

async function deleteChapter(tabId, id){
  const ch = state.subjects[tabId].find(c=>c.id===id);
  if(!ch) return;
  await collapse(id); toast('Chapter deleted');
  state.deleted[id] = Date.now();
  state.subjects[tabId] = state.subjects[tabId].filter(c=>c.id!==id);
  writeState();
  renderChapters(tabId);
}

function debounceNotes(tabId, id, value){
  const ch = state.subjects[tabId].find(c=>c.id===id);
  if(!ch) return;
  ch.notes = value;
  ch.m = Date.now();
  notesPending = true;
  commitLocal();
  clearTimeout(notesDebounceTimer);
  notesDebounceTimer = setTimeout(flushNotes, 600);
}

function flushNotes(){
  clearTimeout(notesDebounceTimer);
  if(!notesPending) return;
  notesPending = false;
  writeState();
}

function updateNotes(tabId, id, value){
  const ch = state.subjects[tabId].find(c=>c.id===id);
  if(!ch) return;
  if(ch.notes !== value){
    ch.notes = value;
    ch.m = Date.now();
    notesPending = true;
    commitLocal();
  }
  flushNotes();
}

const openChapters = new Set();

function toggleChapter(id){
  const el = document.getElementById('cn-' + id);
  if(!el) return;
  el.classList.toggle('open');
  const on = el.classList.contains('open');
  if(on) openChapters.add(id); else openChapters.delete(id);
  el.parentNode.querySelector('.chapter-name').setAttribute('aria-expanded', on);
}

function findChapter(tabId, id){ return (state.subjects[tabId] || []).find(c=>c.id===id); }

function addSubtopic(tabId, chId){
  const input = document.getElementById('sub-input-' + chId);
  const ch = findChapter(tabId, chId);
  if(!input || !ch) return;
  const name = input.value.trim();
  if(!name) return;
  if(!Array.isArray(ch.subtopics)) ch.subtopics = [];
  ch.subtopics.push({ id: makeId('s'), name, done:false, m: Date.now() });
  ch.m = Date.now();
  openChapters.add(chId);
  writeState();
  renderChapters(tabId);
  const again = document.getElementById('sub-input-' + chId);
  if(again) again.focus();
}

function toggleSubtopic(tabId, chId, subId){
  const ch = findChapter(tabId, chId);
  const sub = ch && (ch.subtopics || []).find(x=>x.id===subId);
  if(!sub) return;
  sub.done = !sub.done;
  sub.m = Date.now(); ch.m = sub.m;
  writeState();
  renderChapters(tabId);
}

function deleteSubtopic(tabId, chId, subId){
  const ch = findChapter(tabId, chId);
  if(!ch || !Array.isArray(ch.subtopics)) return;
  state.deleted[subId] = Date.now();
  ch.subtopics = ch.subtopics.filter(x=>x.id!==subId);
  ch.m = Date.now();
  writeState();
  renderChapters(tabId);
}

function renderChapters(tabId){
  const arr = state.subjects[tabId] || [];
  const list = document.getElementById('list-current');
  const summary = document.getElementById('summary-current');
  if(!list || !summary) return;

  const counts = { untouched:0, progress:0, revision:0, done:0 };
  arr.forEach(c=>counts[c.status]++);
  summary.innerHTML = STATUSES.map(s=>chip(dotColor(s), STATUS_LABEL[s], counts[s], `ch-${tabId}-${s}`)).join('');
  animateOdometers(summary);

  keepFocus(list, ()=>{
    if(arr.length===0){ list.innerHTML = '<div class="empty">No chapters yet. Add one above.</div>'; return; }
    list.innerHTML = arr.map(c=>{
      const subs = Array.isArray(c.subtopics) ? c.subtopics : [];
      const nDone = subs.filter(x=>x.done).length;
      const id = escapeHtml(c.id), name = escapeHtml(c.name), open = openChapters.has(c.id);
      const d = `data-t="${escapeHtml(tabId)}" data-c="${id}"`;
      return `<div class="chapter" data-id="${id}">
        <div class="chapter-head">
          <button type="button" class="grip" data-fk="grip${id}" aria-label="Reorder ${name}. Use arrow up or down.">⠿</button>
          <button type="button" class="chapter-name" data-act="expand" ${d} data-fk="exp${id}" aria-expanded="${open}" aria-controls="cn-${id}">${name}${subs.length ? `<span class="sub-count${nDone===subs.length?' all':''}">${odometer(`sub-${c.id}-d`, nDone)}/${odometer(`sub-${c.id}-a`, subs.length)}</span>` : ''}</button>
          <select class="status-select status-${c.status}" aria-label="Status of ${name}" ${d} data-fk="st${id}">${STATUSES.map(s=>`<option value="${s}"${s===c.status?' selected':''}>${STATUS_LABEL[s]}</option>`).join('')}</select>
          <button type="button" class="chapter-del" data-act="delCh" ${d} data-fk="del${id}" aria-label="Remove ${name}">Remove</button>
        </div>
        <div class="chapter-notes${open?' open':''}" id="cn-${id}">
          ${subs.map(x=>{ const sd = `${d} data-s="${escapeHtml(x.id)}"`, n = escapeHtml(x.name); return `<div class="sub-item${x.done?' done':''}">
            <button type="button" class="check" role="switch" aria-checked="${!!x.done}" aria-label="${n}" data-act="sub" ${sd} data-fk="sub${escapeHtml(x.id)}">${checkSvg()}</button>
            <div class="sub-name">${n}</div><span class="sub-state">${x.done?'Done':'Pending'}</span>
            <button type="button" class="chapter-del" data-act="delSub" ${sd} data-fk="ds${escapeHtml(x.id)}" aria-label="Remove ${n}">Remove</button></div>`; }).join('')}
          <div class="sub-add">
            <input type="text" id="sub-input-${id}" aria-label="New subtopic for ${name}" placeholder="Add subtopic (optional)" ${d} data-enter="sub">
            <button type="button" data-act="addSub" ${d}>Add</button>
          </div>
          <textarea aria-label="Notes on ${name}" placeholder="Notes on this chapter" ${d}>${escapeHtml(c.notes||'')}</textarea>
          <div class="moves"><button type="button" data-act="up">Move up</button><button type="button" data-act="down">Move down</button></div>
        </div>
      </div>`;
    }).join('');
    applyOrder();
    animateOdometers(list);
  });
}

function dotColor(s){
  return { untouched:'var(--ink-faint)', progress:'var(--teal)', revision:'var(--clay)', done:'var(--green)' }[s];
}
function escapeHtml(s){
  return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function setOverviewFilter(val){
  overviewFilter = val;
  renderOverview();
}

function renderOverview(){
  const allStatuses = [
    { key:'progress', label:'In progress' },
    { key:'revision', label:'Needs revision' },
    { key:'done', label:'Done' },
    { key:'untouched', label:'Untouched' }
  ];
  let statuses;
  if(overviewFilter === 'active'){
    statuses = allStatuses.filter(s => s.key !== 'untouched');
  } else if(overviewFilter === 'all'){
    statuses = allStatuses;
  } else {
    statuses = allStatuses.filter(s => s.key === overviewFilter);
  }

  const container = document.getElementById('overview-content');
  const subjectTabs = state.tabs.filter(t=>t.type==='subject');

  const diaryHtml = buildDiaryOverview();
  if(subjectTabs.length===0 && !diaryHtml){
    container.innerHTML = '<div class="empty">No subject tabs yet. Create one with the + button to see it here.</div>';
    return;
  }

  let html = '';
  let anySubjectHadContent = false;

  subjectTabs.forEach(tab=>{
    const arr = state.subjects[tab.id] || [];
    const relevant = arr.filter(c => statuses.some(s=>s.key===c.status));
    if(relevant.length===0) return;
    anySubjectHadContent = true;

    html += '<div class="subject-title">'+escapeHtml(tab.name)+'</div>';

    statuses.forEach(g=>{
      const items = arr.filter(c=>c.status===g.key);
      if(items.length===0) return;
      html += '<div class="group-title"><span class="dot" style="background:'+dotColor(g.key)+'"></span>'+g.label+' · '+items.length+'</div>';
      html += items.map(c=>`
        <div class="ov-card">
          <div class="ov-head">
            <div class="ov-name">${escapeHtml(c.name)}</div>
          </div>
          <div class="ov-notes${c.notes ? '' : ' blank'}">${c.notes ? escapeHtml(c.notes) : 'No notes yet.'}</div>
          ${(c.subtopics && c.subtopics.length) ? '<div class="ov-subs">'+c.subtopics.map(x=>'<div class="ov-sub'+(x.done?' done':'')+'"><span>'+(x.done?'&#10003;':'&#9675;')+'</span><span>'+escapeHtml(x.name)+'</span></div>').join('')+'</div>' : ''}
        </div>
      `).join('');
    });
  });

  if(!anySubjectHadContent && !diaryHtml){
    html = '<div class="empty">Nothing matches this filter yet.</div>';
  }

  container.innerHTML = diaryHtml + html;
}

function saveBrief(tabId){
  const input = document.getElementById('brief-input');
  const val = input.value.trim();
  if(!val) return;
  const arr = state.notes[tabId];
  arr.unshift({ id: makeId('e'), timestamp: new Date().toISOString(), content: val });
  writeState();
  input.value = '';
  const tag = document.getElementById('brief-saved-tag');
  tag.textContent = 'Saved';
  setTimeout(()=>{ tag.textContent = ''; }, 2000);
  renderNotes(tabId);
  toast('Entry saved');
}

function renderNotes(tabId){
  const arr = [...(state.notes[tabId] || [])].sort((a,b)=> b.timestamp.localeCompare(a.timestamp));
  const slot = document.getElementById('today-open-slot');
  const log = document.getElementById('book-log');
  if(!slot || !log) return;

  const mostRecent = arr[0];
  if(mostRecent){
    slot.innerHTML = `
      <div class="today-open">
        <div class="tag">Most recent — from ${formatTimestamp(mostRecent.timestamp)}</div>
        <div class="content">${escapeHtml(mostRecent.content)}</div>
      </div>
    `;
  } else {
    slot.innerHTML = '';
  }

  const rest = arr.slice(1);
  if(rest.length===0){
    log.innerHTML = '<div class="empty">Nothing further back yet.</div>';
    return;
  }
  log.innerHTML = rest.map(e=>`
    <div class="log-entry">
      <button type="button" class="log-head" data-act="log" aria-expanded="false">
        <span class="log-date">${formatTimestamp(e.timestamp)}</span>
        <span class="log-preview">${escapeHtml(e.content.slice(0,40))}${e.content.length>40?'…':''}</span>
      </button>
      <div class="log-body">${escapeHtml(e.content)}</div>
    </div>
  `).join('');
}

// ---- Diary ----
function localDayKey(d){
  d = new Date(d);
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}
function formatDueDate(key){
  return new Date(key + 'T00:00:00').toLocaleDateString(undefined,{ weekday:'short', month:'short', day:'numeric' });
}
function isOverdue(t){
  return t.status !== 'done' && t.due && t.due < localDayKey(new Date());
}
function diarySubjectOptions(tabId){
  const set = new Set();
  state.tabs.filter(t=>t.type==='subject').forEach(t=>set.add(t.name));
  (state.diary[tabId] || []).forEach(x=>{ if(x.subject) set.add(x.subject); });
  return [...set].map(n=>'<option value="'+escapeHtml(n)+'"></option>').join('');
}

function addDiaryTask(tabId){
  const taskEl = document.getElementById('diary-task');
  const subjEl = document.getElementById('diary-subject');
  const dueEl = document.getElementById('diary-due');
  if(!taskEl) return;
  const task = taskEl.value.trim();
  if(!task) return;
  state.diary[tabId].push({
    id: makeId('d'),
    task,
    subject: subjEl.value.trim(),
    due: dueEl.value || '',
    status: 'pending',
    created: new Date().toISOString(),
    m: Date.now()
  });
  writeState();
  taskEl.value = '';
  dueEl.value = '';
  taskEl.focus();
  renderDiary(tabId);
}

function toggleDiaryTask(tabId, id){
  const t = (state.diary[tabId] || []).find(x=>x.id===id);
  if(!t) return;
  t.status = t.status === 'done' ? 'pending' : 'done';
  t.m = Date.now();
  if(t.status==='done') toast('Task done');
  writeState();
  renderDiary(tabId);
}

async function deleteDiaryTask(tabId, id){
  const t = (state.diary[tabId] || []).find(x=>x.id===id);
  if(!t) return;
  await collapse(id); toast('Task deleted');
  state.deleted[id] = Date.now();
  state.diary[tabId] = state.diary[tabId].filter(x=>x.id!==id);
  writeState();
  renderDiary(tabId);
}

function setDiaryFilter(tabId, val){
  diaryFilter = val;
  renderDiary(tabId);
}

function renderDiary(tabId){
  const arr = state.diary[tabId] || [];
  const list = document.getElementById('list-current');
  const summary = document.getElementById('summary-current');
  if(!list || !summary) return;

  const pending = arr.filter(t=>t.status !== 'done');
  const overdue = pending.filter(isOverdue).length;
  summary.innerHTML =
    chip('var(--pending)', 'Pending', pending.length, `dy-${tabId}-pend`) +
    chip('var(--done)', 'Done', arr.length - pending.length, `dy-${tabId}-done`) +
    (overdue ? chip('var(--overdue)', 'Overdue', overdue, `dy-${tabId}-over`) : '');
  animateOdometers(summary);

  const shown = arr.filter(t=>
    diaryFilter === 'all' ? true : diaryFilter === 'done' ? t.status === 'done' : t.status !== 'done');

  keepFocus(list, ()=>{
    if(!shown.length){
      list.innerHTML = '<div class="empty">' + (arr.length ? 'Nothing matches this filter.' : 'No tasks yet. Add what your teacher gave you above.') + '</div>';
      return;
    }
    const sorted = [...shown].sort((a,b)=> (b.created || '').localeCompare(a.created || ''));
    const groups = new Map();
    sorted.forEach(t=>{
      const k = localDayKey(t.created || Date.now());
      if(!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    });
    const todayKey = localDayKey(new Date());
    let html = '';
    groups.forEach((items, k)=>{
      html += '<div class="group-title">'+escapeHtml(k === todayKey ? 'Today' : formatDueDate(k))+' · '+items.length+'</div>';
      html += items.map(t=>{
        const done = t.status === 'done', id = escapeHtml(t.id), name = escapeHtml(t.task);
        const d = `data-t="${escapeHtml(tabId)}" data-c="${id}"`;
        return `<div class="swipe" data-id="${id}"><div class="acts"><button type="button" data-act="task" ${d}>${done?'Undo':'Done'}</button><button type="button" data-act="delTask" ${d}>Delete</button></div>
          <div class="task${done?' done':''}">
          <button type="button" class="check" role="switch" aria-checked="${done}" aria-label="${name}" data-act="task" ${d} data-fk="tk${id}">${checkSvg()}</button>
          <div class="task-main"><div class="task-text">${name}</div>
            ${(t.subject || t.due) ? `<div class="task-meta">${t.subject ? '<span class="task-subj">'+escapeHtml(t.subject)+'</span>' : ''}${t.due ? '<span class="task-due'+(isOverdue(t)?' overdue':'')+'">'+dueWords(t)+'Due '+escapeHtml(formatDueDate(t.due))+(isOverdue(t)?' · overdue':'')+'</span>' : ''}</div>` : ''}
          </div>
          <span class="task-state">${done?'Done':'Pending'}</span>
          <button type="button" class="chapter-del" data-act="delTask" ${d} data-fk="dt${id}" aria-label="Remove ${name}">Remove</button>
        </div></div>`;
      }).join('');
    });
    list.innerHTML = html;
  });
}

function buildDiaryOverview(){
  let html = '';
  state.tabs.filter(t=>t.type==='diary').forEach(tab=>{
    const pending = (state.diary[tab.id] || []).filter(t=>t.status !== 'done');
    if(!pending.length) return;
    html += '<div class="subject-title" style="color:var(--teal)">'+escapeHtml(tab.name)+' — pending tasks · '+pending.length+'</div>';
    html += pending.map(t=>`
      <div class="ov-card">
        <div class="ov-head">
          <div class="ov-name">${escapeHtml(t.task)}</div>
        </div>
        <div class="ov-notes">${t.subject ? escapeHtml(t.subject) : ''}${t.subject && t.due ? ' · ' : ''}${t.due ? (isOverdue(t) ? '<span style="color:var(--clay)">Due '+escapeHtml(formatDueDate(t.due))+' · overdue</span>' : 'Due '+escapeHtml(formatDueDate(t.due))) : ''}${(!t.subject && !t.due) ? '<span style="color:var(--ink-faint);font-style:italic">No subject or due date.</span>' : ''}</div>
      </div>
    `).join('');
  });
  return html;
}

function formatTimestamp(ts){
  const dt = new Date(ts);
  return dt.toLocaleDateString(undefined,{ weekday:'short', month:'short', day:'numeric' }) +
    ' · ' + dt.toLocaleTimeString(undefined,{ hour:'numeric', minute:'2-digit' });
}

let car = 0;
function dueWords(t){if(t.status==='done')return '';const d=Math.round((new Date(t.due+'T00:00')-new Date().setHours(0,0,0,0))/864e5);return d===0?'Urgent, today. ':d===1?'Soon, tomorrow. ':d<0?'Late by '+-d+(d===-1?' day. ':' days. '):'';}
function toast(m){
  const box=document.getElementById('toasts'),d=document.createElement('div');d.textContent=m;box.prepend(d);
  while(box.children.length>3)box.lastChild.remove();setTimeout(()=>d.remove(),4000);
}

// ---- Delete Collapse ----
function collapse(id){
  const e=document.querySelector('[data-id="'+id+'"]:is(.chapter,.swipe)');
  if(!e||calm.matches)return Promise.resolve();
  e.style.overflow='hidden';
  return e.animate(
    [{height:e.offsetHeight+'px',opacity:1,transform:'scaleY(1)'},{height:0,opacity:0,transform:'scaleY(0.92)',margin:0,padding:0,borderWidth:0}],
    {duration:280,easing:'cubic-bezier(0.4, 0, 0.2, 1)',fill:'forwards'}
  ).finished;
}

const orders=()=>{try{return JSON.parse(localStorage.getItem('logbook-order'))||{}}catch(e){return {}}};
function applyOrder(){
  const l=document.getElementById('list-current'),o=orders()[currentTab()?.id];if(!l||!o)return;
  const rows=[...l.querySelectorAll(':scope>.chapter')],want=[...rows].sort((a,b)=>o.indexOf(a.dataset.id)-o.indexOf(b.dataset.id));
  if(want.some((e,i)=>e!==rows[i]))want.forEach(e=>l.append(e));
}
function saveOrder(l){const o=orders();o[currentTab().id]=[...l.children].map(e=>e.dataset.id);try{localStorage.setItem('logbook-order',JSON.stringify(o))}catch(e){}}

// ---- Drag Lift & Swipe Actions ----
document.addEventListener('pointerdown',e=>{
  const grip=e.target.closest('.grip'),task=!e.target.closest('button,.chapter-del')&&e.target.closest('.swipe>.task');
  const el=grip?grip.closest('.chapter'):task;if(!el)return;
  const x=e.clientX,y=e.clientY;let to=null,dx=0;const open=el.dataset.open?-152:0;
  const wrap = !grip ? el.parentNode : null;
  if(wrap) wrap.classList.add('dragging');

  const actW=grip?0:el.previousElementSibling.offsetWidth;
  const move=v=>{
    if(grip){
      el.classList.add('lift');
      el.style.translate=`0 ${v.clientY-y}px`;
      const rows=[...el.parentNode.children].filter(r=>r!==el);
      to=rows.find(r=>v.clientY<r.getBoundingClientRect().top+r.offsetHeight/2)||null;
      const at=to?rows.indexOf(to):rows.length;
      rows.forEach((r,i)=>{r.classList.toggle('gap-up',i<at);r.classList.toggle('gap-down',i>=at);});
    }else{
      dx=Math.max(-actW,Math.min(0,open+v.clientX-x));
      el.style.translate=dx+'px';
      const a=el.previousElementSibling;
      a.style.visibility='visible';
      a.style.setProperty('--p',(-dx/actW).toFixed(3));
    }
  };
  const up=()=>{
    removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);
    if(wrap) wrap.classList.remove('dragging');
    if(grip){
      const l=el.parentNode;
      if(el.classList.contains('lift')){l.insertBefore(el,to);saveOrder(l);}
      [...l.children].forEach(r=>{r.classList.remove('lift','gap-up','gap-down');r.style.translate='';});
    }else{
      const keep=dx<-actW/2;
      el.dataset.open=keep?'1':'';
      el.style.translate=keep?'-152px':'';
      const a=el.previousElementSibling;
      a.style.setProperty('--p',keep?1:0);
      a.style.visibility=keep?'visible':'hidden';
    }
  };
  addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);
});

function chip(color,label,n,odoKey){
  return '<div class="chip"><span class="dot" style="background:'+color+'"></span>'+label+' <b>'+(odoKey ? odometer(odoKey, n) : '<span class="num">'+n+'</span>')+'</b></div>';
}
function segmented(act,tabId,value,opts){
  return '<div class="seg" role="group" aria-label="Filter">'+opts.map(([v,l])=>`<button type="button" data-act="${act}" data-t="${escapeHtml(tabId)}" data-v="${v}" data-fk="seg-${v}" aria-pressed="${v===value}">${l}</button>`).join('')+'</div>';
}
function keepFocus(box,render){
  const el=document.activeElement, had=box.contains(el), key=had&&el.dataset.fk;
  const at=had?[...box.querySelectorAll('[data-fk]')].indexOf(el):-1;
  render();
  if(!key)return;
  const now=[...box.querySelectorAll('[data-fk]')];
  (now.find(e=>e.dataset.fk===key)||now[Math.min(at,now.length-1)])?.focus();
}
function move(btn,dir){
  const r=btn.closest('.chapter'),l=r.parentNode;
  if(dir<0)r.previousElementSibling?.before(r);else r.nextElementSibling?.after(r);
  saveOrder(l);btn.focus();
}
function press(el){ el.parentNode.querySelectorAll('[data-v]').forEach(b=>b.setAttribute('aria-pressed',b===el)); }

const ACT={
  tab:d=>switchTab(d.id), addTab:()=>openAddTab(), delTab:d=>deleteTab(d.t),
  expand:d=>toggleChapter(d.c), delCh:d=>deleteChapter(d.t,d.c), addSub:d=>addSubtopic(d.t,d.c),
  sub:d=>toggleSubtopic(d.t,d.c,d.s), delSub:d=>deleteSubtopic(d.t,d.c,d.s),
  task:d=>toggleDiaryTask(d.t,d.c), delTask:d=>deleteDiaryTask(d.t,d.c),
  ovFilter:(d,el)=>{press(el);setOverviewFilter(d.v);}, diaryFilter:(d,el)=>{press(el);setDiaryFilter(d.t,d.v);},
  up:(d,el)=>move(el,-1), down:(d,el)=>move(el,1),
  log:(d,el)=>el.setAttribute('aria-expanded',el.nextElementSibling.classList.toggle('open'))
};
const views=document.getElementById('views-container');
document.getElementById('app').addEventListener('click',e=>{const el=e.target.closest('[data-act]');if(el)ACT[el.dataset.act](el.dataset,el);});
views.addEventListener('change',e=>{const el=e.target;if(el.matches('.status-select'))setStatus(el.dataset.t,el.dataset.c,el.value,el);});
views.addEventListener('input',e=>{const el=e.target;if(el.matches('textarea[data-c]'))debounceNotes(el.dataset.t,el.dataset.c,el.value);});
views.addEventListener('focusout',e=>{const el=e.target;if(el.isConnected&&el.matches('textarea[data-c]')&&findChapter(el.dataset.t,el.dataset.c))updateNotes(el.dataset.t,el.dataset.c,el.value);});

document.addEventListener('keydown',e=>{
  const el=e.target,modal=document.querySelector('.modal-overlay.open');
  if(e.key==='Escape'&&modal){closeModal(modal.id);return;}
  if(e.key==='Enter'&&!e.isComposing&&el.dataset.enter==='sub'){e.preventDefault();addSubtopic(el.dataset.t,el.dataset.c);}
  if(el.matches('.grip')&&/^Arrow(Up|Down)$/.test(e.key)){e.preventDefault();move(el,e.key==='ArrowUp'?-1:1);el.focus();}
  if(el.matches('.tab')&&/^(ArrowLeft|ArrowRight|Home|End)$/.test(e.key)){
    e.preventDefault();const t=[...document.querySelectorAll('.tab')],i=t.indexOf(el);
    const n=e.key==='Home'?0:e.key==='End'?t.length-1:(i+(e.key==='ArrowLeft'?-1:1)+t.length)%t.length;
    t[n].focus();switchTab(t[n].dataset.id);
  }
  if(e.key==='Escape'&&document.querySelector('.sync-drawer.open'))splitSync(false);
  if(/^Arrow(Left|Right)$/.test(e.key)&&!modal&&!e.repeat&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!el.closest('input,textarea,select,[contenteditable],[role=tab]')){
    const d=e.key==='ArrowLeft'?-1:1;
    if(PAGE!=='home')document.querySelector(d<0?'.arrow.prev':'.arrow.next').click();
    else if(!document.getElementById('landing').hidden)spin(d);
  }
});

// ---- Landing & Carousel Depth ----
function progressData(){
  const d=state.tabs.length?state:(loadLocal()||state);
  return d.tabs.filter(t=>t.type==='subject').map(t=>{const a=d.subjects[t.id]||[];return {id:t.id,name:t.name,done:a.filter(c=>c.status==='done').length,all:a.length};});
}
function landing(){
  const box=document.getElementById('car');if(!box||document.getElementById('landing').hidden)return;
  const list=progressData(),key=JSON.stringify(list);
  if(box.dataset.k!==key){
    box.dataset.k=key;
    box.innerHTML=list.length
      ? list.map(x=>`<div><b>${escapeHtml(x.name)}</b><span>${odometer(`car-${x.id}-d`, x.done)} of ${odometer(`car-${x.id}-a`, x.all)} chapters done</span><progress max="${x.all||1}" value="${x.done}" aria-label="${escapeHtml(x.name)} progress"></progress></div>`).join('')
      : '<div data-pos="center"><b>No subjects yet</b><span>Open your logbook and add your first one.</span></div>';
    animateOdometers(box);
  }
  if(box.nextElementSibling) box.nextElementSibling.hidden=list.length<2;
  spin(0);
}
function view(home){
  document.getElementById('landing').hidden=!home;
  document.querySelector('.wrap').hidden=home;
  if(home) landing();
  window.scrollTo(0,0);
  document.getElementById('main').focus({preventScroll:true});
}
function openBook(){view(false);}
function showHome(){view(true);}

function spin(step){
  const cards=[...document.getElementById('car').children];
  const n=cards.length;
  if(!n)return;
  car=(car+step+n)%n;
  const prevIdx=(car-1+n)%n;
  const nextIdx=(car+1)%n;
  cards.forEach((c,i)=>{
    let pos='far';
    if(i===car) pos='center';
    else if(n>1 && i===prevIdx) pos='prev';
    else if(n>2 && i===nextIdx) pos='next';
    c.dataset.pos=pos;
    c.setAttribute('aria-hidden', pos!=='center');
  });
}

/* ---- Multi-page routing & frosted drawer ---- */
const PAGE=document.body.dataset.page, ORDER=['subjects.html','notes.html','diary.html'];
function go(url,style){
  flushNotes();try{sessionStorage.setItem('logbook-anim',style)}catch(e){}
  if(calm.matches){location.href=url;return;}
  document.getElementById('main').classList.add('out-'+style);
  setTimeout(()=>location.href=url,220);
}
(function arrive(){
  let a=null;try{a=sessionStorage.getItem('logbook-anim');sessionStorage.removeItem('logbook-anim')}catch(e){}
  if(a)document.getElementById('main').classList.add('in-'+a);
})();
addEventListener('pageshow',e=>{if(e.persisted)document.getElementById('main').className='';});

if(PAGE==='home'){
  openBook=()=>go('subjects.html','fade');
  revealApp=closeSettings=function(){
    document.getElementById('gate').style.display='none';
    document.getElementById('app').classList.remove('active');
    view(true);
  };
  const open0=openSettings;
  openSettings=function(){view(false);open0();};
}else{
  showHome=()=>go('index.html','fade');
  const mine=()=>state.tabs.filter(t=>t.type===PAGE);
  const fix=()=>{const ids=mine().map(t=>t.id);if(PAGE==='subject')ids.push('__overview__');if(!ids.includes(activeTabId))activeTabId=ids[0]||null;};
  renderTabs=function(){
    fix();const bar=document.getElementById('tabs-bar');
    keepFocus(bar,()=>{
      const all=PAGE==='subject'?[...mine(),{id:'__overview__',type:'overview',name:'Overview'}]:mine();
      bar.innerHTML='<div class="tablist" role="tablist" aria-label="Workspace">'+all.map(t=>`<button type="button" role="tab" class="tab" id="tab-${escapeHtml(t.id)}" data-fk="tab-${escapeHtml(t.id)}" data-type="${escapeHtml(t.type)}" data-id="${escapeHtml(t.id)}" data-act="tab" aria-controls="views-container">${escapeHtml(t.name)}</button>`).join('')+'</div><button type="button" class="tab-add" data-act="addTab" data-fk="addTab">+ New tab</button>';
      markActiveTab();
    });
  };
  const view0=renderActiveView;
  renderActiveView=function(){fix();if(activeTabId)view0();else document.getElementById('views-container').innerHTML='<div class="empty">Nothing here yet. Press “+ New tab” to start.</div>';};
  const add0=openAddTab;
  openAddTab=function(){add0();pickTabType(PAGE);document.querySelector('.type-choice').hidden=true;};
  const step=d=>go(ORDER[(ORDER.indexOf(PAGE==='subject'?'subjects.html':PAGE+'.html')+d+3)%3],d>0?'next':'prev');
  document.querySelectorAll('.arrow').forEach(b=>b.onclick=()=>step(b.classList.contains('next')?1:-1));
}

function splitSync(force){
  const box=document.getElementById('split');
  if(!box) return;
  const open = typeof force === 'boolean' ? force : !box.classList.contains('open');
  box.classList.toggle('open', open);
  const trig = box.querySelector('.trigger');
  trig.setAttribute('aria-expanded', open);
  if(open) box.querySelector('.sync-tray button')?.focus();
  else if(box.contains(document.activeElement)) trig.focus();
}

async function syncPick(kind){
  await ready;
  if(kind==='backup'){downloadBackup();return;}
  splitSync(false);view(false);
  if(localStorage.getItem(LS_SETUP)){openSettings();kind==='google'?settingsGoogle():settingsFile();}
  else{document.getElementById('gate').style.display='block';showGate('choice');}
}

document.querySelectorAll('[data-decode]').forEach(decodeText);
if(PAGE==='home')landing();

/* ---- redirect after sign-in ---- */
const reveal0=revealApp;
revealApp=function(){
  if(sessionStorage.getItem('buk-go-subjects')){sessionStorage.removeItem('buk-go-subjects');if(PAGE!=='subject'){location.href='subjects.html';return;}}
  reveal0();
};
/* ---- landing dashboard ---- */
const WEIGHT={done:100,revision:50,progress:15,untouched:0};
const ago=ms=>{if(!ms)return 'No changes yet';const n=Math.round((new Date().setHours(0,0,0,0)-new Date(ms).setHours(0,0,0,0))/864e5);return n<=0?'Changed today':n===1?'Changed yesterday':'Changed '+n+' days ago';};
let at=0;
landing=function(){
  if(!document.querySelector('.dash'))return;
  const d=state.tabs.length?state:(loadLocal()||state), of=type=>d.tabs.filter(t=>t.type===type&&!t.archived), x=escapeHtml;
  const subjects=of('subject').map(t=>{const c=d.subjects[t.id]||[];
    const pct=c.length?Math.round(c.reduce((a,k)=>a+(WEIGHT[k.status]||0),0)/c.length):0;
    const last=Math.max(0,t.m||0,...c.flatMap(k=>[k.m||0,...(k.subtopics||[]).map(s=>s.m||0)]));
    return `<li><span class="ring" style="--p:${pct}"><b>${pct}%</b></span><span><strong>${x(t.name)}</strong><small>${c.length?ago(last):'No chapters yet'}</small></span></li>`;});
  const notes=of('notes').flatMap(t=>(d.notes[t.id]||[]).map(n=>({...n,tab:t.name}))).sort((a,b)=>String(b.timestamp).localeCompare(String(a.timestamp))).slice(0,2)
    .map(n=>`<li><span><strong class="clip">${x(n.content)}</strong><small>${x(n.tab)}, ${new Date(n.timestamp).toLocaleDateString()}</small></span></li>`);
  const today=new Date().setHours(0,0,0,0), left=k=>k.due?Math.round((new Date(k.due+'T00:00')-today)/864e5):Infinity;
  const tasks=of('diary').flatMap(t=>d.diary[t.id]||[]).filter(k=>k.status!=='done').sort((a,b)=>left(a)-left(b)).slice(0,3)
    .map(k=>{const n=left(k),w=n===Infinity?'No due date':n<0?'Late by '+-n+(n===-1?' day':' days'):n===0?'Due today':n===1?'Due tomorrow':n+' days left';
      return `<li><span><strong>${x(k.task)}</strong><small>${x(k.subject||'')}</small></span><em class="${n<=1?'urgent':''}">${w}</em></li>`;});
  const fill=(id,a,none)=>{const e=document.getElementById(id),h=a.length?a.join(''):`<li class="none">${none}</li>`;if(e.innerHTML!==h)e.innerHTML=h;};
  at=subjects.length?(at%subjects.length+subjects.length)%subjects.length:0;
  fill('d-subjects',subjects.slice(at,at+1),'No subjects yet. Open Subjects to add one.');
  document.querySelectorAll('.turn').forEach(b=>b.hidden=subjects.length<2);
  fill('d-notes',notes,'No notes yet.');
  fill('d-tasks',tasks,'Nothing pending.');
};
/* ---- settings tile ---- */
const COG='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.2 2.2M16.9 16.9l2.2 2.2M4.9 19.1l2.2-2.2M16.9 7.1l2.2-2.2"/></svg>';
const settings=document.createElement('dialog');settings.className='settings';settings.setAttribute('aria-labelledby','settings-h');
settings.innerHTML='<div class="sheet"><div class="sheet-head"><h2 id="settings-h">Settings</h2><button type="button" class="shut">Close</button></div><section><h3>Appearance</h3><div class="row look"></div></section><section><h3>Your records</h3><div class="row"><button type="button" class="s-sync">Sync settings</button><button type="button" class="s-backup">Download backup (.json)</button></div></section><section><h3>Help</h3><div class="row tutorial-slot"></div></section></div>';
document.body.append(settings);
const sheet=settings.firstElementChild;let cogFrom=null,closing=false;
function morph(back){
  const a=cogFrom.getBoundingClientRect(),b=sheet.getBoundingClientRect();
  const small={transform:`translate(${a.left-b.left}px,${a.top-b.top}px) scale(${a.width/b.width},${a.height/b.height})`,borderRadius:'50%',opacity:.2};
  const big={transform:'none',borderRadius:'20px',opacity:1};
  return sheet.animate(back?[big,small]:[small,big],{duration:back?220:340,easing:'cubic-bezier(.3,.7,.2,1)',fill:back?'forwards':'none'});
}
function openPanel(cog){cogFrom=cog;settings.classList.remove('leaving');settings.showModal();cog.setAttribute('aria-expanded','true');if(!calm.matches)morph(false);}
async function closePanel(){
  if(!settings.open||closing)return;closing=true;
  if(!calm.matches){settings.classList.add('leaving');const m=morph(true);await m.finished;settings.close();m.cancel();}else settings.close();
  cogFrom.setAttribute('aria-expanded','false');cogFrom.focus();closing=false;
}
settings.addEventListener('cancel',e=>{e.preventDefault();closePanel();});
settings.addEventListener('click',e=>{if(e.target===settings)closePanel();});
settings.addEventListener('keydown',e=>e.stopPropagation());
settings.querySelector('.shut').onclick=closePanel;
settings.querySelector('.s-backup').onclick=()=>downloadBackup();
settings.querySelector('.s-sync').onclick=async()=>{
  await closePanel();
  if(PAGE==='home'){view(false);document.getElementById('gate').style.display='block';}
  if(localStorage.getItem(LS_SETUP))openSettings();
};
settings.querySelector('.tutorial-slot').addEventListener('click',()=>{settings.close();cogFrom.setAttribute('aria-expanded','false');},true);
/* ---- archive and what's new ---- */
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch(e){return d}};
const without=fn=>function(...a){const all=state.tabs;state.tabs=all.filter(t=>!t.archived);try{return fn.apply(this,a)}finally{state.tabs=all}};
if(PAGE==='subject'){renderTabs=without(renderTabs);renderActiveView=without(renderActiveView);}
settings.querySelector('.tutorial-slot').parentElement.insertAdjacentHTML('beforebegin',
 '<details class="d-arch"><summary>Archive</summary><ul></ul></details>');
const arch=settings.querySelector('.d-arch ul');
function paintArchive(){
  const list=state.tabs.filter(t=>t.type==='subject');
  arch.innerHTML=list.map(t=>`<li><span>${escapeHtml(t.name)}${t.archived?' (archived)':''}</span><button type="button" data-id="${escapeHtml(t.id)}">${t.archived?'Restore':'Archive'}</button></li>`).join('')||'<li>No subjects yet.</li>';
}
function setArchived(t,on){t.archived=on;t.am=Date.now();}
function redraw(){if(PAGE==='subject'){renderTabs();renderActiveView();}if(PAGE==='home')landing();}
arch.onclick=e=>{const t=state.tabs.find(t=>t.id===e.target.dataset.id);if(!t)return;setArchived(t,!t.archived);writeState();paintArchive();redraw();};
settings.querySelector('.d-arch').addEventListener('toggle',paintArchive);
const VERSION='2027.1';
if(!localStorage.getItem('buk-version')){
  if(localStorage.getItem('logbook-setup')){
    ['home','subject','notes','diary'].forEach(k=>localStorage.setItem('buk-tour-'+k,'1'));
    const news=document.createElement('dialog');news.className='news';news.setAttribute('aria-labelledby','news-h');
    news.innerHTML='<h2 id="news-h">What’s new in Buk</h2><ul><li>Subject statuses have their colours back.</li><li>Archive subjects that can wait.</li><li>Bonita mode adds colour in the light theme.</li></ul><form method="dialog"><button class="primary">Got it</button></form>';
    document.body.append(news);news.showModal();
  }
  localStorage.setItem('buk-version',VERSION);
}
/* ---- first-time walkthrough ---- */
const TOURS={
 home:[['#t-subjects','Subjects','Use the arrows to move between subjects. Select the tile to open it.'],['#t-notes','Daily notes','Your latest entries. Select the tile to write more.'],['#t-tasks','Assignments','Your pending work. Select the tile to open your diary.'],['#landing .cog','Try it: open Settings','Select the highlighted cog to finish. Theme, archive and backup live there.','try']],
 subject:[['#tabs-bar','Subjects and Overview','Add a subject with “New tab”. Overview shows them together.'],['#views-container','Chapters','Add chapters, set a status, open one for notes and subtopics, reorder or remove it.']],
 notes:[['#tabs-bar','Notebooks','Each tab is a separate notebook.'],['#views-container','Entries','Write an entry and save it. Past entries stay listed below.']],
 diary:[['#tabs-bar','Diaries','Keep tasks in one or more diaries.'],['#views-container','Tasks','Add a task with a subject and due date, tick it when done, or filter the list.']]};
if(PAGE!=='home')TOURS[PAGE].push(['.arrow.next','Move between pages','The arrows, or your left and right keys, go between Subjects, Daily notes and Diary.'],['.cog','Settings','Theme, calm mode, sync, backup and this tutorial.'],['.top','Home','Return to the landing page.']);
const seenKey='buk-tour-'+PAGE, shown=s=>{const e=document.querySelector(s);return e&&e.getClientRects().length?e:null;};
function startTour(){
  const steps=TOURS[PAGE].filter(s=>shown(s[0]));if(!steps.length||document.querySelector('.tour'))return false;
  const dlg=document.createElement('dialog');dlg.className='tour';dlg.setAttribute('aria-labelledby','tour-h');
  dlg.innerHTML='<div class="spot"></div><div class="card"><h2 id="tour-h"></h2><p aria-live="polite"></p><small></small><div><button type="button">Skip</button><button type="button">Back</button><button type="button" class="primary">Next</button></div></div>';
  document.body.append(dlg);
  const [spot,card]=dlg.children,[skip,back,next]=card.querySelectorAll('button');let i=0;
  const place=()=>{const r=shown(steps[i][0]).getBoundingClientRect(),top=Math.max(8,r.top-6),bottom=Math.min(innerHeight-8,r.bottom+6);
    Object.assign(spot.style,{left:r.left-6+'px',top:top+'px',width:r.width+12+'px',height:bottom-top+'px'});
    const h=card.offsetHeight,y=bottom+12+h<innerHeight?bottom+12:top-h-12>8?top-h-12:innerHeight-h-12;card.style.top=y+'px';};
  let doing=false;const show=()=>{const [s,t,p,must]=steps[i];doing=!!must;skip.hidden=next.hidden=doing;spot.tabIndex=doing?0:-1;spot.setAttribute('role',doing?'button':'presentation');spot.setAttribute('aria-label',doing?t:'');spot.onclick=doing?()=>{const el=shown(s);end();el.click();}:null;spot.onkeydown=doing?k=>{if(k.key==='Enter'||k.key===' '){k.preventDefault();spot.click();}}:null;shown(s).scrollIntoView({block:'center'});card.querySelector('h2').textContent=t;card.querySelector('p').textContent=p;card.querySelector('small').textContent=(i+1)+' of '+steps.length;back.hidden=!i;next.textContent=i===steps.length-1?'Finish':'Next';place();(doing?spot:next).focus();};
  const end=e=>{e?.preventDefault();localStorage.setItem(seenKey,'1');removeEventListener('resize',place);removeEventListener('scroll',place);dlg.classList.add('leaving');setTimeout(()=>dlg.remove(),calm.matches?0:280);};
  const turn=d=>{if(i+d>=steps.length)return end();card.classList.add('fade');setTimeout(()=>{i+=d;show();card.classList.remove('fade');},calm.matches?0:180);};
  let busy=false;const once=d=>{if(busy)return;busy=true;turn(d);setTimeout(()=>busy=false,calm.matches?0:200);};
  skip.onclick=end;back.onclick=()=>once(-1);next.onclick=()=>once(1);
  dlg.addEventListener('cancel',e=>{if(doing)e.preventDefault();else end(e);});dlg.addEventListener('keydown',e=>e.stopPropagation());
  addEventListener('resize',place);addEventListener('scroll',place);dlg.showModal();show();return true;
}
document.querySelectorAll('.tutorial-slot').forEach(h=>{const b=document.createElement('button');b.type='button';b.textContent='Show tutorial';b.onclick=startTour;h.append(b);});
if(!localStorage.getItem(seenKey)){const wait=setInterval(()=>{if(shown(PAGE==='home'?'.dash':'#tabs-bar')&&!document.querySelector('.modal-overlay.open')&&startTour())clearInterval(wait);},700);}
if(PAGE==='home'){
  let sliding=false;
  document.querySelectorAll('.turn').forEach(b=>b.onclick=async()=>{
    const d=+b.dataset.d,list=document.getElementById('d-subjects');
    if(sliding)return;
    if(calm.matches){at+=d;landing();return;}
    sliding=true;
    const out=list.firstElementChild.animate([{transform:'none',opacity:1},{transform:`translateX(${-d*100}%)`,opacity:0}],{duration:180,easing:'ease-in',fill:'forwards'});
    await out.finished;at+=d;landing();out.cancel();
    await list.firstElementChild.animate([{transform:`translateX(${d*100}%)`,opacity:0},{transform:'none',opacity:1}],{duration:260,easing:'cubic-bezier(.2,.8,.2,1)'}).finished;
    sliding=false;
  });
  document.querySelectorAll('.tile').forEach(t=>t.addEventListener('click',e=>{
    if(e.target.closest('.turn')||e.ctrlKey||e.metaKey||e.shiftKey)return;
    e.preventDefault();const url=t.querySelector('h2 a').getAttribute('href');
    const done=()=>{try{sessionStorage.setItem('logbook-anim','fade')}catch(x){}location.href=url;};
    if(calm.matches)return done();
    const r=t.getBoundingClientRect(),c=document.createElement('div');c.className='grow '+t.classList[1];document.body.append(c);
    c.animate([{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',borderRadius:'20px',opacity:.6},{left:0,top:0,width:'100vw',height:'100svh',borderRadius:0,opacity:1}],{duration:420,easing:'cubic-bezier(.3,.7,.2,1)',fill:'forwards'}).finished.then(done);
  }));
  addEventListener('pageshow',()=>document.querySelectorAll('.grow').forEach(e=>e.remove()));
  landing();
}
/* ---- calm mode ---- */
document.querySelectorAll('.theme').forEach(t=>{
  const b=document.createElement('button');b.type='button';b.className='quiet calm-switch';b.setAttribute('role','switch');
  const paint=()=>{const on=document.documentElement.hasAttribute('data-calm');b.setAttribute('aria-checked',on);b.textContent='Calm mode: '+(on?'on':'off');};
  b.onclick=()=>{const on=!document.documentElement.hasAttribute('data-calm');document.documentElement.toggleAttribute('data-calm',on);
    try{localStorage.setItem('buk-calm',on?'1':'0')}catch(e){}
    if(on)document.getAnimations().forEach(a=>{try{a.finish()}catch(e){a.cancel()}});
    document.querySelectorAll('.calm-switch').forEach(x=>x.paint());};
  b.paint=paint;paint();
  const group=document.createElement('span');group.className='switches';t.before(group);group.append(b,t);
});
document.querySelectorAll('.switches').forEach((g,i)=>{
  const cog=document.createElement('button');cog.type='button';cog.className='cog';cog.innerHTML=COG;
  cog.setAttribute('aria-label','Settings');cog.title='Settings';cog.setAttribute('aria-haspopup','dialog');cog.setAttribute('aria-expanded','false');
  cog.onclick=()=>openPanel(cog);g.before(cog);
  if(i)g.remove();else settings.querySelector('.look').append(g);
});
/* remember whether the mouse/touch or the keyboard was used last, so focus moved by script rings only for keyboards */
document.addEventListener('pointerdown',()=>document.documentElement.setAttribute('data-pointer',''),true);
document.addEventListener('keydown',()=>document.documentElement.removeAttribute('data-pointer'),true);
/* ---- bonita mode and help bubbles ---- */
{
  const swarm=document.createElement('div');swarm.className='swarm';swarm.setAttribute('aria-hidden','true');swarm.innerHTML='<i></i><i></i><i></i><i></i>';document.body.prepend(swarm);
  const look=settings.querySelector('.switches'),calmBtn=look.querySelector('.calm-switch');
  const bon=document.createElement('button');bon.type='button';bon.className='bonita-switch';bon.setAttribute('role','switch');
  const paint=()=>{const on=document.documentElement.hasAttribute('data-bonita');bon.setAttribute('aria-checked',on);bon.textContent='Bonita mode: '+(on?'on':'off');};
  bon.onclick=()=>{if(bon.getAttribute('aria-disabled')==='true')return;const on=document.documentElement.toggleAttribute('data-bonita');try{localStorage.setItem('buk-bonita',on?'1':'0')}catch(e){}paint();};
  look.append(bon);
  const root=document.documentElement;
  const gate=()=>{
    const calmOn=root.hasAttribute('data-calm');
    if(calmOn&&root.hasAttribute('data-bonita')){root.removeAttribute('data-bonita');try{localStorage.setItem('buk-bonita','0')}catch(e){}}
    const why=calmOn?'Off while Calm mode is on':root.getAttribute('data-theme')!=='light'?'Light theme only':'';
    bon.setAttribute('aria-disabled',!!why);paint();
    if(why)bon.append(Object.assign(document.createElement('small'),{textContent:why}));
  };
  new MutationObserver(gate).observe(root,{attributes:true,attributeFilter:['data-theme','data-calm']});
  gate();
  [[calmBtn,'calm','Reduces motion for sensitive people.'],[bon,'bonita','Bored? Make things colorful']].forEach(([btn,key,text])=>{
    const row=document.createElement('div');row.className='opt '+key+'-row';
    const q=document.createElement('button');q.type='button';q.className='why';q.textContent='?';q.setAttribute('aria-label','About '+key+' mode');q.setAttribute('aria-describedby','tip-'+key);
    q.onclick=()=>q.focus();
    const tip=document.createElement('span');tip.className='bubble';tip.id='tip-'+key;tip.setAttribute('role','tooltip');tip.textContent=text;
    btn.before(row);row.append(btn,q,tip);
  });
}
const ready=init();
/* carry over subjects archived before archive synced */
ready.then(()=>{
  let old=[];try{old=JSON.parse(localStorage.getItem('buk-archive'))||[]}catch(e){}
  const hit=state.tabs.filter(t=>old.includes(t.id));if(!hit.length)return;
  hit.forEach(t=>{t.archived=true;t.am=Date.now();});writeState();localStorage.removeItem('buk-archive');
  if(PAGE==='subject'){renderTabs();renderActiveView();}if(PAGE==='home')landing();
});

// ---- PWA: service worker and install prompt ----
(function pwa(){
  if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e=>console.error('sw failed', e));
  const KEY='logbook-install-dismissed';
  let wrapped=matchMedia('(display-mode: standalone)').matches || navigator.standalone===true || document.referrer.startsWith('android-app://');
  try{ if(wrapped) sessionStorage.setItem('logbook-wrapped','1'); else wrapped=sessionStorage.getItem('logbook-wrapped')==='1'; }catch(e){}
  const ios=/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  let prompt_=null;
  const bar=document.createElement('div');
  bar.className='install'; bar.hidden=true; bar.setAttribute('role','region'); bar.setAttribute('aria-label','Install Buk');
  bar.innerHTML='<span></span><button type="button" class="primary">Install</button><button type="button">Not now</button>';
  document.getElementById('main').prepend(bar);
  const [text,go_,no]=bar.children;
  const openers=['#app .footer-note:last-child','#gate-settings'].map(sel=>{
    const b=document.createElement('button'); b.type='button'; b.textContent='Install app';
    b.onclick=()=>{ localStorage.removeItem(KEY); show(); window.scrollTo(0,0); (go_.hidden?no:go_).focus(); };
    document.querySelector(sel)?.append(' ',b); return b;
  });
  function show(){
    const can=!wrapped && !!(prompt_ || ios);
    openers.forEach(b=>b.hidden=!can);
    bar.hidden=!can || localStorage.getItem(KEY)==='1';
    go_.hidden=!prompt_;
    text.textContent=prompt_ ? 'Install Buk to open it like an app.' : 'To install Buk, tap Share \u2192 Add to Home Screen.';
  }
  go_.onclick=async()=>{ const p=prompt_; prompt_=null; await p.prompt(); show(); };
  no.onclick=()=>{ localStorage.setItem(KEY,'1'); show(); };
  addEventListener('beforeinstallprompt',e=>{ e.preventDefault(); if(!wrapped){ prompt_=e; show(); } });
  addEventListener('appinstalled',()=>{ wrapped=true; show(); });
  show();
})();

// ---- Sign-in skeleton ----
function busy(on){
  document.getElementById('busy')?.remove();
  if(!on) return;
  const d = document.createElement('div');
  d.id = 'busy'; d.setAttribute('role','status'); d.setAttribute('aria-label','Signing in');
  d.innerHTML = '<div><i class="skel"></i><i class="skel"></i><i class="skel"></i><i class="skel"></i></div>';
  document.body.append(d);
}

// ---- Hold to delete ----
(function holdDelete(){
  const SEL = 'button[data-act^="del"]';
  let el = null, timer;
  const stop = ()=>{ clearTimeout(timer); el?.classList.remove('holding'); el = null; };
  const start = b => {
    stop(); el = b; b.classList.add('holding');
    timer = setTimeout(()=>{ stop(); b.dataset.armed = '1'; b.click(); delete b.dataset.armed; }, 1000);
  };
  document.addEventListener('pointerdown', e=>{ const b = e.target.closest(SEL); if(b && e.button === 0) start(b); });
  ['pointerup','pointercancel','keyup'].forEach(n => document.addEventListener(n, stop));
  document.addEventListener('focusout', e=>{ if(e.target === el) stop(); });
  document.addEventListener('pointermove', e=>{ if(el && e.buttons && document.elementFromPoint(e.clientX, e.clientY) !== el) stop(); });
  document.addEventListener('keydown', e=>{
    const b = e.target.closest?.(SEL);
    if(b && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); if(!e.repeat) start(b); }
  });
  document.addEventListener('keyup', e=>{ if(e.key === ' ' && e.target.closest?.(SEL)) e.preventDefault(); });
  document.addEventListener('contextmenu', e=>{ if(e.target.closest(SEL)) e.preventDefault(); });
  document.addEventListener('click', e=>{
    const b = e.target.closest(SEL);
    if(!b || b.dataset.armed) return;
    // Screen readers can't hold, so their click gets a normal confirmation.
    if(e.detail === 0 && confirm('Delete this? This cannot be undone.')) return;
    e.preventDefault(); e.stopPropagation();
    if(e.detail) toast('Press and hold to delete');
  }, true);
})();
