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
