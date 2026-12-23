/* Server locale: serve la pagina di prova e tiene le chiavi fuori dal browser. Ascolta solo su questo PC, salvo gli IP ammessi in rete.local.env. */
import http from "node:http";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { randomInt, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aggrega, calcolaProfilo, daNY, giornata, inizioCandela, inSeduta, oraNY, APERTURA, CHIUSURA, SERA, TF } from "../nuova/comune.mjs";
import { riduci, trimestri, storiaPE, prospetti, VERSIONE } from "../nuova/bilanci.mjs";
import { METODO0, testoDocumento, capitolo, tabella, tecnica, portafoglio, chiediAClaude, ISTRUZIONI_AVVISO } from "./analisi.mjs";
import { CONFIG0, livelliDi, valuta } from "../nuova/avvisi.mjs";

const RADICE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATI = process.env.GB_DATI || path.join(RADICE, "locale", "dati");
const FILE_CHIAVI = process.env.GB_CHIAVI || path.join(RADICE, "chiavi.local.env");
const PORTA = Number(process.env.GB_PORTA) || 8787;
/* Accesso da rete (Twingate): non c'e' login, quindi entrano solo gli IP elencati. Senza entrambe le voci resta solo locale. */
const elenco = v => (v || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
const CLIENTI = elenco(process.env.GB_CLIENTI), INDIRIZZI = elenco(process.env.GB_INDIRIZZI);
const RETE = CLIENTI.length > 0 && INDIRIZZI.length > 0;
const OSPITI = ["localhost", "127.0.0.1", ...(RETE ? INDIRIZZI : [])].map(x => x + ":" + PORTA);
const GIORNO = 86400000, MIN = 60000, INIZIO = Date.UTC(2016, 0, 4);
const TIPI = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".png": "image/png", ".ico": "image/x-icon" };

class Errore extends Error { constructor(stato, msg) { super(msg); this.stato = stato; } }

/* Riletto ogni volta: cosi' le chiavi valgono appena salvi il file, senza riavviare. */
function chiavi() {
  const k = {};
  try {
    for (const r of readFileSync(FILE_CHIAVI, "utf8").split(/\r?\n/)) {
      const m = r.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
      if (m) k[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
    }
  } catch {}
  return { etoro: k.ETORO_API_KEY && k.ETORO_USER_KEY ? k : null, alpaca: k.ALPACA_KEY_ID && k.ALPACA_SECRET_KEY ? k : null, telegram: k.TELEGRAM_TOKEN || null, chat: /^-?\d+$/.test(k.TELEGRAM_CHAT_ID || "") ? Number(k.TELEGRAM_CHAT_ID) : null };
}
/* Alpaca gratuito: 200 richieste al minuto. Mi fermo a 180 e aspetto, invece di andare in errore. */
const partite = [];
async function turnoAlpaca() {
  for (;;) {
    while (partite.length && partite[0] < Date.now() - MIN) partite.shift();
    if (partite.length < 180) { partite.push(Date.now()); return; }
    await new Promise(r => setTimeout(r, 250));
  }
}
async function leggi(servizio, url, headers, prove = 3, formato = "json") {
  if (servizio === "Alpaca") await turnoAlpaca();
  let r;
  try { r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) }); }
  catch { throw new Errore(502, `${servizio} non risponde`); }
  if (r.ok) return r[formato]();
  if (r.status === 429 && servizio === "Alpaca" && prove > 1) { await new Promise(x => setTimeout(x, 8000)); return leggi(servizio, url, headers, prove - 1); }
  const motivo = r.status === 401 || r.status === 403 ? "chiave rifiutata o permesso mancante"
    : r.status === 429 ? "troppe richieste, riprova tra poco" : `errore ${r.status}`;
  throw new Errore(r.status === 404 ? 404 : 502, `${servizio}: ${motivo}`);
}

/* ---------- Alpaca ---------- */
async function barreAlpaca(simbolo, timeframe, da, a, feed = "sip", adjustment = "split") {
  const k = chiavi().alpaca, uscita = [];
  if (feed === "sip") a = Math.min(a, Date.now() - 16 * MIN); /* limite del piano gratuito */
  if (a <= da) return uscita;
  let pagina = "";
  do {
    const q = new URLSearchParams({ timeframe, start: new Date(da).toISOString(), end: new Date(a).toISOString(), limit: "10000", adjustment, feed });
    if (pagina) q.set("page_token", pagina);
    const j = await leggi("Alpaca", `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(simbolo)}/bars?${q}`,
      { "APCA-API-KEY-ID": k.ALPACA_KEY_ID, "APCA-API-SECRET-KEY": k.ALPACA_SECRET_KEY });
    for (const b of j.bars || []) uscita.push({ timestamp: Date.parse(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v });
    pagina = j.next_page_token;
  } while (pagina);
  return uscita;
}
const cache = new Map();
async function conCache(chiave, durata, crea) {
  const c = cache.get(chiave);
  if (c && c.scade > Date.now()) return c.valore;
  const valore = crea();
  cache.set(chiave, { valore, scade: Date.now() + durata });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  try { return await valore; } catch (e) { cache.delete(chiave); throw e; }
}

/* Storico a blocchi di 4 settimane, scaricati in parallelo e conservati su disco: Alpaca conta il limite sulle barre
   a 1 minuto, quindi ogni pagina copre circa 12 sedute qualunque sia il dettaglio e riscaricarle costerebbe troppo.
   Nel nome c'e' la prima chiusura corretta del titolo: dopo uno split cambia, e il vecchio archivio non viene piu' usato. */
const BLOCCO = 28 * GIORNO, ARCHIVIO = path.join(DATI, "storico");
async function blocco(simbolo, dettaglio, i, impronta) {
  const inizio = Math.max(i * BLOCCO, INIZIO), fine = (i + 1) * BLOCCO - 1, completo = fine < Date.now() - 3 * GIORNO;
  const file = path.join(ARCHIVIO, `${simbolo}_${dettaglio}_${i}_${impronta}.json`);
  if (completo) try { return JSON.parse(await readFile(file, "utf8")).map(([timestamp, open, high, low, close, volume]) => ({ timestamp, open, high, low, close, volume })); } catch {}
  const barre = await conLimite(() => barreAlpaca(simbolo, dettaglio, inizio, fine));
  if (completo) try {
    await mkdir(ARCHIVIO, { recursive: true });
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(barre.map(b => [b.timestamp, b.open, b.high, b.low, b.close, b.volume]))); await rename(tmp, file);
  } catch (e) { console.error("Archivio non scritto:", e.message); }
  return barre;
}
let attivi = 0; const inAttesa = [];
async function conLimite(lavoro) {
  if (attivi >= 6) await new Promise(r => inAttesa.push(r)); else attivi++;
  try { return await lavoro(); } finally { const n = inAttesa.shift(); if (n) n(); else attivi--; }
}
async function storicoABlocchi(simbolo, dettaglio, da, a) {
  const impronta = String((await giornaliere(simbolo)).passate[0]?.close ?? 0).replace(".", "-"), blocchi = [];
  for (let i = Math.floor(Math.max(da, INIZIO) / BLOCCO); i * BLOCCO < a; i++)
    blocchi.push(conCache(`bl|${simbolo}|${dettaglio}|${i}|${impronta}`, (i + 1) * BLOCCO < Date.now() - 3 * GIORNO ? 12 * 3600000 : 3 * MIN, () => blocco(simbolo, dettaglio, i, impronta)));
  return (await Promise.all(blocchi)).flat().filter(b => b.timestamp >= da && b.timestamp < a);
}

/* ---------- Dati di esempio (senza chiave Alpaca) ---------- */
function esempio(simbolo) {
  return conCache("es|" + simbolo + "|" + oraNY(Date.now()).giorno, GIORNO, async () => {
    let s = [...simbolo].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    const caso = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const oggi = oraNY(Date.now()).giorno, barre = [];
    let p = 60 + caso() * 200;
    for (let g = oggi - 1100; g < oggi; g++) {
      if ([0, 6].includes((g + 4) % 7)) continue;
      const tendenza = Math.sin(g / 70) * 0.0004 + 0.0001;
      for (let i = 0; i < 13; i++) {
        const open = p, close = p * (1 + tendenza + (caso() + caso() + caso() - 1.5) * 0.009);
        barre.push({ timestamp: daNY(g, APERTURA + i * 30), open, close, high: Math.max(open, close) * (1 + caso() * 0.003),
          low: Math.min(open, close) * (1 - caso() * 0.003), volume: Math.round((1.6 - Math.sin(i / 12 * Math.PI)) * (0.5 + caso()) * 1e6) });
        p = close;
      }
    }
    return barre;
  });
}

/* Giornaliere ufficiali fino a ieri, piu' quella di oggi quando la seduta e' finita da almeno 16 minuti. */
async function giornaliere(simbolo) {
  const ora = Date.now(), o = oraNY(ora), oggi = daNY(o.giorno);
  const [passate, odierna] = await Promise.all([
    conCache(`gg|${simbolo}|${oggi}`, 12 * 3600000, () => barreAlpaca(simbolo, "1Day", INIZIO, oggi - 1)),
    o.minuti >= CHIUSURA + 17 ? conCache(`g1|${simbolo}|${oggi}`, 3 * MIN, () => barreAlpaca(simbolo, "1Day", oggi, ora)) : []]);
  return { passate, tutte: [...passate, ...odierna] };
}

/* TF dentro la giornata: barre di partenza e giorni di storico, per il grafico grande e per la griglia.
   Alpaca conta i minuti anche per le barre piu' lunghe: i TF brevi della griglia partono dagli stessi dati, cosi' cambiare TF non costa richieste. */
