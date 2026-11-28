# Plán: prestavba dátového modelu + výkon

## Stav (aktualizované 28. 11. 2026)

| krok | stav |
|---|---|
| 1 — zachytenie osirelých záznamov v snapshote | ✅ hotové |
| 2 — migračný skript, overený a idempotentný | ✅ hotové |
| 3 — prestavba frontendu (extrakcia + dátová vrstva) | ✅ hotové |
| 4 — nasadenie indexov do produkcie | ✅ všetkých šesť `READY` (šiesty nasadený 28. 11.) |
| 4b — nové funkcionality | ✅ hotové |
| 4c — role, správa stredísk/zjazdoviek/sezón, mobil | ✅ hotové 27. 11. |
| 4d — generálka migrácie nad čerstvým snapshotom | ✅ hotové 27. 11. |
| 5 — záloha tesne pred migráciou | ✅ 28. 11. |
| 6 — okno údržby: maintenance pravidlá + read-only build | ✅ 28. 11. |
| 7 — migrácia produkcie | ✅ 28. 11. — 709 / 418 / 66 |
| 8 — overenie nad produkciou | ✅ 28. 11. — všetko zelené |
| 9 — nasadenie pravidiel + frontendu + správcu systému | ✅ 28. 11., **okno zatvorené** |
| 10 — odležanie | ⬜ otvárací víkend |
| 11 — odstránenie starých kolekcií | ⬜ **jediný nezvratný krok** |

**Od 28. 11. 2026 beží produkcia na novom modeli.** Do toho dňa tam išli len
indexy — sú aditívne a stará appka ich nepoužívala; živý bundle bol jeden
800 kB súbor bez `participantUids`, teda stále starý model pod starými
pravidlami `allow read, write: if true`. Tie sú preč: neprihlásený dotaz
na `users`, `user_sessions` aj `verify_user_sessions` cez Firestore REST API
vracia **403**, `trainings` vracia 200, lebo kalendár má byť verejný.

Testovacie siete: 131 testov pravidiel, 66 jednotkových, 50 E2E, test
súbežnosti, overenie migrácie a overenie osirelých záznamov.

### Generálka migrácie (27. 11. 2026)

Čerstvý `db:pull` (produkcia má odvtedy, čo bol snapshot z 5. 10., o štyri
rezervácie viac) → `db:seed` → migrácia nad emulátorom:

- suchý beh a ostrý beh dali tie isté čísla: **709 tréningov, 418 uzávierok,
  66 osirelých dokumentov so 101 záznamami**
- `verify-migration`: 709 vs 709, **1312 účastníckych záznamov** prenesených,
  `racersTotal` aj `participantUids` bez odchýlky, `startAt` sa vracia na
  správny lokálny čas, tri skryté dvojité rezervácie prežili
- **idempotencia**: druhý beh dal identický fingerprint a stále 709 tréningov
- `drop-legacy --dry-run` (krok 11) nad nedotknutými dátami: všetko sedí,
  zmazalo by 1731 dokumentov
- celá E2E sada (50) prešla nad migrovanými produkčnými dátami

Dve veci, ktoré generálka ukázala a treba ich mať na pamäti pri ostrom behu:
kontrolu z kroku 11 treba spustiť **skôr, než sa do dát pustí E2E sada** —
tá maže budúce tréningy, takže potom hlási nespárované rezervácie, ktoré
v skutočnosti migrované boli. A emulátor po dlhom behu spomalí tak, že zápis
padne na `DEADLINE_EXCEEDED`; po reštarte tá istá migrácia prejde. Produkčný
Firestore sa takto nespráva, ale lokálne to vyzerá ako chyba migrácie.

### Okno údržby (28. 11. 2026)

Spustené na výslovný pokyn — sezóna sa ešte nezačala, takže okno nikoho
nepripraví o tréning.

- **4c** `npm run deploy:indexes` → `firebase firestore:indexes` potvrdzuje
  šesť indexov vrátane nového `trainings: courseId + date`
