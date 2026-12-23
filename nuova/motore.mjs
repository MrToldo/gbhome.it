/* Motore della dashboard nel browser: gli stessi calcoli del server locale. Chiavi e servizi stanno dietro la funzione dash-dati, i dati personali nel database. */
import { aggrega, calcolaProfilo, daNY, giornata, inizioCandela, inSeduta, oraNY, CHIUSURA, SERA, TF } from "./comune.mjs";
import { riduci, trimestri, storiaPE, prospetti, VERSIONE } from "./bilanci.mjs";
import { CONFIG0, livelliDi } from "./avvisi.mjs";

const GIORNO = 86400000, MIN = 60000, INIZIO = Date.UTC(2016, 0, 4);
class Errore extends Error { constructor(stato, msg) { super(msg); this.stato = stato; } }

/* ---------- Accesso ---------- */
const sb = window.__sb, TRAMITE = sb.supabaseUrl + "/functions/v1/dash-dati";
const alLogin = () => { location.replace("login.html"); return new Promise(() => {}); };
async function tramite(query, opzioni = {}) {
  const { data: { session } } = await sb.auth.getSession(); if (!session) return alLogin();
  const r = await fetch(TRAMITE + "?" + query, { ...opzioni, headers: { Authorization: "Bearer " + session.access_token } });
  if (r.status === 401) throw new Errore(401, "Accesso scaduto: ricarica la pagina e rientra");
  return r;
}
async function tabella(richiesta) { const { data, error } = await richiesta; if (error) throw new Errore(502, "Database: " + error.message); return data; }

/* ---------- Copia nel browser: storico e bilanci non si riscaricano a ogni apertura ---------- */
const magazzino = new Promise(r => { try { const q = indexedDB.open("gb-dashboard", 1); q.onupgradeneeded = () => q.result.createObjectStore("dati"); q.onsuccess = () => r(q.result); q.onerror = q.onblocked = () => r(null); } catch { r(null); } });
const deposito = async (modo, fai) => { const b = await magazzino; if (!b) return; return new Promise(r => { try { const q = fai(b.transaction("dati", modo).objectStore("dati")); q.onsuccess = () => r(q.result); q.onerror = () => r(); } catch { r(); } }); };
const conserva = (chiave, valore, durata) => deposito("readwrite", s => s.put({ valore, scade: Date.now() + durata }, chiave));
const ripesca = async chiave => { const x = await deposito("readonly", s => s.get(chiave)); return x && x.scade > Date.now() ? x.valore : undefined; };
setTimeout(async () => { const b = await magazzino; if (b) b.transaction("dati", "readwrite").objectStore("dati").openCursor().onsuccess = e => { const c = e.target.result; if (!c) return; if (c.value.scade < Date.now()) c.delete(); c.continue(); }; }, 20000);

/* Alpaca gratuito: 200 richieste al minuto. Mi fermo a 180 e aspetto, invece di andare in errore. */
const partite = [];
async function turnoAlpaca() {
  for (;;) {
    while (partite.length && partite[0] < Date.now() - MIN) partite.shift();
    if (partite.length < 180) { partite.push(Date.now()); return; }
    await new Promise(r => setTimeout(r, 250));
  }
}
/* Il primo argomento da' il nome al servizio nei messaggi; le intestazioni con le chiavi le mette il tramite. */
async function leggi(servizio, url, _, prove = 3, formato = "json") {
  if (servizio === "Alpaca") await turnoAlpaca();
  let r;
  try { r = await tramite("u=" + encodeURIComponent(url), { signal: AbortSignal.timeout(40000) }); }
  catch (e) { if (e instanceof Errore) throw e; throw new Errore(502, `${servizio} non risponde`); }
  if (r.ok) return r[formato]();
  if (r.status === 429 && servizio === "Alpaca" && prove > 1) { await new Promise(x => setTimeout(x, 8000)); return leggi(servizio, url, _, prove - 1); }
  const motivo = r.status === 403 ? "chiave rifiutata o permesso mancante" : r.status === 429 ? "troppe richieste, riprova tra poco" : `errore ${r.status}`;
  throw new Errore(r.status === 404 ? 404 : 502, `${servizio}: ${motivo}`);
}