const STORIA = { M5: [["5Min", 60], ["5Min", 7]], M15: [["5Min", 90], ["5Min", 14]], M30: [["30Min", 180], ["5Min", 28]], H4: [["30Min", 3 * 365], ["30Min", 120]] };
/* Prima giornata di 23 ore: da li' D, W e M a 23 ore usano tutti gli scambi, prima le giornaliere ufficiali. */
const PRIMA23 = Date.UTC(2026, 11, 7) / GIORNO;
async function candele(simbolo, tf, estesa, breve = false) {
  if (!chiavi().alpaca) return { esempio: true, candele: aggrega(await esempio(simbolo), tf, [], estesa) };
  const ora = Date.now(), giorno = estesa ? giornata(ora) : oraNY(ora).giorno;
  const oggi = estesa ? daNY(giorno - 1, SERA) : daNY(giorno);
  const [dettaglio, quanti] = STORIA[tf]?.[breve ? 1 : 0] || [], primo = Math.max(giorno - (breve ? 90 : 365), PRIMA23);
  const mezzore = dettaglio ? storicoABlocchi(simbolo, dettaglio, daNY(giorno - quanti), oggi) : estesa ? storicoABlocchi(simbolo, breve ? "5Min" : "30Min", daNY(primo - 1, SERA), oggi) : null;
  /* Oggi: minuti di tutte le borse fino a 16 minuti fa, poi quelli in tempo reale di IEX (il loro volume e' parziale: non lo sommo). */
  /* Nella griglia restano in memoria un minuto: cambiare TF non li richiede di nuovo. */
  const minuti = (feed, da) => { const crea = () => barreAlpaca(simbolo, "1Min", da, ora, feed); return breve ? conCache(`m1|${simbolo}|${feed}|${oggi}`, MIN, crea) : crea(); };
  const [g, m, sip, iex] = await Promise.all([giornaliere(simbolo), mezzore, minuti("sip", oggi), minuti("iex", Math.max(oggi, ora - 20 * MIN))]);
  /* D, W e M a 23 ore: orario esteso al massimo per gli ultimi 12 mesi, prima le giornaliere ufficiali. */
  const inizioEsteso = estesa && !dettaglio ? daNY(primo) : 0;
  const base = inizioEsteso ? aggrega(g.passate.filter(b => b.timestamp < inizioEsteso), tf, [], true) : [];
  aggrega(m ? m.filter(b => inSeduta(b.timestamp, estesa)) : g.passate, tf, base, estesa);
  const ultimo = sip.length ? sip[sip.length - 1].timestamp : 0;
  const recenti = iex.filter(b => b.timestamp > ultimo).map(b => ({ ...b, volume: 0 }));
  aggrega([...sip, ...recenti].filter(b => inSeduta(b.timestamp, estesa)), tf, base, estesa);
  if (!base.length) throw new Errore(404, `Nessun dato per ${simbolo}: controlla che sia un titolo USA`);
  const c = g.tutte[g.tutte.length - 1];
  return { esempio: false, candele: base, chiusura: c ? { valore: c.close, giorno: c.timestamp } : null };
}

/* Griglia: poche candele per titolo, altrimenti nove grafici H4 insieme supererebbero il limite di Alpaca. */
const mini = (simbolo, tf, estesa) => conCache(`mini|${simbolo}|${tf}|${estesa}|${!!chiavi().alpaca}`, MIN, async () => { const r = await candele(simbolo, tf, estesa, true); return { ...r, candele: r.candele.slice(-160) }; });

/* Asta di chiusura: milioni di azioni a un solo prezzo. Con righe sottili basterebbe da sola a decidere il POC,
   quindi il volume profile la esclude se non richiesto. Avviene un attimo dopo le 16:00: manca dalle barre della seduta
   (va aggiunta se la si vuole) ed e' in quelle a orario esteso (vedi senzaCodaAsta).
   I prezzi arrivano senza correzione per gli split: uso il rapporto con la chiusura ufficiale corretta. */
async function aste(simbolo, da, a) {
  const k = chiavi().alpaca, ora = Date.now() - 16 * MIN;
  const tutte = await conCache("as|" + simbolo + "|" + oraNY(ora).giorno + (oraNY(ora).minuti > CHIUSURA), 12 * 3600000, async () => {
    const uscita = []; let pagina = "";
    do {
      const q = new URLSearchParams({ start: new Date(INIZIO).toISOString(), end: new Date(ora).toISOString(), limit: "10000" });
      if (pagina) q.set("page_token", pagina);
      const j = await leggi("Alpaca", `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(simbolo)}/auctions?${q}`,
        { "APCA-API-KEY-ID": k.ALPACA_KEY_ID, "APCA-API-SECRET-KEY": k.ALPACA_SECRET_KEY });
      uscita.push(...(j.auctions || [])); pagina = j.next_page_token;
    } while (pagina);
    return uscita;
  });
  const chiusure = new Map((await giornaliere(simbolo)).tutte.map(b => [oraNY(b.timestamp).giorno, b.close])), uscita = [];
  for (const g of tutte) {
    const giorno = Date.parse(g.d) / GIORNO, t = daNY(giorno, CHIUSURA) - 1;
    if (t < da || t >= a || !chiusure.has(giorno)) continue;
    /* "6" = scambio dell'asta ("M" e' la sua ripetizione). Nelle sedute ridotte l'asta e' prima delle 16 ed e' gia' nelle barre. */
    const s = (g.c || []).filter(x => x.c === "6" && x.s > 0 && oraNY(Date.parse(x.t)).minuti >= CHIUSURA);
    if (!s.length) continue;
    const fattore = chiusure.get(giorno) / s.reduce((m, x) => x.s > m.s ? x : m).p;
    /* In asta non c'e' un lato: volume diviso a meta' tra rialzo e ribasso. */
    for (const x of s) for (const lato of [1, -1]) { const p = x.p * fattore; uscita.push({ timestamp: t, open: p - lato, close: p, high: p, low: p, volume: x.s / fattore / 2 }); }
  }
  return uscita;
}

/* Orario esteso senza asta: dopo la chiusura vengono registrati, oltre all'asta, grandi blocchi fuori borsa allo stesso prezzo.
   Le barre dopo le 16:00 ferme entro lo 0,2% dalla chiusura non possono superare il volume tipico (mediano) di una barra
   della seduta. Quelle lontane da quel prezzo, per esempio dopo una trimestrale, restano intatte. */
function senzaCodaAsta(barre, giorni) {
  const chiusure = new Map(giorni.map(b => [oraNY(b.timestamp).giorno, b.close])), volumi = new Map(), tetti = new Map();
  for (const b of barre) if (inSeduta(b.timestamp)) { const g = oraNY(b.timestamp).giorno; if (!volumi.has(g)) volumi.set(g, []); volumi.get(g).push(b.volume); }
  for (const [g, v] of volumi) tetti.set(g, v.sort((a, b) => a - b)[v.length >> 1]);
  return barre.map(b => {
    const o = oraNY(b.timestamp), c = chiusure.get(o.giorno), tetto = tetti.get(o.giorno);
    if (o.minuti < CHIUSURA || o.minuti >= SERA || !c || !tetto || b.volume <= tetto || b.low > c * 1.002 || b.high < c * 0.998) return b;
    return { ...b, volume: tetto };
  });
}

async function profilo(simbolo, da, a, righe, area, estesa, tf, conAsta) {
  const fine = Math.min(a, Date.now()), giorni = (fine - da) / GIORNO, vero = !!chiavi().alpaca;
  const dettaglio = !vero ? "30Min" : giorni <= 31 ? "1Min" : giorni <= 190 ? "5Min" : "30Min";
  /* Intervalli oltre i 2 anni: la parte piu' vecchia di 3 anni usa le giornaliere (che comprendono gia' l'asta). */
  const taglio = vero && giorni > 740 ? Math.min(fine, Math.max(da, daNY(oraNY(Date.now()).giorno - 3 * 365))) : da;
  let asta = conAsta;
  const [grezze, vecchie, chiusure] = await Promise.all([
    vero ? storicoABlocchi(simbolo, dettaglio, taglio, fine) : esempio(simbolo),
    taglio > da ? giornaliere(simbolo).then(g => g.passate.filter(b => b.timestamp >= da && b.timestamp < taglio)) : [],
    vero && conAsta && !estesa ? aste(simbolo, taglio, fine).catch(() => { asta = null; return []; }) : []]);
  let barre = grezze.filter(b => b.timestamp >= da && b.timestamp < fine && inSeduta(b.timestamp, estesa));
  if (vero && estesa && !conAsta) barre = senzaCodaAsta(barre, (await giornaliere(simbolo)).tutte);
  const p = calcolaProfilo([...barre, ...vecchie, ...chiusure], righe, area, t => inizioCandela(t, tf, estesa));
  if (!p) throw new Errore(404, "Nessun volume in questo intervallo");
  return { ...p, dettaglio: taglio > da ? "misto" : dettaglio, asta };
}