- **5** `npm run db:pull` → `.firebase-seed`: 775 `reservations` (709 živých
  + 66 zmazaných rodičov, ktorým zostali `addedUsers`), 418 `closedTracks`,
  107 `users`, 108 Auth účtov **aj s SCRYPT hashmi hesiel**, 1 súbor v Storage.
  Sedí s generálkou. Druhá cesta späť je PITR (7 dní).
- **6a** `npm run deploy:maintenance` — `firestore.rules.maintenance` v
  produkcii: kalendár čitateľný, každý klientský zápis odmietnutý vrátane
  adminovho. Funkcie bežia ďalej (Admin SDK obchádza pravidlá).
- **6b** `npm run deploy:readonly` — banner a skryté ovládacie prvky.
  Overené na živej adrese: banner je hore, rezervačné tlačidlá nikde.

- **7** `migrate-trainings --target=prod`: suchý beh dal číslo za číslom to isté
  čo generálka (709 tréningov z toho 3 duplicitné sloty, 418 uzávierok, 66
  dokumentov so 101 osirelými záznamami, 672 doplnených telefónov, jeden
  zlúčený dvojitý klub, tie isté tri skryté dvojité rezervácie). Ostrý beh
  zapísal presne to a nič existujúce nezmenil.
- **8** `verify-migration --target=prod` nad nedotknutými dátami: 709 vs 709,
  **1312** účastníckych záznamov, `racersTotal`, `participantUids` aj `startAt`
  bez odchýlky, tri duplicity prežili, fingerprint `7d493029…`
- **9a** `npm run deploy:rules` — **pravidlá idú pred frontendom**, nie za ním
  (prečo, pozri nižšie). CLI si pri tom vypýta IAM rolu pre cross-service
  pravidlá; bez nej by `firestore.get` v `storage.rules` neprečítal rolu a
  nahrávanie loga by odmietalo všetkých.
- **9b** `npm run deploy` — nový bundle, banner preč, tlačidlá späť. Overené na
  živej adrese: zjazdovky sa načítali, kalendár sa vykreslil, konzola čistá
  (čiže žiaden chýbajúci index a žiadne odmietnutie pravidlami).
- **9c** `set-superadmin.mjs --target=prod` — bez neho by nikto nevedel založiť
  stredisko ani prideliť rolu.

Počas okna vyzerali ako porucha dve veci, a neboli ňou: **prihlásenie
nefungovalo** (nasadený starý bundle si hľadal účet podľa e-mailu ešte pred
prihlásením, čo je `list` nad `users` — presne to, čo pravidlá zakazujú; v
novom kóde už `checkIfEmailExists` nič nevolá, je to mŕtvy kód), a **kalendár
bol prázdny**, lebo read-only build už čítal `trainings`, ktorá vznikla až
krokom 7.

**Poradie v kroku 9 je oproti pôvodnému plánu obrátené, a zámerne.** Keby išiel
frontend prvý, medzi dvoma príkazmi by na živej adrese bola plná appka s
funkčnými rezervačnými tlačidlami nad databázou, ktorá ešte odmieta každý
zápis — klub klikne a dostane chybu bez vysvetlenia. Opačne existuje len stav
„pravidlá už povoľujú, ale appka sa nepýta", lebo read-only build má tlačidlá
skryté a banner to vysvetľuje. DEPLOY.md je opravený.

### Funkcionality

