// Service worker: zachytáva chybové odpovede hlavného rámca a plánuje opätovné načítanie karty.
importScripts('settings.js');

const BADGE_PENDING = '#E8710A';
const BADGE_PAUSED = '#5F6368';
const BADGE_FAILED = '#D93025';
const ALARM_PREFIX = 'retry:';
// Pri dlhších čakaniach môže Chrome service worker uspať, preto ho zobudí alarm.
const ALARM_THRESHOLD_MS = 25000;
// Záložná kontrola úspechu pre stránky bez content scriptu (PDF, obrázky…).
const SUCCESS_FALLBACK_MS = 4000;

// Sieťové chyby, pri ktorých opakovanie nemá zmysel (zrušené, blokované, certifikáty…).
// ERR_HTTP_RESPONSE_CODE_FAILURE rieši už kontrola HTTP kódu.
const IGNORED_NET_ERRORS =
  /ERR_(ABORTED|BLOCKED_BY_|CERT_|UNKNOWN_URL_SCHEME|INVALID_URL|DISALLOWED_URL_SCHEME|FILE_NOT_FOUND|TOO_MANY_REDIRECTS|UNSAFE_REDIRECT|BAD_SSL_CLIENT_AUTH_CERT|SSL_PINNED_KEY|HTTP_RESPONSE_CODE_FAILURE)/;

let settings = { ...DEFAULT_SETTINGS };
let statusRanges = parseStatusCodes(DEFAULT_SETTINGS.statusCodes);

// tabId -> stav karty (pozri newState)
const tabStates = new Map();
const timers = new Map();
const successChecks = new Map();

const ready = (async () => {
  applySettings(await loadSettings());
  const { tabs = {} } = await chrome.storage.session.get('tabs');
  for (const [id, state] of Object.entries(tabs)) tabStates.set(Number(id), state);
  // Po reštarte service workera obnov naplánované pokusy.
  for (const [tabId, state] of tabStates) {
    if (state.dueAt) armTimer(tabId, Math.max(0, state.dueAt - Date.now()));
  }
})();

function newState() {
  return {
    url: null, // adresa, ktorú opakujeme
    attempts: 0, // počet vykonaných opätovných načítaní
    reason: null, // posledná zistená chyba
    dueAt: null, // čas ďalšieho pokusu (ms), null = nič nečaká
    paused: false, // používateľ zastavil opakovanie na tejto karte
    gaveUp: false, // dosiahnutý maximálny počet pokusov
    lastStatus: null, // HTTP kód poslednej odpovede hlavného rámca
    navigating: false, // prebieha navigácia (od onBeforeNavigate po commit/chybu)
    documentId: null, // aktuálny dokument v karte
  };
}

function applySettings(next) {
  settings = next;
  try {
    statusRanges = parseStatusCodes(settings.statusCodes);
  } catch {
    statusRanges = parseStatusCodes(DEFAULT_SETTINGS.statusCodes);
  }
}

function getState(tabId) {
  let state = tabStates.get(tabId);
  if (!state) {
    state = newState();
    tabStates.set(tabId, state);
  }
  return state;
}

function persist() {
  return chrome.storage.session.set({ tabs: Object.fromEntries(tabStates) });
}

function sameUrl(a, b) {
  return !!a && !!b && a.split('#')[0] === b.split('#')[0];
}

function isRetryableStatus(status) {
  return statusInRanges(status, statusRanges);
}

// Retry-After môže byť počet sekúnd alebo HTTP dátum.
function parseRetryAfter(headers) {
  const header = headers?.find((h) => h.name.toLowerCase() === 'retry-after');
  if (!header?.value) return null;
  const seconds = Number(header.value.trim());
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(header.value);
  return Number.isNaN(date) ? null : Math.max(0, (date - Date.now()) / 1000);
}

function computeDelayMs(attempts, retryAfterSeconds) {
  let seconds = settings.intervalSeconds;
  if (settings.backoff) {
    const cap = Math.max(settings.backoffMaxSeconds, settings.intervalSeconds);
    seconds = Math.min(seconds * Math.pow(settings.backoffMultiplier, attempts), cap);
  }
  if (settings.respectRetryAfter && retryAfterSeconds != null) {
    seconds = Math.max(seconds, Math.min(retryAfterSeconds, MAX_INTERVAL_SECONDS));
  }
  return Math.round(Math.max(seconds, MIN_INTERVAL_SECONDS) * 1000);
}