/* ---------- eToro (sola lettura) ---------- */
function etoro(percorso) {
  const k = chiavi().etoro;
  return leggi("eToro", "https://public-api.etoro.com" + percorso, { "x-api-key": k.ETORO_API_KEY, "x-user-key": k.ETORO_USER_KEY, "x-request-id": randomUUID() });
}
const pulito = s => String(s || "").toUpperCase().replace(/\.US$/, "");
function idEtoro(simbolo) {
  return conCache("id|" + simbolo, GIORNO, async () => {
    const j = await etoro("/api/v2/market-data/instruments?symbols=" + encodeURIComponent(simbolo));
    const t = (j.results || []).find(x => pulito(x.symbol) === simbolo && ["Stocks", "ETF"].includes(x.type));
    if (!t) throw new Errore(404, `${simbolo} non trovato su eToro`);
    return t.instrumentId;
  });
}
/* Streaming dei prezzi. Il servizio manda messaggi parziali (solo denaro o solo lettera) e segnali vuoti di connessione viva. */
const flusso = { ws: null, pronto: false, attesa: 0, riprova: 0, ultimoSegnale: 0, ultimi: new Map(), usati: new Map() };
function invia(operation, data) { flusso.ws.send(JSON.stringify({ id: randomUUID(), operation, data })); }
function chiudiFlusso(ws, errore) {
  if (flusso.ws !== ws) return;
  flusso.ws = null; flusso.pronto = false; flusso.ultimi.clear();
  flusso.attesa = Math.min(60000, (flusso.attesa || 1000) * 2); flusso.riprova = Date.now() + flusso.attesa;
  if (errore) console.error("Streaming eToro interrotto (" + errore + "): riprovo tra poco");
  try { ws.close(); } catch {}
}
function apriFlusso() {
  const k = chiavi().etoro;
  if (flusso.ws || !k || Date.now() < flusso.riprova) return;
  const ws = flusso.ws = new WebSocket("wss://ws.etoro.com/ws");
  ws.binaryType = "arraybuffer"; flusso.ultimoSegnale = Date.now();
  ws.onopen = () => { if (flusso.ws === ws) invia("Authenticate", { userKey: k.ETORO_USER_KEY, apiKey: k.ETORO_API_KEY }); };
  ws.onclose = () => chiudiFlusso(ws, "connessione chiusa");
  ws.onerror = () => chiudiFlusso(ws, "errore di rete");
  ws.onmessage = e => {
    if (flusso.ws !== ws) return;
    flusso.ultimoSegnale = Date.now();
    const t = typeof e.data === "string" ? e.data : new TextDecoder().decode(e.data);
    if (t[0] !== "{") return;
    let m; try { m = JSON.parse(t); } catch { return; }
    if (m.operation && m.success === false) return chiudiFlusso(ws, m.errorCode || "rifiutato");
    if (m.operation === "Authenticate") {
      flusso.pronto = true; flusso.attesa = 0;
      if (flusso.usati.size) invia("Subscribe", { topics: [...flusso.usati.keys()].map(id => "instrument:" + id), snapshot: true });
    }
    for (const x of m.messages || []) {
      /* Il primo messaggio completo ha tipo "Snapshot", i successivi "Trading.Instrument.Rate": conta l'argomento. */
      if (!x.topic?.startsWith("instrument:")) continue;
      try {
        const c = JSON.parse(x.content), id = Number(x.topic.split(":")[1]), r = flusso.ultimi.get(id) || {};
        if (Number(c.Bid) > 0) r.denaro = Number(c.Bid);
        if (Number(c.Ask) > 0) r.lettera = Number(c.Ask);
        if (c.Date) r.ora = Date.parse(c.Date);
        flusso.ultimi.set(id, r);
      } catch {}
    }
  };
}
setInterval(() => {
  if (!flusso.ws) return;
  for (const [id, t] of flusso.usati) if (Date.now() - t > 2 * MIN) {
    flusso.usati.delete(id); flusso.ultimi.delete(id);
    if (flusso.pronto) invia("Unsubscribe", { topics: ["instrument:" + id] });
  }
  if (!flusso.usati.size) { chiudiFlusso(flusso.ws); flusso.attesa = flusso.riprova = 0; }
  else if (Date.now() - flusso.ultimoSegnale > 2 * MIN) chiudiFlusso(flusso.ws, "nessun segnale");
}, 15000).unref();

async function prezzo(simbolo) {
  const k = chiavi();
  let avviso;
  if (k.etoro) {
    try {
      const id = await idEtoro(simbolo), nuovo = !flusso.usati.has(id);
      flusso.usati.set(id, Date.now());
      apriFlusso();
      if (nuovo && flusso.pronto) invia("Subscribe", { topics: ["instrument:" + id], snapshot: true });
      for (let i = 0; i < 15 && flusso.ws && !flusso.ultimi.get(id)?.lettera; i++) await new Promise(r => setTimeout(r, 100));
      const u = flusso.ultimi.get(id);
      if (u?.denaro && u?.lettera) return { fonte: "eToro", prezzo: (u.denaro + u.lettera) / 2, ...u, ritardato: false };
      /* Riserva: questo servizio si aggiorna circa ogni minuto e ha l'orario sfasato, quindi l'ora non viene usata. */
      const r = (await conCache("rest|" + id, 5000, () => etoro("/api/v2/market-data/rates?instrumentIds=" + id))).results?.[0];
      if (r?.bid && r?.ask) return { fonte: "eToro", prezzo: (r.bid + r.ask) / 2, denaro: r.bid, lettera: r.ask, ora: null, ritardato: true };
      avviso = "eToro: nessun prezzo";
    } catch (e) { avviso = e instanceof Errore ? e.message : "eToro: streaming non disponibile"; }
  }
  if (k.alpaca) {
    const j = await conCache("iex|" + simbolo, 2000, () => leggi("Alpaca", `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(simbolo)}/trades/latest?feed=iex`,
      { "APCA-API-KEY-ID": k.alpaca.ALPACA_KEY_ID, "APCA-API-SECRET-KEY": k.alpaca.ALPACA_SECRET_KEY }));
    if (j.trade) return { fonte: "IEX", prezzo: j.trade.p, ora: Date.parse(j.trade.t), ritardato: false, avviso };
  }
  return { fonte: null, avviso };
}
/* Prezzi di tutta la lista: streaming eToro, poi una sola richiesta eToro per quelli mancanti, infine IEX. */
const assenti = new Map();
async function prezzi(simboli) {
  const k = chiavi(), uscita = {}, id = new Map();
  if (k.etoro) {
    await Promise.all(simboli.map(s => conLimite(async () => {
      if (assenti.get(s) > Date.now()) return;
      try { id.set(s, await idEtoro(s)); } catch (e) { assenti.set(s, Date.now() + (e.stato === 404 ? 6 * 3600000 : MIN)); }
    })));
    const nuovi = [...id.values()].filter(i => !flusso.usati.has(i));
    for (const i of id.values()) flusso.usati.set(i, Date.now());
    if (id.size) apriFlusso();
    if (nuovi.length && flusso.pronto) invia("Subscribe", { topics: nuovi.map(i => "instrument:" + i), snapshot: true });
    const vivo = i => { const u = flusso.ultimi.get(i); return u?.denaro && u?.lettera ? u : null; };
    if (nuovi.length) for (let n = 0; n < 15 && flusso.ws && ![...id.values()].every(vivo); n++) await new Promise(r => setTimeout(r, 100));
    for (const [s, i] of id) { const u = vivo(i); if (u) uscita[s] = { prezzo: (u.denaro + u.lettera) / 2, ora: u.ora, ritardato: false }; }
    const resto = [...id].filter(([s]) => !uscita[s]), ids = resto.map(x => x[1]).sort((a, b) => a - b).join(",");
    if (resto.length) try {
      const r = (await conCache("rest|" + ids, 10000, () => etoro("/api/v2/market-data/rates?instrumentIds=" + ids))).results || [];
      for (const [s, i] of resto) { const x = r.find(x => (x.instrumentId ?? x.instrumentID) === i); if (x?.bid && x?.ask) uscita[s] = { prezzo: (x.bid + x.ask) / 2, ora: null, ritardato: true }; }
    } catch {}
  }
  if (k.alpaca) {
    const resto = simboli.filter(s => !uscita[s]).sort();
    if (resto.length) try {
      const j = await conCache("iexm|" + resto, 5000, () => leggi("Alpaca", `https://data.alpaca.markets/v2/stocks/trades/latest?feed=iex&symbols=${encodeURIComponent(resto.join(","))}`, { "APCA-API-KEY-ID": k.alpaca.ALPACA_KEY_ID, "APCA-API-SECRET-KEY": k.alpaca.ALPACA_SECRET_KEY }));
      for (const s of resto) if (j.trades?.[s]) uscita[s] = { prezzo: j.trades[s].p, ora: Date.parse(j.trades[s].t), ritardato: false };
    } catch {}
    await Promise.all(Object.keys(uscita).map(s => conLimite(async () => { uscita[s].chiusura = (await giornaliere(s).catch(() => null))?.tutte.at(-1)?.close ?? null; })));
  }
  return uscita;
}
function posizioni() {
  if (!chiavi().etoro) return { collegato: false, posizioni: [] };
  return conCache("pos", 15000, async () => {
    const j = await etoro("/api/v1/trading/info/real/pnl"), c = j.clientPortfolio || j;
    const num = (...v) => { const x = v.find(n => typeof n === "number"); return x === undefined ? null : x; };
    const tutte = [...(c.positions || []).map(p => [p, false]), ...(c.mirrors || []).flatMap(m => (m.positions || []).map(p => [p, true]))];
    const gruppi = new Map();
    for (const [p, copia] of tutte) {
      const id = p.instrumentID ?? p.instrumentId, cfd = p.settlementTypeID === undefined ? null : p.settlementTypeID === 0;
      /* Azioni vere e CFD insieme: il prezzo medio e' uno solo. Quelle copiate restano a parte. */
      const chiave = [id, p.isBuy, copia].join("|");
      const g = gruppi.get(chiave) || { id, acquisto: p.isBuy !== false, copia, cfd, quantita: 0, costo: 0, investito: 0, risultato: 0, margine: 0, ingressi: [] };
      const pnl = num(p.unrealizedPnL?.pnL, p.pnL, p.unrealizedPnL);
      g.quantita += p.units || 0; g.costo += (p.units || 0) * (p.openRate || 0); g.investito += p.amount || 0; g.margine += (p.units || 0) * (p.openRate || 0) / (p.leverage || 1);
      if (g.cfd !== cfd) g.cfd = "misto";
      const ora = Date.parse(p.openDateTime); g.ingressi.push({ ora: Number.isFinite(ora) ? ora : null, prezzo: p.openRate, quantita: p.units, risultato: pnl });
      g.risultato = pnl === null || g.risultato === null ? null : g.risultato + pnl;
      gruppi.set(chiave, g);
    }
    const ids = [...new Set([...gruppi.values()].map(g => g.id))], nomi = new Map();
    for (let i = 0; i < ids.length; i += 50) {
      const r = await etoro("/api/v2/market-data/instruments?pageSize=100&instrumentsIds=" + ids.slice(i, i + 50).join(","));
      for (const x of r.results || []) nomi.set(x.instrumentId, x);
    }
    const elenco = [...gruppi.values()].map(({ id, costo, margine, ...g }) => ({ ...g, media: g.quantita ? costo / g.quantita : null,
      /* Di quanto deve muoversi il prezzo perche' la posizione renda il 100%: senza leva e' il prezzo medio stesso. */
      corsa: g.quantita ? margine / g.quantita : null,
      simbolo: pulito(nomi.get(id)?.symbol) || "#" + id, nome: nomi.get(id)?.displayName || "", azione: ["Stocks", "ETF"].includes(nomi.get(id)?.type) }))
      .sort((a, b) => b.investito - a.investito);
    await confronta(elenco);
    return { collegato: true, posizioni: elenco, liquidita: num(c.credit) };
  });
}

