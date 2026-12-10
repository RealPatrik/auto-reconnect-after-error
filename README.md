# Auto Reconnect pre Chrome

Auto Reconnect automaticky obnovuje kartu pri vybraných chybách HTTP (napríklad 429, 502, 503 alebo 504) a pri výpadkoch spojenia. Rozšírenie aj dokumentácia sú v slovenčine.

## Inštalácia

Vyžaduje sa Google Chrome 116 alebo novší. Rozšírenie sa z GitHubu inštaluje ručne.

1. V [najnovšom vydaní](https://github.com/RealPatrik/auto-reconnect-after-error/releases/latest) stiahnite inštalačný ZIP a archív rozbaľte.
2. V Chrome otvorte `chrome://extensions` a zapnite **Režim pre vývojárov** (Developer mode).
3. Vyberte **Načítať rozbalené** (Load unpacked) a označte priečinok so súborom `manifest.json`.
4. Voliteľne pripnite rozšírenie na panel pomocou ikony dielika skladačky.

Po inštalácii raz obnovte už otvorené karty, aby na nich fungoval odpočet a voliteľná detekcia textu. Pri aktualizácii nahraďte zdrojové súbory v tom istom priečinku a na stránke `chrome://extensions` kliknite pri rozšírení na **Znova načítať**.

## Používanie

Pri podporovanej chybe sa pri ikone rozšírenia zobrazí číslo pokusu. V ponuke pod ikonou je stav aktuálnej karty, rýchla zmena intervalu a tlačidlá **Skúsiť hneď**, **Zastaviť na tejto karte** a **Pokračovať**. Na bežných webových stránkach sa zobrazí aj banner s odpočtom. Na interných chybových stránkach Chrome je stav dostupný cez ikonu rozšírenia.

Po úspešnom načítaní alebo vyčerpaní pokusov môže rozšírenie zobraziť systémové upozornenie. Kliknutie na upozornenie otvorí príslušnú kartu.

## Nastavenia

| Nastavenie | Predvolené | Správanie |
|---|---|---|
| Interval opakovania | 10 s | Počiatočný interval pred ďalším pokusom. |
| Maximálny počet pokusov | 5 | Počet opätovných načítaní. Hodnota 0 povoľuje opakovanie bez limitu. |
| Postupne predlžovať interval | Zapnuté | Interval sa po každom pokuse násobí hodnotou 1,5, predvolene až do 60 s. |
| Rešpektovať `Retry-After` | Zapnuté | Pri automatickom pokuse sa zohľadní dlhšie čakanie určené serverom, najviac 1 hodina. |
| HTTP kódy | `408, 425, 429, 500, 502-504, 520-524` | Podporuje jednotlivé kódy a rozsahy. Sleduje sa odpoveď hlavnej stránky. |
| Výpadky spojenia | Zapnuté | Zahŕňa napríklad nedostupný server, chybu DNS alebo výpadok internetu. |
| Chybové hlášky v texte | Vypnuté | Po zapnutí hľadá frázy alebo regulárne výrazy aj na stránkach s HTTP 200. |
| Limit dĺžky kontrolovaného textu | 5 000 znakov | Znižuje riziko zhody na bežnej stránke, ktorá chybovú hlášku len cituje. |
| Domény | Všetky weby | Voliteľne možno zadať zoznam povolených alebo vylúčených domén. |
| Odpočet a systémové upozornenia | Zapnuté | Obe možnosti sa dajú vypnúť samostatne. |

HTTP 429 signalizuje príliš veľa požiadaviek. Tlačidlo **Skúsiť hneď** preskočí odpočet, preto pri 429 nechajte uplynúť automaticky nastavený interval. Pri zapnutej detekcii textu môže rozšírenie obnoviť aj krátku funkčnú stránku, ktorá obsahuje zhodnú frázu. Rozsah detekcie možno zúžiť cez zoznam domén alebo presnejší vzor.

## Oprávnenia a súkromie

- Rozšírenie žiada prístup ku stránkam HTTP a HTTPS. Používa ho na sledovanie chýb pri načítaní, zobrazenie odpočtu a voliteľnú kontrolu textu stránky. Zoznam domén určuje, kde sa majú chyby spracúvať. Oprávnenia udelené v Chrome určuje prehliadač.
- Adresu karty a stav pokusov uchováva rozšírenie počas relácie prehliadača. Text stránky vyhodnocuje priamo v prehliadači. Rozšírenie nemá vlastný server ani analytiku. Históriu prehliadania a obsah stránok neodosiela na externý server.
- Nastavenia vrátane zoznamu domén a vlastných textových vzorov sa ukladajú cez `chrome.storage.sync`. Pri zapnutej synchronizácii v Chrome sa môžu preniesť medzi zariadeniami cez účet Google.

## Lokálne testovanie

Testovací server simuluje chyby na počítači, na ktorom beží. Spustenie z koreňového priečinka repozitára v PowerShelli 7:

```powershell
pwsh -NoProfile -File ./test/test-server.ps1
```

Vo Windows PowerShelli možno použiť príkaz `powershell.exe -NoProfile -File .\test\test-server.ps1`. Scenáre sú dostupné na <http://localhost:8429/>.

| Adresa | Očakávané správanie |
|---|---|
| `/status/429?fails=5` | Päť odpovedí HTTP 429 a potom úspešné načítanie. |
| `/status/503?fails=3` | Tri odpovede HTTP 503 a potom úspešné načítanie. |
| `/empty/429?fails=3` | HTTP 429 bez tela odpovede. Na internej chybovej stránke Chrome sa stav zobrazuje v ponuke rozšírenia. |
| `/text?fails=4` | HTTP 200 s chybovou hláškou. Opakovanie sa spustí po zapnutí detekcie textu. |
| `/status/404?fails=3` | HTTP 404. Predvolené nastavenia kartu neobnovia. |
| `/reset` | Vynulovanie počítadiel servera. |

Pri teste nedostupného servera najskôr otvorte `http://localhost:8431/status/503?fails=0` a potom spustite testovací server s parametrom `-Port 8431`. Karta sa načíta pri nasledujúcom pokuse, ak ešte nebol vyčerpaný limit.

## Ako rozšírenie funguje

- [Service worker](src/background.js) sleduje HTTP odpovede hlavného rámca a chyby navigácie. Pri zistenej chybe naplánuje obnovenie karty.
- [Skript stránky](src/content.js) vykresľuje odpočet a pri zapnutej detekcii kontroluje text po načítaní a znova o dve sekundy.
- [Spoločné nastavenia](src/settings.js) používajú service worker, [ponuka rozšírenia](popup/) aj [stránka nastavení](options/).

## Hlásenie chýb

Pri hlásení uveďte verziu Chrome a rozšírenia, kroky na zopakovanie chyby a relevantné nastavenia. Ako príklad použite verejne dostupnú stránku alebo lokálny testovací server. [GitHub Issues](https://github.com/RealPatrik/auto-reconnect-after-error/issues)

## Licencia

Projekt je dostupný pod licenciou [BSD Zero Clause (0BSD)](LICENSE).