| # | funkcionalita | commit |
|---|---|---|
| 1 | odchod z tréningu bez zrušenia pre ostatných | `d16468f` |
| 2 | editovanie rezervácie (počty, disciplína) | `d16468f` |
| 3 | počet trénerov vedľa závodníkov | `6be3eb3` |
| 4 | ~~check-in klubu pri príchode~~ — **zrušené 27. 11.** (`f58de31`): kŕmilo jeden stĺpec jedného reportu v dvojhodinovom okne a bol to jediný zápis, ktorý prežil začiatok tréningu | — |
| 5 | mesačný report (kluby, závodníci) | `b7f672c` |
| 6 | potvrdzovanie: automatické (default), inak ho **ručne robí admin strediska** pred tréningom; ručne potvrdená rezervácia je pre klub zamknutá a dá sa odpotvrdiť. Kluby nepotvrdzujú nič | `6be3eb3`, `ce43c50` |
| 7 | admin zakladá a presúva tréningy za klub | `b679276` |
| 8 | blokovanie jednotlivých blokov na trať | `6be3eb3` |
| 9 | zdieľaná poznámka pre trénerov | `6be3eb3` |
| 10 | automatické potvrdzovanie rezervácií (nastavenie strediska, default zapnuté) | `ce43c50` |
| 11 | lehoty strediska: dokedy sa dá rezervovať a dokedy meniť (celý deň / počet minút, pridávanie má lehotu rezervovania) | `ad156ea` |
| 12 | správa zjazdoviek a sezónnych kalendárov: zoznam, detail, úprava, mazanie — s poistkou, že sa nedá zmazať ani skrátiť to, na čom sú rezervácie | `7b088d6` |
| 13 | dve roly administrátora: správca systému (zakladá strediská, prideľuje roly) a administrátor strediska (vidí len svoje, nevyberá si stredisko) | `78192c0` |
| 14 | mazanie strediska, na ktorom sa ešte nerezervovalo — aj s jeho zjazdovkami a kalendármi | `7c61318` |
| 15 | `/AdminPage` má konečne guard; predtým ju dostal ktokoľvek, kto napísal tú adresu | `68c7025` |
| 16 | klubské obrazovky použiteľné na telefóne (kalendár deň po dni, modály cez celú šírku) | `76ac568` |

## Kde pokračovať

**Presun je hotový. Produkcia beží na novom modeli** — okno sa otvorilo aj
zatvorilo 28. 11. 2026, pred začiatkom sezóny. Zostávajú dve veci:

| | kedy | čo |
|---|---|---|
| **10** | otvárací víkend | nechať odležať so starými kolekciami vedľa seba |
| **11** | po ňom | čerstvý `db:pull`, potom `drop-legacy-collections.mjs --target=prod --dry-run` a až potom `--confirm` |

Krok 11 je **jediná nezvratná časť celého presunu**, a `db:pull` je jediné,
z čoho sa po ňom dá vrátiť: PITR kryje sedem dní, takže kým krok 11 príde dni
po migrácii, PITR už na migračný stav nedosiahne.

Kontrolu z kroku 11 treba spustiť nad **nedotknutými** dátami — v generálke
stačilo, aby medzi migráciou a kontrolou prebehla E2E sada (maže budúce
tréningy), a kontrola ohlásila štyri nespárované rezervácie, ktoré v
skutočnosti migrované boli.

Čo si so sebou staré kolekcie ešte nesú: staré potvrdzovacie odkazy v už
odoslaných mailoch ukazujú na `/reservations/{legacyId}`. Route zostáva a
`ReservationConfirm.tsx` skúsi najprv `trainings/{id}`, potom
`where("legacyId","==",id)` — čiže krok 11 ich nerozbije.

---

## Prečo to robíme

Aplikácia potrebuje 9 nových funkcionalít, no súčasný dátový model ich neunesie
a kalendár sa pri väčšom počte rezervácií výrazne spomaľuje.

Tréning je dnes modelovaný ako *rezervácia jedného klubu*, ku ktorej sa ostatné kluby
pripájajú do podkolekcie `addedUsers`. Z tohto jediného rozhodnutia vyplývajú tri
defekty, ktoré som overil priamo na produkčných dátach:

| defekt | rozsah |
|---|---|
| zmazanie vlastníka zabije tréning ostatným; podkolekcia zostane visieť | **101** osirelých záznamov pod **66** zmazanými rezerváciami |
| žiadna kontrola obsadenosti slotu pri zápise → dvojité rezervácie | **3** sloty, jeden skrýva tréning so **6** klubmi, ktorý nikto nevidí |
| `availableRacers` je ručný čítač, nie odvodená hodnota | 1 rozídený záznam |