function pluralAttempts(n) {
  return n === 1 ? 'pokuse' : 'pokusoch';
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url ?? '';
  }
}

// ---------------------------------------------------------------------------
// Plánovanie a vykonanie pokusu

async function scheduleRetry(tabId, url, reason, retryAfterSeconds = null) {
  await ready;
  if (!settings.enabled || tabId < 0 || !isUrlInScope(url, settings)) return;

  const state = getState(tabId);
  if (state.dueAt) return;
  if (state.paused) {
    // Zapamätaj si chybu, aby ju 'Pokračovať' v popupe vedelo hneď zopakovať.
    state.url = url;
    state.reason = reason;
    await persist();
    return;
  }
  if (!sameUrl(state.url, url)) {
    state.attempts = 0;
    state.gaveUp = false;
  }
  state.url = url;
  state.reason = reason;
  cancelSuccessCheck(tabId);

  if (settings.maxAttempts > 0 && state.attempts >= settings.maxAttempts) {
    if (!state.gaveUp) {
      state.gaveUp = true;
      notify(
        `fail:${tabId}`,
        'Opakovanie ukončené',
        `${hostOf(url)} – ${reason}, chyba trvá aj po ${state.attempts} ${pluralAttempts(state.attempts)}.`
      );
    }
    await persist();
    updateBadge(tabId);
    sendToTab(tabId, { type: 'banner:hide' });
    return;
  }

  const delayMs = computeDelayMs(state.attempts, retryAfterSeconds);
  state.dueAt = Date.now() + delayMs;
  await persist();
  armTimer(tabId, delayMs);
  updateBadge(tabId);
  sendBanner(tabId, state);
}

function armTimer(tabId, delayMs) {
  clearTimeout(timers.get(tabId));
  timers.set(tabId, setTimeout(() => runRetry(tabId), delayMs));
  if (delayMs >= ALARM_THRESHOLD_MS) {
    chrome.alarms.create(ALARM_PREFIX + tabId, { when: Date.now() + delayMs });
  }
}

function disarmTimer(tabId) {
  clearTimeout(timers.get(tabId));
  timers.delete(tabId);
  chrome.alarms.clear(ALARM_PREFIX + tabId);
}

async function runRetry(tabId) {
  await ready;
  const state = tabStates.get(tabId);
  disarmTimer(tabId);
  if (!state?.dueAt) return;
  state.dueAt = null;

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    forgetTab(tabId);
    return;
  }
  // Chybová stránka už je zobrazená (url), alebo sa ešte len načítava (pendingUrl).
  const committed = sameUrl(tab.url, state.url);
  const loading = sameUrl(tab.pendingUrl, state.url);
  if (!committed && !loading) {
    // Používateľ medzitým odišiel na inú adresu – nič neopakuj.
    resetTab(tabId);
    return;
  }

  state.attempts += 1;
  await persist();
  updateBadge(tabId);
  try {
    if (committed) await chrome.tabs.reload(tabId, { bypassCache: true });
    else await chrome.tabs.update(tabId, { url: state.url });
  } catch {
    forgetTab(tabId);
  }
}

function cancelPending(tabId) {
  const state = tabStates.get(tabId);
  disarmTimer(tabId);
  if (state) state.dueAt = null;
  sendToTab(tabId, { type: 'banner:hide' });
}

function resetTab(tabId) {
  cancelPending(tabId);
  cancelSuccessCheck(tabId);
  const state = tabStates.get(tabId);
  if (state) {
    state.attempts = 0;
    state.reason = null;
    state.gaveUp = false;
  }
  persist();
  updateBadge(tabId);
}

function forgetTab(tabId) {
  disarmTimer(tabId);
  cancelSuccessCheck(tabId);
  tabStates.delete(tabId);
  persist();
}

// Stránka sa načítala bez chyby – ak sme predtým opakovali, oznám úspech.
function markLoaded(tabId) {
  const state = tabStates.get(tabId);
  if (!state || state.navigating || state.dueAt || state.attempts === 0) return;
  if (state.lastStatus != null && isRetryableStatus(state.lastStatus)) return;

  const { attempts, lastStatus, url } = state;
  const suffix = lastStatus && (lastStatus < 200 || lastStatus >= 300) ? ` (HTTP ${lastStatus})` : '';
  resetTab(tabId);
  notify(`ok:${tabId}`, 'Stránka je opäť dostupná', `${hostOf(url)} sa načítala po ${attempts} ${pluralAttempts(attempts)}${suffix}.`);
}

