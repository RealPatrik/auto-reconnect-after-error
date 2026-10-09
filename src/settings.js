// Spoločné nastavenia a pomocné funkcie pre background, popup aj stránku nastavení.
// Načítava sa ako klasický skript (importScripts / <script>), preto žiadne ES moduly.

const DEFAULT_SETTINGS = {
  enabled: true,
  intervalSeconds: 1,
  maxAttempts: 0, // 0 = bez obmedzenia
  backoff: false,
  backoffMultiplier: 1.5,
  backoffMaxSeconds: 60,
  respectRetryAfter: false,
  statusCodes: '408, 425, 429, 500, 502-504, 520-524',
  retryNetworkErrors: true,
  textDetection: true,
  textPatterns: [
    'Too Many Requests',
    'Rate limit exceeded',
    'You are being rate limited',
    'Service Unavailable',
    'Service Temporarily Unavailable',
    'Bad Gateway',
    'Gateway Time-out',
    'Gateway Timeout',
    'Web server is down',
    'Príliš veľa požiadaviek',
  ].join('\n'),
  maxTextLength: 5000,
  showBanner: true,
  notifications: true,
  scopeMode: 'all', // 'all' | 'include' | 'exclude'
  domains: '',
};

const MIN_INTERVAL_SECONDS = 0.25;
const MAX_INTERVAL_SECONDS = 3600;

async function loadSettings() {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

function saveSettings(partial) {
  return chrome.storage.sync.set(partial);
}

// "408, 429, 500-504" -> [[408,408],[429,429],[500,504]]; pri chybe vyhodí výnimku.
function parseStatusCodes(text) {
  const ranges = [];
  for (const raw of String(text).split(/[\s,;]+/)) {
    if (!raw) continue;
    const m = raw.match(/^(\d{3})(?:-(\d{3}))?$/);
    if (!m) throw new Error(`Neplatný kód: "${raw}"`);
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (from < 100 || to > 599 || to < from) throw new Error(`Neplatný rozsah: "${raw}"`);
    ranges.push([from, to]);
  }
  return ranges;
}

function statusInRanges(status, ranges) {
  return ranges.some(([from, to]) => status >= from && status <= to);
}

// Riadky so vzormi; prázdne riadky a riadky začínajúce "#" sa ignorujú.
function parsePatternLines(text) {
  return String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

// Z "https://www.example.com/x" alebo "*.example.com" spraví "example.com".
function parseDomains(text) {
  return parsePatternLines(text)
    .map((line) =>
      line
        .toLowerCase()
        .replace(/^[a-z]+:\/\//, '')
        .replace(/[/?#].*$/, '')
        .replace(/:\d+$/, '')
        .replace(/^\*\./, '')
        .replace(/^www\./, '')
    )
    .filter(Boolean);
}

function hostMatches(host, domains) {
  host = host.toLowerCase();
  return domains.some((d) => host === d || host.endsWith('.' + d));
}

function isUrlInScope(url, settings) {
  let host;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    host = u.hostname;
  } catch {
    return false;
  }
  if (settings.scopeMode === 'all') return true;
  const matches = hostMatches(host, parseDomains(settings.domains));
  return settings.scopeMode === 'include' ? matches : !matches;
}

function formatSeconds(seconds) {
  const rounded = seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds);
  return rounded.toLocaleString('sk-SK') + ' s';
}