Výkon: `fetchReservations` ([ResortPage.tsx:266](src/components/ResortPage.tsx:266))
číta rezervácie **všetkých stredísk** v okne 21 dní (admin 365) bez ohľadu na
zobrazený týždeň, a pre každú z nich sekvenčne dočíta `addedUsers` — N+1. Vo februári
2026 (160 rezervácií) to znamená stovky sériových round-tripov. Celé sa to opakuje po
**každom** zápise cez `handleUpdate`.

Cieľ: jeden konzistentný model, ktorý tieto defekty odstráni štrukturálne (nie
záplatou), zrýchli kalendár a unesie všetky funkcionality. Historické dáta sa
prepíšu do rovnakého tvaru — needitovateľné v kalendári, dostupné adminovi pre výpočty.

---

## Cieľový model

### `trainings/{slotId}` — deterministické ID

```
slotId = `${resortId}__${courseId}__${date}__${startTime}__L${lineNumber}`
```

Toto je kľúčové rozhodnutie. Web SDK `Transaction.get()` prijíma len
`DocumentReference`, nie `Query` — transakcia sa teda **nevie** spýtať „je tento slot
voľný?". S deterministickým ID je to čítanie jedného dokumentu a unikátnosť slotu
vynucuje sám Firestore. Trieda chýb s dvojitou rezerváciou tým zaniká štrukturálne.

```ts
trainings/{slotId} = {
  resortId, courseId, date, session{startTime,endTime}, lineNumber,
  startAt, endAt,                      // Timestamp — potrebné pre pravidlá
  discipline, category, status, note, noteUpdatedBy, noteUpdatedAt,

  participants: {                      // kľúč = Auth uid (nie email)
    [uid]: { sportClub, firstName, secondName, email, tel_number,
             racers, coaches, tickets, role, joinedAt,
             confirmedAt, checkedInAt, attended }
  },

  participantUids: string[],           // Firestore nevie dotaz "mapa obsahuje kľúč"
  clubs: string[],
  racersTotal, coachesTotal, participantCount, confirmedCount,

  createdBy, createdOnBehalfOf, createdAt, updatedAt,
  legacyId, migrationVersion, dataQuality,
}
```

Voľné miesto sa **neukladá**, počíta sa: `individualLineCapacity − racersTotal`.
Ukladá sa spotrebované (vlastnosť tréningu), odvodzuje sa voľné (funkcia tréningu
a kapacity kurzu) — inak zmena kapacity kurzu spätne znehodnotí všetky staré záznamy.

Sumárne polia zostávajú, ale na rozdiel od dnešného `availableRacers` žijú v **tom
istom dokumente** ako dáta, ktoré sumarizujú → jedna jednodokumentová transakcia ich
udrží konzistentné. `participantUids`/`clubs` sú povinné, nie voliteľné: bez nich sa
nedá vyhľadať „ktoré tréningy má klub X".

### `closures/{closureId}` — nahrádza `closedTracks`

```
closureId = `${resortId}__${courseId}__${date}__${scopeKey}__L${lineNumber}`
scopeKey = "ALL" (celý deň) | "0900" (jeden blok)
```

Bod 8 je tým navrhnutý dopredu — denné blokovanie funguje ako dnes, blokovanie bloku
je aditívne, jeden dotaz obslúži oboje. Pribúda `resortId`, ktorý dnes chýba.

### Zápisy

Každá mutácia = `runTransaction` nad jedným dokumentom, v novom
`src/services/trainings.ts`. Dnes existuje tá istá logika v piatich nekonzistentných
kópiách, žiadna transakčná. `racersTotal` sa vždy prepočíta z transakčne prečítanej
hodnoty, nikdy sa neaplikuje klientom poslaný rozdiel.

---

## Čítanie a výkon

- Dotaz presne na zobrazený týždeň: `resortId` + `courseId` + rozsah `date`.
  Strop **63 dokumentov** (3 trate × 3 bloky × 7 dní) namiesto ~700 + 277 podkolekcií.
