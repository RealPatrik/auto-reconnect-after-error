const form = document.getElementById('form');
const saveState = document.getElementById('saveState');
const pendingSaves = new Map();
let saveStateTimer = null;

// Validácia vracia { value } alebo { error }.
function numberIn(raw, min, max, { integer = false } = {}) {
  const value = Number(raw);
  if (raw === '' || !Number.isFinite(value)) return { error: 'Zadajte číslo.' };
  if (integer && !Number.isInteger(value)) return { error: 'Zadajte celé číslo.' };
  if (value < min || value > max) {
    return { error: `Povolený rozsah je ${min.toLocaleString('sk-SK')} – ${max.toLocaleString('sk-SK')}.` };
  }
  return { value };
}

const validators = {
  intervalSeconds: (raw) => numberIn(raw, MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS),
  maxAttempts: (raw) => numberIn(raw, 0, 1_000_000, { integer: true }),
  backoffMultiplier: (raw) => numberIn(raw, 1, 10),
  backoffMaxSeconds: (raw) => numberIn(raw, 1, MAX_INTERVAL_SECONDS),
  maxTextLength: (raw) => numberIn(raw, 0, 10_000_000, { integer: true }),
  statusCodes: (raw) => {
    try {
      if (!parseStatusCodes(raw).length) return { error: 'Zadajte aspoň jeden kód.' };
      return { value: raw.trim() };
    } catch (err) {
      return { error: err.message };
    }
  },
};

function readValue(input) {
  if (input.type === 'checkbox') return { value: input.checked };
  const validate = validators[input.name];
  return validate ? validate(input.value) : { value: input.value };
}

function writeForm(settings) {
  for (const input of form.elements) {
    if (!input.name || !(input.name in settings) || input === document.activeElement) continue;
    const value = settings[input.name];
    if (input.type === 'checkbox') input.checked = !!value;
    else if (input.type === 'radio') input.checked = input.value === value;
    else input.value = value;
    showError(input.name, '');
  }
  updateDependents();
}

function showError(name, message) {
  const target = form.querySelector(`[data-error-for="${name}"]`);
  if (target) target.textContent = message;
  for (const input of form.querySelectorAll(`[name="${name}"]`)) {
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
}

// Polia, ktoré majú zmysel len pri zapnutej voľbe, sa zošednú.
function updateDependents() {
  for (const block of form.querySelectorAll('[data-depends-on]')) {
    const name = block.dataset.dependsOn;
    const active =
      name === 'scopeMode'
        ? form.elements.scopeMode.value !== 'all'
        : form.elements[name].checked;
    block.dataset.disabled = String(!active);
    for (const input of block.querySelectorAll('input, textarea')) input.disabled = !active;
  }
}

function flashSaved() {
  saveState.textContent = 'Uložené ✓';
  saveState.classList.add('visible');
  clearTimeout(saveStateTimer);
  saveStateTimer = setTimeout(() => saveState.classList.remove('visible'), 1500);
}

function queueSave(name, value) {
  clearTimeout(pendingSaves.get(name));
  pendingSaves.set(
    name,
    setTimeout(async () => {
      pendingSaves.delete(name);
      await saveSettings({ [name]: value });
      flashSaved();
    }, 300)
  );
}

function onInput(event) {
  const input = event.target;
  if (!input.name) return;
  updateDependents();
  const { value, error } = readValue(input);
  showError(input.name, error ?? '');
  if (error === undefined) queueSave(input.name, value);
}

form.addEventListener('input', onInput);
form.addEventListener('change', onInput);
form.addEventListener('submit', (event) => event.preventDefault());

document.getElementById('reset').addEventListener('click', async () => {
  if (!confirm('Obnoviť všetky nastavenia na predvolené hodnoty?')) return;
  for (const timer of pendingSaves.values()) clearTimeout(timer);
  pendingSaves.clear();
  document.activeElement?.blur();
  await chrome.storage.sync.clear();
  writeForm(DEFAULT_SETTINGS);
  flashSaved();
});

// Zmeny z popupu (napr. interval) sa premietnu aj sem.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'sync') writeForm(await loadSettings());
});

loadSettings().then(writeForm);