function scheduleSuccessCheck(tabId) {
  cancelSuccessCheck(tabId);
  successChecks.set(
    tabId,
    setTimeout(() => {
      successChecks.delete(tabId);
      markLoaded(tabId);
    }, SUCCESS_FALLBACK_MS)
  );
}

function cancelSuccessCheck(tabId) {
  clearTimeout(successChecks.get(tabId));
  successChecks.delete(tabId);
}

// ---------------------------------------------------------------------------
// Odznak na ikone, banner v stránke, notifikácie

function updateBadge(tabId) {
  const state = tabStates.get(tabId);
  let text = '';
  let color = BADGE_PENDING;
  let title = 'Auto Reconnect';
  if (state?.paused) {
    text = 'II';
    color = BADGE_PAUSED;
    title += ' – pozastavené na tejto karte';
  } else if (state?.gaveUp) {
    text = '✕';
    color = BADGE_FAILED;
    title += ` – opakovanie ukončené po ${state.attempts} ${pluralAttempts(state.attempts)} (${state.reason})`;
  } else if (state?.dueAt || state?.attempts > 0) {
    text = String(state.attempts + (state.dueAt ? 1 : 0));
    title += ` – pokus ${text} (${state.reason})`;
  }
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  chrome.action.setTitle({ tabId, title }).catch(() => {});
}

function bannerPayload(state) {
  return {
    dueAt: state.dueAt,
    attempt: state.attempts + 1,
    maxAttempts: settings.maxAttempts,
    reason: state.reason,
  };
}

function sendBanner(tabId, state) {
  if (settings.showBanner) sendToTab(tabId, { type: 'banner:show', ...bannerPayload(state) });
}

function sendToTab(tabId, message) {
  chrome.tabs.sendMessage(tabId, message).catch(() => {});
}

function notify(id, title, message) {
  if (!settings.notifications) return;
  chrome.notifications.create(id, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title,
    message,
  });
}

chrome.notifications.onClicked.addListener(async (id) => {
  const tabId = Number(id.split(':')[1]);
  chrome.notifications.clear(id);
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch {
    // karta už neexistuje
  }
});

// ---------------------------------------------------------------------------
// Detekcia chýb

function isTopLevel(details) {
  return details.frameId === 0 && details.tabId >= 0 && details.documentLifecycle !== 'prerender';
}

chrome.webNavigation.onBeforeNavigate.addListener(async (details) => {
  if (!isTopLevel(details)) return;
  await ready;
  const state = tabStates.get(details.tabId);
  if (!state) return;
  state.navigating = true;
  state.lastStatus = null;
  cancelSuccessCheck(details.tabId);
  // Navigácia na inú adresu ruší čakajúci pokus aj počítadlo.
  if (!sameUrl(details.url, state.url) && (state.dueAt || state.attempts || state.gaveUp || state.reason)) {
    resetTab(details.tabId);
  }
});

chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (!isTopLevel(details)) return;
  await ready;
  const state = tabStates.get(details.tabId);
  if (!state) return;
  state.navigating = false;
  state.documentId = details.documentId ?? null;
  // Chrome pri navigácii maže odznak karty, obnov ho.
  updateBadge(details.tabId);
});

chrome.webRequest.onHeadersReceived.addListener(
  async (details) => {
    if (details.tabId < 0 || details.documentLifecycle === 'prerender') return;
    await ready;
    const status = details.statusCode;
    if (status >= 300 && status < 400) return; // presmerovanie
    const retryable = isRetryableStatus(status);
    const state = retryable ? getState(details.tabId) : tabStates.get(details.tabId);
    if (state) {
      state.lastStatus = status;
      // Na pozastavenej karte sa stránka načítala v poriadku – nie je čo opakovať.
      if (state.paused && !retryable) state.reason = null;
    }
    if (retryable) {
      scheduleRetry(details.tabId, details.url, `HTTP ${status}`, parseRetryAfter(details.responseHeaders));
    }
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] },
  ['responseHeaders']
);

chrome.webNavigation.onErrorOccurred.addListener(async (details) => {
  if (!isTopLevel(details)) return;
  await ready;
  const state = tabStates.get(details.tabId);
  if (state) {
    state.navigating = false;
    updateBadge(details.tabId);
  }
  if (!settings.retryNetworkErrors || IGNORED_NET_ERRORS.test(details.error)) return;
  scheduleRetry(details.tabId, details.url, details.error.replace(/^net::/, ''));
});