- **`onSnapshot`** na aktuálny týždeň — ruší `handleUpdate` (6 volaní) a zároveň
  zmenšuje okno pre kolízie. Po prvom snapshote sa účtujú len zmenené dokumenty.
- Bez prefetchu susedných týždňov; namiesto toho `Map<weekKey, Training[]>` v `useRef`.
- Sezóny len pre vybraný kurz, paralelne (`Promise.all`), nie sekvenčne pre všetky.
- `format(today,"yyyy-MM-dd")` namiesto `toISOString()` — dnes sa okno okolo polnoci
  posúva o deň (UTC vs Europe/Bratislava).
- Extrakcia `renderCalendar` (428 riadkov) do `CalendarWeek/DayColumn/TrackColumn/
  SessionCell` + `React.memo`. Bez extrakcie sa memoizovať nedá.

Indexy do `firestore.indexes.json` (dnes prázdny): `(resortId,courseId,date)`,
`(resortId,date)`, `(participantUids,date)`, `(resortId,status,date)`,
`closures(resortId,courseId,date)`. Plus `fieldOverrides` vypínajúci indexovanie mapy
`participants` — inak každý nový uid vytvára nové indexované cesty naprieč kolekciou.

---

## Migrácia

### Krok 1 (blokujúci): oprava pull skriptu

`scripts/pull-prod-data.mjs` používa `ref.get()`, ktoré vracia len existujúce
dokumenty — osirelé `addedUsers` teda **nevidí** (zachytáva 604 zo 705). Prepnúť na
`listDocuments()`, ktoré vráti referencie aj na chýbajúce dokumenty s podkolekciami.
V `seed-emulator.mjs` preskočiť zápis chýbajúceho rodiča, ale zostúpiť do podkolekcií.

Bez toho sa spracovanie osirelých dát nedá lokálne otestovať — teda presne tá časť
migrácie, ktorá sa týka stratených používateľských dát.

### `scripts/migrate-trainings.mjs`

Flagy `--dry-run` (default), `--target=emulator|prod`, `--confirm`, `--report`.
Rovnaké poistky ako existujúce skripty (`--target=prod` odmietne bežať pri nastavenom
`FIRESTORE_EMULATOR_HOST`).

1. `emailToUid` z `users` (overené 1:1, 107/107, 0 nerozlúštených zo 604 pripojených).
2. Načítať rezervácie + `collectionGroup("addedUsers")` (jediný spôsob, ako vidieť osirelé).
3. Rozdeliť na živé a osirelé rodičovské ID.
4. Nerozlúštiteľné → deterministický `legacy_${sha1(email)}`; 1 rezervácia má prázdny email.
5. Kolízie slotov: najstaršia podľa `createdAt` dostane kanonické ID, ďalšie
   `__dup2` + `dataQuality:"duplicate-slot"`. **Tým sa zviditeľnia 3 skryté tréningy.**
6. `racersTotal` prepočítať zo zdroja — neprepisovať `availableRacers` (opraví drift).
7. Zápis `BulkWriter.set()` bez `merge` → idempotentné, druhý beh dá identické dokumenty.
8. Osirelé → `trainingsOrphanedParticipants/{legacyId}`. Nezahadzujú sa (sú dôkazom
   defektu) ani sa nerekonštruujú na tréningy (dátum/slot sú nenávratne preč).
9. `closedTracks` → `closures` so `scope:"day"` a doplneným `resortId`.
10. **Nič sa nemaže.** Odstránenie starých kolekcií je samostatný skript po odležaní.

---

## Historické vs. editovateľné

Bez príznaku a bez druhej kolekcie — jeden tvar, ako si žiadal. Rozlíšenie je odvodené
z `startAt` v troch vrstvách: dotaz kalendára ide len dopredu (99 % vynútenia zadarmo),
UI drží dnešné pravidlo `day.date !== today`, a **pravidlá** to garantujú cez
`resource.data.startAt > request.time`. Práve preto sa `startAt` ukladá ako Timestamp —
pravidlá nevedia spočítať „dnes", ale vedia porovnať `request.time` s uloženým okamihom.

