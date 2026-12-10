const $ = (id) => document.getElementById(id);

let settings = { ...DEFAULT_SETTINGS };
let tabId = null;
let summary = null;

async function main() {
  settings = await loadSettings();
  $('enabled').checked = settings.enabled;
  $('interval').value = settings.intervalSeconds;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id ?? null;
  await refresh();

  // Odpočet a stav sa obnovujú, kým je popup otvorený.
  setInterval(render, 100);
  setInterval(refresh, 500);
}

async function send(type) {
  if (tabId == null) return null;
  try {
    const response = await chrome.runtime.sendMessage({ type, tabId });
    return response?.error ? null : response;
  } catch {
    return null;
  }
}

async function refresh() {
  summary = await send('popup:get');
  render();
}

function setStatus(tone, title, detail = '') {
  $('status').dataset.tone = tone;
  $('statusTitle').textContent = title;
  $('statusDetail').textContent = detail;
}

function showButtons({ retryNow = false, resume = false, pause = false }) {
  $('retryNow').hidden = !retryNow;
  $('resume').hidden = !resume;
  $('pause').hidden = !pause;
}

function attemptText(n) {
  return settings.maxAttempts ? `pokus ${n} z ${settings.maxAttempts}` : `pokus ${n}`;
}

function render() {
  document.body.classList.toggle('disabled', !settings.enabled);
  const s = summary;

  if (!settings.enabled) {
    setStatus('idle', 'Rozšírenie je vypnuté', 'Automatické opakovanie je vypnuté.');
    return showButtons({});
  }
  if (!s || !s.url || !/^https?:/.test(s.url)) {
    setStatus('idle', 'Táto stránka sa nesleduje', 'Rozšírenie funguje len na stránkach http a https.');
    return showButtons({});
  }
  if (s.paused) {
    setStatus('idle', 'Pozastavené na tejto karte', s.reason ? `Posledná chyba: ${s.reason}` : '');
    return showButtons({ resume: true });
  }
  if (!s.inScope) {
    setStatus('idle', 'Táto stránka sa nesleduje', 'Doména je mimo rozsahu v nastaveniach.');
    return showButtons({});
  }
  if (s.gaveUp) {
    setStatus('fail', `Opakovanie ukončené po ${s.attempts} ${s.attempts === 1 ? 'pokuse' : 'pokusoch'}`, s.reason ?? '');
    return showButtons({ retryNow: true, pause: true });
  }
  if (s.dueAt) {
    const left = Math.max(0, s.dueAt - Date.now()) / 1000;
    const when = left > 0 ? `o ${formatSeconds(left)}` : 'teraz';
    setStatus('warn', `Nový pokus ${when}`, `${s.reason} · ${attemptText(s.attempts + 1)}`);
    return showButtons({ retryNow: true, pause: true });
  }
  if (s.attempts > 0) {
    setStatus('warn', 'Načítavam znova…', `${s.reason} · ${attemptText(s.attempts)}`);
    return showButtons({ pause: true });
  }
  setStatus('ok', 'Stránka sa sleduje', 'Pri podporovanej chybe sa obnoví automaticky.');
  showButtons({ pause: true });
}

async function act(type) {
  const next = await send(type);
  if (next) summary = next;
  render();
}

$('retryNow').addEventListener('click', () => act('popup:retryNow'));
$('pause').addEventListener('click', () => act('popup:pause'));
$('resume').addEventListener('click', () => act('popup:resume'));

$('enabled').addEventListener('change', async (event) => {
  settings.enabled = event.target.checked;
  await saveSettings({ enabled: settings.enabled });
  render();
});

$('interval').addEventListener('change', async (event) => {
  const input = event.target;
  const value = Number(input.value);
  const valid = Number.isFinite(value) && value >= MIN_INTERVAL_SECONDS && value <= MAX_INTERVAL_SECONDS;
  input.setAttribute('aria-invalid', String(!valid));
  input.title = valid ? '' : `Zadajte číslo od ${MIN_INTERVAL_SECONDS} do ${MAX_INTERVAL_SECONDS}.`;
  if (!valid) return;
  settings.intervalSeconds = value;
  await saveSettings({ intervalSeconds: value });
});

$('openOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  for (const [key, { newValue }] of Object.entries(changes)) {
    settings[key] = newValue === undefined ? DEFAULT_SETTINGS[key] : newValue;
  }
  $('enabled').checked = settings.enabled;
  if (document.activeElement !== $('interval')) $('interval').value = settings.intervalSeconds;
  render();
});

main();