chrome.webNavigation.onCompleted.addListener(async (details) => {
  if (!isTopLevel(details)) return;
  await ready;
  if (tabStates.get(details.tabId)?.attempts > 0) scheduleSuccessCheck(details.tabId);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name.startsWith(ALARM_PREFIX)) runRetry(Number(alarm.name.slice(ALARM_PREFIX.length)));
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabStates.has(tabId)) forgetTab(tabId);
});

chrome.tabs.onReplaced.addListener((_added, removed) => {
  if (tabStates.has(removed)) forgetTab(removed);
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync') return;
  await ready;
  const next = { ...settings };
  for (const [key, { newValue }] of Object.entries(changes)) {
    next[key] = newValue === undefined ? DEFAULT_SETTINGS[key] : newValue;
  }
  applySettings(next);
  if (!settings.enabled) {
    for (const tabId of tabStates.keys()) resetTab(tabId);
  }
});

// ---------------------------------------------------------------------------
// Správy z content scriptu a popupu

// Správa z content scriptu platí len pre aktuálny dokument v karte.
function isCurrentDocument(sender) {
  if (!sender.tab || sender.frameId !== 0 || sender.documentLifecycle === 'prerender') return false;
  const state = tabStates.get(sender.tab.id);
  return !state?.documentId || !sender.documentId || state.documentId === sender.documentId;
}

async function tabSummary(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const state = tabStates.get(tabId);
  return {
    tabId,
    url: tab.url ?? null,
    inScope: !!tab.url && isUrlInScope(tab.url, settings),
    attempts: state?.attempts ?? 0,
    reason: state?.reason ?? null,
    dueAt: state?.dueAt ?? null,
    paused: state?.paused ?? false,
    gaveUp: state?.gaveUp ?? false,
  };
}

async function retryNow(tabId) {
  const state = getState(tabId);
  state.paused = false;
  state.gaveUp = false;
  if (settings.maxAttempts > 0 && state.attempts >= settings.maxAttempts) state.attempts = 0;
  if (!state.dueAt) {
    const tab = await chrome.tabs.get(tabId);
    state.url = tab.url;
    state.dueAt = Date.now();
  }
  await runRetry(tabId);
}

async function pause(tabId) {
  cancelPending(tabId);
  cancelSuccessCheck(tabId);
  getState(tabId).paused = true;
  await persist();
  updateBadge(tabId);
}

async function resume(tabId) {
  const state = getState(tabId);
  const hadError = !!state.reason;
  state.paused = false;
  state.attempts = 0;
  state.gaveUp = false;
  await persist();
  updateBadge(tabId);
  // Ak karta naposledy ukazovala chybu, hneď to skús znova.
  if (hadError) await retryNow(tabId);
}

const handlers = {
  async 'content:init'(msg, sender) {
    if (!isCurrentDocument(sender)) return { active: false };
    const state = tabStates.get(sender.tab.id);
    return {
      active: settings.enabled && !state?.paused && isUrlInScope(sender.url, settings),
      textDetection: settings.textDetection,
      patterns: parsePatternLines(settings.textPatterns),
      maxTextLength: settings.maxTextLength,
      banner: settings.showBanner && state?.dueAt ? bannerPayload(state) : null,
    };
  },

  async 'content:result'(msg, sender) {
    if (!isCurrentDocument(sender)) return;
    if (msg.matched) {
      if (settings.textDetection) scheduleRetry(sender.tab.id, sender.url, `Text: ${msg.matched}`);
    } else {
      markLoaded(sender.tab.id);
    }
  },

  async 'banner:retryNow'(msg, sender) {
    if (sender.tab) await retryNow(sender.tab.id);
  },

  async 'banner:pause'(msg, sender) {
    if (sender.tab) await pause(sender.tab.id);
  },

  async 'popup:get'(msg) {
    return tabSummary(msg.tabId);
  },

  async 'popup:retryNow'(msg) {
    await retryNow(msg.tabId);
    return tabSummary(msg.tabId);
  },

  async 'popup:pause'(msg) {
    await pause(msg.tabId);
    return tabSummary(msg.tabId);
  },

  async 'popup:resume'(msg) {
    await resume(msg.tabId);
    return tabSummary(msg.tabId);
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  ready
    .then(() => handler(msg, sender))
    .then(sendResponse, (err) => sendResponse({ error: String(err?.message ?? err) }));
  return true;
});