Admin história: `src/components/admin/TrainingHistory.tsx`, ten istý tvar, tie isté
parsovacie funkcie, len iné hranice dotazu a bez mutácií.

---

## Poradie nasadenia

Dáta rozhodli o stratégii: **705 zo 709 tréningov a všetkých 418 uzávierok je
v minulosti** (k 27. 11. 2026; štyri budúce pribudli po 5. októbri). Živá editovateľná množina je prakticky prázdna. Dual-write by
zdvojnásobil plochu presne tej duplicitnej netransakčnej logiky, ktorú ideme mazať —
neopodstatnené. Stačí krátke okno údržby.

| # | krok | vratné? |
|---|---|---|
| **1** | **oprava pull skriptu, `db:pull`, `db:seed`** | len čítanie |
| 2 | migrácia otestovaná na emulátore, spustená dvakrát, parity skript zelený | lokálne |
| 3 | frontend prerobený proti migrovanému emulátoru | lokálne |
| 4 | `deploy --only firestore:indexes` — **s predstihom dní**, indexy sa stavajú asynchrónne | aditívne |
| 4c | `npm run deploy:indexes` ešte raz — pribudol šiesty index (`trainings: courseId + date`) ✅ 28. 11. | aditívne |
| 5 | `npm run db:pull` tesne pred oknom — **toto je záloha** ✅ 28. 11. | — |
| 6a | `npm run deploy:maintenance` — pravidlá odmietnu každý klientský zápis ✅ 28. 11. | nasadiť späť `firestore.rules` |
| 6b | `npm run deploy:readonly` — banner „Prebieha údržba systému" ✅ 28. 11. | `hosting:rollback` |
| 7 | `migrate-trainings.mjs --target=prod --confirm` — píše len nové kolekcie ✅ 28. 11. | zmazať 3 nové kolekcie |
| 8 | `verify-migration.mjs --target=prod`: 709 tréningov (3 s `__dup`), 418 uzávierok, 66 osirelých ✅ 28. 11. | — |
| 9a | `npm run deploy:rules` — **pravidlá prvé**, kým sú tlačidlá ešte skryté ✅ 28. 11. | nasadiť späť staré pravidlá |
| 9b | `npm run deploy` — nový frontend, banner preč ✅ 28. 11. | `hosting:rollback` |
| 9c | `set-superadmin.mjs --target=prod --confirm` ✅ 28. 11. | prepísať pole späť |
| 10 | nechať odležať cez otvárací víkend so starými kolekciami | — |
| 11 | čerstvý `db:pull`, potom `drop-legacy-collections.mjs` | pull je záloha |

Krok 8 aj kontrola v kroku 11 sa robia nad **nedotknutými** dátami. V generálke
stačilo, aby medzi migráciou a kontrolou prebehla E2E sada (maže budúce
tréningy), a kontrola ohlásila štyri nespárované rezervácie, ktoré v skutočnosti
migrované boli.

Okno údržby pod 30 minút. Krok 7 je čisto aditívny → rollback celého presunu je
„zmazať tri nové kolekcie a vrátiť predošlý build".

**Staré potvrdzovacie odkazy v mailoch** ukazujú na `/reservations/{legacyId}`. Route
zostáva; `ReservationConfirm.tsx` skúsi `trainings/{id}` a potom
`where("legacyId","==",id)`. Bez redeploy funkcií.

**Overené pred krokom 7:** projekt je na Blaze, Point-in-Time Recovery je
zapnuté (7-dňové okno) a databáza má `DELETE_PROTECTION_ENABLED`. Zálohou teda
nie je len `db:pull` — ale PITR kryje sedem dní, takže pre krok 11, ktorý
prichádza dni po migrácii, je čerstvý pull stále to jediné, z čoho sa vracia.

---

## Súbory

