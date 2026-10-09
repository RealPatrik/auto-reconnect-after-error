# Auto Reconnect – rozšírenie pre Chrome

Rozšírenie pre Google Chrome (Manifest V3), ktoré **automaticky znova načíta stránku**, keď server vráti chybu
ako **429 Too Many Requests**, 5xx (502, 503, 504…), keď zlyhá spojenie, alebo keď stránka zobrazí chybovú hlášku.
Predvolene to skúša **každú sekundu**, kým sa stránka nenačíta.

![Ikona](icons/icon128.png)

## Čo vie

- **HTTP chyby** – predvolene `408, 425, 429, 500, 502-504, 520-524` (vrátane Cloudflare 52x). Zoznam sa dá upraviť.
- **Výpadky spojenia** – `ERR_CONNECTION_REFUSED`, `ERR_CONNECTION_RESET`, `ERR_TIMED_OUT`, `ERR_NAME_NOT_RESOLVED`,
  `ERR_INTERNET_DISCONNECTED` a ďalšie. Zrušené načítanie, blokované stránky a chyby certifikátov sa neopakujú.
- **Chybové hlášky v texte** – keď server vráti 200, ale na stránke je napr. „Too Many Requests“ alebo
  „Rate limit exceeded“. Vlastné texty aj regulárne výrazy (`/^Error \d+/i`).
- **Nastaviteľný interval** (od 0,25 s), maximálny počet pokusov, postupné predlžovanie intervalu
  a voliteľné rešpektovanie hlavičky `Retry-After`.
- **Odpočet priamo v stránke** s tlačidlami *Skúsiť hneď* a *Zastaviť*, počet pokusov na ikone rozšírenia.
- **Upozornenie**, keď sa stránka konečne načíta – kliknutím sa prepneš na kartu.
- **Pozastavenie pre jednu kartu** a obmedzenie na vybrané domény (alebo všetky okrem vybraných).

## Inštalácia

1. Stiahni alebo naklonuj repozitár.
2. V Chrome otvor `chrome://extensions`.
3. Vpravo hore zapni **Režim pre vývojárov** (Developer mode).
4. Klikni **Načítať rozbalené** (Load unpacked) a vyber priečinok s týmto projektom (ten, kde je `manifest.json`).
5. Pripni si ikonu rozšírenia na panel (ikona puzzle → špendlík).

> Karty, ktoré boli otvorené ešte pred inštaláciou, raz ručne obnov – až potom v nich funguje detekcia textu a odpočet.

Funguje aj v ďalších prehliadačoch postavených na Chromiu (Edge, Brave, Opera, Vivaldi).

## Používanie

Nemusíš robiť nič – keď sa na karte objaví chyba, rozšírenie ju samo začne obnovovať.

- **Ikona rozšírenia** ukazuje číslo pokusu (oranžová), `II` = pozastavené, `✕` = vzdané po max. počte pokusov.
- **Popup** (klik na ikonu): stav aktuálnej karty, *Skúsiť hneď*, *Zastaviť na tejto karte* / *Pokračovať*,
  rýchla zmena intervalu, odkaz na všetky nastavenia.
- **Banner v stránke** (vpravo hore): dôvod chyby, číslo pokusu a odpočet. Na chybových stránkach samotného Chrome
  (napr. „Táto stránka nie je dostupná“) sa banner zobraziť nedá – tam stav vidno na ikone a v popupe.

## Nastavenia

| Nastavenie | Predvolené | Popis |
|---|---|---|
| Interval opakovania | 1 s | Čakanie pred ďalším pokusom (min. 0,25 s). |
| Maximálny počet pokusov | 0 | 0 = donekonečna. |
| Postupne predlžovať interval | vyp. | Každý pokus čaká `interval × násobiteľ^n`, najviac „najdlhší interval“. |
| Rešpektovať `Retry-After` | vyp. | Ak server pošle `Retry-After`, počká aspoň toľko. |
| HTTP kódy | `408, 425, 429, 500, 502-504, 520-524` | Čiarky, rozsahy cez pomlčku. |
| Výpadky spojenia | zap. | Sieťové chyby (`net::ERR_…`). |
| Chybové hlášky v texte | zap. | Hľadané texty, jeden na riadok. |
| Kontrolovať len stránky s textom do | 5000 znakov | Dlhé stránky (články, dokumentácia) sa nekontrolujú, aby sa zbytočne neobnovovali. |
| Na ktorých stránkach | všade | Všade / iba vybrané domény / všade okrem vybraných. |
| Odpočet v stránke | zap. | Banner s odpočtom. |
| Systémové upozornenie | zap. | Keď sa stránka načíta alebo keď sa rozšírenie vzdá. |

Nastavenia sa ukladajú cez `chrome.storage.sync`, takže sa synchronizujú medzi zariadeniami s rovnakým účtom Chrome.

## Testovanie

Priložený je jednoduchý testovací server v PowerShelli (bez ďalších závislostí), ktorý simuluje chyby:

```powershell
powershell -ExecutionPolicy Bypass -File test/test-server.ps1
```

Potom otvor <http://localhost:8429/> a vyber scenár:

| Adresa | Čo robí |
|---|---|
| `/status/429?fails=5` | 5× vráti 429, potom normálnu stránku |
| `/status/503?fails=3` | 3× vráti 503 |
| `/empty/429?fails=3` | 429 s prázdnym telom (Chrome ukáže vlastnú chybovú stránku) |
| `/text?fails=4` | vráti 200, ale stránka hlási „Too Many Requests“ |
| `/status/404?fails=3` | 404 – nesmie sa opakovať |
| `/reset` | vynuluje počítadlá |

Výpadok spojenia otestuješ tak, že otvoríš napr. `http://localhost:8431/` (nič tam nebeží) a po chvíli spustíš
druhý server s `-Port 8431` – stránka sa sama načíta.

## Ako to funguje

- `src/background.js` (service worker) sleduje odpovede hlavného rámca cez `chrome.webRequest.onHeadersReceived`
  (HTTP kód + `Retry-After`) a sieťové chyby cez `chrome.webNavigation.onErrorOccurred`. Pri chybe naplánuje
  `chrome.tabs.reload(…, { bypassCache: true })`. Stav kariet je v `chrome.storage.session`, takže prežije
  uspanie service workera; pri dlhých intervaloch ho zobudí `chrome.alarms`.
- `src/content.js` beží v stránke: hľadá chybové texty (po načítaní a ešte raz o 2 s neskôr) a kreslí banner
  s odpočtom v Shadow DOM, aby ho neovplyvnili štýly stránky.
- `popup/` a `options/` – rozhranie; spoločné predvolené hodnoty a pomocné funkcie sú v `src/settings.js`.

```
manifest.json
src/        background.js, content.js, settings.js
popup/      popup.html, popup.css, popup.js
options/    options.html, options.css, options.js
icons/      ikony 16–128 px (generuje tools/generate-icons.ps1)
test/       test-server.ps1
```

## Upozornenie

Pri chybe 429 ťa server obmedzuje, pretože posielaš priveľa požiadaviek. Opakovanie každú sekundu môže obmedzenie
predĺžiť alebo viesť k dočasnému zablokovaniu. Ak sa to deje, zapni *Rešpektovať Retry-After* alebo *Postupne
predlžovať interval*, a dodržiavaj podmienky používania stránok, na ktoré sa pripájaš.