/* ---------- Alpaca ---------- */
async function barreAlpaca(simbolo, timeframe, da, a, feed = "sip", adjustment = "split") {
  const uscita = [];
  if (feed === "sip") a = Math.min(a, Date.now() - 16 * MIN); /* limite del piano gratuito */
  if (a <= da) return uscita;
  let pagina = "";
  do {
    const q = new URLSearchParams({ timeframe, start: new Date(da).toISOString(), end: new Date(a).toISOString(), limit: "10000", adjustment, feed });
    if (pagina) q.set("page_token", pagina);
    const j = await leggi("Alpaca", `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(simbolo)}/bars?${q}`);
    for (const b of j.bars || []) uscita.push({ timestamp: Date.parse(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v });
    pagina = j.next_page_token;
  } while (pagina);
  return uscita;
}
const cache = new Map();
const DURATURE = /^(gg|gr|as|spy|cik)\|/; /* queste restano anche dopo aver chiuso la pagina */
async function conCache(chiave, durata, crea) {
  const c = cache.get(chiave); if (c && c.scade > Date.now()) return c.valore;
  const valore = !DURATURE.test(chiave) ? crea() : ripesca(chiave).then(async v => { if (v !== undefined) return v; v = await crea(); conserva(chiave, v, durata); return v; });
  cache.set(chiave, { valore, scade: Date.now() + durata });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  try { return await valore; } catch (e) { cache.delete(chiave); throw e; }
}
/* Storico a blocchi di 4 settimane. Nel nome c'e' la prima chiusura corretta del titolo: dopo uno split cambia, e la copia vecchia non viene piu' usata. */
const BLOCCO = 28 * GIORNO;
async function blocco(simbolo, dettaglio, i, impronta) {
  const inizio = Math.max(i * BLOCCO, INIZIO), fine = (i + 1) * BLOCCO - 1, completo = fine < Date.now() - 3 * GIORNO, nome = `bl|${simbolo}|${dettaglio}|${i}|${impronta}`;
  if (completo) { const c = await ripesca(nome); if (c) return c.map(([timestamp, open, high, low, close, volume]) => ({ timestamp, open, high, low, close, volume })); }
  const barre = await conLimite(() => barreAlpaca(simbolo, dettaglio, inizio, fine));
  if (completo) conserva(nome, barre.map(b => [b.timestamp, b.open, b.high, b.low, b.close, b.volume]), 90 * GIORNO);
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
const mini = (simbolo, tf, estesa) => conCache(`mini|${simbolo}|${tf}|${estesa}`, MIN, async () => { const r = await candele(simbolo, tf, estesa, true); return { ...r, candele: r.candele.slice(-160) }; });
/* Asta di chiusura: milioni di azioni a un solo prezzo. Con righe sottili basterebbe da sola a decidere il POC,
   quindi il volume profile la esclude se non richiesto. Avviene un attimo dopo le 16:00: manca dalle barre della seduta
   (va aggiunta se la si vuole) ed e' in quelle a orario esteso (vedi senzaCodaAsta).
   I prezzi arrivano senza correzione per gli split: uso il rapporto con la chiusura ufficiale corretta. */
async function aste(simbolo, da, a) {
  const ora = Date.now() - 16 * MIN;
  const tutte = await conCache("as|" + simbolo + "|" + oraNY(ora).giorno + (oraNY(ora).minuti > CHIUSURA), 12 * 3600000, async () => {
    const uscita = []; let pagina = "";
    do {
      const q = new URLSearchParams({ start: new Date(INIZIO).toISOString(), end: new Date(ora).toISOString(), limit: "10000" });
      if (pagina) q.set("page_token", pagina);
      const j = await leggi("Alpaca", `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(simbolo)}/auctions?${q}`);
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
  const fine = Math.min(a, Date.now()), giorni = (fine - da) / GIORNO;
  const dettaglio = giorni <= 31 ? "1Min" : giorni <= 190 ? "5Min" : "30Min";
  /* Intervalli oltre i 2 anni: la parte piu' vecchia di 3 anni usa le giornaliere (che comprendono gia' l'asta). */
  const taglio = giorni > 740 ? Math.min(fine, Math.max(da, daNY(oraNY(Date.now()).giorno - 3 * 365))) : da;
  let asta = conAsta;
  const [grezze, vecchie, chiusure] = await Promise.all([
    storicoABlocchi(simbolo, dettaglio, taglio, fine),
    taglio > da ? giornaliere(simbolo).then(g => g.passate.filter(b => b.timestamp >= da && b.timestamp < taglio)) : [],
    conAsta && !estesa ? aste(simbolo, taglio, fine).catch(() => { asta = null; return []; }) : []]);
  let barre = grezze.filter(b => b.timestamp >= da && b.timestamp < fine && inSeduta(b.timestamp, estesa));
  if (estesa && !conAsta) barre = senzaCodaAsta(barre, (await giornaliere(simbolo)).tutte);
  const p = calcolaProfilo([...barre, ...vecchie, ...chiusure], righe, area, t => inizioCandela(t, tf, estesa));
  if (!p) throw new Errore(404, "Nessun volume in questo intervallo");
  return { ...p, dettaglio: taglio > da ? "misto" : dettaglio, asta };
}

/* ---------- eToro (sola lettura) ---------- */
const etoro = percorso => leggi("eToro", "https://public-api.etoro.com" + percorso);
const pulito = s => String(s || "").toUpperCase().replace(/\.US$/, "");
/* I numeri dei titoli non cambiano: tenerli da parte evita decine di richieste a ogni apertura. */
const numeri = (() => { try { return JSON.parse(localStorage.getItem("gb_etoro_id") || "{}"); } catch { return {}; } })();
async function idEtoro(simbolo) {
  if (numeri[simbolo]) return numeri[simbolo];
  return conCache("id|" + simbolo, GIORNO, async () => {
    const j = await etoro("/api/v2/market-data/instruments?symbols=" + encodeURIComponent(simbolo)), t = (j.results || []).find(x => pulito(x.symbol) === simbolo && ["Stocks", "ETF"].includes(x.type));
    if (!t) throw new Errore(404, `${simbolo} non trovato su eToro`);
    numeri[simbolo] = t.instrumentId; try { localStorage.setItem("gb_etoro_id", JSON.stringify(numeri)); } catch {}
    return t.instrumentId;
  });
}
/* Prezzi in tempo reale: il filo col tramite dura un paio di minuti, poi si riapre. Con la pagina nascosta nessuno li chiede e si ferma. */
const flusso = { attivo: null, ids: new Set(), ultimi: new Map(), usati: new Map(), riprova: 0, attesa: 0 };
function segui(ids) {
  for (const i of ids) flusso.usati.set(i, Date.now());
  if (flusso.attivo && ids.some(i => !flusso.ids.has(i))) { flusso.attivo.abort(); flusso.attivo = null; }
  if (!flusso.attivo && Date.now() >= flusso.riprova) apriFlusso();
}
async function apriFlusso() {
  const mio = flusso.attivo = new AbortController();
  await new Promise(r => setTimeout(r, 150)); if (flusso.attivo !== mio) return; /* raccoglie le richieste partite insieme */
  flusso.ids = new Set([...flusso.usati].filter(([, t]) => Date.now() - t < 2 * MIN).map(([i]) => i));
  const guardia = setInterval(() => { if (Date.now() - Math.max(0, ...flusso.usati.values()) > 30000) mio.abort(); }, 5000);
  let ricevuti = false;
  try {
    const r = await tramite("flusso=" + [...flusso.ids].join(","), { signal: mio.signal }); if (!r.ok) throw new Errore(502, "eToro: streaming non disponibile");
    const lettore = r.body.pipeThrough(new TextDecoderStream()).getReader(); let resto = "";
    for (;;) {
      const { value, done } = await lettore.read(); if (done) break;
      const righe = (resto + value).split("\n"); resto = righe.pop();
      for (const x of righe) if (x) for (const [id, p] of Object.entries(JSON.parse(x))) { flusso.ultimi.set(+id, { ...flusso.ultimi.get(+id), ...p }); ricevuti = true; }
    }
  } catch {}
  clearInterval(guardia);
  if (flusso.attivo !== mio) return;
  flusso.attivo = null; flusso.attesa = ricevuti ? 0 : Math.min(60000, (flusso.attesa || 1000) * 2); flusso.riprova = Date.now() + flusso.attesa;
  if (!ricevuti || mio.signal.aborted) flusso.ultimi.clear(); /* mai spacciare per attuali prezzi fermi */
}
const vivo = i => { const u = flusso.ultimi.get(i); return u?.denaro && u?.lettera ? u : null; };
const attendi = async pronti => { for (let n = 0; n < 25 && flusso.attivo && !pronti(); n++) await new Promise(r => setTimeout(r, 100)); };
async function prezzo(simbolo) {
  let avviso;
  try {
    const id = await idEtoro(simbolo), nuovo = !flusso.ids.has(id) || !flusso.attivo; segui([id]); if (nuovo) await attendi(() => vivo(id));
    const u = vivo(id); if (u) return { fonte: "eToro", prezzo: (u.denaro + u.lettera) / 2, ...u, ritardato: false };
    /* Riserva: questo servizio si aggiorna circa ogni minuto e ha l'orario sfasato, quindi l'ora non viene usata. */
    const r = (await conCache("rest|" + id, 10000, () => etoro("/api/v2/market-data/rates?instrumentIds=" + id))).results?.[0];
    if (r?.bid && r?.ask) return { fonte: "eToro", prezzo: (r.bid + r.ask) / 2, denaro: r.bid, lettera: r.ask, ora: null, ritardato: true };
    avviso = "eToro: nessun prezzo";
  } catch (e) { avviso = e instanceof Errore ? e.message : "eToro: streaming non disponibile"; }
  const j = await conCache("iex|" + simbolo, 5000, () => leggi("Alpaca", `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(simbolo)}/trades/latest?feed=iex`));
  return j.trade ? { fonte: "IEX", prezzo: j.trade.p, ora: Date.parse(j.trade.t), ritardato: false, avviso } : { fonte: null, avviso };
}
/* Prezzi di tutta la lista: streaming eToro, poi una sola richiesta eToro per quelli mancanti, infine IEX. */
const assenti = new Map();
async function prezzi(simboli) {
  const uscita = {}, id = new Map();
  {
    await Promise.all(simboli.map(s => conLimite(async () => {
      if (assenti.get(s) > Date.now()) return;
      try { id.set(s, await idEtoro(s)); } catch (e) { assenti.set(s, Date.now() + (e.stato === 404 ? 6 * 3600000 : MIN)); }
    })));
    if (id.size) { const nuovi = !flusso.attivo || [...id.values()].some(i => !flusso.ids.has(i)); segui([...id.values()]); if (nuovi) await attendi(() => [...id.values()].every(vivo)); }
    for (const [s, i] of id) { const u = vivo(i); if (u) uscita[s] = { prezzo: (u.denaro + u.lettera) / 2, ora: u.ora, ritardato: false }; }
    const resto = [...id].filter(([s]) => !uscita[s]), ids = resto.map(x => x[1]).sort((a, b) => a - b).join(",");
    if (resto.length) try {
      const r = (await conCache("rest|" + ids, 10000, () => etoro("/api/v2/market-data/rates?instrumentIds=" + ids))).results || [];
      for (const [s, i] of resto) { const x = r.find(x => (x.instrumentId ?? x.instrumentID) === i); if (x?.bid && x?.ask) uscita[s] = { prezzo: (x.bid + x.ask) / 2, ora: null, ritardato: true }; }
    } catch {}
  }
  {
    const resto = simboli.filter(s => !uscita[s]).sort();
    if (resto.length) try {
      const j = await conCache("iexm|" + resto, 5000, () => leggi("Alpaca", `https://data.alpaca.markets/v2/stocks/trades/latest?feed=iex&symbols=${encodeURIComponent(resto.join(","))}`));
      for (const s of resto) if (j.trades?.[s]) uscita[s] = { prezzo: j.trades[s].p, ora: Date.parse(j.trades[s].t), ritardato: false };
    } catch {}
    await Promise.all(Object.keys(uscita).map(s => conLimite(async () => { uscita[s].chiusura = (await giornaliere(s).catch(() => null))?.tutte.at(-1)?.close ?? null; })));
  }
  return uscita;
}
function posizioni() {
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

/* ---------- Operazioni chiuse: archivio del database piu' le ultime, che il giro della sera non ha ancora visto ---------- */
const chiuse = () => conCache("chiuse", 2 * MIN, async () => {
  const tutte = new Map(), ms = t => Date.parse(t); let avviso = null;
  for (let da = 0; ; da += 1000) {
    const r = await tabella(sb.from("etoro_operazioni").select("*").order("chiave").range(da, da + 999));
    for (const t of r) tutte.set(t.posizione + "|" + ms(t.chiusa), { id: t.strumento, simbolo: t.simbolo, nome: t.nome, azione: t.azione, acquisto: t.acquisto, aperta: ms(t.aperta), chiusa: ms(t.chiusa), entrata: +t.entrata, uscita: +t.uscita, quantita: +t.quantita, investito: +t.investito, risultato: +t.risultato, copia: t.copia });
    if (r.length < 1000) break;
  }
  try {
    const j = await etoro(`/api/v1/trading/info/trade/history?minDate=${new Date(Date.now() - 5 * GIORNO).toISOString().slice(0, 10)}&page=1&pageSize=100`);
    const nuove = (Array.isArray(j) ? j : j.trades || []).filter(t => !tutte.has(t.positionId + "|" + ms(t.closeTimestamp)) && [t.openRate, t.closeRate, t.units, t.netProfit].every(Number.isFinite));
    if (nuove.length) {
      const nomi = new Map(((await etoro("/api/v2/market-data/instruments?pageSize=100&instrumentsIds=" + [...new Set(nuove.map(t => t.instrumentId))].slice(0, 50).join(","))).results || []).map(x => [x.instrumentId, x]));
      for (const t of nuove) { const x = nomi.get(t.instrumentId); tutte.set(t.positionId + "|" + ms(t.closeTimestamp), { id: t.instrumentId, simbolo: pulito(x?.symbol) || "#" + t.instrumentId, nome: x?.displayName || "", azione: ["Stocks", "ETF"].includes(x?.type), acquisto: t.isBuy !== false, aperta: ms(t.openTimestamp), chiusa: ms(t.closeTimestamp), entrata: t.openRate, uscita: t.closeRate, quantita: t.units, investito: t.investment, risultato: t.netProfit, copia: t.socialTradeId > 0 }); }
    }
  } catch (e) { avviso = "Ultime chiusure non aggiornate: " + e.message; }
  return { avviso, operazioni: [...tutte.values()].sort((x, y) => y.chiusa - x.chiusa) };
});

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
  const adesso = await prezzo("SPY").then(p => p.prezzo ?? null, () => null); if (!adesso) return;
  await Promise.all(gruppi.map(async g => {
    if (!g.azione) return;
    const v = await Promise.all(g.ingressi.map(async i => { const s = i.ora ? await spyAllora(i.ora).catch(() => null) : null; i.mercato = s ? (adesso / s - 1) * 100 : null; return i.mercato; }));
    const peso = i => i.quantita * i.prezzo, totale = g.ingressi.reduce((s, i) => s + peso(i), 0);
    g.mercato = v.includes(null) || !totale ? null : g.ingressi.reduce((s, i) => s + i.mercato * peso(i), 0) / totale;
  }));
}

/* ---------- Bilanci (SEC) ---------- */
const sec = url => leggi("SEC", url);
const SENZA = motivo => ({ disponibile: false, motivo });
const cikDi = simbolo => conCache("cik|" + simbolo, 30 * GIORNO, async () => {
  const elenco = await conCache("sec|elenco", GIORNO, () => sec("https://www.sec.gov/files/company_tickers.json")), s = Object.values(elenco).find(x => x.ticker === simbolo.replace(".", "-"));
  return s ? String(s.cik_str).padStart(10, "0") : null;
});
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
    const cerca = encodeURIComponent(societa ? `"${societa}"` : `"${simbolo}"`), s = encodeURIComponent(simbolo), titolo = encodeURIComponent(" stock when:30d"), azioni = encodeURIComponent(" azioni when:30d");
    const rss = async (fonte, url) => (await leggi(fonte, url, { "User-Agent": "personal-dashboard/1.0" }, 1, "text")).split(/<item[ >]/).slice(1).map(x => {
      const campo = n => testoPulito(x.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`))?.[1] || ""), testata = campo("source"), id = campo("guid").match(/MarketCurrent:(\d+)/)?.[1];
      let t = campo("title"); if (testata && t.endsWith(" - " + testata)) t = t.slice(0, -testata.length - 3);
      return { titolo: t, url: id ? "https://seekingalpha.com/news/" + id : campo("link"), ora: Date.parse(campo("pubDate")), fonte: testata || fonte, sommario: fonte === "Google" ? "" : campo("description").slice(0, 400) };
    });
    const fonti = { Benzinga: leggi("Alpaca", `https://data.alpaca.markets/v1beta1/news?symbols=${s}&limit=50&sort=desc`).then(j => j.news.map(n => ({ titolo: testoPulito(n.headline), url: n.url, ora: Date.parse(n.created_at), fonte: "Benzinga", sommario: testoPulito(n.summary || "").slice(0, 400) }))),
      Yahoo: rss("Yahoo Finance", `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${s}&region=US&lang=en-US`), Nasdaq: rss("Nasdaq", `https://www.nasdaq.com/feed/rssoutbound?symbol=${s}`), "Seeking Alpha": rss("Seeking Alpha", `https://seekingalpha.com/api/sa/combined/${s}.xml`),
      "Google News": rss("Google", `https://news.google.com/rss/search?q=${cerca}${titolo}&hl=en-US&gl=US&ceid=US:en`), "Google News Italia": rss("Google", `https://news.google.com/rss/search?q=${cerca}${azioni}&hl=it&gl=IT&ceid=IT:it`).then(l => l.map(n => ({ ...n, italiano: true }))) };
    const esiti = await Promise.allSettled(Object.values(fonti)), visti = new Set();
    return { nonRisponde: Object.keys(fonti).filter((_, i) => esiti[i].status === "rejected"),
      notizie: esiti.flatMap(e => e.value || []).filter(n => n.titolo && /^https?:\/\//.test(n.url) && n.ora <= Date.now() + GIORNO).sort((a, b) => b.ora - a.ora)
        .filter(n => { const c = n.titolo.toLowerCase().replace(/[^\p{L}\d]/gu, "").slice(0, 70); return visti.has(c) ? false : visti.add(c); }).slice(0, 150) };
  });
}
/* La copia scaduta serve se la SEC non risponde. */
async function bilanciSalvati(simbolo) {
  const nome = "bil|" + simbolo, copia = await ripesca(nome), valida = copia && (!copia.dati || copia.dati.versione === VERSIONE);
  if (valida && Date.now() - copia.scaricato < 6 * 3600000) return copia.dati;
  try { const dati = await bilanciSec(simbolo); conserva(nome, { scaricato: Date.now(), dati }, 90 * GIORNO); return dati; }
  catch (e) { if (valida) return copia.dati; throw e; }
}
function bilanci(simbolo) {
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

/* ---------- Dati personali: disegni, liste, template, impostazioni, avvisi ---------- */
const archivio = async (nome, voce) => { let q = sb.from("dash_archivio").select("voce,valore").eq("archivio", nome); if (voce) q = q.eq("voce", voce); return Object.fromEntries((await tabella(q)).map(r => [r.voce, r.valore])); };
/* Una scrittura alla volta, nell'ordine in cui le hai fatte. */
let coda = Promise.resolve();
function scrivi(nome, voci) {
  const lavoro = coda.then(() => tabella(sb.from("dash_archivio").upsert(Object.entries(voci).map(([voce, valore]) => ({ archivio: nome, voce, valore, aggiornato: new Date().toISOString() })), { onConflict: "archivio,voce" })));
  coda = lavoro.catch(() => {}); return lavoro.then(() => ({ ok: true }));
}
function configAvvisi(d) {
  const tra = (v, min, max, base) => Number.isFinite(+v) && v !== null && v !== "" ? Math.min(max, Math.max(min, +v)) : base, si = (v, base) => typeof v === "boolean" ? v : base;
  return a => ({ obiettivo: tra(d.obiettivo, 1, 1000, a.obiettivo), soglia: tra(d.soglia, 1, 50, a.soglia), tetto: Math.round(tra(d.tetto, 0, 20, a.tetto)), fuoriSeduta: si(d.fuoriSeduta, a.fuoriSeduta), claude: si(d.claude, a.claude),
    regole: Object.fromEntries(Object.keys(CONFIG0.regole).map(k => [k, si(d.regole?.[k], a.regole[k])])) });
}
async function avvisi(d) {
  const a = await archivio("avvisi"), config = { ...CONFIG0, ...a.config, regole: { ...CONFIG0.regole, ...a.config?.regole } };
  if (d?.azione === "prova") { const r = await tramite("azione=prova", { method: "POST" }); if (!r.ok) throw new Errore(502, (await r.json()).errore); }
  else if (d && !d.azione) { const nuova = configAvvisi(d)(config); if (JSON.stringify(nuova) !== JSON.stringify(config)) await scrivi("avvisi", { config: nuova }); Object.assign(config, nuova); }
  const disegni = await archivio("disegni"), fermo = a.attivo === true && a.esito && Date.now() - a.esito.ora > 10 * MIN;
  return { token: true, collegato: true, config, storia: (a.storia || []).slice(0, 8), ultimoControllo: a.esito?.ora ?? null, errore: a.attivo !== true ? "Avvisi in cloud non ancora accesi." : fermo ? "Il controllo in cloud è fermo dalle " + new Date(a.esito.ora).toLocaleTimeString("it-IT", { timeStyle: "short" }) : a.esito?.errore ?? null,
    miei: Object.entries(disegni).flatMap(([simbolo, l]) => livelliDi(l).filter(x => x.mio).map(x => ({ simbolo, prezzo: x.prezzo, nome: x.nome }))) };
}

/* ---------- Le stesse richieste che la pagina fa al server locale ---------- */
const SIMBOLO = /^[A-Z][A-Z0-9.-]{0,9}$/;
export async function motore(nome, p = {}, opzioni) {
  const manda = opzioni?.method === "PUT", d = manda && opzioni.body ? JSON.parse(opzioni.body) : null;
  if (nome === "posizioni") return posizioni();
  if (nome === "chiuse") return chiuse();
  if (nome === "avvisi") return avvisi(d);
  if (nome === "preferenze") return manda ? scrivi("preferenze", d) : archivio("preferenze");
  if (nome === "modelli") return manda ? scrivi("modelli", { [p.strumento]: d }) : archivio("modelli");
  if (nome === "lista") return manda ? scrivi("lista", { titoli: d }) : (await archivio("lista", "titoli")).titoli ?? null;
  if (nome === "prezzi" || nome === "borse") { const s = [...new Set((p.simboli || "").toUpperCase().split(",").filter(x => SIMBOLO.test(x)))].slice(0, nome === "borse" ? 300 : 60); return !s.length ? {} : nome === "borse" ? borse(s) : prezzi(s); }
  const simbolo = (p.simbolo || "").toUpperCase(), estesa = p.ore === "estesa"; if (!SIMBOLO.test(simbolo)) throw new Errore(400, "Simbolo non valido");
  /* Copie: la pagina aggiorna l'ultima candela col prezzo dal vivo e non deve toccare quelle tenute in memoria. */
  if (["candele", "mini"].includes(nome) && !TF.includes(p.tf)) throw new Errore(400, "Timeframe non valido");
  if (nome === "candele") return structuredClone(await candele(simbolo, p.tf, estesa));
  if (nome === "mini") return structuredClone(await mini(simbolo, p.tf, estesa));
  if (nome === "prezzo") return prezzo(simbolo);
  if (nome === "bilanci") return bilanci(simbolo);
  if (nome === "notizie") return notizie(simbolo);
  if (nome === "allegati") return allegati(simbolo, p.id);
  if (nome === "profilo") return profilo(simbolo, +p.da, p.a ? +p.a : Date.now(), Math.round(+p.righe || 200), +p.area || 70, estesa, TF.includes(p.tf) ? p.tf : "D", +p.asta === 1);
  if (nome === "disegni") return manda ? scrivi("disegni", { [simbolo]: d }) : (await archivio("disegni", simbolo))[simbolo] || [];
  throw new Errore(404, "Non trovato");
}
