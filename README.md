# Údolie Hubinského potoka

Vizualizácia, ako by mohlo vyzerať sprístupnené údolie Hubinského potoka s chodníkom. Cieľom je ukázať nápad spoluobčanom a obci.

Ide o „sprístupnenie“, nie o „vyčistenie“: odstráni sa podrast a nálety, veľké stromy zostanú a chodník vedie pomedzi ne.

## Úsek

Kilometre sa rátajú po toku od horného (východného) konca línie potoka v OSM. Pozri `data/preview/hubinsky_potok_prehlad.png`.

- Celý záujmový úsek: **0–2,8 km**
- Fáza 1: **2,0–2,8 km** (pás lesa medzi ulicou a poľom pozdĺž severnej časti dediny, potok tečie pod cestou na strane poľa)

## Požiadavky na trasu (3. 12. 2026)

- **Nič popri ceste.** Pri ceste nie je miesto, od cesty ide dole strmý svah.
- Radšej častejšie prechádzať cez potok po lávkach.
- V koryte sú betónové hate a stupne, tie treba obísť.
- **Prejazdné s kočíkom:** sklon riešiť serpentínou alebo veľkým oblúkom smerom k poľu.
- Trasa sa bude hľadať až po prehliadke terénu v mape. Najprv prehliadačka, potom trasa a miesta na fotky.

## Výstup (variant C)

Jedna webová stránka, ktorá sa číta posúvaním nadol:

1. mapa trasy na ortofote s vyznačenými miestami na fotenie,
2. výškový profil chodníka (dĺžka, sklon),
3. pri každom mieste fotka pred úpravou a po úprave s posúvačom,
4. 3D prelet údolím z leteckého skenovania, s prepínačom „dnes / po úprave“.

## Prehliadačka terénu (`mapa/`)

Mapa v prehliadači na pochopenie terénu a porastu. Spustenie: `node tools/serve.mjs` a otvoriť http://localhost:8091/mapa/.

- Podklad: ortofoto alebo mapa ZBGIS.
- Vrstvy z laserového skenovania: tieňovaný reliéf, výška nad potokom (kde môže voda, kde sú terasy), sklon s hranicami pre kočík (6 %, 8,3 %, 12 %), výška porastu, podrast.
- Stromy (koruna podľa veľkosti), dno koryta s kilometrami a stupne v koryte, teda miesta, kde dno klesne o 0,7 m a viac na 8 m. To sú kandidáti na hate a prahy, overiť v teréne.
- Klik do mapy: výšky na mieste a priečny rez údolím cez najbližší bod potoka (terén, stromy, podrast, cesta).
- Meranie trasy: naklikať body, dostaneš profil, najväčší sklon a dĺžku úsekov nad 8,3 % a 12 %.

Dáta pre ňu vyrába `tools/web_data.mjs` (spustiť po `lls_grid.mjs` a `trees_under.mjs`).

## Fotenie v teréne (`foto/`)

Stránka pre mobil: https://letomil.github.io/hubinsky-potok/foto/

- Poloha fotky: GPS telefónu pri fotení na stránke, inak EXIF, inak ručne ťuknutím do mapy. Špendlík sa dá potiahnuť. Android pri výbere z galérie polohu z EXIF často odstráni.
- Fotka sa najprv uloží v telefóne (IndexedDB), zmaže sa odtiaľ až po overenom nahratí na Disk. Bez signálu sa dá fotiť, stránku však treba otvoriť ešte so signálom.
- Disk: priečinok „Hubinský potok – fotky“ na účte, ktorý sa prihlási. Oprávnenie `drive.file`, stránka vidí len súbory, ktoré sama vytvorila. Každý účet má vlastné fotky.
- Údaje fotky (čas, poloha, presnosť, zdroj polohy, smer, druh, poznámka) sú ako JSON v popise súboru na Disku.
- Skúšanie bez Disku: `node tools/serve.mjs` a http://localhost:8091/foto/?demo
- Fotky ani údaje o vlastníkoch do repozitára nepatria (`sukromne/` je v .gitignore).

## Postup

- [x] Línia potoka (OSM) a prehľadná mapa s kilometrami
- [x] Mračno bodov LLS pre úsek 2,0–2,8 km (export MAPKA, 17,7 mil. bodov, sken 12. 3. 2023 bez lístia)
- [x] Terén, výška porastu, stromy, podrast a dno koryta (`data/preview/relief.png`, `porast.png`, `podrast.png`)
- [x] Prehliadačka terénu a stromov (`mapa/`)
- [ ] Návrh trasy chodníka podľa požiadaviek vyššie (prvé pokusy v `data/preview/chodnik_*.png` vedú popri ceste, to nechceme)
- [ ] Výber 8–12 miest na fotenie
- [ ] 3D scéna a prelet, „dnes / po úprave“
- [ ] Fotky z terénu a obrázky „po úprave“
- [ ] Stránka na zdieľanie
- [ ] Kto vlastní a spravuje pozemky pozdĺž potoka (kataster, SVP)

## Nástroje (`tools/`)

Inštalácia: `cd tools && npm install`.

| Skript | Čo robí |
| --- | --- |
| `stream_overview.mjs` | Prehľadná mapa potoka na ortofote so značkami každých 250 m |
| `lls_grid.mjs [priecinok_laz]` | LAZ → mriežky 0,5 m: terén, výška porastu, hustota podrastu a korún, budovy (`data/grid*.`) |
| `render_grid.mjs` | Náhľady: tieňovaný reliéf a mapa porastu |
| `trees_under.mjs [pas_m] [min_strom_m]` | Stromy (`data/stromy.geojson`), dno koryta (`data/koryto.geojson`), mapa podrastu a štatistika |
| `trail_route.mjs [odbocky_km] [hrana|svah|udolie]` | Trasa chodníka hľadaním najlacnejšej cesty v mriežke + odbočky k vode (`data/chodnik_<variant>.geojson`) |
| `trail_map.mjs [variant]` | Mapa trasy na ortofote podľa sklonu a výškový profil |
| `web_data.mjs` | Dáta pre prehliadačku: vrstvy PNG, mriežka na dotazy, stromy, koryto, stupne v koryte (`mapa/data/`) |
| `serve.mjs [port=8091]` | Lokálny server pre prehliadačku |
| `section_extent.mjs [od_km] [do_km] [okraj_m]` | Línia úseku v S-JTSK (`data/usek_*.geojson`) a obdĺžnik na export mračna bodov z MAPKA s náhľadom |

## Zdroje dát

Ortofoto, terén a letecké laserové skenovanie: © ÚGKK SR, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Línia potoka: © prispievatelia OpenStreetMap, [ODbL](https://www.openstreetmap.org/copyright).
