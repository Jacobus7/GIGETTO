# Passaggi a livello · Modena–Sassuolo

App che mostra i passaggi a livello sulla linea Modena–Sassuolo e la posizione
stimata dei treni sulla mappa. Disponibile come:

- **APK Android** (generato automaticamente da GitHub Actions, vedi sotto);
- **Web app installabile** (PWA) pubblicando la cartella `www/` su un hosting HTTPS.

## Struttura

```
passaggi-treno/
├── www/                          sito dell'app (sorgente unico)
│   ├── index.html                markup e Content-Security-Policy
│   ├── style.css                 stili
│   ├── app.js                    logica: mappa, orari, geolocalizzazione
│   ├── data.js                   tracciato completo, fermate, orari TPER
│   ├── sw.js                     service worker (funzionamento offline)
│   ├── manifest.webmanifest      installazione come PWA
│   └── icons/                    icone web e maskable
├── resources/                    sorgenti icona per Android (icon, foreground, background)
├── android/                      progetto Android (Capacitor 7)
├── capacitor.config.json         configurazione Capacitor
├── package.json / package-lock.json
└── .github/workflows/android-apk.yml   build dell'APK in cloud
```

## Ottenere l'APK e installarlo sul telefono

1. Crea un repository privato su GitHub e carica il contenuto di questa cartella.
   Puoi anche caricare lo zip e decomprimerlo nel repository.
2. Vai su **Actions → Build APK → Run workflow** (oppure fai un push su `main`).
3. Al termine apri l'esecuzione e scarica l'artifact **passaggi-treno-debug**.
   Dentro c'è `app-debug.apk`.
4. Copia l'APK sul telefono (o aprilo direttamente dal browser del telefono).
5. Quando Android lo chiede, consenti l'installazione da questa sorgente
   (*Impostazioni → App → Installa app sconosciute*) e conferma.

L'APK di debug si installa e funziona, ma non è adatto a Google Play: per gli
store serve una build di release firmata (keystore e AAB), che non è inclusa.

## Sviluppo locale

Requisiti: Node.js 22 o superiore.

```bash
npm ci
npx cap sync android          # copia www/ nel progetto Android
npx cap open android          # apre Android Studio
```

Per provare il sito nel browser:

```bash
cd www && python3 -m http.server 8080    # poi apri http://localhost:8080
```

(La geolocalizzazione e il service worker non funzionano da `file://`.)

## Architettura

- **Nessun backend.** Tutti i dati della linea sono in `data.js`, ricavati dai
  KML del tracciato e dal PDF TPER. Nessun dato personale viene inviato o salvato.
- **Stato sul dispositivo.** Salvati in `localStorage` solo: stile della mappa,
  cache dei passaggi a livello (7 giorni), preferenza di avviso.
- **Fonti esterne**, solo queste:
  - Leaflet da cdnjs (libreria mappa);
  - tile Mapbox (`api.mapbox.com`);
  - Overpass API di OpenStreetMap, per i passaggi a livello.

## Sicurezza

- **Content-Security-Policy** in `index.html`: script solo da `self` e cdnjs,
  connessioni solo verso Mapbox e Overpass, `object-src 'none'`, `frame-ancestors 'none'`.
- **Nessuno script inline**, così la CSP non deve consentire `unsafe-inline` per gli script.
- **Escape** dei contenuti da fonti esterne: i nomi dei passaggi da OSM sono
  limitati in lunghezza e inseriti come testo, non come HTML.
- **Validazione dati**: `verificaDati()` controlla tracciato e ordine delle fermate
  all'avvio. La risposta di Overpass viene validata e troncata.
- **Android**: traffico in chiaro disabilitato (`usesCleartextTraffic=false`),
  backup disabilitato, permessi limitati alla posizione e alla rete.
- **Token Mapbox**: è un token *pubblico*, quindi è visibile nel codice. Va
  limitato nella dashboard Mapbox (URL restrictions) alle origini dell'app
  (per l'app Android: `https://localhost`) e va monitorato il consumo.

## Stabilità

- Timeout di 20 secondi per Overpass, con `AbortController`.
- `safe()` impedisce che un errore fermi l'aggiornamento di treni e orologio.
- Aggiornamenti in pausa quando l'app non è in primo piano.
- Offline: il service worker mette in cache la shell. Le tile mappa e Overpass
  non vengono messe in cache.
- Permesso di posizione negato: messaggio chiaro e scelta manuale del passaggio.

## Manutenzione

- **Aggiornare gli orari**: rigenerare `www/data.js` dal nuovo PDF TPER, poi
  aumentare `CACHE` in `www/sw.js` e `versionCode`/`versionName` in
  `android/app/build.gradle`.
- **Icone**: sorgenti in `resources/`. Per rigenerarle su Android:
  `npx capacitor-assets generate --android --assetPath resources`.
- **Aggiungere SRI** agli script di Leaflet dopo aver verificato gli hash ufficiali
  sul sito di Leaflet.

## Limiti noti

- Le posizioni dei treni sono **stimate dall'orario**, non GPS reali. Un treno in
  ritardo o fermo risulterà nella posizione teorica.
- I passaggi a livello provengono da OpenStreetMap: se mancano dei punti, non
  compaiono nell'app.
- Il tracciato ha due svolte nel tuo disegno (circa 66° vicino a Policlinico,
  circa 38° nello stesso punto), mantenute fedeli al KML.
- Non ho potuto compilare l'APK nel sandbox di preparazione (l'SDK Android e
  Gradle non sono raggiungibili lì). Il workflow lo compila su GitHub. Va provato
  su un telefono reale, in particolare i permessi di posizione nella WebView.
