# Kompas en Torn War Assistant

Twee losse webapps in één repository:

| App                | Map           | Lokaal                      | Online                                              |
|--------------------|---------------|-----------------------------|-----------------------------------------------------|
| Kompas             | `apps/kompas` | http://localhost:5847       | https://frederikvandenbussche.github.io/kompas/      |
| Torn War Assistant | `apps/torn`   | http://localhost:5847/torn/ | https://frederikvandenbussche.github.io/kompas/torn/ |

# Kompas

Persoonlijke app voor taken, notities, gewoontes, gezondheid, doelen, sport en een weekoverzicht.
Privéproject. Alles draait op het toestel zelf; er is geen server en geen synchronisatie.

## Gebruiken

- **Op de laptop:** dubbelklik `start.cmd`. De app opent op http://localhost:5847.
- **Op de gsm:** installeer de webapp, zie `Webapp op de gsm (GitHub Pages)`.
- **Gegevens:** laptop en gsm hebben elk hun eigen database. Overzetten gaat met
  `Instellingen` > `Back-up bewaren` en `Back-up terugzetten`.
- Het leegmaken van de browsergegevens wist ook de gegevens van de app, op de laptop en op de gsm.

## Automatische back-up

- **Vast bestand:** tik op het startscherm één keer op `Plaats kiezen`. Kompas werkt `kompas-backup.sqlite`
  daarna enkele seconden na elke wijziging bij. Een ander bestand kiezen kan in `Instellingen`.
- **Zonder vast bestand** (niet gekozen, geen schrijfrecht of niet ondersteund door de browser): is er iets
  veranderd, dan downloadt Kompas een back-up als je de app opent, hoogstens één per dag.
- `Instellingen` toont wanneer de laatste back-up gemaakt is.

## Webapp op de gsm (GitHub Pages)

- Adres: https://frederikvandenbussche.github.io/kompas/
- Code: https://github.com/FrederikVandenBussche/kompas (openbaar). Alles in deze map staat daar, behalve
  wat in `.gitignore` staat.
- **Installeren:** open het adres in Chrome op de gsm, kies `Toevoegen aan startscherm` > `Installeren`,
  zet je back-up terug en tik daarna op het startscherm op `Plaats kiezen`.
- **Nieuwe versie publiceren**, in Git Bash vanuit deze map. GitHub Actions (`.github/workflows/pages.yml`)
  zet daarna beide apps online:

```
git add -A
git commit -m "Wat er veranderd is"
git push
```

De gegevens op de gsm blijven staan. Uploaden gebruikt de login van `gh`; uitloggen kan met
`gh auth logout`.

## Mappen

| Pad                        | Inhoud                                                              |
|----------------------------|---------------------------------------------------------------------|
| `apps/kompas/app.js`       | Alle schermen, acties en formulieren                                |
| `apps/kompas/db-worker.js` | SQLite: tabellen (`MIGRATIONS`), back-up controleren en terugzetten |
| `apps/kompas/backup.js`    | Automatische back-up                                                |
| `apps/kompas/db.js`        | Doorgeefluik tussen `app.js` en de worker                           |
| `apps/kompas/style.css`    | Opmaak                                                              |
| `apps/kompas/sw.js`        | Offline werken                                                      |
| `apps/kompas/vendor`       | SQLite WASM en SortableJS, ongewijzigd                              |
| `apps/torn/app.js`         | Schermen en tabellen van de Torn-app                                |
| `apps/torn/api.js`         | Oproepen naar Torn, FFScouter en Prometheus                         |
| `apps/torn/calc.js`        | Slaagkans, reistijden, reiskosten en winst                          |
| `apps/torn/sw.js`          | Haalt bij elk bezoek de nieuwste versie op                          |
| `shared/base.css`          | Kleuren (licht en donker) en basisopmaak van beide apps             |
| `shared/format.js`         | `esc()` en getallen, voor beide apps                                |
| `tests`                    | Tests per app                                                       |