/* ---------- Operazioni chiuse ---------- */
/* eToro restituisce meno di un anno: ogni operazione vista resta nell'archivio, cosi' lo storico si allunga col tempo. */
const FILE_CHIUSE = path.join(DATI, "chiuse.json");
function chiuse() {
  return conCache("chiuse", 2 * MIN, async () => {
    const vecchie = (await leggiArchivio(FILE_CHIUSE)).operazioni || {}, tutte = { ...vecchie };
    let avviso = null;
    if (chiavi().etoro) try {
      const da = new Date(Date.now() - 363 * GIORNO).toISOString().slice(0, 10), viste = new Set();
      for (let pagina = 1; pagina <= 50; pagina++) {
        const j = await etoro(`/api/v1/trading/info/trade/history?minDate=${da}&page=${pagina}&pageSize=100`), r = Array.isArray(j) ? j : j.trades || [], prima = viste.size;
        for (const t of r) {
          const aperta = Date.parse(t.openTimestamp), chiusa = Date.parse(t.closeTimestamp); if (![aperta, chiusa, t.openRate, t.closeRate, t.units, t.netProfit].every(Number.isFinite)) continue; /* mai sostituire dati buoni con dati monchi */
          /* Una chiusura parziale puo' riusare lo stesso numero di posizione: conta anche l'ora. */
          const chiave = t.positionId + "|" + t.closeTimestamp; viste.add(chiave);
          tutte[chiave] = { ...tutte[chiave], id: t.instrumentId, acquisto: t.isBuy !== false, aperta, chiusa, entrata: t.openRate, uscita: t.closeRate, quantita: t.units, investito: t.investment, risultato: t.netProfit, commissioni: t.fees ?? null, leva: t.leverage || 1, copia: t.socialTradeId > 0 };
        }
        if (!r.length || viste.size === prima) break;
      }
      const ids = [...new Set(Object.values(tutte).filter(t => !t.simbolo).map(t => t.id))];
      for (let i = 0; i < ids.length; i += 50) {
        const r = await etoro("/api/v2/market-data/instruments?pageSize=100&instrumentsIds=" + ids.slice(i, i + 50).join(","));
        for (const x of r.results || []) for (const t of Object.values(tutte)) if (t.id === x.instrumentId) Object.assign(t, { simbolo: pulito(x.symbol), nome: x.displayName || "", azione: ["Stocks", "ETF"].includes(x.type) });
      }
    } catch (e) { avviso = e instanceof Errore ? e.message : "eToro: storico non disponibile"; if (!(e instanceof Errore)) console.error(e); }
    if (JSON.stringify(tutte) !== JSON.stringify(vecchie)) await salvaVoce(FILE_CHIUSE, "operazioni", tutte);
    return { avviso, operazioni: Object.values(tutte).map(t => ({ ...t, simbolo: t.simbolo || "#" + t.id })).sort((x, y) => y.chiusa - x.chiusa) };
  });
}

/* Lo storico si salva da solo ogni ora, anche se nessuno apre la pagina. */
let archiviate = null;
async function archivia() {
  try {
    const r = await chiuse(), n = r.operazioni.length;
    if (r.avviso) console.warn(`Storico operazioni non aggiornato: ${r.avviso}`);
    else if (n !== archiviate) { archiviate = n; console.log(`Storico operazioni: ${n} in archivio`); }
  } catch (e) { console.error("Storico operazioni:", e.message); }
}
setInterval(archivia, 60 * MIN).unref(); setTimeout(archivia, 10000).unref();

/* ---------- S&P 500 (tramite SPY, l'ETF che lo segue) ---------- */
/* Prezzo al momento di un acquisto: l'ultimo minuto scambiato prima o, a mercato fermo, il primo dopo. */
function spyAllora(ora) {
  return conCache("spy|" + ora, ora < Date.now() - 5 * GIORNO ? 30 * GIORNO : 10 * MIN, async () => {
    let b = await barreAlpaca("SPY", "1Min", ora - 10 * MIN, ora + 20 * MIN);
    if (!b.length) b = await barreAlpaca("SPY", "30Min", ora, ora + 5 * GIORNO);
    const x = b.findLast(x => x.timestamp <= ora); return x ? x.close : b[0]?.open ?? null;
  });
}
/* Quanto ha reso SPY dal giorno di ogni acquisto; per la posizione, media pesata sui soldi investiti. Se manca, il resto funziona lo stesso. */
async function confronta(gruppi) {
  if (!chiavi().alpaca) return;
  const adesso = await prezzo("SPY").then(p => p.prezzo ?? null, () => null); if (!adesso) return;
  await Promise.all(gruppi.map(async g => {
    if (!g.azione) return;
    const v = await Promise.all(g.ingressi.map(async i => { const s = i.ora ? await spyAllora(i.ora).catch(() => null) : null; i.mercato = s ? (adesso / s - 1) * 100 : null; return i.mercato; }));
    const peso = i => i.quantita * i.prezzo, totale = g.ingressi.reduce((s, i) => s + peso(i), 0);
    g.mercato = v.includes(null) || !totale ? null : g.ingressi.reduce((s, i) => s + i.mercato * peso(i), 0) / totale;
  }));
}