Meniť: `src/components/ResortPage.tsx` (1547 r., cieľ ~250),
`EditReservationModal.tsx` (logika 76-192 → služba), `AdminPage.tsx` (číta celú
kolekciu + N+1; guard na `/AdminPage` ✅ doplnený 27. 11.),
`ReservationConfirm.tsx`, `CloseTrackModal.tsx`, `App.tsx`, `FirebaseService.ts`
(`isAdmin` mimo `localStorage` ✅ 27. 11. — rola sa číta z dokumentu
používateľa cez `useAdminIdentity`, localStorage je už len nápoveda pre prvé
vykreslenie), `firestore.rules`.

Nové: `src/services/trainings.ts`, `src/hooks/useTrainingWeek.ts`,
`src/hooks/useCourseSeasons.ts`, `src/types/training.ts`,
`src/components/calendar/*`, `src/components/admin/TrainingHistory.tsx`,
`scripts/migrate-trainings.mjs`, `scripts/verify-migration.mjs`.

Extrakcia kalendára v **dvoch oddelene vratných commitoch**: (A) čistý presun bez zmeny
správania nad starým tvarom dát, (B) výmena dátovej vrstvy. Naraz by sa regresia nedala
odbisektovať v 1500-riadkovom súbore bez testov.

---

## Overenie

- `scripts/verify-migration.mjs`: parita 709 tréningov, **1312** účastníckych záznamov
  (709 vlastníkov + 603 pripojených) + 101 osirelých, `racersTotal` sedí, 3 duplicity
  prežili ako `__dup2`, idempotencia cez hash dokumentov pri dvoch behoch.
- `scripts/test-concurrency.mjs`: 50× dve súbežné `createTraining` na ten istý slot →
  presne jedna uspeje. Priamo reprodukuje tri reálne produkčné kolízie.
- Pravidlá cez `@firebase/rules-unit-testing`: nikto nesmie zapísať tréning v minulosti.
- **Výkon merať s hodinami nastavenými na 2026-02-10** (160 rezervácií). Dnešným
  dátumom by sa nenameralo nič — takmer všetko je v minulosti a dopredné okno vráti
  takmer prázdny výsledok. Merať počet prečítaných dokumentov aj čas do vykreslenia,
  na `main` aj na vetve.
- React DevTools Profiler: otvorenie „ZOBRAZIŤ KLUBY" pred (prekreslenie 63 buniek)
  a po (jedna bunka).
- Brány pred nasadením: `npm run build`, `npm run deploy:check`.

---

## Ako do modelu zapadnú funkcionality

| # | funkcionalita | ako |
|---|---|---|
| 1 | odhlásenie bez zrušenia ostatným | `participants.<uid>: deleteField()` v transakcii; posledný odchádzajúci → zmazať dokument; odchod vlastníka → povýšiť najstaršieho podľa `joinedAt`. Niet podkolekcie, niet čo osirieť. |
| 2 | úprava rezervácie | tá istá transakcia, `racersTotal` prepočítané z prečítanej mapy |
| 3 | tréneri + pretekári | polia už v schéme; či sa tréneri rátajú do kapacity = `capacityMode` na kurze |
| 4 | ~~check-in na tréningu~~ | zrušené — pozri tabuľku funkcionalít vyššie |
| 5 | mesačný report | jeden dotaz `(resortId, date)` — ~200 dokumentov/mesiac; `clubs`, `racersTotal` to robia takmer zadarmo |
| 6 | potvrdzovanie strediskom | `status` + `confirmedBy: "auto" | "resort"`; kluby nepotvrdzujú nič, takže po `confirmedCount` nezostalo ani pole, ani text v bunke kalendára |
| 7 | admin presúva/vytvára za kluby | `createdOnBehalfOf`; presun = transakcia nad starým a novým slotom, deterministické ID robí kontrolu kolízie čítaním jedného dokumentu |
| 8 | blokovanie jednotlivých blokov | už navrhnuté v `closures`, `scope:"session"` — bez migrácie |
| 9 | spoločná poznámka | `note` + `noteUpdatedBy/At`, pravidlo na `participantUids` |
