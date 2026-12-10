'use strict';
/* PocketTeX – offline LaTeX editor for iPad (PWA). */

const $ = (s) => document.querySelector(s);
const TEXT_EXT = /\.(tex|bib|sty|cls|bst|txt|md|csv|dat|py|tikz|def|cfg)$/i;
pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

/* ---------- Storage (IndexedDB) ---------- */
const db = {
  _p: null,
  open() {
    return this._p ||= new Promise((res, rej) => {
      const r = indexedDB.open('pockettex', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('projects', { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const d = await this.open();
    return new Promise((res, rej) => {
      const t = d.transaction('projects', mode);
      const out = fn(t.objectStore('projects'));
      t.oncomplete = () => res(out && out.result);
      t.onerror = () => rej(t.error);
    });
  },
  all() { return this.tx('readonly', (s) => s.getAll()); },
  get(id) { return this.tx('readonly', (s) => s.get(id)); },
  put(p) { return this.tx('readwrite', (s) => s.put(p)); },
  del(id) { return this.tx('readwrite', (s) => s.delete(id)); },
};
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

/* ---------- State ---------- */
let project = null;   // {id, name, main, files: {path: string | Uint8Array}, updated}
let curFile = null;
let engine = null;
let lastPdf = null;
let zoom = 1.3;
let saveTimer = null;

const status = (msg, err = false) => { const s = $('#status'); s.textContent = msg; s.classList.toggle('err', err); };

function newProject(kind) {
  const t = TEMPLATES[kind];
  return { id: crypto.randomUUID(), name: t.name, main: t.main, files: { ...t.files }, updated: Date.now() };
}

async function openProject(p) {
  project = p;
  localStorage.setItem('lastProject', p.id);
  $('#projName').textContent = p.name;
  selectFile(p.files[p.main] !== undefined ? p.main : Object.keys(p.files)[0]);
  renderFiles();
  lastPdf = null;
  $('#pdfView').innerHTML = '<p class="hint">Press Compile to see your PDF.</p>';
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}
async function saveNow() {
  clearTimeout(saveTimer);
  if (!project) return;
  project.updated = Date.now();
  await db.put(project);
}

/* ---------- Files pane ---------- */
function renderFiles() {
  const ul = $('#fileList');
  ul.innerHTML = '';
  for (const f of Object.keys(project.files).sort()) {
    const li = document.createElement('li');
    li.textContent = f;
    li.classList.toggle('active', f === curFile);
    li.classList.toggle('main', f === project.main);
    li.onclick = () => { selectFile(f); renderFiles(); };
    ul.appendChild(li);
  }
}
function selectFile(f) {
  curFile = f;
  $('#curFile').textContent = f || '—';
  const ed = $('#editor');
  const v = project.files[f];
  if (typeof v === 'string') { ed.value = v; ed.disabled = false; }
  else { ed.value = v ? `[binary file, ${v.length} bytes]` : ''; ed.disabled = true; }
}

$('#editor').addEventListener('input', (e) => {
  if (curFile && typeof project.files[curFile] === 'string') {
    project.files[curFile] = e.target.value;
    scheduleSave();
  }
});
// Tab key inserts spaces; Cmd/Ctrl+S or Cmd+Enter compiles.
$('#editor').addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    document.execCommand('insertText', false, '  ');
  } else if ((e.metaKey || e.ctrlKey) && (e.key === 's' || e.key === 'Enter')) {
    e.preventDefault();
    compile();
  }
});

$('#btnNewFile').onclick = () => {
  const name = prompt('File name (e.g. sections/intro.tex)');
  if (!name || project.files[name] !== undefined) return;
  project.files[name] = '';
  selectFile(name); renderFiles(); scheduleSave();
};
$('#btnDelFile').onclick = () => {
  if (!curFile || curFile === project.main) return alert('Cannot delete the main file.');
  if (!confirm(`Delete ${curFile}?`)) return;
  delete project.files[curFile];
  selectFile(project.main); renderFiles(); scheduleSave();
};
$('#btnSetMain').onclick = () => {
  if (!/\.tex$/i.test(curFile)) return alert('Main file must be a .tex file.');
  project.main = curFile; renderFiles(); scheduleSave();
};
$('#btnImport').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = async (e) => {
  for (const file of e.target.files) {
    if (/\.zip$/i.test(file.name)) await mergeZip(file, project);
    else project.files[file.name] = await readFile(file);
  }
  e.target.value = '';
  renderFiles(); await saveNow();
};
async function readFile(file) {
  return TEXT_EXT.test(file.name) ? await file.text() : new Uint8Array(await file.arrayBuffer());
}

/* ---------- Zip import / export ---------- */
async function mergeZip(file, p) {
  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter((z) => !z.dir && !z.name.startsWith('__MACOSX') && !/(^|\/)\./.test(z.name));
  // Strip a single top-level folder if everything lives inside one.
  const tops = new Set(entries.map((z) => z.name.split('/')[0]));
  const strip = tops.size === 1 && entries.every((z) => z.name.includes('/')) ? [...tops][0].length + 1 : 0;
  for (const z of entries) {
    const path = z.name.slice(strip);
    p.files[path] = TEXT_EXT.test(path) ? await z.async('string') : await z.async('uint8array');
  }
  return p;
}
async function exportZip() {
  await saveNow();
  const zip = new JSZip();
  for (const [k, v] of Object.entries(project.files)) zip.file(k, v);
  if (lastPdf) zip.file(project.main.replace(/\.tex$/i, '.pdf'), lastPdf);
  const blob = await zip.generateAsync({ type: 'blob' });
  download(blob, `${safeName(project.name)}.zip`);
}
const safeName = (s) => s.replace(/[^\w\- ]+/g, '').trim() || 'project';
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

/* ---------- Engine (BusyTeX: pdfTeX + BibTeX compiled to WebAssembly, packages bundled) ---------- */
const BT = 'busytex/';
const ENGINE_ASSETS = {
  worker: BT + 'busytex_worker.js',
  js: BT + 'busytex.js',
  wasm: BT + 'busytex.wasm',
  basic: BT + 'texlive-basic.js',
  packages: ['texlive-basic', 'ubuntu-texlive-latex-recommended', 'ubuntu-texlive-latex-extra', 'ubuntu-texlive-science'].map((n) => BT + n + '.js'),
};
// Every file the engine needs, so "Prepare for offline" can store them all.
const ALL_ENGINE_FILES = [ENGINE_ASSETS.worker, BT + 'busytex_pipeline.js', ENGINE_ASSETS.js, ENGINE_ASSETS.wasm,
  ...ENGINE_ASSETS.packages, ...ENGINE_ASSETS.packages.map((p) => p.replace(/\.js$/, '.data')), 'extras.zip'];

class TeXEngine {
  constructor() { this.worker = null; this.ready = false; this.pending = null; this.out = []; }
  load() {
    return new Promise((resolve, reject) => {
      const abs = (p) => new URL(p, location.href).href;
      const w = new Worker(ENGINE_ASSETS.worker);
      this.worker = w;
      w.onmessage = ({ data }) => {
        if (data.print !== undefined) { this.out.push(data.print); return; }
        if (data.initialized !== undefined) { this.ready = true; resolve(); return; }
        if (data.exception) {
          const err = new Error(data.exception);
          if (!this.ready) reject(err);
          if (this.pending) { this.pending.reject(err); this.pending = null; }
          return;
        }
        if (data.exit_code !== undefined && this.pending) {
          const p = this.pending; this.pending = null;
          const ok = data.exit_code === 0 && data.pdf && data.pdf.length > 0;
          p.resolve({ status: ok ? 0 : 1, pdf: ok ? data.pdf : null, log: cleanLog(data, this.out) });
        }
      };
      w.onerror = (e) => {
        const err = new Error('TeX engine crashed' + (e.message ? ': ' + e.message : ''));
        if (!this.ready) reject(err);
        if (this.pending) { this.pending.reject(err); this.pending = null; }
        this.ready = false;
      };
      w.postMessage({
        busytex_js: abs(ENGINE_ASSETS.js), busytex_wasm: abs(ENGINE_ASSETS.wasm),
        texmf_local: ['./texmf'],
        preload_data_packages_js: [abs(ENGINE_ASSETS.basic)],
        data_packages_js: ENGINE_ASSETS.packages.map(abs),
        preload: true,
      });
    });
  }
  isReady() { return this.ready && !this.pending; }
  compile(files, main) {
    return new Promise((resolve, reject) => {
      this.out = [];
      this.pending = { resolve, reject };
      this.worker.postMessage({ files, main_tex_path: main, bibtex: null, verbose: 'silent', driver: 'pdftex_bibtex8', data_packages_js: null });
    });
  }
}

// Show the useful part of the log: the LaTeX log of the last run, with errors first.
function cleanLog(data, out) {
  const runs = data.logs || [];
  const last = runs[runs.length - 1] || {};
  const tex = runs.filter((r) => /pdflatex/.test(String(r.cmd)) && r.log).pop() || last;
  const errors = (tex.log || '').split('\n').reduce((acc, line, i, arr) => {
    if (line.startsWith('!')) acc.push(arr.slice(i, i + 4).join('\n'));
    return acc;
  }, []);
  let s = '';
  if (errors.length) s += 'ERRORS\n======\n' + errors.join('\n\n') + '\n\n';
  s += (tex.log || '') + '\n\n';
  if (tex.stdout) s += 'OUTPUT\n======\n' + tex.stdout + '\n';
  if (runs.some((r) => /bibtex/.test(String(r.cmd)))) {
    const b = runs.find((r) => /bibtex/.test(String(r.cmd)));
    s += '\nBIBTEX\n======\n' + (b.stdout || '') + '\n';
  }
  if (!s.trim()) s = out.join('\n') || data.log || '';
  return s;
}

// Font substitutions: the bundled TeX Live lacks Times/Helvetica/Courier and the cm-super fonts,
// so map them to the (bundled, scalable) Latin Modern fonts. Files in the project folder win.
const FONT_FIX = (() => {
  const shapes = ['m/n', 'm/it', 'm/sl', 'm/sc', 'b/n', 'b/it', 'b/sl', 'b/sc', 'bx/n', 'bx/it', 'bx/sl', 'bx/sc'];
  const fd = (enc, fam, to) => {
    let t = `\\ProvidesFile{${enc.toLowerCase()}${fam}.fd}[PocketTeX substitution]\n\\DeclareFontFamily{${enc}}{${fam}}{}\n`;
    for (const sh of shapes) {
      const [ser, shp] = sh.split('/');
      t += `\\DeclareFontShape{${enc}}{${fam}}{${ser}}{${shp}}{<->ssub * ${to}/${ser}/${shp}}{}\n`;
    }
    return t;
  };
  const files = [];
  const map = { ptm: 'lmr', phv: 'lmss', pcr: 'lmtt', cmr: 'lmr', cmss: 'lmss', cmtt: 'lmtt' };
  for (const [fam, to] of Object.entries(map)) {
    for (const enc of ['OT1', 'T1', 'TS1']) {
      if (enc === 'OT1' && fam.startsWith('cm')) continue; // plain Computer Modern is bundled
      files.push({ path: `${enc.toLowerCase()}${fam}.fd`, contents: fd(enc, fam, to) });
    }
  }
  return files;
})();

// Extra packages not in the bundled TeX Live (TikZ/PGF, IEEEtran), built by the deploy workflow.
let extraFiles = null;
async function loadExtras() {
  if (extraFiles) return extraFiles;
  extraFiles = [];
  try {
    const r = await fetch('extras.zip');
    if (!r.ok) return extraFiles;
    const zip = await JSZip.loadAsync(await r.arrayBuffer());
    for (const z of Object.values(zip.files)) {
      if (!z.dir) extraFiles.push({ path: 'texmf/' + z.name, contents: await z.async('uint8array') });
    }
  } catch (e) { console.warn('extras', e); }
  return extraFiles;
}

async function initEngine() {
  try {
    status('Starting TeX engine (first time can take a minute)…');
    $('#btnCompile').disabled = true;
    if (engine && engine.worker) engine.worker.terminate();
    engine = new TeXEngine();
    await Promise.all([engine.load(), loadExtras()]);
    $('#btnCompile').disabled = false;
    status('Ready');
  } catch (e) {
    console.error(e);
    status('Engine failed to load: ' + e.message, true);
  }
}

async function compileFiles(files, main) {
  status('Compiling…');
  const list = Object.entries(files).map(([path, contents]) => ({ path, contents }));
  // Use the scalable Latin Modern fonts (the bundled TeX Live lacks the cm-super fonts).
  // Added on the same line as the first line, so error line numbers stay correct.
  const m = list.find((f) => f.path === main);
  if (m && typeof m.contents === 'string' && !/\\usepackage(\[[^\]]*\])?\{lmodern\}/.test(m.contents)) {
    m.contents = '\\RequirePackage{lmodern}' + m.contents;
  }
  const names = new Set(list.map((f) => f.path));
  const fixes = FONT_FIX.filter((f) => !names.has(f.path));
  return engine.compile(list.concat(fixes, await loadExtras()), main);
}

async function compile() {
  if (!engine || !engine.isReady()) return;
  await saveNow();
  $('#btnCompile').disabled = true;
  const t0 = performance.now();
  try {
    const r = await compileFiles(project.files, project.main);
    $('#logView').textContent = r.log || '';
    if (r.status === 0 && r.pdf) {
      lastPdf = r.pdf;
      await renderPdf(r.pdf);
      status(`Compiled in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    } else {
      status('Errors – see Log', true);
      showLog(true);
    }
  } catch (e) {
    console.error(e);
    status('Compile failed: ' + e.message, true);
    if (!engine.ready) await initEngine();
  } finally {
    $('#btnCompile').disabled = false;
  }
}

/* ---------- PDF preview ---------- */
async function renderPdf(bytes) {
  const view = $('#pdfView');
  const scrollRatio = view.scrollTop / (view.scrollHeight || 1);
  const doc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
  const frag = document.createDocumentFragment();
  const dpr = window.devicePixelRatio || 1;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: zoom * dpr });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    c.style.width = vp.width / dpr + 'px';
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    frag.appendChild(c);
  }
  view.innerHTML = '';
  view.appendChild(frag);
  view.scrollTop = scrollRatio * view.scrollHeight;
  showLog(false);
}
function showLog(on) {
  $('#logView').hidden = !on;
  $('#pdfView').hidden = on;
  $('#btnLog').textContent = on ? 'PDF' : 'Log';
}
$('#btnLog').onclick = () => showLog($('#logView').hidden);
$('#btnZoomIn').onclick = () => { zoom *= 1.2; lastPdf && renderPdf(lastPdf); };
$('#btnZoomOut').onclick = () => { zoom /= 1.2; lastPdf && renderPdf(lastPdf); };
$('#btnPdf').onclick = () => lastPdf ? download(new Blob([lastPdf], { type: 'application/pdf' }), project.main.replace(/\.tex$/i, '.pdf')) : alert('Compile first.');
$('#btnCompile').onclick = compile;
const layouts = ['split', 'edit', 'view'];
$('#btnLayout').onclick = () => {
  const m = $('#main');
  const next = layouts[(layouts.indexOf(m.className) + 1) % layouts.length];
  m.className = next;
};

/* ---------- Projects dialog ---------- */
async function renderProjects() {
  const ul = $('#projList');
  ul.innerHTML = '';
  const all = (await db.all()).sort((a, b) => b.updated - a.updated);
  for (const p of all) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = p.name + (project && p.id === project.id ? '  (open)' : '');
    name.onclick = async () => { await saveNow(); await openProject(p); $('#projDialog').close(); };
    const ren = document.createElement('button'); ren.textContent = 'Rename';
    ren.onclick = async () => {
      const n = prompt('Project name', p.name); if (!n) return;
      p.name = n; await db.put(p);
      if (project && project.id === p.id) { project.name = n; $('#projName').textContent = n; }
      renderProjects();
    };
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.onclick = async () => {
      if (!confirm(`Delete "${p.name}"? Export it first if you need a backup.`)) return;
      await db.del(p.id);
      if (project && project.id === p.id) { const rest = await db.all(); await openProject(rest[0] || await create('blank')); }
      renderProjects();
    };
    li.append(name, ren, del);
    ul.appendChild(li);
  }
  updateOfflineInfo();
}
async function create(kind) { const p = newProject(kind); await db.put(p); return p; }
$('#btnProjects').onclick = async () => { await saveNow(); await renderProjects(); $('#projDialog').showModal(); };
$('#btnCloseDlg').onclick = () => $('#projDialog').close();
document.querySelectorAll('[data-new]').forEach((b) => b.onclick = async () => {
  await saveNow(); await openProject(await create(b.dataset.new)); $('#projDialog').close();
});
$('#btnExport').onclick = exportZip;
$('#btnImportZip').onclick = () => $('#zipInput').click();
$('#zipInput').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const p = { id: crypto.randomUUID(), name: f.name.replace(/\.zip$/i, ''), main: 'main.tex', files: {}, updated: Date.now() };
  await mergeZip(f, p);
  const texs = Object.keys(p.files).filter((k) => /\.tex$/i.test(k));
  p.main = texs.find((k) => /\\documentclass/.test(p.files[k])) || texs[0] || 'main.tex';
  await db.put(p); await openProject(p);
  e.target.value = ''; $('#projDialog').close();
};

/* ---------- Offline preparation ---------- */
// Compiling the templates once while online makes the service worker store every TeX file they use.
$('#btnWarm').onclick = async () => {
  if (!navigator.onLine) return alert('Connect to the internet first.');
  const btn = $('#btnWarm'); btn.disabled = true;
  const info = $('#offlineInfo');
  try {
    let i = 0;
    for (const f of ALL_ENGINE_FILES) {
      info.textContent = `Downloading engine files ${++i}/${ALL_ENGINE_FILES.length}: ${f.split('/').pop()}…`;
      const r = await fetch(f, { cache: 'reload' });
      if (!r.ok && f !== 'extras.zip') throw new Error(`${f}: HTTP ${r.status}`);
      await r.arrayBuffer();
    }
    if (engine && engine.isReady()) {
      for (const kind of ['ieee', 'beamer']) {
        info.textContent = `Test-compiling: ${TEMPLATES[kind].name}…`;
        const r = await compileFiles(TEMPLATES[kind].files, TEMPLATES[kind].main);
        if (r.status !== 0) { $('#logView').textContent = r.log; throw new Error(`${TEMPLATES[kind].name} did not compile – see Log`); }
      }
    }
    localStorage.setItem('warmed', new Date().toISOString());
    info.textContent = 'Done. Turn on Airplane Mode and try compiling to confirm it works.';
  } catch (e) {
    info.textContent = 'Failed: ' + e.message;
  } finally {
    btn.disabled = false; status('Ready');
  }
};
async function updateOfflineInfo(keepText) {
  let txt = '';
  const w = localStorage.getItem('warmed');
  txt += w ? `Prepared for offline on ${new Date(w).toLocaleString()}. ` : 'Not yet prepared for offline use. ';
  if (navigator.storage && navigator.storage.estimate) {
    const e = await navigator.storage.estimate();
    txt += `Storage used: ${(e.usage / 1048576).toFixed(0)} MB.`;
  }
  if (!keepText) $('#offlineInfo').textContent = txt;
}

/* ---------- Boot ---------- */
(async function boot() {
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('sw.js'); } catch (e) { console.warn('SW failed', e); }
    // The engine's download worker must be controlled by the service worker, so wait for it.
    if (!navigator.serviceWorker.controller) {
      await new Promise((r) => {
        navigator.serviceWorker.addEventListener('controllerchange', r, { once: true });
        setTimeout(r, 4000);
      });
    }
  }
  const all = await db.all();
  const last = all.find((p) => p.id === localStorage.getItem('lastProject'));
  await openProject(last || all[0] || await create('ieee'));
  await initEngine();
})();
window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => document.hidden && saveNow());
