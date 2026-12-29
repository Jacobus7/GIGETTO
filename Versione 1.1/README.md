# Antigigetto

Passaggi a livello e posizione stimata dei treni sulla linea Modena–Sassuolo.
Versione 1.2: nuova icona e schermata di avvio, modalità giorno/notte, pannello
orari a scomparsa, conferma dei passaggi e avvisi di prossimità.

## Ottenere l'APK
1. Carica il contenuto di questa cartella in un repository GitHub.
2. Vai su **Actions → Build APK → Run workflow**.
3. Scarica l'artifact **antigigetto-apk** e installa `app-debug.apk`.

**Aggiornamento dalla versione 1:** la firma della versione 1 è diversa, quindi
va disinstallata una volta (Impostazioni → App → Passaggi a livello → Disinstalla).
Da questa versione in poi ogni APK è firmato con la stessa chiave
(`android/app/antigigetto.keystore`) e si installa sopra il precedente senza perdere
le conferme salvate.

## Funzioni principali
- Mappa con stili Chiaro, Strade, Scuro e Satellite; modalità notte/giorno dal pulsante ☾.
- Pannello passaggi a scomparsa: tocca la maniglia per aprire l'elenco degli orari.
- Conferma del passaggio: quando un treno dovrebbe essere passato, l'app chiede
  «è passato?». Le risposte migliorano la stima del ritardo.
- Avvisi di prossimità (opzionali): entro 400 m da un passaggio, notifica se il treno
  passa tra meno di 5 minuti.

## Privacy
Posizione, conferme e preferenze restano sul dispositivo. Nessun dato personale
viene inviato a server dell'app.

## Limiti noti
- Le posizioni dei treni sono stimate dall'orario TPER, non GPS reali.
- Gli avvisi funzionano con l'app aperta o in background recente: per avvisi affidabili
  a schermo spento serve un servizio nativo dedicato.
- La build di debug non è adatta al Play Store; per pubblicare serve una firma di release.
- Crediti mappa (Mapbox, OpenStreetMap) nel pannello «i».

## Manutenzione
- Orari: rigenera `www/data.js`, poi incrementa `CACHE` in `www/sw.js` e `versionCode` in `android/app/build.gradle`.
- Icone e schermata: sorgenti in `resources/`, poi `npx capacitor-assets generate --android --assetPath resources`.
