# Semiconduttori in Borsa

Pagina statica (HTML, CSS e JavaScript, senza dipendenze) che illustra l'andamento in Borsa di **26 titoli dei semiconduttori**: GPU e acceleratori AI, fonderie, memoria, attrezzature e chip analogici.

## Aprire la pagina

Doppio clic su **`Avvia Semiconduttori.bat`**, oppure apri `index.html` con il browser (Edge, Chrome, Firefox). Funziona anche da `file://`, senza server locale.

## Cosa contiene

- **Indice a pari peso** dei 26 titoli, con confronto rispetto all'ETF **SOXX**.
- Selettore di periodo: **1M / 3M / 6M / 1A / 2A**.
- **Sintesi** del periodo: rendimento dell'indice, ampiezza del mercato, migliore e peggiore.
- **Variazione media per segmento** e classifica dei migliori/peggiori.
- **Schede dei singoli titoli** con grafico dell'andamento, variazione, posizione nel range a 52 settimane e scheda di dettaglio (drawdown, volatilità, massimi e minimi).
- Ricerca, filtri per segmento e ordinamento.
- Tema chiaro/scuro e layout responsive.

## Dati

È uno **snapshot** dei prezzi di chiusura giornalieri da [Yahoo Finance](https://finance.yahoo.com), aggiornato al **3 dicembre 2026**. Lo storico (circa 2 anni) è contenuto in `data.js`; la pagina non effettua richieste di rete e non si aggiorna da sola.

I rendimenti sono calcolati in valuta locale e non includono i dividendi. L'indice è la media a pari peso delle 26 azioni, con base 100 all'inizio del periodo selezionato.

## File

```
index.html                  struttura della pagina
styles.css                  tema, layout e animazioni
app.js                      calcolo dell'indice, grafici SVG, filtri e schede
data.js                     snapshot dei dati di mercato
Avvia Semiconduttori.bat    launcher Windows
```

## Avvertenza

Pagina a scopo informativo e dimostrativo. I dati possono essere ritardati, incompleti o contenere errori e non costituiscono consulenza finanziaria.