## Aanpassen

- Gewone JavaScript zonder bouwstap: bestand wijzigen, `F5`, klaar.
- **Database wijzigen:** voeg een nieuwe stap toe achteraan in `MIGRATIONS`. Wijzig nooit een bestaande
  stap; die is op de toestellen al uitgevoerd. Oude back-ups worden bij het terugzetten vanzelf omgezet.
- Nieuw bestand voor Kompas in `apps/kompas` of `shared`? Zet het ook in de lijst `FILES` in
  `apps/kompas/sw.js`.
- Tekst van de gebruiker gaat altijd door `esc()` voor ze in HTML komt.
- Knoppen werken via `data-act="naam"` en het object `actions`, formulieren via `data-form` en `forms`.
- Weken lopen van maandag tot zondag (ISO-weken).
- Poort `5847` niet wijzigen: de browser bewaart de gegevens per adres.

## Testen

Nodig: Node en Google Chrome. Elke test start zijn eigen server en een lege Chrome, en raakt je eigen
gegevens niet.

```
node tests/kompas/app.mjs
node tests/kompas/backup-and-order.mjs
node tests/kompas/edge-cases.mjs
node tests/kompas/auto-backup.mjs
node tests/torn/browser.mjs
node --test tests/torn/calc.test.mjs
```

De laatste regel moet `fails 0` zijn (`# fail 0` bij `calc.test.mjs`). Draai `app.mjs` en
`auto-backup.mjs` apart: samen met andere tests falen ze soms door de belasting. De Kompas-tests gaan uit van datum 28/12/2026 (week 53). Op een andere dag
falen de controles die daarvan afhangen; pas dan de datums in de test aan.

## Torn War Assistant

- Leest alleen gegevens en doet nooit iets in het spel; een tik op een naam opent enkel de profielpagina.
- **Sleutel:** een Torn API-sleutel van het niveau `Public Only`. Hij staat alleen in de browser
  (`localStorage`), nooit in de code.
- **Battle stats en slaagkans** zijn schattingen op basis van FFScouter. Registreer je sleutel eerst op
  ffscouter.com.
- **Eigen gevechten:** met een tweede sleutel (`Limited Access`, alleen naar Torn) zie je je leven en energie,
  en schuift de slaagkans mee met je laatste 100 aanvallen. Zonder FFScouter komt de slaagkans uit de fair fight van je
  laatste gewonnen gevecht tegen dat lid. Torn begrenst die waarde op 3; dan staat er `hoogstens`.
- **Vlaggetje:** markeert een speler. De app onthoudt dat in de browser, ook als die speler van factie wisselt.
- **Slaagkans:** uit de fair fight volgt hoe sterk de tegenstander is tegenover jou; even sterk is 50%. De
  steilheid (`WIN_STEEPNESS`) is een eigen aanname, geen formule van Torn.
- **Reisplanner:** voorraad en prijzen in het buitenland komen van Prometheus, verkoopwaarden van Torn.
  Reistijden en ticketprijzen staan in `calc.js`. De
  voorraad bij aankomst is een schatting op basis van je berekeningen van de laatste 3 uur. `Totaal nodig`
  is het vliegticket plus de cash voor de duurste van twee aankopen: de eerste keuze of `Als dat op is`.

- **Ter plaatse:** `Ik ben hier` bij een bestemming toont wat je nu best koopt en welke artikelen verlies geven. Het
  advies is wachten als de extra winst per uur wachten hoger is dan de winst per uur van de beste nieuwe reis. Er wordt
  aangenomen dat een aanvulling groot genoeg is om je koffer te vullen.

## Afspraken over Kompas

- Rustig en eenvoudig, zo weinig mogelijk tikken, geen streaks of beloningen.
- De interface is in het Nederlands.
- Niets bouwen dat niet gevraagd is.
