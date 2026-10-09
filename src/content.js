// Content script: hľadá chybové hlášky v texte stránky a zobrazuje odpočet do ďalšieho pokusu.
(() => {
  if (window.__autoReconnectLoaded) return;
  window.__autoReconnectLoaded = true;

  // Niektoré stránky dopĺňajú chybovú hlášku cez JavaScript, preto ešte jedna kontrola neskôr.
  const RECHECK_DELAY_MS = 2000;

  let banner = null;

  init();

  async function init() {
    let config;
    try {
      config = await chrome.runtime.sendMessage({ type: 'content:init' });
    } catch {
      return; // rozšírenie bolo medzitým aktualizované alebo vypnuté
    }
    if (!config) return;
    if (config.banner) showBanner(config.banner);

    let matched = null;
    if (config.active && config.textDetection && config.patterns.length) {
      const matchers = compilePatterns(config.patterns);
      matched = findMatch(matchers, config.maxTextLength);
      if (!matched) {
        await sleep(RECHECK_DELAY_MS);
        matched = findMatch(matchers, config.maxTextLength);
      }
    }
    chrome.runtime.sendMessage({ type: 'content:result', matched }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'banner:show') showBanner(msg);
    else if (msg?.type === 'banner:hide') hideBanner();
  });

  // ---------------------------------------------------------------------------
  // Detekcia textu

  // "/regex/flags" = regulárny výraz, inak hľadanie podreťazca bez ohľadu na veľkosť písmen.
  function compilePatterns(patterns) {
    const matchers = [];
    for (const pattern of patterns) {
      const regex = pattern.match(/^\/(.+)\/([a-z]*)$/);
      if (regex) {
        try {
          matchers.push({ label: pattern, re: new RegExp(regex[1], regex[2]) });
        } catch {
          // neplatný regulárny výraz – preskoč
        }
      } else {
        matchers.push({ label: pattern, needle: pattern.toLowerCase() });
      }
    }
    return matchers;
  }

  // Chybové stránky bývajú krátke; dlhé stránky (napr. článok o chybe 429) sa nekontrolujú.
  function pageText(maxLength) {
    if (!/^text\/(html|plain)$/.test(document.contentType)) return null;
    const body = document.body;
    if (!body) return document.title;
    if (maxLength > 0 && body.textContent.length > maxLength * 4) return null;
    const text = body.innerText;
    if (maxLength > 0 && text.length > maxLength) return null;
    return document.title + '\n' + text;
  }

  function findMatch(matchers, maxLength) {
    const text = pageText(maxLength);
    if (!text) return null;
    const lower = text.toLowerCase();
    for (const m of matchers) {
      if (m.re ? m.re.test(text) : lower.includes(m.needle)) return m.label;
    }
    return null;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ---------------------------------------------------------------------------
  // Banner s odpočtom

  const STYLE = `
    :host { all: initial; }
    .card {
      position: fixed; top: 16px; right: 16px; z-index: 2147483647;
      display: flex; gap: 12px; align-items: flex-start;
      width: max-content; max-width: min(360px, calc(100vw - 32px));
      padding: 12px 14px; border-radius: 12px;
      background: #1f2328; color: #f6f8fa;
      box-shadow: 0 8px 24px rgba(0, 0, 0, .25);
      font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    .spinner {
      flex: none; width: 18px; height: 18px; margin-top: 1px;
      border: 2px solid rgba(255, 255, 255, .25); border-top-color: #f0883e;
      border-radius: 50%; animation: spin .9s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
    .body { display: grid; gap: 2px; min-width: 0; }
    .title { font-weight: 600; }
    .meta { color: #9ea7b3; overflow-wrap: anywhere; }
    .countdown { font-variant-numeric: tabular-nums; }
    .actions { display: flex; gap: 6px; margin-top: 8px; }
    button {
      font: inherit; font-weight: 500; cursor: pointer;
      padding: 4px 10px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, .2);
      background: transparent; color: inherit;
    }
    button:hover { background: rgba(255, 255, 255, .08); }
    button.primary { background: #f0883e; border-color: #f0883e; color: #1f2328; }
    button.primary:hover { background: #f4a261; }
    button:focus-visible { outline: 2px solid #58a6ff; outline-offset: 2px; }
  `;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function createBanner() {
    const host = document.createElement('auto-reconnect-banner');
    const root = host.attachShadow({ mode: 'closed' });
    const style = el('style');
    style.textContent = STYLE;

    const card = el('div', 'card');
    card.setAttribute('role', 'status');
    const body = el('div', 'body');
    const title = el('div', 'title', 'Auto Reconnect');
    const meta = el('div', 'meta');
    const countdown = el('div', 'countdown');
    const actions = el('div', 'actions');
    const retryButton = el('button', 'primary', 'Skúsiť hneď');
    const pauseButton = el('button', '', 'Zastaviť');
    retryButton.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'banner:retryNow' }).catch(() => {}));
    pauseButton.addEventListener('click', () => {
      hideBanner();
      chrome.runtime.sendMessage({ type: 'banner:pause' }).catch(() => {});
    });

    actions.append(retryButton, pauseButton);
    body.append(title, meta, countdown, actions);
    card.append(el('div', 'spinner'), body);
    root.append(style, card);
    return { host, meta, countdown, timer: null };
  }

  function showBanner({ dueAt, attempt, maxAttempts, reason }) {
    if (!banner) banner = createBanner();
    if (!banner.host.isConnected) document.documentElement.append(banner.host);

    banner.meta.textContent = `${reason} · pokus ${attempt}${maxAttempts ? ` z ${maxAttempts}` : ''}`;
    clearInterval(banner.timer);
    const tick = () => {
      const left = Math.max(0, dueAt - Date.now()) / 1000;
      banner.countdown.textContent =
        left > 0 ? `Nové načítanie o ${left.toFixed(1).replace('.', ',')} s` : 'Načítavam znova…';
    };
    tick();
    banner.timer = setInterval(tick, 100);
  }

  function hideBanner() {
    if (!banner) return;
    clearInterval(banner.timer);
    banner.host.remove();
  }
})();
