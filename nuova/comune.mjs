/* Funzioni usate sia dalla pagina sia dal server locale. */
const GIORNO = 86400000, MIN = 60000;
export const APERTURA = 9 * 60 + 30, CHIUSURA = 16 * 60;

const fmtNY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23",
  year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
const cacheScarto = new Map();
/* Scarto di New York dall'UTC. Uno per giorno: il cambio d'ora cade di domenica, a mercato chiuso. */
function scarto(ts) {
  const g = Math.floor(ts / GIORNO);
  if (!cacheScarto.has(g)) {
    const t = g * GIORNO + 12 * 60 * MIN;
    const p = Object.fromEntries(fmtNY.formatToParts(t).map(x => [x.type, +x.value]));
    cacheScarto.set(g, Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - t);
  }
  return cacheScarto.get(g);
}
/* giorno = numero progressivo del giorno a New York; minuti = minuti dalla mezzanotte */
export function oraNY(ts) {
  const l = ts + scarto(ts), giorno = Math.floor(l / GIORNO);
  return { giorno, minuti: Math.floor((l - giorno * GIORNO) / MIN), settimana: (giorno + 4) % 7 };
}
export function daNY(giorno, minuti = 0) {
  const l = giorno * GIORNO + minuti * MIN;
  return l - scarto(l + 12 * 60 * MIN);
}
/* Dal 6/12/2026 le borse USA scambiano 23 ore su 24: la giornata va dalle 21:00 della sera prima alle 20:00 (ora di New York). */
export const SERA = 21 * 60;
export function giornata(ts) { const o = oraNY(ts); return o.giorno + (o.minuti >= SERA ? 1 : 0); }
export function fase(ts) {
  const m = oraNY(ts).minuti, g = (giornata(ts) + 4) % 7;
  if (g === 0 || g === 6) return "mercato fermo";
  return m >= SERA || m < 240 ? "notte" : m < APERTURA ? "pre-apertura" : m < CHIUSURA ? "seduta" : m < 1200 ? "dopo chiusura" : "pausa";
}
export function inSeduta(ts, estesa = false) {
  if (estesa) return !["pausa", "mercato fermo"].includes(fase(ts));
  const o = oraNY(ts);
  return o.settimana > 0 && o.settimana < 6 && o.minuti >= APERTURA && o.minuti < CHIUSURA;
}
/* Inizio della candela che contiene ts. H4 come su TradingView: 9:30-13:30 e 13:30-16:00 (ora di New York).
   Con orario esteso le H4 seguono l'orologio (0, 4, 8, 12, 16, 20) e D/W/M la giornata di 23 ore. */
export const TF = ["M5", "M15", "M30", "H4", "D", "W", "M"], INTRAGIORNO = ["M5", "M15", "M30", "H4"], MINUTI = { M5: 5, M15: 15, M30: 30 };
const primoDelMese = giorno => { const d = new Date(giorno * GIORNO); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / GIORNO; };
export function inizioCandela(ts, tf, estesa = false) {
  const o = oraNY(ts);
  if (MINUTI[tf]) return daNY(o.giorno, Math.floor(o.minuti / MINUTI[tf]) * MINUTI[tf]);
  if (tf === "M") return daNY(primoDelMese(estesa ? giornata(ts) : o.giorno));
  if (estesa) {
    if (tf === "H4") return daNY(o.giorno, Math.floor(o.minuti / 240) * 240);
    const g = giornata(ts);
    return daNY(tf === "W" ? g - (g + 3) % 7 : g);
  }
  if (tf === "H4") return daNY(o.giorno, o.minuti < APERTURA + 240 ? APERTURA : APERTURA + 240);
  if (tf === "W") return daNY(o.giorno - (o.settimana + 6) % 7);
  return daNY(o.giorno);
}
export function aggrega(barre, tf, uscita = [], estesa = false) {
  for (const b of barre) {
    const t = inizioCandela(b.timestamp, tf, estesa), u = uscita[uscita.length - 1];
    if (u && u.timestamp === t) {
      u.high = Math.max(u.high, b.high); u.low = Math.min(u.low, b.low);
      u.close = b.close; u.volume += b.volume;
    } else uscita.push({ timestamp: t, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
  }
  return uscita;
}
/* Area di valore: parte dal POC e si allarga verso il lato con piu' volume finche' raggiunge la percentuale. */
function areaDiValore(vol, totale, area) {
  let iPoc = 0;
  for (let i = 1; i < vol.length; i++) if (vol[i] > vol[iPoc]) iPoc = i;
  let giu = iPoc, su = iPoc, somma = vol[iPoc];
  while (somma < totale * area / 100 && (giu > 0 || su < vol.length - 1)) {
    const sopra = su < vol.length - 1 ? vol[su + 1] : -1, sotto = giu > 0 ? vol[giu - 1] : -1;
    if (sopra >= sotto) somma += vol[++su]; else somma += vol[--giu];
  }
  return { iPoc, giu, su };
}
/* Volume profile: il volume di ogni barra e' diviso tra i livelli toccati, in proporzione alla sovrapposizione. */
export function calcolaProfilo(barre, righe = 200, area = 70, candela = null) {
  /* candela: funzione che da' l'inizio della candela. Se c'e', calcola anche lo sviluppo di POC, VAH e VAL. */
  const valide = barre.filter(b => b.volume > 0).sort((a, b) => a.timestamp - b.timestamp);
  if (!valide.length) return null;
  let min = Infinity, max = -Infinity;
  for (const b of valide) { if (b.low < min) min = b.low; if (b.high > max) max = b.high; }
  if (max === min) { max += 0.005; min -= 0.005; }
  const passo = (max - min) / righe;
  const livelli = Array.from({ length: righe }, (_, i) => ({ basso: min + i * passo, alto: min + (i + 1) * passo, su: 0, giu: 0 }));
  const vol = new Array(righe).fill(0), sviluppo = [];
  let totale = 0, corrente = null;
  const segna = () => { const v = areaDiValore(vol, totale, area); sviluppo.push([corrente, (livelli[v.iPoc].basso + livelli[v.iPoc].alto) / 2, livelli[v.su].alto, livelli[v.giu].basso]); };
  const metti = (i, lato, q) => { livelli[i][lato] += q; vol[i] += q; totale += q; };
  const riga = p => Math.min(righe - 1, Math.max(0, Math.floor((p - min) / passo)));
  for (const b of valide) {
    if (candela) { const c = candela(b.timestamp); if (c !== corrente) { if (corrente !== null) segna(); corrente = c; } }
    const lato = b.close >= b.open ? "su" : "giu", ampiezza = b.high - b.low;
    if (ampiezza <= 0) { metti(riga(b.close), lato, b.volume); continue; }
    for (let i = riga(b.low), f = riga(b.high); i <= f; i++) {
      const parte = Math.min(b.high, livelli[i].alto) - Math.max(b.low, livelli[i].basso);
      if (parte > 0) metti(i, lato, b.volume * parte / ampiezza);
    }
  }
  if (candela) segna();
  const { iPoc, giu, su } = areaDiValore(vol, totale, area);
  return { livelli, totale, massimo: vol[iPoc], poc: (livelli[iPoc].basso + livelli[iPoc].alto) / 2,
    vah: livelli[su].alto, val: livelli[giu].basso, daArea: giu, aArea: su, sviluppo };
}