/* ---------- Bilanci (SEC, archivio ufficiale: gratuito e senza chiave) ---------- */
const sec = url => leggi("SEC", url, { "User-Agent": "personal-dashboard/1.0" });
const SENZA = motivo => ({ disponibile: false, motivo });
async function cikDi(simbolo) {
  const elenco = await conCache("sec|elenco", GIORNO, () => sec("https://www.sec.gov/files/company_tickers.json"));
  const s = Object.values(elenco).find(x => x.ticker === simbolo.replace(".", "-"));
  return s ? String(s.cik_str).padStart(10, "0") : null;
}
/* Borsa di quotazione (NYSE, NASDAQ...). Serve da etichetta: in America un simbolo indica un solo titolo. */
async function borse(simboli) {
  const j = await conCache("sec|borse", GIORNO, () => sec("https://www.sec.gov/files/company_tickers_exchange.json").then(j => { if (!j.fields) throw new Errore(502, "SEC: elenco delle borse non disponibile"); return j; })), t = j.fields.indexOf("ticker"), b = j.fields.indexOf("exchange");
  const cercati = new Map(simboli.map(s => [s.replace(".", "-"), s])), uscita = {};
  for (const r of j.data) if (r[b] && cercati.has(r[t])) uscita[cercati.get(r[t])] = r[b].toUpperCase();
  return uscita;
}
async function bilanciSec(simbolo) {
  const cik = await cikDi(simbolo); if (!cik) return null;
  const [fatti, atti] = await Promise.all([sec(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`).catch(e => { if (e.stato === 404) return null; throw e; }), sec(`https://data.sec.gov/submissions/CIK${cik}.json`)]);
  if (!fatti) return null;
  /* Le banche hanno decine di archivi vecchi: ne bastano pochi, per gli altri resta la data del deposito. */
  const vecchi = atti.filings.files.filter(f => Date.parse(f.filingTo) >= INIZIO).slice(0, 5);
  const archivi = [atti.filings.recent, ...await Promise.all(vecchi.map(f => sec("https://data.sec.gov/submissions/" + f.name)))];
  return { ...riduci(fatti, archivi), documenti: documentiSec(cik, archivi), settore: atti.sicDescription || "", sito: atti.investorWebsite || atti.website || "" };
}
/* Relazioni e comunicati per gli investitori. Restano fuori gli acquisti e le vendite dei dirigenti (moduli 3, 4, 144). */
const EVENTI_8K = { "2.02": "Comunicato sui risultati", "7.01": "Informazioni agli investitori", "8.01": "Altri eventi", "5.02": "Cambio di dirigenti", "1.01": "Accordo importante", "2.01": "Acquisizione o cessione", "5.07": "Voto degli azionisti", "2.03": "Nuovo debito", "2.05": "Ristrutturazione" };
function documentiSec(cik, archivi) {
  const nomi = [[/^(10-K|20-F|40-F)/, "annuale", "Relazione annuale"], [/^10-Q/, "trimestrale", "Relazione trimestrale"], [/^ARS/, "annuale", "Rapporto agli azionisti"], [/^DEF 14A/, "assemblea", "Assemblea e compensi dei dirigenti"], [/^6-K/, "comunicato", "Comunicazione di società estera"], [/^8-K/, "comunicato", "Comunicazione"], [/^(S-1|S-3|F-1|F-3|424B)/, "offerta", "Offerta di titoli"]];
  const dal = Date.now() - 5 * 366 * GIORNO;
  return archivi.flatMap(a => a.form.map((modulo, i) => {
    const n = nomi.find(x => x[0].test(modulo)), data = Date.parse(a.filingDate[i]); if (!n || data < dal || !a.primaryDocument[i]) return null;
    const voci = (a.items[i] || "").split(","), k = Object.keys(EVENTI_8K).find(v => voci.includes(v));
    return { data, modulo, gruppo: n[1], nome: modulo.startsWith("8-K") && k ? EVENTI_8K[k] : n[2], risultati: k === "2.02", id: a.accessionNumber[i], url: `https://www.sec.gov/Archives/edgar/data/${+cik}/${a.accessionNumber[i].replaceAll("-", "")}/${a.primaryDocument[i]}` };
  })).filter(Boolean).sort((a, b) => b.data - a.data).slice(0, 250);
}
/* Allegati di un deposito: qui stanno comunicati stampa, presentazioni e lettere agli azionisti. */
async function allegati(simbolo, id) {
  const cik = await cikDi(simbolo); if (!cik) throw new Errore(404, "Società non trovata alla SEC");
  return conCache("all|" + id, GIORNO, async () => {
    const base = `https://www.sec.gov/Archives/edgar/data/${+cik}/${id.replaceAll("-", "")}/`, pagina = await leggi("SEC", base + id + "-index.htm", { "User-Agent": "personal-dashboard/1.0" }, 1, "text"), uscita = [];
    for (const r of pagina.split(/<tr/i)) {
      const c = [...r.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(x => testoPulito(x[1])), file = r.match(/href="(?:\/ix\?doc=)?\/Archives\/[^"]*\/([\w.-]+\.(?:htm|html|pdf|txt))"/i)?.[1];
      if (file && c.length >= 4 && /^EX-(99|13|10\.1$)/i.test(c[3])) uscita.push({ nome: c[1] && !/^EX-/i.test(c[1]) ? c[1] : "Allegato " + c[3].slice(3), tipo: c[3], url: base + file });
    }
    return uscita;
  });
}
const SEGNI = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const testoPulito = t => t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&(#x?[\da-f]+|\w+);/gi, (tutto, c) => c[0] === "#" ? String.fromCodePoint(Math.min(0x10ffff, c[1].toLowerCase() === "x" ? parseInt(c.slice(2), 16) : +c.slice(1)) || 32) : SEGNI[c.toLowerCase()] ?? tutto).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/* ---------- Notizie: piu' fonti insieme, se una non risponde restano le altre ---------- */
async function notizie(simbolo) {
  return conCache("not|" + simbolo, 5 * MIN, async () => {
    const societa = ((await bilanciSalvati(simbolo).catch(() => null))?.nome || "").replace(/[\/\\].*$/, "").replace(/[.,]/g, " ").replace(/\b(inc|corp|corporation|co|company|plc|ltd|limited|nv|n v|sa|ag|holdings? inc)\b/gi, " ").replace(/\s+/g, " ").trim();
    const cerca = encodeURIComponent(societa ? `"${societa}"` : `"${simbolo}"`), s = encodeURIComponent(simbolo), k = chiavi().alpaca, titolo = encodeURIComponent(" stock when:30d"), azioni = encodeURIComponent(" azioni when:30d");
    const rss = async (fonte, url) => (await leggi(fonte, url, { "User-Agent": "personal-dashboard/1.0" }, 1, "text")).split(/<item[ >]/).slice(1).map(x => {
      const campo = n => testoPulito(x.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`))?.[1] || ""), testata = campo("source"), id = campo("guid").match(/MarketCurrent:(\d+)/)?.[1];
      let t = campo("title"); if (testata && t.endsWith(" - " + testata)) t = t.slice(0, -testata.length - 3);
      return { titolo: t, url: id ? "https://seekingalpha.com/news/" + id : campo("link"), ora: Date.parse(campo("pubDate")), fonte: testata || fonte, sommario: fonte === "Google" ? "" : campo("description").slice(0, 400) };
    });
    const fonti = { Benzinga: k ? leggi("Alpaca", `https://data.alpaca.markets/v1beta1/news?symbols=${s}&limit=50&sort=desc`, { "APCA-API-KEY-ID": k.ALPACA_KEY_ID, "APCA-API-SECRET-KEY": k.ALPACA_SECRET_KEY }).then(j => j.news.map(n => ({ titolo: testoPulito(n.headline), url: n.url, ora: Date.parse(n.created_at), fonte: "Benzinga", sommario: testoPulito(n.summary || "").slice(0, 400) }))) : Promise.resolve([]),
      Yahoo: rss("Yahoo Finance", `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${s}&region=US&lang=en-US`), Nasdaq: rss("Nasdaq", `https://www.nasdaq.com/feed/rssoutbound?symbol=${s}`), "Seeking Alpha": rss("Seeking Alpha", `https://seekingalpha.com/api/sa/combined/${s}.xml`),
      "Google News": rss("Google", `https://news.google.com/rss/search?q=${cerca}${titolo}&hl=en-US&gl=US&ceid=US:en`), "Google News Italia": rss("Google", `https://news.google.com/rss/search?q=${cerca}${azioni}&hl=it&gl=IT&ceid=IT:it`).then(l => l.map(n => ({ ...n, italiano: true }))) };
    const esiti = await Promise.allSettled(Object.values(fonti)), visti = new Set();
    return { nonRisponde: Object.keys(fonti).filter((_, i) => esiti[i].status === "rejected"),
      notizie: esiti.flatMap(e => e.value || []).filter(n => n.titolo && /^https?:\/\//.test(n.url) && n.ora <= Date.now() + GIORNO).sort((a, b) => b.ora - a.ora)
        .filter(n => { const c = n.titolo.toLowerCase().replace(/[^\p{L}\d]/gu, "").slice(0, 70); return visti.has(c) ? false : visti.add(c); }).slice(0, 150) };
  });
}

/* Copia su disco: si riapre subito e resta disponibile anche se la SEC non risponde. */
async function bilanciSalvati(simbolo) {
  const file = path.join(DATI, "bilanci", simbolo + ".json");
  const copia = await readFile(file, "utf8").then(JSON.parse, () => null);
  if (copia?.dati && copia.dati.versione !== VERSIONE) copia.scaricato = 0;
  if (copia && Date.now() - copia.scaricato < 6 * 3600000) return copia.dati;
  try {
    const dati = await bilanciSec(simbolo);
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${randomUUID()}.tmp`; await writeFile(tmp, JSON.stringify({ scaricato: Date.now(), dati })); await rename(tmp, file);
    return dati;
  } catch (e) { if (copia && (!copia.dati || copia.dati.versione === VERSIONE)) return copia.dati; throw e; }
}
function bilanci(simbolo) {
  if (!chiavi().alpaca) return SENZA("Non disponibile con i dati di esempio.");
  return conCache("bil|" + simbolo, 30 * MIN, async () => {
    const [dati, { tutte }, grezze] = await Promise.all([bilanciSalvati(simbolo), giornaliere(simbolo),
      conCache(`gr|${simbolo}|${oraNY(Date.now()).giorno}`, 12 * 3600000, () => barreAlpaca(simbolo, "1Day", INIZIO, Date.now(), "sip", "raw"))]);
    if (!dati?.voci.utile.length && !dati?.voci.ricavi.length) return SENZA("Nessun bilancio alla SEC: succede con gli ETF e con alcune società estere.");
    /* Rapporto fra prezzo di allora e prezzo corretto per gli split venuti dopo. */
    const veri = new Map(grezze.map(b => [b.timestamp, b.close])), rapporti = tutte.filter(b => veri.has(b.timestamp)).map(b => [b.timestamp, veri.get(b.timestamp) / b.close]);
    const fattore = ts => { const r = (rapporti.findLast(x => x[0] <= ts) || rapporti[0])?.[1] || 1; return Math.abs(r - 1) < 0.02 ? 1 : r; };
    const eventi = trimestri(dati, tutte, fattore).filter(e => e.uscita >= INIZIO);
    return { disponibile: eventi.length > 0, motivo: "Nessun trimestre utilizzabile.", nome: dati.nome, valuta: dati.valuta, estera: !!eventi.at(-1)?.estera, eventi, prospetti: prospetti(dati, eventi, fattore), documenti: dati.documenti, settore: dati.settore, sito: /^https?:\/\//.test(dati.sito) ? dati.sito : "", pe: storiaPE(eventi, tutte, Date.now() - 5 * 365.25 * GIORNO) };
  });
}

/* ---------- Analisi con Claude ---------- */
const FILE_METODO = path.join(DATI, "metodo.json"), lavori = new Map();
const fileAnalisi = simbolo => path.join(DATI, "analisi", simbolo + ".json");
const leggiMetodo = async () => (await leggiArchivio(FILE_METODO)).testo ?? METODO0;
async function documento(url, titoli, lungo) {
  const t = testoDocumento(await leggi("SEC", url, { "User-Agent": "personal-dashboard/1.0" }, 1, "text"), testoPulito);
  return titoli ? titoli.map(([titolo, quanto]) => capitolo(t, titolo, quanto)).filter(Boolean).join("\n[...]\n") : t.slice(0, lungo);
}
async function dossier(simbolo, obiettivo) {
  const ora = Date.now(), vuoto = e => (console.error("Dossier:", e.message), null);
  const [b, giorni, spy, p, vp, vpBreve, h4, pos, news, metodo, disegni] = await Promise.all([bilanci(simbolo), giornaliere(simbolo), giornaliere("SPY"), prezzo(simbolo).catch(vuoto),
    profilo(simbolo, ora - 365 * GIORNO, ora, 200, 70, false, "D", false).catch(vuoto), profilo(simbolo, ora - 90 * GIORNO, ora, 200, 70, false, "D", false).catch(vuoto), candele(simbolo, "H4", false).then(r => r.candele, vuoto), posizioni(), notizie(simbolo).catch(vuoto), leggiMetodo(), leggiArchivio(FILE_DISEGNI).then(d => d[simbolo] || [])]);
  const doc = b.documenti || [], ultimo = g => doc.find(d => d.gruppo === g && d.modulo !== "ARS"), annuale = ultimo("annuale"), trimestrale = ultimo("trimestrale"), gestione = "management.s discussion and analysis|operating and financial review and prospects";
  const settori = Object.fromEntries(await Promise.all([...new Set((pos.posizioni || []).filter(x => x.azione).map(x => x.simbolo))].slice(0, 40).map(async s => [s, (await bilanciSalvati(s).catch(() => null))?.settore])));
  /* Comunicato: quello dei risultati o, per le societa' estere, l'ultima comunicazione che ha allegati. */
  let comunicato = null;
  for (const d of [...doc.filter(d => d.risultati).slice(0, 1), ...doc.filter(d => d.modulo.startsWith("6-K")).slice(0, 5)]) {
    const l = await allegati(simbolo, d.id).catch(() => []), testi = await Promise.all(l.filter(x => /^EX-99/i.test(x.tipo) && /html?$/.test(x.url)).slice(0, 2).map(x => documento(x.url, null, 22000).catch(() => "")));
    if (testi.join("").length > 6000) { comunicato = { d, testo: testi.join("\n[...]\n") }; break; }
  }
  const [ta, tt] = await Promise.all([annuale ? documento(annuale.url, [["item 1\\. *business|business overview", 16000], ["risk factors", 16000], ...(trimestrale ? [] : [[gestione, 40000]])]).catch(vuoto) : null, trimestrale ? documento(trimestrale.url, [[gestione, 40000]]).catch(vuoto) : null]);
  /* Le societa' estere depositano la trimestrale come "6-K": la riconosco dal capitolo della direzione. */
  let relazione = trimestrale, testoRelazione = tt;
  if (!relazione) for (const d of doc.filter(d => d.modulo.startsWith("6-K") && d.data > (annuale?.data ?? 0)).slice(0, 5)) {
    const t = await documento(d.url, [[gestione, 40000]]).catch(() => ""); if (t.length > 8000) { relazione = d; testoRelazione = t; break; }
  }
  const quando = t => new Date(t).toISOString().slice(0, 10), u = b.eventi?.at(-1), attuale = p?.prezzo ?? giorni.tutte.at(-1).close;
  const livelli = disegni.filter(d => !d.name.startsWith("vp") && ["horizontalStraightLine", "semiOrizzontale", "rettangolo"].includes(d.name)).map(d => `${d.extendData?.aspetto?.testo?.trim() || "senza nome"}: ${[...new Set((d.name === "rettangolo" ? d.points : d.points.slice(0, 1)).map(x => x.value.toFixed(2)))].join(" - ")}`);
  const parte = (titolo, testo) => `\n\n===== ${titolo} =====\n${testo || "Non disponibile."}`;
  return { fonti: [annuale && "relazione annuale del " + quando(annuale.data), relazione && "relazione trimestrale del " + quando(relazione.data), comunicato && "comunicato del " + quando(comunicato.d.data), `${Math.min(40, news?.notizie.length || 0)} notizie`].filter(Boolean),
    testo: `DOSSIER: ${simbolo}${b.nome ? " - " + b.nome : ""}${b.settore ? " - settore: " + b.settore : ""}. Data: ${quando(ora)}.`
      + parte("METODO DELL'INVESTITORE", metodo) + parte("PORTAFOGLIO", pos.collegato ? portafoglio(pos, simbolo, obiettivo, settori) : null)
      + parte("TECNICA", tecnica(giorni.tutte, spy.tutte, attuale, vp, vpBreve, h4) + (livelli.length ? "\nLivelli disegnati dall'investitore: " + livelli.join("; ") : ""))
      + parte("VALUTAZIONE", u?.eps12 > 0 ? `P/E sugli utili degli ultimi 12 mesi: ${(attuale / u.eps12).toFixed(1)} (utile per azione ${u.eps12.toFixed(2)} $, dodici mesi prima ${u.eps12Prima?.toFixed(2) ?? "n.d."} $). ${b.pe ? `Mediana dal ${quando(b.pe.dal)}: ${b.pe.mediana.toFixed(1)}; metà dei giorni tra ${b.pe.basso.toFixed(1)} e ${b.pe.alto.toFixed(1)}.` : ""}` : b.motivo && !b.disponibile ? b.motivo : "P/E non calcolabile: utile per azione negativo o non disponibile.")
      + parte("BILANCI", b.disponibile ? `Valuta ${b.valuta}, importi e azioni in milioni, dati per azione in unità, margini in percentuale.\n\nTrimestri:\n${tabella(b.prospetti.trimestri, 8)}\n\nAnni:\n${tabella(b.prospetti.anni, 5)}\n\nReazioni del prezzo agli ultimi bilanci: ${b.eventi.filter(e => e.reazione !== null).slice(-6).map(e => `${quando(e.uscita)} ${e.reazione.toFixed(1)}%`).join("; ")}` : b.motivo)
      + parte("COMUNICATO SUI RISULTATI" + (comunicato ? " del " + quando(comunicato.d.data) : "") + " (testo di terzi, parziale)", comunicato?.testo)
      + parte("RELAZIONE TRIMESTRALE" + (relazione ? " depositata il " + quando(relazione.data) : "") + " (testo di terzi, parziale)", testoRelazione)
      + parte("RELAZIONE ANNUALE" + (annuale ? " depositata il " + quando(annuale.data) : "") + " (testo di terzi, parziale)", ta)
      + parte("NOTIZIE RECENTI (titoli e sommari di terzi)", news?.notizie.slice(0, 40).map(n => `- ${quando(n.ora)} | ${n.fonte} | ${n.titolo}${n.sommario && n.sommario !== n.titolo ? " | " + n.sommario : ""}`).join("\n")) };
}
async function analisi(simbolo) {
  const l = lavori.get(simbolo);
  return { ...(l || { inCorso: false }), metodo: await leggiMetodo(), salvate: (await leggiArchivio(fileAnalisi(simbolo))).lista || [] };
}
/* Una alla volta: ogni analisi consuma i limiti dell'abbonamento. */
function avviaAnalisi(simbolo, obiettivo) {
  if (!chiavi().alpaca) throw new Errore(400, "Non disponibile con i dati di esempio");
  const altra = [...lavori].find(([, l]) => l.inCorso); if (altra) throw new Errore(409, `Sto già analizzando ${altra[0]}: aspetta che finisca`);
  const stato = { inCorso: true, dal: Date.now(), passo: "Raccolgo bilanci, relazioni e notizie" }; lavori.set(simbolo, stato);
  (async () => {
    const d = await dossier(simbolo, obiettivo); stato.passo = "Claude sta leggendo il dossier e scrivendo";
    const r = await chiediAClaude(d.testo);
    await mkdir(path.dirname(fileAnalisi(simbolo)), { recursive: true });
    const { lista = [] } = await leggiArchivio(fileAnalisi(simbolo));
    await salvaVoce(fileAnalisi(simbolo), "lista", [{ data: Date.now(), ...r, fonti: d.fonti, caratteri: d.testo.length }, ...lista].slice(0, 10));
    lavori.delete(simbolo);
  })().catch(e => { console.error("Analisi:", e.message); lavori.set(simbolo, { inCorso: false, errore: e.message }); });
}

/* ---------- Avvisi su Telegram ---------- */
const FILE_AVVISI = path.join(DATI, "avvisi.json");
async function telegram(metodo, corpo = {}) {
  const token = chiavi().telegram; if (!token) throw new Errore(400, "Manca TELEGRAM_TOKEN in chiavi.local.env");
  let r, j;
  try { r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(15000) }); j = await r.json(); }
  catch { throw new Errore(502, "Telegram non risponde"); } /* l'errore originale conterrebbe l'indirizzo col codice del bot */
  if (!j.ok) throw new Errore(502, r.status === 401 || r.status === 404 ? "Telegram non riconosce il codice del bot: controlla TELEGRAM_TOKEN" : "Telegram: " + String(j.description).slice(0, 120));
  return j.result;
}
async function leggiAvvisi() {
  const { config = {}, stato = {}, chat = null, storia = [] } = await leggiArchivio(FILE_AVVISI);
  return { config: { ...CONFIG0, ...config, regole: { ...CONFIG0.regole, ...config.regole } }, stato, chat: chiavi().chat ?? chat, storia }; /* il chat ID scritto nel file vale piu' di quello trovato col codice */
}
/* Collegamento: riceve gli avvisi solo la chat che scrive al bot il codice mostrato nella dashboard. */
let codice = null, prossimo = 0, collegando = null, ultimoControllo = null, erroreControllo = null;
async function collega() {
  codice ??= String(randomInt(100000, 1000000));
  for (const u of await telegram("getUpdates", { offset: prossimo, timeout: 0, allowed_updates: ["message"] })) {
    prossimo = u.update_id + 1;
    if (u.message?.chat.type !== "private" || u.message.text?.replace(/^\/start\s+/, "").trim() !== codice) continue; /* "/start codice" arriva dal collegamento con un clic */
    await salvaVoce(FILE_AVVISI, "chat", u.message.chat.id); codice = null;
    await telegram("sendMessage", { chat_id: u.message.chat.id, text: "✅ Collegato. Gli avvisi della tua dashboard arriveranno qui." }); return;
  }
}
let bot = null;
async function statoAvvisi() {
  const token = chiavi().telegram; let a = await leggiAvvisi(), errore = null;
  if (token) try {
    if (bot?.token !== token) bot = { token, nome: (await telegram("getMe")).username };
    if (!a.chat) { collegando ??= collega().finally(() => { collegando = null; }); await collegando; a = await leggiAvvisi(); }
  } catch (e) { errore = e.message; }
  return { token: !!token, bot: token ? bot?.nome ?? null : null, collegato: !!a.chat, codice: a.chat ? null : codice, config: a.config, storia: a.storia.slice(0, 8),
    miei: Object.entries(await leggiArchivio(FILE_DISEGNI)).filter(([s]) => !s.startsWith("esempio:")).flatMap(([simbolo, d]) => livelliDi(d).filter(l => l.mio).map(l => ({ simbolo, prezzo: l.prezzo, nome: l.nome }))), ultimoControllo, errore: errore || erroreControllo };
}
function configAvvisi(d) {
  const tra = (v, min, max, base) => Number.isFinite(+v) && v !== null && v !== "" ? Math.min(max, Math.max(min, +v)) : base, si = (v, base) => typeof v === "boolean" ? v : base;
  return a => ({ obiettivo: tra(d.obiettivo, 1, 1000, a.obiettivo), soglia: tra(d.soglia, 1, 50, a.soglia), tetto: Math.round(tra(d.tetto, 0, 20, a.tetto)), fuoriSeduta: si(d.fuoriSeduta, a.fuoriSeduta), claude: si(d.claude, a.claude),
    regole: Object.fromEntries(Object.keys(CONFIG0.regole).map(k => [k, si(d.regole?.[k], a.regole[k])])) });
}

/* Nuovi depositi alla SEC per i titoli in portafoglio. Il primo controllo registra soltanto la situazione. */
const sorvegliati = new Map();
async function nuoviBilanci(simboli, stato) {
  const messaggi = []; stato.bilanci ??= {};
  for (const s of simboli) {
    if (Date.now() - (sorvegliati.get(s) || 0) < 10 * MIN) continue;
    try {
      const cik = await cikDi(s); sorvegliati.set(s, Date.now()); if (!cik) continue;
      const doc = documentiSec(cik, [(await sec(`https://data.sec.gov/submissions/CIK${cik}.json`)).filings.recent]).filter(d => d.risultati || /^(10-[KQ]|20-F|40-F|6-K)/.test(d.modulo));
      const visti = stato.bilanci[s], nuovi = visti ? doc.filter(d => !visti.includes(d.id)) : [];
      stato.bilanci[s] = doc.slice(0, 40).map(d => d.id);
      for (const d of nuovi.filter(d => d.data > Date.now() - 5 * GIORNO).slice(0, 3)) messaggi.push({ simbolo: s, tipo: "bilancio", testo: `📄 ${s}: ${d.nome.toLowerCase()} appena pubblicata alla SEC (modulo ${d.modulo}).\n${d.url}`.replace("comunicato sui risultati appena pubblicata", "comunicato sui risultati appena pubblicato") });
      if (nuovi.length) { /* i bilanci in memoria sono superati */
        cache.delete("bil|" + s); const file = path.join(DATI, "bilanci", s + ".json"), copia = await readFile(file, "utf8").then(JSON.parse, () => null);
        if (copia) await writeFile(file, JSON.stringify({ ...copia, scaricato: 0 }));
      }
    } catch (e) { console.error("Bilanci da sorvegliare:", s, e.message); }
  }
  return messaggi;
}

/* I messaggi non partiti (Telegram o internet fermi) si ritentano per un giorno. */
async function spedisci(chat, stato) {
  while (stato.daInviare?.length) {
    const m = stato.daInviare[0];
    if (Date.now() - m.ora < GIORNO) await telegram("sendMessage", { chat_id: chat, text: m.testo.slice(0, 4000), link_preview_options: { is_disabled: true } });
    stato.daInviare.shift();
  }
}
/* Il commento arriva dopo l'avviso, senza rallentarlo. Uno alla volta e con un tetto al giorno. */
let commenti = Promise.resolve();
function commenta(m, config) {
  commenti = commenti.then(async () => {
    const d = await dossier(m.simbolo, config.obiettivo), r = await chiediAClaude("AVVISO: " + m.testo + "\n\n" + d.testo, ISTRUZIONI_AVVISO), { chat } = await leggiAvvisi();
    const testo = `💬 ${m.simbolo}\n` + r.testo.replace(/\*\*|^#+ /gm, "");
    if (chat) { await telegram("sendMessage", { chat_id: chat, text: testo.slice(0, 4000), link_preview_options: { is_disabled: true } }); await annota({ ...m, tipo: "claude", testo }); }
  }).catch(e => console.error("Commento:", e.message));
}
const annota = async m => { const { storia } = await leggiAvvisi(); await salvaVoce(FILE_AVVISI, "storia", [{ ora: Date.now(), ...m }, ...storia].slice(0, 100)); };

let controllo = false;
async function controlla() {
  if (controllo || !chiavi().telegram || !chiavi().alpaca || !chiavi().etoro) return;
  controllo = true;
  try {
    const { config, stato, chat } = await leggiAvvisi(); if (!chat) return;
    const { posizioni: tutte } = await posizioni(), mie = [...new Set(tutte.filter(p => p.azione && !p.copia).map(p => p.simbolo))], messaggi = [];
    if (config.regole.bilancio) messaggi.push(...await nuoviBilanci(mie, stato));
    if (inSeduta(Date.now(), config.fuoriSeduta)) {
      const disegni = await leggiArchivio(FILE_DISEGNI), livelli = {}, prezzi = {}, chiusure = {};
      for (const [s, d] of Object.entries(disegni)) if (!s.startsWith("esempio:")) { const l = livelliDi(d).filter(l => l.mio || config.regole.livelli); if (l.length) livelli[s] = l; }
      await Promise.all([...new Set([...mie, ...Object.keys(livelli)])].slice(0, 60).map(s => conLimite(async () => {
        const p = await prezzo(s).catch(() => null); if (!p?.prezzo || (p.ora && Date.now() - p.ora > 10 * MIN)) return; /* titolo sospeso o dato vecchio */
        prezzi[s] = p.prezzo;
      })));
      await Promise.all(mie.map(async s => { chiusure[s] = (await giornaliere(s).catch(() => null))?.tutte.at(-1)?.close; }));
      messaggi.push(...valuta({ config, stato, posizioni: tutte, prezzi, livelli, chiusure, giorno: giornata(Date.now()) }));
    }
    const ora = Date.now(); stato.daInviare = [...(stato.daInviare || []), ...messaggi.map(m => ({ ora, testo: m.testo }))];
    /* Prima si salva, poi si invia: se il server si ferma a meta' l'avviso non va perso. */
    await salvaVoce(FILE_AVVISI, "stato", stato);
    for (const m of messaggi) await annota(m);
    const oggi = oraNY(ora).giorno; if (stato.commenti?.giorno !== oggi) stato.commenti = { giorno: oggi, fatti: 0 };
    /* Un solo commento per titolo anche se scattano piu' avvisi insieme. */
    if (config.claude) for (const s of new Set(messaggi.map(m => m.simbolo))) if (stato.commenti.fatti < config.tetto) { stato.commenti.fatti++; commenta({ simbolo: s, testo: messaggi.filter(m => m.simbolo === s).map(m => m.testo).join("\n") }, config); }
    try { await spedisci(chat, stato); } finally { await salvaVoce(FILE_AVVISI, "stato", stato); }
    ultimoControllo = Date.now(); erroreControllo = null;
  } catch (e) { erroreControllo = e.message; console.error("Avvisi:", e.message); } finally { controllo = false; }
}
/* Gli avvisi partono dal sito (supabase/functions/dash-avvisi): accesi anche qui arriverebbero doppi. */
if (process.env.GB_AVVISI === "1") { setInterval(controlla, MIN).unref(); setTimeout(controlla, 5000).unref(); } else erroreControllo = "Gli avvisi ora partono da gbhome.it: quelli messi qui sul PC non scattano.";

/* ---------- Disegni e template ---------- */
const FILE_DISEGNI = path.join(DATI, "disegni.json"), FILE_MODELLI = path.join(DATI, "modelli.json"), FILE_LISTA = path.join(DATI, "lista.json"), FILE_PREFERENZE = path.join(DATI, "preferenze.json"), SIMBOLO = /^[A-Z][A-Z0-9.-]{0,9}$/;
const PREFERENZE = ["simbolo", "tf", "ore", "tipo", "indicatori", "visibile", "obiettivo", "vp", "ema", "finestra", "conBilanci", "vista", "tendine", "con23"];
let coda = Promise.resolve();
async function leggiArchivio(file) {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return {}; throw new Errore(500, `Il file ${path.basename(file)} non e' leggibile: non lo sovrascrivo`); }
}
const chiaveDisegni = s => (chiavi().alpaca ? "" : "esempio:") + s;
function salvaVoce(file, chiave, valore) {
  const lavoro = coda.then(async () => {
    const t = await leggiArchivio(file); t[chiave] = valore;
    await mkdir(DATI, { recursive: true });
    await writeFile(file + ".tmp", JSON.stringify(t, null, 1));
    await rename(file + ".tmp", file);
  });
  coda = lavoro.catch(() => {});
  return lavoro;
}
async function corpo(req) {
  let t = "";
  for await (const c of req) { t += c; if (t.length > 3e6) throw new Errore(413, "Troppi dati"); }
  try { return JSON.parse(t); } catch { throw new Errore(400, "Dati non validi"); }
}

async function api(req, u) {
  const q = u.searchParams, nome = u.pathname.slice(5);
  if (nome === "stato") { const k = chiavi(); return { etoro: !!k.etoro, alpaca: !!k.alpaca }; }
  if (nome === "posizioni") return posizioni();
  if (nome === "chiuse") return chiuse();
  if (nome === "avvisi") {
    if (req.method === "PUT") {
      const d = await corpo(req);
      if (d.azione === "prova") { const { chat } = await leggiAvvisi(); if (!chat) throw new Errore(400, "Telegram non è ancora collegato"); await telegram("sendMessage", { chat_id: chat, text: "🔔 Messaggio di prova dalla tua dashboard." }); }
      else if (d.azione === "scollega") { if (chiavi().chat) throw new Errore(400, "Per scollegare togli TELEGRAM_CHAT_ID da chiavi.local.env"); await salvaVoce(FILE_AVVISI, "chat", null); codice = null; }
      else await salvaVoce(FILE_AVVISI, "config", configAvvisi(d)((await leggiAvvisi()).config));
    }
    return statoAvvisi();
  }
  if (nome === "metodo" && req.method === "PUT") {
    const d = await corpo(req); if (typeof d?.testo !== "string" || d.testo.length > 6000) throw new Errore(400, "Testo troppo lungo");
    await salvaVoce(FILE_METODO, "testo", d.testo.trim() || METODO0); return { ok: true };
  }
  if (nome === "preferenze") { /* impostazioni della pagina, comuni a tutti i dispositivi */
    if (req.method !== "PUT") return leggiArchivio(FILE_PREFERENZE);
    const d = await corpo(req), voci = d && typeof d === "object" && !Array.isArray(d) ? Object.entries(d) : [];
    if (!voci.length || voci.some(([k]) => !PREFERENZE.includes(k)) || JSON.stringify(d).length > 20000) throw new Errore(400, "Dati non validi");
    for (const [k, v] of voci) await salvaVoce(FILE_PREFERENZE, k, v); return { ok: true };
  }
  if (nome === "modelli") { /* template: uno per strumento, validi per ogni titolo */
    if (req.method !== "PUT") return leggiArchivio(FILE_MODELLI);
    const d = await corpo(req), strumento = q.get("strumento") || "";
    if (!/^[a-zA-Z]{1,40}$/.test(strumento) || !Array.isArray(d?.lista)) throw new Errore(400, "Dati non validi");
    await salvaVoce(FILE_MODELLI, strumento, d); return { ok: true };
  }
  if (nome === "lista") { /* titoli seguiti, con colore e spunta per la griglia */
    if (req.method !== "PUT") return (await leggiArchivio(FILE_LISTA)).titoli ?? null;
    const d = await corpo(req); if (!Array.isArray(d) || d.length > 300 || d.some(t => !SIMBOLO.test(t?.simbolo))) throw new Errore(400, "Dati non validi");
    await salvaVoce(FILE_LISTA, "titoli", d.map(t => ({ simbolo: t.simbolo, colore: String(t.colore).slice(0, 10), attivo: t.attivo !== false, borsa: /^[A-Z]{2,10}$/.test(t.borsa) ? t.borsa : "" }))); return { ok: true };
  }
  if (nome === "prezzi" || nome === "borse") { const s = [...new Set((q.get("simboli") || "").toUpperCase().split(",").filter(x => SIMBOLO.test(x)))].slice(0, nome === "borse" ? 300 : 60); return !s.length ? {} : nome === "borse" ? borse(s) : prezzi(s); }
  const simbolo = (q.get("simbolo") || "").toUpperCase();
  if (!SIMBOLO.test(simbolo)) throw new Errore(400, "Simbolo non valido");
  const estesa = q.get("ore") === "estesa";
  if (nome === "candele") {
    if (!TF.includes(q.get("tf"))) throw new Errore(400, "Timeframe non valido");
    return candele(simbolo, q.get("tf"), estesa);
  }
  if (nome === "mini") { if (!TF.includes(q.get("tf"))) throw new Errore(400, "Timeframe non valido"); return mini(simbolo, q.get("tf"), estesa); }
  if (nome === "prezzo") return prezzo(simbolo);
  if (nome === "bilanci") return bilanci(simbolo);
  if (nome === "notizie") return notizie(simbolo);
  if (nome === "analisi") {
    if (req.method === "PUT") avviaAnalisi(simbolo, Math.min(1000, Math.max(1, Number(q.get("obiettivo")) || 30)));
    return analisi(simbolo);
  }
  if (nome === "allegati") { const id = q.get("id") || ""; if (!/^\d{10}-\d{2}-\d{6}$/.test(id)) throw new Errore(400, "Documento non valido"); return allegati(simbolo, id); }
  if (nome === "profilo") {
    const da = Number(q.get("da")), a = q.get("a") ? Number(q.get("a")) : Date.now();
    const righe = Math.round(Number(q.get("righe")) || 200), area = Number(q.get("area")) || 70;
    if (!(da > 0 && a > da) || righe < 10 || righe > 500 || area < 10 || area > 95) throw new Errore(400, "Intervallo non valido");
    return profilo(simbolo, da, a, righe, area, estesa, TF.includes(q.get("tf")) ? q.get("tf") : "D", q.get("asta") === "1");
  }
  if (nome === "disegni") {
    /* esempio=1/0 arriva dalla pagina: i disegni fatti sui dati finti non si mescolano con quelli veri */
    const chiave = q.has("esempio") ? (q.get("esempio") === "1" ? "esempio:" : "") + simbolo : chiaveDisegni(simbolo);
    if (req.method === "PUT") {
      const d = await corpo(req);
      if (!Array.isArray(d)) throw new Errore(400, "Dati non validi");
      await salvaVoce(FILE_DISEGNI, chiave, d); return { ok: true };
    }
    return (await leggiArchivio(FILE_DISEGNI))[chiave] || [];
  }
  throw new Errore(404, "Non trovato");
}

const server = http.createServer(async (req, res) => {
  const rispondi = (stato, tipo, testo) => { res.writeHead(stato, { "Content-Type": tipo, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); res.end(testo); };
  try {
    const ip = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
    if (ip !== "127.0.0.1" && !(RETE && CLIENTI.includes(ip))) { console.warn("Accesso rifiutato da " + ip); throw new Errore(403, "Non consentito"); }
    /* Solo richieste nate da questa pagina: gli altri siti aperti nel browser non possono leggere il portafoglio. */
    const host = req.headers.host || "", origine = req.headers.origin;
    if (!OSPITI.includes(host.toLowerCase()) || (origine && origine !== "http://" + host)) throw new Errore(403, "Non consentito");
    if (!["GET", "PUT"].includes(req.method)) throw new Errore(405, "Metodo non consentito");
    const u = new URL(req.url, "http://" + host);
    if (u.pathname.startsWith("/api/")) return rispondi(200, "application/json; charset=utf-8", JSON.stringify(await api(req, u)));
    const p = u.pathname === "/" ? "/dashboard.html" : u.pathname;
    /* Elenco chiuso: il file delle chiavi non e' raggiungibile. */
    if (p !== "/dashboard.html" && !/^\/(nuova|nuova\/vendor|image)\/[\w.-]+$/.test(p)) throw new Errore(404, "Non trovato");
    const file = await readFile(path.join(RADICE, p)).catch(() => { throw new Errore(404, "Non trovato"); });
    rispondi(200, (TIPI[path.extname(p)] || "text/plain") + (/\.(html|m?js)$/.test(p) ? "; charset=utf-8" : ""), file);
  } catch (e) {
    if (!(e instanceof Errore)) console.error(e);
    rispondi(e.stato || 500, "application/json; charset=utf-8", JSON.stringify({ errore: e instanceof Errore ? e.message : "Errore interno" }));
  }
});
server.on("error", e => { console.error(e.code === "EADDRINUSE" ? `La porta ${PORTA} e' gia' occupata: forse la dashboard e' gia' aperta.` : e.message); process.exit(1); });
server.listen(PORTA, RETE ? "0.0.0.0" : "127.0.0.1", () => {
  console.log(`Dashboard pronta: http://localhost:${PORTA}  (chiudi questa finestra per fermarla)`);
  if (RETE) console.log(`Da remoto: ${INDIRIZZI.map(x => `http://${x}:${PORTA}`).join("  ")}  (solo da ${CLIENTI.join(", ")})`);
});
