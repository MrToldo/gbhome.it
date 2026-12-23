import { avviaGriglia } from "./griglia.mjs";
import { fase, inizioCandela, inSeduta, INTRAGIORNO } from "./comune.mjs";
const K = window.klinecharts, $ = id => document.getElementById(id);
const eur = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compatto = new Intl.NumberFormat("it-IT", { notation: "compact", maximumFractionDigits: 1 });
const PERIODI = { M5: { type: "minute", span: 5 }, M15: { type: "minute", span: 15 }, M30: { type: "minute", span: 30 }, M: { type: "month", span: 1 }, H4: { type: "hour", span: 4 }, D: { type: "day", span: 1 }, W: { type: "week", span: 1 } };
const NOMI = { segment: "Trendline", rayLine: "Semiretta", horizontalStraightLine: "Linea orizzontale", parallelStraightLine: "Canale", fibonacciLine: "Fibonacci", brush: "Pennello", semiOrizzontale: "Semilinea orizzontale", rettangolo: "Rettangolo", casella: "Casella di testo", avviso: "Avviso Telegram", vpIntervallo: "Volume profile · da… a…", vpVisibile: "Volume profile · area visibile", vpAncorato: "Volume profile · fino a oggi" };
const COLORI = ["#4c9aff", "#00d68f", "#ff5c72", "#ff9f43", "#ffd43b", "#a855f7", "#f4f6fb"];
const LINEE = { poc: true, svPoc: true, va: false, svVa: true };
const TINTE = { su: "#4c9aff", giu: "#ff9f43", poc: "#ff5c72", svPoc: "#ffffff", va: "#9aa5bb", svVa: "#7dd3fc" };
const ASPETTO0 = { colore: "#4c9aff", spessore: 1, tratto: "piena", sfondo: "#4c9aff", riempi: 15, testo: "", coloreTesto: "#4c9aff", dimensione: 14, verticale: "sopra", orizzontale: "destra", estendi: true };
/* Cio' che uno strumento ha di diverso quando nasce. */
const PROPRI = { casella: { sfondo: "#1a2130", riempi: 90 }, avviso: { colore: "#f472b6", tratto: "tratteggiata", dimensione: 11 } };
const CON_AVVISO = ["horizontalStraightLine", "semiOrizzontale", "rettangolo"];
/* Aggiunge le voci mancanti: interno e testo nascono del colore della linea. */
const completa = (a = {}, c = a.colore || ASPETTO0.colore) => ({ ...ASPETTO0, sfondo: a.colore || c, coloreTesto: a.colore || c, ...a, colore: a.colore || c,
  /* Senza testo la posizione non e' mai stata scelta: vale quella predefinita di adesso. */
  ...(a.testo?.trim() ? {} : { verticale: ASPETTO0.verticale, orizzontale: ASPETTO0.orizzontale }) });
const velo = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${a})`; };
const VP0 = { righe: 200, area: 70, asta: false, larghezza: 70, linee: LINEE };
const LARGA_VISIBILE = 26; /* % dello schermo; per gli altri e' la % dell'intervallo */

/* Sul sito i dati arrivano dal cloud, sul PC dal server locale. Le analisi si chiedono a Claude sul PC. */
const motore = window.__accesso ? (await window.__accesso, (await import("./motore.mjs")).motore) : null;
if (motore) for (const x of document.querySelectorAll("[data-locale]")) x.hidden = true;
const pref = { simbolo: "AAPL", tf: "D", ore: "seduta", tipo: "candle_solid", vista: "grafico", indicatori: ["VOL", "SP500", "BIL", "PE"], visibile: false, obiettivo: 30, vp: { ...VP0, larghezza: LARGA_VISIBILE } };
/* Le impostazioni stanno sul server, uguali su ogni dispositivo; la copia nel browser serve se il server non risponde. */
let mandate = null, daMandare = false; /* mandate: voce -> valore gia' sul server */
{
  let mie = {}, comuni = null;
  try { mie = JSON.parse(localStorage.getItem("gb_nuova_dashboard") || "{}"); } catch {}
  try { comuni = await api("preferenze"); } catch {}
  const vuote = !comuni || !Object.keys(comuni).length;
  Object.assign(pref, vuote ? mie : comuni);
  /* Un browser mai usato non deve imporre agli altri i valori predefiniti. */
  if (comuni) mandate = {};
  daMandare = vuote && Object.keys(mie).length > 0;
}
function foto() { return Object.fromEntries(Object.entries(pref).map(([k, v]) => [k, JSON.stringify(v)])); }
/* Preferenze salvate prima delle EMA libere: chi aveva EMA acceso ritrova 20 e 50. */
if (!Array.isArray(pref.ema)) pref.ema = pref.indicatori.includes("EMA") ? [{ periodo: 20, colore: "#ffd43b", vista: true }, { periodo: 50, colore: "#4c9aff", vista: true }] : [];
pref.indicatori = pref.indicatori.filter(x => ["VOL", "SP500", "BIL", "PE"].includes(x));
/* Le novita' si presentano accese una volta sola, poi vale la tua scelta. */
if (![7, 30, 91, 365].includes(pref.finestra)) pref.finestra = 30;
if (!pref.conBilanci) { pref.conBilanci = true; pref.indicatori = [...new Set([...pref.indicatori, "SP500", "BIL", "PE"])]; }
if (mandate && !daMandare) mandate = foto();
/* Dal 6/12/2026 si scambia 23 ore su 24: si parte da li', poi vale la tua scelta. */
if (!pref.con23) { pref.con23 = true; pref.ore = "estesa"; }
/* Ogni apertura parte dalla griglia, a candele giornaliere; ricaricando la pagina si resta dove si era. */
if (performance.getEntriesByType("navigation")[0]?.type !== "reload") Object.assign(pref, { vista: "griglia", tf: "D", tipo: "candle_solid" });
let invio = Promise.resolve();
function ricorda() {
  try { localStorage.setItem("gb_nuova_dashboard", JSON.stringify(pref)); } catch {}
  if (!mandate) return;
  /* Solo le voci cambiate qui: un altro dispositivo aperto puo' averne cambiate altre. */
  const ora = foto(), nuove = Object.keys(ora).filter(k => ora[k] !== mandate[k]); if (!nuove.length) return;
  const testo = "{" + nuove.map(k => JSON.stringify(k) + ":" + ora[k]).join(",") + "}", prima = mandate; mandate = ora;
  invio = invio.then(() => api("preferenze", {}, { method: "PUT", headers: { "Content-Type": "application/json" }, body: testo, keepalive: true }))
    .catch(() => { for (const k of nuove) if (mandate[k] === ora[k]) mandate = { ...mandate, [k]: prima[k] }; });
}

let dati = [], esempio = false, live = null, giro = 0, ripristino = false, scelto = null, inCorso = null, posizioni = [], chiusura = null, pronto = false, modelli = {};

async function api(nome, parametri = {}, opzioni) {
  if (motore) return motore(nome, parametri, opzioni);
  const q = new URLSearchParams(parametri);
  let r, j;
  try { r = await fetch(`api/${nome}?${q}`, opzioni); j = await r.json(); }
  catch { throw new Error("Server locale non raggiungibile: avvia avvia-dashboard.cmd"); }
  if (!r.ok) throw new Error(j.errore || "Errore");
  return j;
}

/* ---------- Volume profile ---------- */
function figureVp({ overlay, coordinates, bounding, xAxis, yAxis }) {
  const e = overlay.extendData || {}, p = e.profilo, visibile = overlay.name === "vpVisibile";
  if (!coordinates.length || !xAxis || !yAxis) return [];
  let x1 = coordinates[0].x, x2 = coordinates[1]?.x ?? bounding.width;
  if (overlay.name === "vpAncorato") x2 = xAxis.convertTimestampToPixel(dati.at(-1)?.timestamp ?? 0);
  else if (e.da && e.a && !visibile) { x1 = xAxis.convertTimestampToPixel(e.da); x2 = xAxis.convertTimestampToPixel(e.a - 1); }
  /* Fascia invisibile attorno a ogni bordo: rende facile afferrarlo. L'indice e' quello del punto da spostare. */
  const presa = (x, i) => ({ key: "bordo" + i, type: "rect", attrs: { x: x - 5, y: 0, width: 10, height: bounding.height }, styles: { style: "fill", color: "transparent" } });
  const inverso = coordinates[1] && coordinates[0].x > coordinates[1].x;
  if (x1 > x2) [x1, x2] = [x2, x1];
  const f = [], linea = (coordinates, color, style = "solid", ignoreEvent = false, size = 1) => f.push({ type: "line", attrs: { coordinates }, styles: { color, style, size, dashedValue: [4, 4] }, ignoreEvent });
  if (!visibile) {
    linea([{ x: x1, y: 0 }, { x: x1, y: bounding.height }], "rgba(154,165,187,.55)", "dashed");
    if (overlay.name === "vpIntervallo") linea([{ x: x2, y: 0 }, { x: x2, y: bounding.height }], "rgba(154,165,187,.55)", "dashed");
  }
  const prese = overlay.name === "vpIntervallo" && coordinates.length > 1 && !overlay.isDrawing?.() ? [presa(x1, inverso ? 1 : 0), presa(x2, inverso ? 0 : 1)] : overlay.name === "vpAncorato" ? [presa(x1, 0)] : [];
  if (!p) return [...f, ...prese];
  const larghezza = Math.max(4, (visibile ? bounding.width : x2 - x1) * (e.larghezza ?? (visibile ? LARGA_VISIBILE : VP0.larghezza)) / 100);
  const gruppi = { suDentro: [], giuDentro: [], suFuori: [], giuFuori: [] };
  p.livelli.forEach((l, i) => {
    const alto = yAxis.convertToPixel(l.alto), basso = yAxis.convertToPixel(l.basso), spazio = basso - alto, h = Math.max(0.5, spazio >= 4 ? spazio - 1 : spazio);
    const a = l.su / p.massimo * larghezza, b = l.giu / p.massimo * larghezza, zona = i >= p.daArea && i <= p.aArea ? "Dentro" : "Fuori";
    if (a > 0) gruppi["su" + zona].push({ x: visibile ? bounding.width - a : x1, y: alto, width: a, height: h });
    if (b > 0) gruppi["giu" + zona].push({ x: visibile ? bounding.width - a - b : x1 + a, y: alto, width: b, height: h });
  });
  const t = { ...TINTE, ...e.colori }, tinte = { suDentro: velo(t.su, .55), giuDentro: velo(t.giu, .55), suFuori: velo(t.su, .22), giuFuori: velo(t.giu, .22) };
  for (const g in gruppi) if (gruppi[g].length) f.push({ type: "rect", attrs: gruppi[g], styles: { style: "fill", color: tinte[g] }, ignoreEvent: true });
  const mostrate = e.linee || LINEE;
  /* Sviluppo: a gradini, il valore che POC e area di valore avevano alla fine di ogni candela. */
  const sviluppo = quali => { for (const [k, colonna, colore] of quali) {
    if (!mostrate[k] || !p.sviluppo?.length) continue;
    const c = []; let prima = null;
    for (const s of p.sviluppo) {
      const x = xAxis.convertTimestampToPixel(s[0]); if (!visibile && (x < x1 - 1 || x > x2 + 1)) continue;
      const y = yAxis.convertToPixel(s[colonna]);
      if (prima !== null && prima !== y) c.push({ x, y: prima });
      c.push({ x, y }); prima = y;
    }
    if (c.length > 1) linea(c, colore, "solid", true, k === "svPoc" ? 2 : 1);
  } };
  sviluppo([["svVa", 2, t.svVa], ["svVa", 3, t.svVa]]);
  const da = visibile ? bounding.width - larghezza : x1, a = visibile ? bounding.width : Math.max(x2, x1 + larghezza);
  for (const [nome, v, c, s] of [["POC", p.poc, t.poc, "solid", "poc"], ["VAH", p.vah, t.va, "dashed", "va"], ["VAL", p.val, t.va, "dashed", "va"]].filter(x => mostrate[x[4]])) {
    const y = yAxis.convertToPixel(v);
    linea([{ x: da, y }, { x: a, y }], c, s, visibile, nome === "POC" ? 2 : 1);
    f.push({ type: "text", attrs: { x: a - 3, y: y - 2, text: `${nome} ${eur.format(v)}`, align: "right", baseline: "bottom" }, styles: { color: c, size: 10, backgroundColor: "transparent", paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 }, ignoreEvent: true });
  }
  sviluppo([["svPoc", 1, t.svPoc]]); /* per ultimo: spesso coincide col POC e ne resterebbe coperto */
  return [...f, ...prese];
}
for (const [name, totalStep] of [["vpIntervallo", 3], ["vpAncorato", 2], ["vpVisibile", 3]])
  K.registerOverlay({ name, totalStep, needDefaultPointFigure: name !== "vpVisibile", needDefaultXAxisFigure: name !== "vpVisibile", createPointFigures: figureVp });
/* ---------- Testo sui disegni ---------- */
const CARATTERE = n => `600 ${n}px Manrope, 'Segoe UI', sans-serif`, righello = document.createElement("canvas").getContext("2d");
K.registerFigure({
  name: "scritta",
  draw: (ctx, { x, y, angolo, righe, alto, passo, ampio }, { colore, dimensione, allinea, sfondo }) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angolo);
    if (sfondo) { ctx.fillStyle = "#10141f"; ctx.fillRect((allinea === "left" ? 0 : allinea === "right" ? -ampio : -ampio / 2) - 5, alto, ampio + 10, passo * righe.length); }
    ctx.font = CARATTERE(dimensione); ctx.fillStyle = colore; ctx.textAlign = allinea; ctx.textBaseline = "middle";
    righe.forEach((r, i) => ctx.fillText(r, 0, alto + passo * (i + .5)));
    ctx.restore();
  },
  /* Anche il testo si puo' cliccare e trascinare: riporto il punto nel suo verso. */
  checkEventOn: (c, { x, y, angolo, righe, alto, passo, ampio }, { allinea }) => {
    const dx = c.x - x, dy = c.y - y, u = dx * Math.cos(angolo) + dy * Math.sin(angolo), v = dy * Math.cos(angolo) - dx * Math.sin(angolo);
    const da = allinea === "left" ? 0 : allinea === "right" ? -ampio : -ampio / 2;
    return u >= da - 3 && u <= da + ampio + 3 && v >= alto && v <= alto + passo * righe.length;
  }
});
/* Parte del segmento dentro il grafico: il testo di una linea infinita deve restare in vista. */
function ritaglia([a, b], w, h) {
  let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x], [dx, w - a.x], [-dy, a.y], [dy, h - a.y]]) {
    if (!p) { if (q < 0) return null; continue; }
    const r = q / p; if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
  }
  return t0 < t1 ? [{ x: a.x + t0 * dx, y: a.y + t0 * dy }, { x: a.x + t1 * dx, y: a.y + t1 * dy }] : null;
}
/* Le due linee, alta e bassa, a cui si appoggia il testo di ogni strumento. */
function appoggi(nome, figure, coordinates, { width: w, height: h }) {
  const segmenti = figure.filter(f => f.type === "line").flatMap(f => [f.attrs].flat()).map(a => a.coordinates).filter(c => c?.length > 1);
  if (!segmenti.length) return null;
  if (["rettangolo", "brush", "fibonacciLine"].includes(nome)) {
    const punti = segmenti.flat(), xs = punti.map(p => p.x), ys = punti.map(p => p.y), x1 = Math.min(...xs), x2 = Math.max(...xs);
    return [Math.min(...ys), Math.max(...ys)].map(y => [{ x: x1, y }, { x: x2, y }]);
  }
  const verso = segmenti.slice(0, 2).map(c => nome === "segment" ? [c[0], c[1]] : ritaglia([c[0], c[1]], w, h)).filter(Boolean)
    .map(([a, b]) => a.x > b.x || (a.x === b.x && a.y < b.y) ? [b, a] : [a, b]);
  if (!verso.length) return null;
  verso.sort((a, b) => a[0].y + a[1].y - b[0].y - b[1].y);
  return [verso[0], verso.at(-1)];
}
function conTesto(nome, figure, { overlay, coordinates, bounding }) {
  const a = overlay.extendData?.aspetto; if (!a?.testo?.trim()) return figure;
  const elenco = [figure].flat(), base = appoggi(nome, elenco, coordinates, bounding); if (!base) return figure;
  const [su, giu] = base, medio = su.map((p, i) => ({ x: (p.x + giu[i].x) / 2, y: (p.y + giu[i].y) / 2 }));
  const [p, q] = a.verticale === "sopra" ? su : a.verticale === "sotto" ? giu : medio;
  const angolo = Math.atan2(q.y - p.y, q.x - p.x), lungo = Math.hypot(q.x - p.x, q.y - p.y), k = { sinistra: 0, centro: .5, destra: 1 }[a.orizzontale];
  const margine = k === .5 ? 0 : Math.min(8, lungo / 2) * (k ? -1 : 1), t = lungo ? k + margine / lungo : 0;
  const righe = a.testo.trimEnd().split("\n"), passo = Math.round(a.dimensione * 1.3), stacco = 4 + a.spessore / 2;
  const alto = a.verticale === "sopra" ? -stacco - passo * righe.length : a.verticale === "sotto" ? stacco : -passo * righe.length / 2;
  righello.font = CARATTERE(a.dimensione);
  const ampio = Math.max(...righe.map(r => righello.measureText(r).width));
  return [...elenco, { type: "scritta", attrs: { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, angolo, righe, alto, passo, ampio },
    /* Sulla linea serve uno sfondo che la interrompa; dentro un'area no. */
    styles: { colore: a.coloreTesto, dimensione: a.dimensione, allinea: { sinistra: "left", centro: "center", destra: "right" }[a.orizzontale], sfondo: a.verticale === "centro" && su === giu } }];
}
/* Agli strumenti della libreria aggiungo solo il testo: il resto rimane il loro. */
for (const nome of ["segment", "rayLine", "horizontalStraightLine", "parallelStraightLine", "fibonacciLine", "brush"]) {
  const o = new (K.getOverlayClass(nome))(), copia = {};
  for (const k of ["totalStep", "drawingMode", "needDefaultPointFigure", "needDefaultXAxisFigure", "needDefaultYAxisFigure", "performEventPressedMove", "performEventMoveForDrawing"]) if (o[k] != null) copia[k] = o[k];
  K.registerOverlay({ name: nome, ...copia, createPointFigures: p => {
    const figure = [o.createPointFigures(p)].flat(), c = p.overlay.extendData?.aspetto?.colore;
    /* Le scritte dei livelli di Fibonacci restano senza riquadro. */
    return conTesto(nome, figure.map(f => f.type === "text" && c ? { ...f, styles: { ...f.styles, color: c, backgroundColor: "transparent", borderColor: "transparent" } } : f), p);
  } });
}
K.registerOverlay({ name: "semiOrizzontale", totalStep: 2, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
  createPointFigures: p => { const c = p.coordinates[0]; return c ? conTesto("semiOrizzontale", [{ type: "line", attrs: { coordinates: [c, { x: Math.max(c.x, p.bounding.width), y: c.y }] } }], p) : []; } });
K.registerOverlay({ name: "rettangolo", totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
  createPointFigures: p => {
    const { overlay, coordinates: [a, b] } = p;
    if (!b) return [];
    const { sfondo, riempi, estendi } = { ...ASPETTO0, ...overlay.extendData?.aspetto }, f = [];
    const x1 = Math.min(a.x, b.x), x2 = estendi ? Math.max(a.x, b.x, p.bounding.width) : Math.max(a.x, b.x);
    if (riempi) f.push({ type: "rect", attrs: { x: x1, y: Math.min(a.y, b.y), width: x2 - x1, height: Math.abs(a.y - b.y) }, styles: { style: "fill", color: velo(sfondo, riempi / 100) } });
    f.push({ type: "line", attrs: { coordinates: estendi ? [{ x: x2, y: a.y }, { x: x1, y: a.y }, { x: x1, y: b.y }, { x: x2, y: b.y }] : [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a] } });
    return conTesto("rettangolo", f, p);
  } });
/* Riquadro con testo, angolo in alto a sinistra in x,y. */
function riquadro(x, y, testo, { colore, dimensione, fondo, bordo, chiave }) {
  const righe = testo.split("\n"), passo = Math.round(dimensione * 1.35), m = Math.round(dimensione * .6);
  righello.font = CARATTERE(dimensione);
  const ampio = Math.max(...righe.map(r => righello.measureText(r).width)), width = ampio + 2 * m, height = passo * righe.length + m;
  return { width, height, figure: [{ key: chiave, type: "rect", attrs: { x, y, width, height }, styles: { style: "fill", color: fondo, borderRadius: 4 } },
    ...(bordo ? [{ type: "line", attrs: { coordinates: [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }, { x, y }] } }] : []),
    { type: "scritta", attrs: { x: x + m, y: y + m / 2, angolo: 0, righe, alto: 0, passo, ampio }, styles: { colore, dimensione, allinea: "left" } }] };
}
const dentro = (v, min, max) => Math.max(min, Math.min(v, max));
K.registerOverlay({ name: "casella", totalStep: 2, needDefaultPointFigure: true, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
  createPointFigures: ({ overlay, coordinates: [c] }) => {
    if (!c) return [];
    const a = { ...ASPETTO0, ...overlay.extendData?.aspetto }, vuota = !a.testo.trim();
    return riquadro(c.x, c.y, vuota ? "Testo" : a.testo.trimEnd(), { colore: vuota ? velo(a.coloreTesto, .5) : a.coloreTesto, dimensione: a.dimensione, fondo: velo(a.sfondo, a.riempi / 100), bordo: a.spessore > 0 }).figure;
  } });
/* Avviso: linea a un prezzo scelto. La controlla il server, che manda il messaggio quando il prezzo la attraversa. */
K.registerOverlay({ name: "avviso", totalStep: 2, needDefaultPointFigure: true, needDefaultXAxisFigure: false, needDefaultYAxisFigure: true,
  createPointFigures: ({ overlay, coordinates: [c], bounding }) => {
    if (!c) return [];
    const a = { ...ASPETTO0, ...overlay.extendData?.aspetto }, testo = `🔔 ${eur.format(overlay.points[0].value ?? 0)}${a.testo.trim() ? " · " + a.testo.trim().split("\n")[0] : ""}`, passo = Math.round(a.dimensione * 1.35);
    righello.font = CARATTERE(a.dimensione);
    return [{ type: "line", attrs: { coordinates: [{ x: 0, y: c.y }, { x: bounding.width, y: c.y }] } },
      { type: "scritta", attrs: { x: bounding.width - 6, y: c.y, angolo: 0, righe: [testo], alto: -passo - 2, passo, ampio: righello.measureText(testo).width }, styles: { colore: a.coloreTesto, dimensione: a.dimensione, allinea: "right" } }];
  } });
/* Righello: misura e basta, non e' un disegno e sparisce al clic successivo. */
const TICK = 0.01;
K.registerOverlay({ name: "righello", totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
  createPointFigures: ({ overlay, coordinates: [a, b], bounding }) => {
    const [p, q] = overlay.points; if (!b || q?.value == null || q.dataIndex == null || p.dataIndex == null) return [];
    const tick = Math.round(q.value / TICK) - Math.round(p.value / TICK), su = tick >= 0, colore = su ? "#00d68f" : "#ff5c72", s = tick > 0 ? "+" : "";
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), width = Math.abs(a.x - b.x), height = Math.abs(a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    const i = p.dataIndex, j = q.dataIndex, candele = Math.abs(j - i), giorni = p.timestamp && q.timestamp ? Math.round(Math.abs(q.timestamp - p.timestamp) / 86400000) : 0;
    let volume = 0; for (let n = Math.max(0, Math.min(i, j)); n <= Math.min(dati.length - 1, Math.max(i, j)); n++) volume += dati[n].volume;
    const s0 = spy.get(dati[i]?.timestamp), s1 = spy.get(dati[j]?.timestamp), indice = (s1 / s0 - 1) * 100;
    const confronto = j > i && s0 && s1 && pref.simbolo !== "SPY" ? [`S&P 500 ${segno(indice)}% · ${contro(tick * TICK / p.value * 100 - indice)}`] : [];
    const testo = [`${s}${tick.toLocaleString("it-IT")} tick`, `${s}${eur.format(tick * TICK)} $ (${s}${eur.format(tick * TICK / p.value * 100)}%)`,
      `${candele} ${candele === 1 ? "candela" : "candele"}${giorni ? ` · ${giorni} ${giorni === 1 ? "giorno" : "giorni"}` : ""}`, `Volume ${compatto.format(volume)}`, ...confronto].join("\n");
    const linea = coordinates => ({ type: "line", attrs: { coordinates }, styles: { color: colore, size: 1, style: "solid" }, ignoreEvent: true });
    const punta = (x, y, dx, dy) => linea([{ x: x - 5 * (dx || 1), y: y - 5 * (dy || 1) }, { x, y }, { x: x - 5 * (dx || -1), y: y - 5 * (dy || -1) }]);
    const stile = { colore: "#10141f", dimensione: 12, fondo: colore }, m = riquadro(0, 0, testo, stile);
    const bx = dentro(cx - m.width / 2, 4, bounding.width - m.width - 4), by = dentro(su ? y - m.height - 8 : y + height + 8, 4, bounding.height - m.height - 4);
    return [{ type: "rect", attrs: { x, y, width, height }, styles: { style: "fill", color: velo(colore, .15) }, ignoreEvent: true },
      linea([{ x: cx, y: a.y }, { x: cx, y: b.y }]), linea([{ x: a.x, y: cy }, { x: b.x, y: cy }]),
      ...(height > 8 ? [punta(cx, b.y, 0, b.y > a.y ? 1 : -1)] : []), ...(width > 8 ? [punta(b.x, cy, b.x > a.x ? 1 : -1, 0)] : []),
      ...riquadro(bx, by, testo, stile).figure.map(f => ({ ...f, ignoreEvent: true }))];
  } });
/* Pallino su ogni acquisto; passandoci sopra compare il dettaglio. */
K.registerOverlay({ name: "ingresso", totalStep: 2, createPointFigures: ({ overlay, coordinates: [c], bounding }) => {
  if (!c) return [];
  const { colore, testo, aperto } = overlay.extendData, f = [{ type: "circle", attrs: { x: c.x, y: c.y, r: aperto ? 7 : 5 }, styles: { style: "stroke_fill", color: colore, borderColor: "#ffffff", borderSize: 1 } }];
  if (!aperto) return f;
  const stile = { colore: "#f4f6fb", dimensione: 12, fondo: "#2a3448" }, m = riquadro(0, 0, testo, stile);
  return [...f, ...riquadro(dentro(c.x + 14, 4, bounding.width - m.width - 4), dentro(c.y - m.height - 10, 4, bounding.height - m.height - 4), testo, stile).figure.map(x => ({ ...x, ignoreEvent: true }))];
} });
/* Linee di prezzo discrete: sottili, con una scritta piccola a destra. */
/* Bilancio: una "B" in fondo al grafico, col dettaglio al passaggio del mouse. */
K.registerOverlay({ name: "bilancio", totalStep: 2, createPointFigures: ({ overlay, coordinates: [c], bounding }) => {
  if (!c) return [];
  const { testo, aperto } = overlay.extendData, y = bounding.height - 18, tinta = aperto ? "#c4b5fd" : "rgba(196,181,253,.55)";
  const f = [{ type: "rect", attrs: { x: c.x - 7, y, width: 14, height: 14 }, styles: { style: "stroke_fill", color: "#1a2130", borderColor: tinta, borderSize: 1, borderRadius: 3 } },
    { type: "scritta", attrs: { x: c.x, y, angolo: 0, righe: ["B"], alto: 1, passo: 13, ampio: 8 }, styles: { colore: tinta, dimensione: 9, allinea: "center" } }]; /* cliccabile anche lei: altrimenti coprirebbe il quadratino */
  if (!aperto) return f;
  const stile = { colore: "#f4f6fb", dimensione: 12, fondo: "#2a3448" }, m = riquadro(0, 0, testo, stile);
  return [{ type: "line", attrs: { coordinates: [{ x: c.x, y: 0 }, { x: c.x, y }] }, styles: { color: "rgba(196,181,253,.4)", style: "dashed", dashedValue: [3, 5], size: 1 }, ignoreEvent: true }, ...f,
    ...riquadro(dentro(c.x - m.width / 2, 4, bounding.width - m.width - 4), Math.max(4, y - m.height - 8), testo, stile).figure.map(x => ({ ...x, ignoreEvent: true }))];
} });
K.registerOverlay({
  name: "posizione", totalStep: 2, createPointFigures: ({ overlay, coordinates: [c], bounding, yAxis }) => {
    if (!c) return [];
    const { testo, colore, segnala } = overlay.extendData, { width, height } = bounding, y = c.y, fuori = y < 0 || y > height;
    if (fuori && !segnala) return [];
    /* La scritta sta dal lato opposto alla linea piu' vicina: due prezzi vicini non si coprono. */
    const altre = g.getOverlays({ name: "posizione" }).filter(o => o.id !== overlay.id).map(o => yAxis.convertToPixel(o.points[0].value) - y).sort((a, b) => Math.abs(a) - Math.abs(b));
    const sotto = y < 20 || (y < height - 20 && altre.length > 0 && altre[0] < 0);
    /* L'obiettivo spesso e' fuori dalla vista: resta al bordo con una freccia. */
    const scritta = { type: "text", attrs: { x: width - 6, y: y < 0 ? 4 : y > height ? height - 4 : y + (sotto ? 2 : -2), text: (y < 0 ? "↑ " : y > height ? "↓ " : "") + testo, align: "right", baseline: y < 0 || (sotto && !fuori) ? "top" : "bottom" },
      styles: { color: velo(colore, .9), backgroundColor: "rgba(16,20,31,.6)", size: 11, borderRadius: 3, paddingLeft: 4, paddingRight: 4, paddingTop: 1, paddingBottom: 1 }, ignoreEvent: true };
    return fuori ? [scritta] : [{ type: "line", attrs: { coordinates: [{ x: 0, y }, { x: width, y }] }, styles: { color: velo(colore, .35), style: "dashed", dashedValue: [3, 5], size: 1 }, ignoreEvent: true }, scritta];
  }
});

/* Etichette colorate sull'asse dei prezzi: larghe quanto tutta la barra, con il numero allineato agli altri prezzi. */
const testoBase = new (K.getFigureClass("text"))({ name: "text", attrs: {}, styles: {} });
K.registerFigure({
  name: "text", checkEventOn: (c, attrs, styles) => testoBase.checkEventOnImp(c, attrs, styles),
  draw: (ctx, attrs, styles) => {
    const largo = parseFloat(ctx.canvas.style.width), sfondo = styles.backgroundColor;
    if (largo < 160 && sfondo && sfondo !== "transparent" && !Array.isArray(attrs)) {
      attrs = { ...attrs, x: 0, width: largo, align: "left" }; styles = { ...styles, borderRadius: 0, borderSize: 0, paddingLeft: 8 };
    }
    testoBase.drawImp(ctx, attrs, styles);
  }
});

/* ---------- Confronto con l'S&P 500 e P/E ---------- */
let spy = new Map(), bilanci = null, prezzoOra = null;
const VIOLA = "#c4b5fd";
/* Quanto il titolo ha fatto meglio (verde) o peggio (rosso) dell'indice, in punti percentuali, negli ultimi N giorni di ogni candela. */
const FINESTRE = { 7: "1 settimana", 30: "1 mese", 91: "3 mesi", 365: "1 anno" };
const contro = d => d >= 0 ? `meglio di ${eur.format(d)} punti` : `peggio di ${eur.format(-d)} punti`;
K.registerIndicator({ name: "SP500", shortName: "S&P 500", precision: 1, calcParams: [30],
  figures: [{ key: "diff", title: "", type: "bar", baseValue: 0, styles: ({ data }) => { const c = velo((data.current?.diff ?? 0) >= 0 ? "#00d68f" : "#ff5c72", .75); return { style: "fill", color: c, borderColor: c }; } }],
  calc: (elenco, { calcParams: [giorni] }) => { let i = -1; return elenco.map(d => {
    while (i + 1 < elenco.length && elenco[i + 1].timestamp <= d.timestamp - giorni * 86400000) i++;
    /* Solo candele presenti in entrambi: un valore vecchio dell'indice falserebbe il confronto. */
    const p = elenco[i], s0 = p && spy.get(p.timestamp), s1 = spy.get(d.timestamp); if (!s0 || !s1) return {};
    const titolo = (d.close / p.close - 1) * 100, indice = (s1 / s0 - 1) * 100; return { titolo, indice, diff: titolo - indice };
  }); },
  createTooltipDataSource: ({ indicator, crosshair }) => {
    const r = indicator.result[crosshair?.dataIndex] ?? indicator.result.at(-1), voce = (t, v, color = "#9aa5bb") => ({ title: { text: t, color: "#9aa5bb" }, value: { text: v, color } });
    return { name: `Contro S&P 500, ${FINESTRE[indicator.calcParams[0]]} prima`, calcParamsText: "", features: [], legends: r?.diff === undefined ? [voce("", "n.d.")]
      : [voce(pref.simbolo + " ", segno(r.titolo) + "%"), voce("S&P 500 ", segno(r.indice) + "%"), voce("", contro(r.diff), r.diff >= 0 ? "#00d68f" : "#ff5c72")] };
  } });
/* Utili in vigore a una data: quelli usciti dopo la chiusura contano dal giorno dopo. */
const noti = ts => bilanci?.eventi.findLast(e => e.valeDa < ts) || null;
K.registerIndicator({ name: "PE", shortName: "P/E", precision: 1, calcParams: [],
  figures: [{ key: "pe", title: "Titolo: ", type: "line" }, { key: "mediana", title: "Mediana: ", type: "line" }],
  styles: { lines: [{ style: "solid", smooth: false, size: 1.5, dashedValue: [2, 2], color: VIOLA }, { style: "dashed", smooth: false, size: 1, dashedValue: [4, 4], color: "#9aa5bb" }] },
  calc: elenco => elenco.map(d => { const u = noti(fineCandela(d.timestamp))?.eps12; return u > 0 ? { pe: d.close / u, mediana: bilanci.pe?.mediana } : {}; }) });

/* ---------- Prezzo attuale a mercato chiuso ---------- */
/* Le candele sono ferme all'ultima chiusura: linea ed etichetta sull'asse seguono il prezzo vero al posto di quella chiusura. */
K.registerOverlay({ name: "prezzoVivo", totalStep: 2, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
  createPointFigures: ({ overlay, coordinates: [c], bounding }) => c && c.y >= 0 && c.y <= bounding.height ? { type: "line", attrs: { coordinates: [{ x: 0, y: c.y }, { x: bounding.width, y: c.y }] }, styles: { style: "dashed", dashedValue: [4, 4], size: 1, color: overlay.extendData.colore }, ignoreEvent: true } : [],
  createYAxisFigures: ({ overlay, coordinates: [c], bounding }) => c ? { type: "text", attrs: { x: 0, y: Math.max(10, Math.min(bounding.height - 10, c.y)), text: overlay.points[0].value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), align: "left", baseline: "middle" }, styles: { color: "#fff", backgroundColor: overlay.extendData.colore, size: 12, weight: "bold", paddingLeft: 4, paddingRight: 4, paddingTop: 4, paddingBottom: 4 }, ignoreEvent: true } : [] });
const conVivo = new WeakSet();
function prezzoVivo(grafico, timestamp, prezzo, v) {
  const o = grafico.getOverlays({ groupId: "adesso" })[0], serve = prezzo !== null;
  if (serve !== conVivo.has(grafico)) { grafico.setStyles({ candle: { priceMark: { last: { show: !serve } } } }); if (serve) conVivo.add(grafico); else conVivo.delete(grafico); }
  if (!serve) { if (o) grafico.removeOverlay({ groupId: "adesso" }); return; }
  const nuovo = { points: [{ timestamp, value: prezzo }], extendData: { colore: v < 0 ? "#ff5c72" : "#00a870" } };
  if (o) grafico.overrideOverlay({ id: o.id, ...nuovo }); else grafico.createOverlay({ name: "prezzoVivo", groupId: "adesso", paneId: "candle_pane", lock: true, ...nuovo });
}

/* ---------- Heikin Ashi e candele senza gap ---------- */
/* Disegnate sopra le candele vere, rese invisibili: prezzo, EMA, disegni e volume profile restano sui prezzi reali. */
K.registerIndicator({ name: "HA", shortName: "HA", series: "price", precision: 2, calcParams: [0], figures: [{ key: "alto" }, { key: "basso" }],
  calc: (elenco, { calcParams: [unite] }) => { let p = null; return elenco.map(d => {
    /* Senza gap: si parte dalla chiusura precedente. Massimo, minimo e chiusura restano veri. */
    if (unite) { const apre = p ? p.chiude : d.open; return p = { apre, chiude: d.close, alto: Math.max(d.high, apre), basso: Math.min(d.low, apre) }; }
    const chiude = (d.open + d.high + d.low + d.close) / 4, apre = p ? (p.apre + p.chiude) / 2 : (d.open + d.close) / 2; return p = { apre, chiude, alto: Math.max(d.high, apre, chiude), basso: Math.min(d.low, apre, chiude) }; }); },
  createTooltipDataSource: () => ({ name: "", calcParamsText: "", features: [], legends: [] }),
  draw: ({ ctx, chart, indicator, xAxis, yAxis }) => {
    const { from, to } = chart.getVisibleRange(), largo = Math.max(1, Math.floor(chart.getBarSpace().gapBar)), y = v => Math.round(yAxis.convertToPixel(v));
    for (let i = from; i < to; i++) {
      const r = indicator.result[i]; if (!r) continue;
      const x = Math.round(xAxis.convertToPixel(i)), su = y(Math.max(r.apre, r.chiude)), giu = y(Math.min(r.apre, r.chiude)), alto = y(r.alto);
      ctx.fillStyle = r.chiude >= r.apre ? "#00d68f" : "#ff5c72"; ctx.fillRect(x, alto, 1, Math.max(1, y(r.basso) - alto)); ctx.fillRect(x - Math.floor(largo / 2), su, largo, Math.max(1, giu - su));
    }
    return true;
  } });
const BARRE = { upColor: "#00d68f", downColor: "#ff5c72", noChangeColor: "#9aa5bb", upBorderColor: "#00d68f", downBorderColor: "#ff5c72", noChangeBorderColor: "#9aa5bb", upWickColor: "#00d68f", downWickColor: "#ff5c72", noChangeWickColor: "#9aa5bb" };
function vesti(grafico, tipo) {
  const ha = tipo === "heikin" || tipo === "unite"; grafico.setStyles({ candle: { type: ha ? "candle_solid" : tipo, bar: ha ? Object.fromEntries(Object.keys(BARRE).map(k => [k, "transparent"])) : BARRE } });
  grafico.removeIndicator({ name: "HA" }); if (ha) grafico.createIndicator({ name: "HA", paneId: "candle_pane", zLevel: -1, calcParams: [tipo === "unite" ? 1 : 0] }, true);
}

/* ---------- Grafico ---------- */
const g = K.init("grafico", {
  locale: "it-IT", timezone: "Europe/Rome",
  styles: {
    grid: { horizontal: { color: "rgba(255,255,255,.04)" }, vertical: { color: "rgba(255,255,255,.04)" } },
    candle: { bar: { upColor: "#00d68f", downColor: "#ff5c72", noChangeColor: "#9aa5bb", upBorderColor: "#00d68f", downBorderColor: "#ff5c72", upWickColor: "#00d68f", downWickColor: "#ff5c72" },
      area: { lineColor: "#00d68f", lineSize: 2, backgroundColor: [{ offset: 0, color: "rgba(0,214,143,.01)" }, { offset: 1, color: "rgba(0,214,143,.18)" }], point: { show: false } },
      priceMark: { last: { upColor: "#00a870", downColor: "#ff5c72", noChangeColor: "#5f6b83" }, high: { color: "#9aa5bb" }, low: { color: "#9aa5bb" } }, tooltip: { title: { show: false }, legend: { color: "#9aa5bb" } } },
    indicator: { tooltip: { title: { color: "#9aa5bb" }, legend: { color: "#9aa5bb" } } },
    xAxis: { axisLine: { color: "rgba(255,255,255,.1)" }, tickText: { color: "#9aa5bb" }, tickLine: { color: "rgba(255,255,255,.1)" } },
    yAxis: { axisLine: { color: "rgba(255,255,255,.1)" }, tickText: { color: "#9aa5bb" }, tickLine: { color: "rgba(255,255,255,.1)" } },
    separator: { color: "rgba(255,255,255,.1)" },
    crosshair: { horizontal: { line: { color: "#5f6b83" }, text: { backgroundColor: "#2a3448" } }, vertical: { line: { color: "#5f6b83" }, text: { backgroundColor: "#2a3448" } } }
  }
});
K.registerLocale("it-IT", { time: "Data: ", open: "Ap: ", high: "Max: ", low: "Min: ", close: "Ch: ", volume: "Vol: ", change: "Var: ", turnover: "Contr: ", second: "S", minute: "", hour: "H", day: "D", week: "W", month: "M", year: "Y" });
g.setLocale("it-IT");
/* La libreria usa un carattere assente su Windows: lo sostituisco ovunque. */
const conCarattere = o => { for (const k in o) { if (k === "family" || k === "textFamily") o[k] = "Manrope, 'Segoe UI', sans-serif"; else if (o[k] && typeof o[k] === "object") conCarattere(o[k]); } return o; };
g.setStyles(conCarattere(K.utils.clone(g.getStyles())));
document.fonts?.load("12px Manrope").then(() => g.resize());
/* I dati vengono scaricati prima (vedi apri), qui sono solo consegnati. */
g.setDataLoader({ getBars: ({ callback }) => callback(dati.map(d => ({ ...d })), false), subscribeBar: ({ callback }) => { live = callback; }, unsubscribeBar: () => { live = null; } });
new ResizeObserver(() => g.resize()).observe($("grafico"));

function attivo(contenitore, prova) { for (const b of $(contenitore).children) b.classList.toggle("on", prova(b.dataset.v)); }
const segnaVolumi = () => { for (const b of $("indicatori").querySelectorAll("[data-v]")) b.classList.toggle("on", pref.indicatori.includes(b.dataset.v)); };
/* Volumi: solo le barre, senza le medie mobili che la libreria aggiunge da sola. */
function volumi() { if (pref.indicatori.includes("VOL")) g.createIndicator({ name: "VOL", calcParams: [] }); else g.removeIndicator({ name: "VOL" }); }

/* ---------- EMA: quante se ne vogliono, uguali per tutti i titoli ---------- */
const COLORI_EMA = ["#ffd43b", "#4c9aff", "#a855f7", "#ff9f43", "#00d68f", "#f472b6"], PERIODI_EMA = [20, 50, 100, 200, 9];
function disegnaEma() {
  const viste = pref.ema.filter(e => e.vista);
  g.removeIndicator({ name: "EMA" });
  if (viste.length) g.createIndicator({ name: "EMA", paneId: "candle_pane", calcParams: viste.map(e => e.periodo),
    styles: { lines: viste.map(e => ({ style: "solid", smooth: false, size: 1, dashedValue: [2, 2], color: e.colore })) } }, true);
  $("apriEma").textContent = viste.length ? `EMA · ${viste.length}` : "EMA"; $("apriEma").classList.toggle("on", !!viste.length);
  notaEma();
}
/* Una EMA piu' lunga dello storico non compare: meglio dirlo. */
function notaEma() {
  const corte = dati.length ? pref.ema.filter(e => e.vista && e.periodo > dati.length).map(e => e.periodo) : [];
  $("notaEma").hidden = !corte.length; $("notaEma").textContent = `EMA ${corte.join(", ")} non visibile: qui ci sono solo ${dati.length} candele.`;
}
function elencoEma() {
  $("listaEma").replaceChildren(...pref.ema.map(e => {
    const r = document.createElement("div"); r.className = "ema";
    const campo = (type, nome, proprieta) => Object.assign(document.createElement("input"), { type, ariaLabel: nome, ...proprieta });
    const cambia = () => { ricorda(); disegnaEma(); };
    const vista = campo("checkbox", "Mostra", { checked: e.vista, onchange: () => { e.vista = vista.checked; cambia(); } });
    const colore = campo("color", "Colore", { value: e.colore, oninput: () => { e.colore = colore.value; cambia(); } });
    const periodo = campo("number", "Periodo", { min: 1, max: 999, value: e.periodo, onchange: () => { e.periodo = Math.round(Math.min(999, Math.max(1, +periodo.value || e.periodo))); periodo.value = e.periodo; cambia(); } });
    const via = Object.assign(document.createElement("button"), { textContent: "×", ariaLabel: "Togli", onclick: () => { pref.ema = pref.ema.filter(x => x !== e); elencoEma(); cambia(); } });
    r.append(vista, colore, periodo, via); return r;
  }));
}
function menuEma(aperto) { $("pannelloEma").hidden = !aperto; $("apriEma").setAttribute("aria-expanded", aperto); }
$("apriEma").onclick = () => menuEma($("pannelloEma").hidden);
$("aggiungiEma").onclick = () => {
  const usati = pref.ema.map(e => e.periodo), colori = pref.ema.map(e => e.colore);
  pref.ema.push({ periodo: PERIODI_EMA.find(p => !usati.includes(p)) ?? 20, colore: COLORI_EMA.find(c => !colori.includes(c)) ?? COLORI_EMA[pref.ema.length % COLORI_EMA.length], vista: true });
  ricorda(); elencoEma(); disegnaEma();
  const ultimo = $("listaEma").lastElementChild.querySelector("[type=number]"); ultimo.focus(); ultimo.select();
};
/* composedPath: il pulsante "togli" e' gia' sparito dalla pagina quando il clic arriva qui. */
document.addEventListener("pointerdown", e => { if (!e.composedPath().includes($("menuEma"))) menuEma(false); }, true);
$("menuEma").addEventListener("keydown", e => { if (e.key === "Escape") { menuEma(false); $("apriEma").focus(); } });

/* ---------- Mercato e bilanci sul grafico ---------- */
const acceso = v => pref.indicatori.includes(v);
function disegnaMercato() { g.removeIndicator({ name: "SP500" }); $("finestra").hidden = !acceso("SP500"); if (acceso("SP500") && spy.size && pref.simbolo !== "SPY") g.createIndicator({ name: "SP500", calcParams: [pref.finestra] }); }
function disegnaPE() { g.removeIndicator({ name: "PE" }); if (acceso("PE") && bilanci?.eventi.some(e => e.eps12 > 0)) g.createIndicator({ name: "PE" }); }
const soldi = n => n === null ? "n.d." : `${compatto.format(n)} ${bilanci.valuta === "USD" ? "$" : bilanci.valuta || ""}`;
/* Una crescita percentuale ha senso solo partendo da un numero positivo. */
const crescita = (ora, prima) => ora === null || !(prima > 0) ? "" : ` (${segno((ora / prima - 1) * 100)}% sull'anno prima)`;
function disegnaBilanci() {
  g.removeOverlay({ groupId: "bilanci" });
  if (!acceso("BIL") || !bilanci || !pronto) return;
  const giorno = t => new Date(t).toLocaleDateString("it-IT", { dateStyle: "short", timeZone: "UTC" });
  for (const e of bilanci.eventi) {
    const t = inizioCandela(e.uscita, pref.tf, pref.ore === "estesa"), c = dati.findLast(d => d.timestamp <= t); if (!c) continue;
    const testo = [`Trimestre chiuso il ${giorno(e.fine)}`, `${e.comunicato ? "Comunicato" : "Depositato"} il ${new Date(e.uscita).toLocaleDateString("it-IT", { dateStyle: "short", timeZone: "America/New_York" })}${e.comunicato ? ", " + e.quando : ""}`,
      `Ricavi ${soldi(e.ricavi)}${crescita(e.ricavi, e.ricaviPrima)}`, `Utile ${soldi(e.utile)}${crescita(e.utile, e.utilePrima)}`,
      ...(e.eps === null ? [] : [`Per azione ${eur.format(e.eps)} $${crescita(e.eps, e.epsPrima)}`]), ...(e.reazione === null ? [] : [`Reazione del prezzo ${segno(e.reazione)}%`])].join("\n");
    const evidenzia = aperto => ({ overlay }) => g.overrideOverlay({ id: overlay.id, extendData: { ...overlay.extendData, aperto } });
    g.createOverlay({ name: "bilancio", groupId: "bilanci", paneId: "candle_pane", lock: true, zLevel: 1, points: [{ timestamp: c.timestamp, value: c.close }], extendData: { testo, aperto: false }, onMouseEnter: evidenzia(true), onMouseLeave: evidenzia(false) });
  }
}
/* Arrivano dopo le candele: il grafico si apre subito anche se la SEC e' lenta. */
async function caricaMercato(mio) {
  try { const r = await api("candele", { simbolo: "SPY", tf: pref.tf, ore: pref.ore }); if (mio !== giro) return; spy = new Map(r.candele.map(c => [c.timestamp, c.close])); disegnaMercato(); } catch {}
}
let notaBilanci = "";
async function caricaBilanci(mio) {
  notaBilanci = "Carico i bilanci…"; mostraValutazione();
  try { const r = await api("bilanci", { simbolo: pref.simbolo }); if (mio !== giro) return; bilanci = r.disponibile ? r : null; notaBilanci = r.disponibile ? "" : r.motivo; }
  catch (e) { if (mio !== giro) return; notaBilanci = "Bilanci non disponibili: " + e.message; }
  disegnaPE(); disegnaBilanci(); mostraValutazione(); if ($("scheda").open) riempiScheda();
}
setInterval(() => { if (pronto && !document.hidden) caricaMercato(giro); }, 300000);
/* P/E di oggi rispetto alla storia e, se hai il titolo, da dove viene il guadagno: utili cresciuti o P/E salito. */
function mostraValutazione() {
  $("valutazione").hidden = esempio || !pronto; if (!pronto) return;
  const righe = [], note = [], u = bilanci?.eventi.at(-1), p = prezzoOra ?? dati.at(-1).close, elenco = voci => { const l = document.createElement("dl"); for (const [a, b] of voci) l.append(Object.assign(document.createElement("dt"), { textContent: a }), Object.assign(document.createElement("dd"), { textContent: b })); return l; };
  const nota = t => Object.assign(document.createElement("p"), { className: "piccolo", textContent: t });
  if (!bilanci) return $("datiValutazione").replaceChildren(nota(notaBilanci));
  if (u.eps12 === null) return $("datiValutazione").replaceChildren(nota("P/E non disponibile: la SEC non fornisce l'utile per azione di questa società in forma leggibile."));
  righe.push(["Utile per azione 12 mesi", eur.format(u.eps12) + " $"]);
  if (u.eps12Prima > 0 && u.eps12 > 0) righe.push(["Sull'anno prima", segno((u.eps12 / u.eps12Prima - 1) * 100) + "%"]);
  const uno = n => n.toLocaleString("it-IT", { maximumFractionDigits: 1 }), corpo = [];
  if (u.eps12 <= 0) note.push("Società in perdita negli ultimi 12 mesi: il P/E non ha significato.");
  else {
    const pe = p / u.eps12, s = bilanci.pe; righe.unshift(["P/E di oggi", uno(pe)]);
    if (s) {
      const quota = s.scala.filter(v => v < pe).length / s.scala.length * 100;
      righe.splice(1, 0, ["P/E mediano", uno(s.mediana)], ["Fascia abituale", `${uno(s.basso)} – ${uno(s.alto)}`]);
      note.push(`Oggi il P/E è più alto che nel ${Math.round(quota)}% dei giorni dal ${new Date(s.dal).toLocaleDateString("it-IT")}.`);
    }
  }
  corpo.push(elenco(righe));
  const mia = posizioni.find(x => x.simbolo === pref.simbolo && x.azione && !x.copia && x.acquisto && x.media);
  if (mia) {
    /* prezzo = utili × P/E, quindi la variazione del prezzo si divide esattamente in queste due parti. */
    const allora = mia.ingressi.map(i => i.ora ? noti(i.ora)?.eps12 : null), utili = allora.every(x => x > 0) ? mia.ingressi.reduce((t, i, n) => t + i.quantita * allora[n], 0) / mia.quantita : null;
    if (utili && u.eps12 > 0) corpo.push(Object.assign(document.createElement("h3"), { textContent: "Dal tuo acquisto" }),
      elenco([["Prezzo", segno((p / mia.media - 1) * 100) + "%"], ["Utili per azione", segno((u.eps12 / utili - 1) * 100) + "%"], ["P/E", segno((p / u.eps12) / (mia.media / utili) * 100 - 100) + "%"]]));
  }
  if (bilanci.estera) note.push("Società estera: il P/E suppone che un'azione quotata in USA valga un'azione della società.");
  $("datiValutazione").replaceChildren(...corpo, ...note.map(nota));
}

/* ---------- Scheda: bilancio completo, documenti, notizie ---------- */
let scheda = "conto", passo = "trimestri", news = null;
const crea = (tag, proprieta = {}, ...figli) => { const e = Object.assign(document.createElement(tag), proprieta); e.append(...figli); return e; };
const collegamento = (testo, url) => crea("a", { textContent: testo, href: /^https?:\/\//.test(url) ? url : "#", target: "_blank", rel: "noopener noreferrer" });
const giornoUTC = t => new Date(t).toLocaleDateString("it-IT", { dateStyle: "short", timeZone: "UTC" });
function cella(v, tipo) {
  if (v === null) return crea("td", { textContent: "–", className: "vuoto" });
  const uno = n => n.toLocaleString("it-IT", { maximumFractionDigits: 1 });
  return crea("td", { className: v < 0 ? "meno" : "", textContent: tipo === "perc" ? uno(v) + "%" : tipo === "volte" ? uno(v) + "×" : tipo === "azione" ? eur.format(v) : compatto.format(v) });
}
/* Barrette dal periodo piu' vecchio al piu' recente. */
function barrette(valori) {
  const v = [...valori].reverse().map(x => x ?? 0), max = Math.max(0, ...v), min = Math.min(0, ...v), ampio = max - min || 1, passo = 84 / v.length, ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg");
  s.setAttribute("viewBox", "0 0 84 22"); s.setAttribute("aria-hidden", "true");
  v.forEach((x, i) => { const r = document.createElementNS(ns, "rect"), h = Math.abs(x) / ampio * 22; for (const [k, val] of Object.entries({ x: i * passo + .5, y: (x >= 0 ? max - x : max) / ampio * 22, width: Math.max(1, passo - 1.5), height: h, fill: x < 0 ? "#ff5c72" : i === v.length - 1 ? "#00d68f" : "#5f6b83" })) r.setAttribute(k, val); s.append(r); });
  return crea("td", {}, s);
}
/* Markdown di Claude in elementi della pagina, sempre come testo: nulla di cio' che scrive puo' diventare codice. */
function inLinea(testo) {
  return testo.split(/(\*\*[^*]+\*\*|\[[^\]]+\])/).filter(Boolean).map(x => x.startsWith("**") && x.length > 4 ? crea("strong", { textContent: x.slice(2, -2) }) : /^\[.+\]$/.test(x) ? crea("span", { className: "fonte", textContent: x }) : x);
}
function daMarkdown(testo) {
  const uscita = [], righe = testo.split(/\r?\n/); let lista = null;
  const celle = r => r.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
  for (let i = 0; i < righe.length; i++) {
    const r = righe[i], t = r.match(/^(#{1,4})\s+(.*)/), v = r.match(/^\s*([-*]|\d+[.)])\s+(.*)/);
    if (v) { const tipo = /\d/.test(v[1]) ? "OL" : "UL"; if (lista?.tagName !== tipo) uscita.push(lista = crea(tipo)); lista.append(crea("li", {}, ...inLinea(v[2]))); continue; }
    if (!r.trim()) continue;
    lista = null;
    if (t) uscita.push(crea(t[1].length > 2 ? "h3" : "h2", {}, ...inLinea(t[2])));
    else if (r.trim().startsWith("|") && /^[\s|:-]+$/.test(righe[i + 1] || "")) {
      const testa = celle(r), corpo = []; for (i += 2; righe[i]?.trim().startsWith("|"); i++) corpo.push(celle(righe[i])); i--;
      uscita.push(crea("table", { className: "tabella" }, crea("thead", {}, crea("tr", {}, ...testa.map(c => crea("th", {}, ...inLinea(c))))), crea("tbody", {}, ...corpo.map(l => crea("tr", {}, ...l.map((c, n) => crea(n ? "td" : "th", {}, ...inLinea(c))))))));
    } else if (!/^\s*-{3,}\s*$/.test(r)) uscita.push(crea("p", {}, ...inLinea(r)));
  }
  return uscita;
}
let analisi = null, analisiScelta = 0, timerAnalisi;
async function caricaAnalisi(opzioni) {
  const mio = giro, simbolo = pref.simbolo; clearTimeout(timerAnalisi);
  try { const prima = analisi?.salvate?.length ? analisi.salvate[0].data : 0, r = await api("analisi", { simbolo, obiettivo: pref.obiettivo }, opzioni); if (mio !== giro) return; analisi = r; if (r.salvate[0]?.data !== prima) analisiScelta = 0; }
  catch (e) { if (mio !== giro) return; analisi = { ...analisi, salvate: analisi?.salvate || [], errore: e.message }; }
  if (analisi.inCorso) timerAnalisi = setTimeout(() => caricaAnalisi(), 3000);
  if (scheda === "analisi" && $("scheda").open) mostraAnalisi();
}
function mostraAnalisi() {
  if (!analisi) return $("corpoScheda").replaceChildren(crea("p", { className: "nota", textContent: "Carico…" }));
  const a = analisi.salvate[analisiScelta], quando = t => new Date(t).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" });
  /* Mentre scrivi il metodo o rileggi un'analisi, l'aggiornamento non deve toglierti testo e posizione. */
  const vecchio = $("metodo"), aperto = vecchio?.closest("details").open, scritto = vecchio?.value, fuoco = document.activeElement === vecchio, inizio = vecchio?.selectionStart, scorri = $("corpoScheda").scrollTop;
  const avvia = crea("button", { id: "avviaAnalisi", disabled: !!analisi.inCorso, textContent: analisi.inCorso ? "Analisi in corso…" : a ? "Rifai l'analisi" : "Analizza con Claude" });
  avvia.onclick = async () => { avvia.disabled = true; if ($("metodo").value !== analisi.metodo) await salvaMetodo(); caricaAnalisi({ method: "PUT" }); };
  const scelta = crea("select", { ariaLabel: "Analisi salvate", hidden: analisi.salvate.length < 2, onchange: e => { analisiScelta = +e.target.value; mostraAnalisi(); $("corpoScheda").scrollTop = 0; } }, ...analisi.salvate.map((x, i) => crea("option", { value: i, textContent: quando(x.data), selected: i === analisiScelta })));
  const metodo = crea("textarea", { id: "metodo", maxLength: 6000, value: scritto ?? analisi.metodo ?? "", ariaLabel: "Il mio metodo" }), esito = crea("span", { className: "fonte" });
  const salvaMetodo = async () => { try { await api("metodo", {}, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ testo: metodo.value }) }); analisi.metodo = metodo.value; esito.textContent = " Salvato."; } catch (e) { esito.textContent = " NON salvato: " + e.message; } };
  const minuti = analisi.inCorso ? Math.floor((Date.now() - analisi.dal) / 1000) : 0;
  $("corpoScheda").replaceChildren(crea("div", { id: "analisi" }, crea("div", { id: "comandiAnalisi" }, avvia, scelta, crea("span", { className: "fonte", textContent: analisi.inCorso ? `${analisi.passo} · ${Math.floor(minuti / 60)}:${String(minuti % 60).padStart(2, "0")}` : a ? `${quando(a.data)} · ${a.modello} · ${a.fonti.join(", ")}` : "" })),
    ...(analisi.errore ? [crea("p", { className: "nota", role: "alert", textContent: analisi.errore })] : []),
    crea("details", { open: aperto ?? !a }, crea("summary", { textContent: "Il mio metodo" }), crea("p", { className: "fonte", textContent: "Le tue regole: Claude le segue in ogni analisi, per tutti i titoli." }), metodo, crea("button", { textContent: "Salva il metodo", onclick: salvaMetodo }), esito),
    ...(a ? daMarkdown(a.testo) : [crea("p", { className: "nota", textContent: "Claude legge bilanci, ultime relazioni, notizie, quadro tecnico e tutto il tuo portafoglio, poi scrive un resoconto. Usa il tuo abbonamento: ogni analisi consuma una parte dei tuoi limiti." })]),
    crea("p", { className: "fonte", textContent: "Resoconto scritto da un'intelligenza artificiale: può sbagliare. Controlla i numeri importanti nelle altre schede." })));
  if (fuoco) { $("metodo").focus(); $("metodo").setSelectionRange(inizio, inizio); }
  $("corpoScheda").scrollTop = scorri;
}
function riempiScheda() {
  attivo("schede", v => v === scheda); attivo("passo", v => v === passo);
  const contabile = ["conto", "patrimoniale", "flussi", "indici"].includes(scheda), corpo = $("corpoScheda"), nota = t => crea("p", { className: "nota", textContent: t });
  $("passo").hidden = !contabile || !bilanci; $("titoloScheda").textContent = bilanci ? `${pref.simbolo} · ${bilanci.nome}` : pref.simbolo;
  if (scheda === "analisi") return mostraAnalisi();
  if (scheda === "notizie") {
    if (!news) return corpo.replaceChildren(nota("Cerco le notizie…"));
    if (news.errore) return corpo.replaceChildren(nota(news.errore));
    return corpo.replaceChildren(...(news.nonRisponde.length ? [nota("Ora non rispondono: " + news.nonRisponde.join(", ") + ".")] : []), ...(news.notizie.length ? [] : [nota("Nessuna notizia recente.")]),
      ...news.notizie.map(n => crea("div", { className: "voce" }, collegamento(n.titolo, n.url), crea("p", { textContent: `${n.fonte} · ${new Date(n.ora).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}${n.sommario && n.sommario !== n.titolo ? " — " + n.sommario : ""}` }))));
  }
  if (!bilanci) return corpo.replaceChildren(nota(notaBilanci));
  if (scheda === "documenti") return corpo.replaceChildren(nota("Documenti ufficiali depositati alla SEC negli ultimi 5 anni, in inglese. Negli allegati trovi comunicati stampa, presentazioni e lettere agli azionisti."),
    ...(bilanci.sito ? [crea("div", { className: "voce" }, collegamento("Sito della società per gli investitori", bilanci.sito))] : []),
    ...bilanci.documenti.map(d => {
      const r = crea("div", { className: "voce" }, collegamento(d.nome, d.url)), b = crea("button", { textContent: "Allegati" });
      b.onclick = async () => {
        b.disabled = true; b.textContent = "Cerco…";
        try { const l = await api("allegati", { simbolo: pref.simbolo, id: d.id }); b.remove(); r.append(l.length ? crea("ul", {}, ...l.map(x => crea("li", {}, collegamento(x.nome, x.url)))) : crea("p", { textContent: "Nessun allegato per gli investitori." })); }
        catch (e) { b.disabled = false; b.textContent = "Riprova"; b.title = e.message; }
      };
      r.append(b, crea("p", { textContent: `${giornoUTC(d.data)} · modulo ${d.modulo}` })); return r;
    }));
  const p = bilanci.prospetti[passo], righe = p[scheda];
  if (!p.fini.length || !righe.length) return corpo.replaceChildren(nota("Nessun dato per questa vista."));
  corpo.replaceChildren(crea("table", { className: "tabella" }, crea("thead", {}, crea("tr", {}, crea("th", { textContent: passo === "anni" ? "Anno chiuso il" : "Trimestre chiuso il" }), crea("th", { textContent: "Andamento" }), ...p.fini.map(f => crea("th", { textContent: giornoUTC(f) })))),
    crea("tbody", {}, ...righe.map(r => crea("tr", {}, crea("th", { textContent: r.nome, scope: "row" }), barrette(r.valori), ...r.valori.map(v => cella(v, r.tipo)))))),
    nota(`Importi in ${bilanci.valuta}. Mln = milioni, Mld = miliardi. "–" significa che la società non pubblica la voce in forma leggibile. Il quarto trimestre è ricavato dall'anno meno i primi nove mesi. Fonte: SEC.`));
}
async function apriScheda(quale) {
  if (quale) scheda = quale;
  if (!$("scheda").open) $("scheda").showModal();
  riempiScheda(); $("corpoScheda").scrollTop = 0;
  if (scheda === "analisi") return caricaAnalisi();
  if (scheda !== "notizie" || (news && !news.errore && Date.now() - news.letto < 300000)) return;
  const mio = giro;
  try { const r = await api("notizie", { simbolo: pref.simbolo }); if (mio !== giro) return; news = { ...r, letto: Date.now() }; } catch (e) { if (mio !== giro) return; news = { errore: e.message }; }
  if (scheda === "notizie") riempiScheda();
}
$("apriScheda").onclick = () => apriScheda(["notizie", "analisi"].includes(scheda) ? "conto" : null);
$("apriAnalisi").onclick = () => apriScheda("analisi");
$("apriNotizie").onclick = () => apriScheda("notizie");
$("schede").onclick = e => { if (e.target.dataset.v) apriScheda(e.target.dataset.v); };
$("passo").onclick = e => { if (e.target.dataset.v) { passo = e.target.dataset.v; riempiScheda(); } };
$("chiudiScheda").onclick = () => $("scheda").close();
$("scheda").onclick = e => { if (e.target === $("scheda")) $("scheda").close(); };

/* ---------- Disegni ---------- */
const miei = () => g.getOverlays({ groupId: "disegni" }).filter(o => o.id !== inCorso);
let contesto = null, attesa = null;
function fotografa() {
  return miei().map(o => ({ name: o.name, points: o.points.map(({ timestamp, value }) => ({ timestamp, value })), styles: o.styles || undefined,
    extendData: o.name.startsWith("vp") ? { righe: o.extendData.righe, area: o.extendData.area, da: o.extendData.da, a: o.extendData.a, giornaliero: o.extendData.giornaliero, linee: o.extendData.linee, asta: !!o.extendData.asta, larghezza: o.extendData.larghezza, colori: o.extendData.colori } : { aspetto: o.extendData.aspetto } }));
}
async function scrivi() {
  if (!attesa) return;
  clearTimeout(attesa.timer);
  const { dove, disegni } = attesa; attesa = null;
  try {
    await api("disegni", dove, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(disegni), keepalive: true });
    $("salvato").textContent = `${disegni.length} ${disegni.length === 1 ? "disegno salvato" : "disegni salvati"} per ${dove.simbolo}`;
    if (avvisi) caricaAvvisi(); /* l'elenco degli avvisi si legge dai disegni salvati */
  } catch (e) {
    $("salvato").textContent = "NON salvato: " + e.message + ". Riprovo.";
    if (!attesa) attesa = { dove, disegni, timer: setTimeout(scrivi, 5000) };
  }
}
function salva() {
  if (ripristino || !contesto) return;
  if (attesa) clearTimeout(attesa.timer);
  attesa = { dove: contesto, disegni: fotografa(), timer: setTimeout(scrivi, 300) };
  $("salvato").textContent = "Salvataggio…";
}
addEventListener("pagehide", scrivi);

/* Un clic sopra la barra dei prezzi non ha una data: il punto va al bordo destro del grafico. */
function sistemaPunti(o) {
  if (o.points.every(p => p.timestamp != null)) return;
  const x = g.getSize("candle_pane", "main").width - 1, [bordo] = g.convertFromPixel([{ x, y: 0 }], { paneId: "candle_pane" });
  g.overrideOverlay({ id: o.id, points: o.points.map(p => p.timestamp != null ? { ...p } : { timestamp: bordo.timestamp, dataIndex: bordo.dataIndex, value: p.value }) });
}
let fermi = null;
const eventi = {
  onDrawEnd: ({ overlay }) => { if (inCorso === overlay.id) inCorso = null; strumento(null); setTimeout(() => { const o = trova(overlay.id); if (o) sistemaPunti(o); intervallo(overlay.id); mostra(overlay.id); if (["casella", "avviso"].includes(overlay.name)) $("testo").focus(); salva(); }); }, /* mostra: la matita non viene selezionata da sola */
  onPressedMoveStart: ({ overlay }) => { fermi = overlay.points.map(p => ({ ...p })); },
  onPressedMoving: ({ overlay, figure }) => {
    /* La libreria sposta l'intero disegno: se hai preso un bordo, rimetto a posto l'altro. */
    const i = overlay.name === "vpIntervallo" && figure?.key?.startsWith("bordo") ? +figure.key.slice(5) : null;
    if (i !== null && fermi) g.overrideOverlay({ id: overlay.id, points: overlay.points.map((p, n) => n === i ? { ...p, value: fermi[n].value } : { ...fermi[n] }) });
     if (overlay.name.startsWith("vp")) intervallo(overlay.id); /* barre, POC e sviluppo seguono il mouse */
  },
  onPressedMoveEnd: ({ overlay }) => { intervallo(overlay.id); salva(); },
  onSelected: ({ overlay }) => mostra(overlay.id), onDeselected: () => mostra(null),
  onRightClick: e => e.preventDefault?.(),
  onRemoved: ({ overlay }) => { if (inCorso === overlay.id) inCorso = null; if (scelto === overlay.id) mostra(null); setTimeout(salva); }
};
const DURATA = { M5: 300000, M15: 900000, M30: 1800000, H4: 4 * 3600000, D: 86400000, W: 7 * 86400000 };
/* Fine della candela che inizia a ts: i mesi non durano tutti uguale. */
const fineCandela = ts => pref.tf === "M" ? inizioCandela(ts + 33 * 86400000, "M") : ts + DURATA[pref.tf];
const trova = id => g.getOverlays({ id })[0];
/* Fissa l'intervallo reale (non quello delle candele): cosi' il profilo non cambia passando da W a D. */
function intervallo(id) {
  const o = trova(id); if (!o?.name.startsWith("vp")) return;
  const t = o.points.map(p => p.timestamp).sort((a, b) => a - b);
  let a = null;
  if (o.name === "vpIntervallo") { const i = dati.findIndex(d => d.timestamp > t[1]); a = i < 0 ? fineCandela(t[1]) : dati[i].timestamp; }
  g.overrideOverlay({ id, extendData: { ...o.extendData, da: t[0], a, giornaliero: !INTRAGIORNO.includes(pref.tf) } });
  profilo(id);
}
/* Con 23 ore la candela giornaliera inizia alle 21:00 della sera prima, anche se porta la data del giorno. */
const limiti = (da, a, giornaliero) => { const s = giornaliero && pref.ore === "estesa" ? 3 * 3600000 : 0; return { ore: pref.ore, da: da - s, ...(a ? { a: a - s } : {}) }; };
/* Un calcolo alla volta per disegno: se nel frattempo lo sposti ancora, alla fine riparte con l'ultima posizione. */
const inCalcolo = new Map();
async function profilo(id) {
  const o = trova(id); if (!o) return;
  if (inCalcolo.has(id)) { inCalcolo.set(id, true); return; }
  inCalcolo.set(id, false);
  const { da, a, righe, area, giornaliero, asta } = o.extendData, mio = giro;
  let p = null, errore = null;
  try { p = await api("profilo", { simbolo: pref.simbolo, ...limiti(da, a, giornaliero), righe, area, asta: asta ? 1 : 0, tf: pref.tf }); } catch (e) { errore = e.message; }
  const ancora = inCalcolo.get(id), ora = trova(id); inCalcolo.delete(id);
  if (!ora || mio !== giro) return;
  /* La libreria fonde gli elenchi vecchi con i nuovi: senza svuotare prima, un profilo piu' corto terrebbe in coda pezzi del precedente. */
  g.overrideOverlay({ id, extendData: { profilo: null } });
  g.overrideOverlay({ id, extendData: { ...ora.extendData, profilo: p, errore } });
  if (scelto === id) mostra(id);
  if (ancora) profilo(id);
}
function strumento(nome) { for (const b of document.querySelectorAll("[data-s]")) b.classList.toggle("on", b.dataset.s === nome); }
const viaMisura = () => { if (g.getOverlays({ groupId: "misura" }).some(o => o.id !== inCorso)) g.removeOverlay({ groupId: "misura" }); };
$("grafico").addEventListener("pointerdown", viaMisura, true);
function annulla() { viaMisura(); if (inCorso) { const id = inCorso; inCorso = null; ripristino = true; g.removeOverlay({ id }); ripristino = false; } strumento(null); }
$("strumenti").addEventListener("click", e => {
  const s = e.target.dataset.s; if (!s || !pronto) return;
  const gia = e.target.classList.contains("on"); annulla(); if (gia) return;
  strumento(s);
  if (s === "righello") { inCorso = g.createOverlay({ name: s, groupId: "misura", paneId: "candle_pane", styles: stili({ ...ASPETTO0, colore: "#9aa5bb" }), onDrawEnd: ({ overlay }) => { inCorso = null; strumento(null); setTimeout(() => { const o = trova(overlay.id); if (o) sistemaPunti(o); }); }, onRightClick: e => e.preventDefault?.() }); return; }
  const base = structuredClone(predefinito(s)), aspetto = completa({ ...PROPRI[s], ...base });
  inCorso = g.createOverlay({ name: s, groupId: "disegni", paneId: "candle_pane", ...eventi, ...(s.startsWith("vp") ? { extendData: { ...VP0, linee: { ...LINEE }, ...base } } : { styles: stili(aspetto), extendData: { aspetto } }), ...(s === "rettangolo" ? { zLevel: -1 } : {}) });
});
const chiaro = hex => { const n = parseInt(hex.slice(1), 16); return (n >> 16) * .299 + (n >> 8 & 255) * .587 + (n & 255) * .114 > 140; };
function stili({ colore: c, spessore: n, tratto }) {
  return { line: { color: c, size: n, style: tratto === "piena" ? "solid" : "dashed", dashedValue: tratto === "punteggiata" ? [n, 2 * n + 1] : [4 + 2 * n, 3 + n] },
    point: { color: c, activeColor: c }, text: { color: chiaro(c) ? "#10141f" : "#ffffff", backgroundColor: c, borderColor: c } }; /* etichette sugli assi */
}
function mostra(id) {
  /* Senza un disegno scelto, il pannello serve per il profilo dell'area visibile (se acceso). */
  /* Cambiando disegno chiudo prima il campo aperto: cio' che stavi scrivendo resta a quello di prima. */
  if ((id || null) !== scelto && $("scelto").contains(document.activeElement)) document.activeElement.blur();
  const disegno = id && trova(id), o = disegno || (pref.visibile && g.getOverlays({ groupId: "visibile" })[0]);
  scelto = disegno ? id : null; $("scelto").hidden = !o; if (!o) return;
  $("elimina").hidden = !disegno;
  const vp = o.name.startsWith("vp"), e = o.extendData;
  $("titoloScelto").textContent = NOMI[o.name]; $("opzioniVp").hidden = !vp; $("opzioniLinea").hidden = vp;
  elencoModelli();
  if (!vp) return mostraAspetto(o.name, e.aspetto);
  $("aiutoVp").hidden = o.name !== "vpIntervallo"; $("fissaFine").hidden = o.name !== "vpAncorato";
  metti("lunga", e.larghezza ?? (o.name === "vpVisibile" ? LARGA_VISIBILE : VP0.larghezza));
  $("asta").checked = !!e.asta;
  for (const c of $("linee").querySelectorAll("input")) if (c.dataset.l) c.checked = !!(e.linee || LINEE)[c.dataset.l]; else c.value = { ...TINTE, ...e.colori }[c.dataset.c];
  if (document.activeElement !== $("righe")) $("righe").value = e.righe;
  if (document.activeElement !== $("valore")) $("valore").value = e.area;
  const voci = e.profilo ? [["POC", eur.format(e.profilo.poc)], ["VAH", eur.format(e.profilo.vah)], ["VAL", eur.format(e.profilo.val)], ["Volume", compatto.format(e.profilo.totale)], ["Calcolato su", { "1Min": "1 min", "5Min": "5 min", "30Min": "30 min", misto: "30 min + giornaliere" }[e.profilo.dettaglio]], ["Asta chiusura", e.profilo.asta === null ? "dato non disponibile" : e.profilo.asta ? "inclusa" : "esclusa"]] : [["", e.errore || "Calcolo…"]];
  $("livelli").replaceChildren(...voci.flatMap(([a, b]) => { const t = document.createElement("dt"), d = document.createElement("dd"); t.textContent = a; d.textContent = b; return [t, d]; }));
}
/* Non riscrive un campo mentre lo stai usando. */
const metti = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
/* Campo numerico: vale subito mentre scrivi o usi le freccette; uscendo riporta nei limiti. */
function numero(id, applica) {
  const c = $(id); let prima = "";
  c.addEventListener("focus", () => { prima = c.value; });
  c.addEventListener("input", () => { if (c.value !== "" && +c.value >= +c.min && +c.value <= +c.max) applica(Math.round(+c.value)); });
  c.addEventListener("change", () => { const v = Math.round(Math.min(+c.max, Math.max(+c.min, +(c.value === "" ? prima : c.value)))); c.value = v; applica(v); });
}
/* Impostazioni di un volume profile: del disegno scelto oppure, se non ce n'e', di quello dell'area visibile. */
function cambiaVp(nuovo, ricalcola) {
  const o = scelto ? trova(scelto) : g.getOverlays({ groupId: "visibile" })[0]; if (!o?.name.startsWith("vp")) return;
  g.overrideOverlay({ id: o.id, extendData: { ...o.extendData, ...nuovo } });
  if (scelto) { if (ricalcola) profilo(o.id); salva(); } else { pref.vp = { ...pref.vp, ...nuovo }; ricorda(); if (ricalcola) visibile(); }
  return trova(o.id);
}
for (const [campo, chiave] of [["righe", "righe"], ["valore", "area"]]) $(campo).addEventListener("change", ev => {
  const c = ev.target, v = Math.round(Math.min(+c.max, Math.max(+c.min, +c.value || VP0[chiave]))); c.value = v;
  cambiaVp({ [chiave]: v }, true);
});
numero("lunga", v => cambiaVp({ larghezza: v }));
$("asta").addEventListener("change", ev => cambiaVp({ asta: ev.target.checked }, true));
const vpScelto = () => (scelto ? trova(scelto) : g.getOverlays({ groupId: "visibile" })[0])?.extendData || {};
$("linee").addEventListener("input", ev => {
  const { l, c } = ev.target.dataset;
  if (l) cambiaVp({ linee: { ...LINEE, ...vpScelto().linee, [l]: ev.target.checked } });
  if (c) cambiaVp({ colori: { ...TINTE, ...vpScelto().colori, [c]: ev.target.value } });
});

/* Aspetto degli altri disegni: colore, tratto, spessore e, per il rettangolo, interno. */
function cambiaAspetto(nuovo) {
  const o = scelto && trova(scelto); if (!o || o.name.startsWith("vp")) return;
  const prima = o.extendData.aspetto, aspetto = { ...prima, ...nuovo };
  /* Interno e testo seguono la linea finche' non gli dai un colore loro. */
  if (nuovo.colore && !nuovo.sfondo && prima.sfondo === prima.colore) aspetto.sfondo = nuovo.colore;
  if (nuovo.colore && !nuovo.coloreTesto && prima.coloreTesto === prima.colore) aspetto.coloreTesto = nuovo.colore;
  g.overrideOverlay({ id: o.id, styles: stili(aspetto), extendData: { aspetto } }); mostraAspetto(o.name, aspetto); salva();
}
function mostraAspetto(nome, a) {
  $("colore").value = a.colore; metti("spessore", a.spessore); attivo("tratto", v => v === a.tratto);
  const casella = nome === "casella", avviso = nome === "avviso";
  $("spessore").min = casella ? 0 : 1; $("spessore").title = casella ? "0 = senza bordo" : ""; $("verticale").hidden = $("orizzontale").hidden = casella || avviso; $("testo").placeholder = avviso ? "Nota da scrivere nell'avviso" : "Scrivi qui il testo";
  $("rigaAvvisa").hidden = !CON_AVVISO.includes(nome); $("avvisa").checked = a.avvisa !== false;
  $("opzioniSfondo").hidden = nome !== "rettangolo" && !casella; $("rigaEstendi").hidden = casella; $("estendi").checked = a.estendi; $("sfondo").value = a.sfondo; metti("riempi", a.riempi);
  metti("testo", a.testo); metti("dimensione", a.dimensione); $("coloreTesto").value = a.coloreTesto; attivo("verticale", v => v === a.verticale); attivo("orizzontale", v => v === a.orizzontale);
}
for (const c of COLORI) { const b = document.createElement("button"); b.style.background = c; b.setAttribute("aria-label", "Colore " + c); b.onclick = () => cambiaAspetto({ colore: c }); $("colori").append(b); }
$("colore").oninput = e => cambiaAspetto({ colore: e.target.value });
$("sfondo").oninput = e => cambiaAspetto({ sfondo: e.target.value });
$("avvisa").onchange = e => cambiaAspetto({ avvisa: e.target.checked });
$("estendi").onchange = e => cambiaAspetto({ estendi: e.target.checked });
numero("spessore", v => cambiaAspetto({ spessore: v }));
numero("riempi", v => cambiaAspetto({ riempi: v }));
numero("dimensione", v => cambiaAspetto({ dimensione: v }));
$("testo").oninput = e => cambiaAspetto({ testo: e.target.value });
$("testo").onkeydown = e => { if (e.key === "Escape") e.target.blur(); };
$("coloreTesto").oninput = e => cambiaAspetto({ coloreTesto: e.target.value });
for (const c of ["verticale", "orizzontale"]) $(c).onclick = e => { const v = e.target.dataset.v; if (v) cambiaAspetto({ [c]: v }); };
$("tratto").onclick = e => { const v = e.target.dataset.v; if (v) cambiaAspetto({ tratto: v }); };

/* ---------- Template: per strumento, validi su ogni titolo e timeframe ---------- */
const famiglia = nome => nome.startsWith("vp") ? "vp" : nome; /* i volume profile condividono i template */
const oggettoScelto = () => scelto ? trova(scelto) : g.getOverlays({ groupId: "visibile" })[0];
const predefinito = nome => { const m = modelli[famiglia(nome)]; return m?.lista.find(x => x.nome === m.predefinito)?.dati || {}; };
function elencoModelli() {
  const o = oggettoScelto(); if (!o) return;
  const m = modelli[famiglia(o.name)] || { lista: [] };
  const bottone = (textContent, title, onclick, className = "") => Object.assign(document.createElement("button"), { textContent, title, ariaLabel: title, onclick, className });
  $("listaModelli").replaceChildren(...m.lista.map(x => {
    const r = document.createElement("div"), base = m.predefinito === x.nome; r.className = "modello";
    r.append(bottone(x.nome, `Applica ${x.nome}`, () => applicaModello(x.dati)),
      bottone(base ? "★" : "☆", base ? `${x.nome}: usato per i nuovi disegni. Clicca per togliere` : `Usa ${x.nome} per i nuovi disegni`, () => modificaModelli(v => { v.predefinito = v.predefinito === x.nome ? null : x.nome; }), "stella" + (base ? " on" : "")),
      bottone("×", `Elimina ${x.nome}`, () => { if (confirm(`Eliminare il template "${x.nome}"?`)) modificaModelli(v => { v.lista = v.lista.filter(y => y.nome !== x.nome); if (v.predefinito === x.nome) v.predefinito = null; }); }));
    return r;
  }));
  $("notaModelli").textContent = m.lista.length ? "Clicca un nome per applicarlo. Con la stella vale per i nuovi disegni." : "Salva l'aspetto attuale per riusarlo su qualsiasi titolo.";
}
function applicaModello(dati) {
  const o = oggettoScelto(); if (!o) return;
  if (!o.name.startsWith("vp")) {
    /* Il testo del template riempie solo un disegno che non ne ha: quello che hai scritto non si perde. */
    const { testo: attuale, estendi } = o.extendData.aspetto; return cambiaAspetto({ ...completa(dati), estendi: dati.estendi ?? estendi, testo: attuale?.trim() ? attuale : dati.testo || "" });
  }
  const { larghezza, ...resto } = structuredClone(dati);
  /* Nell'area visibile la lunghezza e' riferita allo schermo: resta quella scelta li'. */
  cambiaVp(o.name === "vpVisibile" || larghezza === undefined ? resto : { ...resto, larghezza }, true); mostra(scelto);
}
/* Rilegge prima di scrivere: cosi' due schede aperte non si cancellano i template a vicenda. */
async function modificaModelli(cambia) {
  const o = oggettoScelto(); if (!o) return;
  const strumento = famiglia(o.name);
  try {
    const tutti = await api("modelli"), v = tutti[strumento] || { predefinito: null, lista: [] };
    cambia(v); await api("modelli", { strumento }, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v) });
    modelli = { ...tutti, [strumento]: v }; elencoModelli(); return true;
  } catch (e) { $("notaModelli").textContent = "NON salvato: " + e.message; }
}
$("nuovoModello").onsubmit = async ev => {
  ev.preventDefault();
  const nome = $("nomeModello").value.trim(), o = oggettoScelto(); if (!o) return;
  if (!nome) { $("notaModelli").textContent = "Scrivi un nome per il template."; $("nomeModello").focus(); return; }
  const e = o.extendData, dati = structuredClone(o.name.startsWith("vp")
    ? { righe: e.righe, area: e.area, asta: !!e.asta, linee: { ...LINEE, ...e.linee }, colori: { ...TINTE, ...e.colori }, ...(o.name === "vpVisibile" ? {} : { larghezza: e.larghezza ?? VP0.larghezza }) } : e.aspetto);
  const c = v => { const x = v.lista.find(y => y.nome === nome); if (x) x.dati = dati; else v.lista.push({ nome, dati }); };
  if ((modelli[famiglia(o.name)]?.lista || []).some(x => x.nome === nome) && !confirm(`"${nome}" esiste già: lo aggiorno?`)) return;
  if (await modificaModelli(c)) { $("nomeModello").value = ""; $("nomeModello").blur(); $("notaModelli").textContent = `"${nome}" salvato.`; }
};
/* Da "fino a oggi" a "da… a…": la fine parte dall'ultima candela e poi si trascina. */
$("fissaFine").onclick = () => {
  const o = scelto && trova(scelto); if (o?.name !== "vpAncorato") return;
  const { righe, area, linee, asta, larghezza, colori } = o.extendData, inizio = { timestamp: o.points[0].timestamp, value: o.points[0].value }, u = dati.at(-1);
  g.removeOverlay({ id: o.id });
  const id = g.createOverlay({ name: "vpIntervallo", groupId: "disegni", paneId: "candle_pane", ...eventi, points: [inizio, { timestamp: u.timestamp, value: inizio.value }], extendData: { righe, area, linee, asta, larghezza, colori } });
  intervallo(id); mostra(id); salva();
};
const elimina = () => { if (scelto) g.removeOverlay({ id: scelto }); };
$("elimina").onclick = elimina;
$("svuota").onclick = () => { annulla(); const n = miei().length; if (n && confirm(`Eliminare ${n} disegni da ${pref.simbolo}?`)) { g.removeOverlay({ groupId: "disegni" }); mostra(null); salva(); } };
addEventListener("keydown", e => {
  if ($("scheda").open) return;
  if (document.activeElement?.matches("input:not([type=checkbox],[type=range],[type=color]),select,textarea")) return;
  if (e.key === "Escape") annulla(); if (e.key === "Delete") elimina();
});

/* VP dell'area visibile: si ricalcola quando il grafico si ferma. Non e' un disegno. */
let timerVisibile, giroVisibile = 0;
function visibile() {
  clearTimeout(timerVisibile);
  if (!pref.visibile) { giroVisibile++; $("vpVisibile").ariaBusy = "false"; g.removeOverlay({ groupId: "visibile" }); if (!scelto) mostra(null); return; }
  timerVisibile = setTimeout(async () => {
    const n = ++giroVisibile, mio = giro, r = g.getVisibleRange(), i = Math.max(0, r.from), f = Math.min(dati.length, r.to);
    if (!pronto || f <= i) return;
    $("vpVisibile").ariaBusy = "true";
    try {
      const a = dati[f]?.timestamp, p = await api("profilo", { simbolo: pref.simbolo, ...limiti(dati[i].timestamp, a, !INTRAGIORNO.includes(pref.tf)), righe: pref.vp.righe, area: pref.vp.area, asta: pref.vp.asta ? 1 : 0, tf: pref.tf });
      if (n !== giroVisibile || mio !== giro) return;
      g.removeOverlay({ groupId: "visibile" });
      g.createOverlay({ name: "vpVisibile", groupId: "visibile", paneId: "candle_pane", lock: true, zLevel: -1, points: [dati[i], dati[f - 1]].map(d => ({ timestamp: d.timestamp, value: d.close })), extendData: { ...pref.vp, profilo: p } });
      if (!scelto) mostra(null);
    } catch (e) { if (n === giroVisibile) avvisa(e.message); }
    finally { if (n === giroVisibile) $("vpVisibile").ariaBusy = "false"; }
  }, 450);
}
g.subscribeAction("onVisibleRangeChange", () => { if (pref.visibile) visibile(); });
$("vpVisibile").onclick = () => { pref.visibile = !pref.visibile; $("vpVisibile").classList.toggle("on", pref.visibile); ricorda(); visibile(); };

/* ---------- Apertura di un titolo ---------- */
let avvisoEsempio = "";
function avvisa(t) { const x = [avvisoEsempio, t].filter(Boolean).join(" · "); $("avviso").textContent = x; $("avviso").hidden = !x; }
/* Ogni clic su un simbolo passa da qui: apre il grafico grande anche partendo dalla griglia. */
function vai(s) { if (s === pref.simbolo && !griglia.aperta() && pronto) return; pref.simbolo = s; apri(); }
const ricarica = () => griglia.aperta() ? griglia.apri() : apri();
async function apri() {
  griglia.chiudi(); const mio = ++giro; pronto = false;
  annulla(); mostra(null); scrivi(); contesto = null; chiusura = null; prezzoOra = null; bilanci = null; news = null; analisi = null; analisiScelta = 0; spy = new Map(); disegnaPE(); disegnaMercato();
  $("simbolo").value = pref.simbolo; $("prezzo").textContent = "–"; $("variazione").textContent = ""; $("fonte").textContent = "";
  attivo("tf", v => v === pref.tf); attivo("ore", v => v === pref.ore); attivo("tipo", v => v === pref.tipo); segnaVolumi();
  $("messaggio").hidden = false; $("messaggio").textContent = `Carico ${pref.simbolo}… La prima volta che apri un titolo possono servire alcuni secondi.`;
  ricorda();
  try {
    const r = await api("candele", { simbolo: pref.simbolo, tf: pref.tf, ore: pref.ore });
    const dove = { simbolo: pref.simbolo, esempio: r.esempio ? "1" : "0" }, disegni = await api("disegni", dove);
    if (mio !== giro) return;
    ripristino = true;
    g.removeOverlay(); dati = r.candele; esempio = r.esempio; chiusura = r.chiusura || null;
    const stesso = g.getSymbol()?.ticker === pref.simbolo && g.getPeriod()?.type === PERIODI[pref.tf].type && g.getPeriod().span === PERIODI[pref.tf].span;
    if (stesso) g.resetData();
    else { g.setSymbol({ ticker: pref.simbolo, pricePrecision: 2, volumePrecision: 0 }); g.setPeriod(PERIODI[pref.tf]); }
    for (const d of disegni) {
      /* Disegni fatti prima delle 200 righe predefinite: aggiornati una volta sola. */
      if (d.name.startsWith("vp") && !d.extendData.linee) { if (d.extendData.righe === 48) d.extendData.righe = 200; d.extendData.linee = { ...LINEE }; }
      /* Una fine va sempre fissata, altrimenti l'intervallo si allungherebbe con i giorni. */
      if (d.name === "vpIntervallo" && !d.extendData.a) d.extendData.a = Math.max(...d.points.map(p => p.timestamp)) + (d.extendData.giornaliero === false ? DURATA.H4 : DURATA.D);
      /* I disegni di prima avevano solo il colore. */
      const vp = d.name.startsWith("vp"), vecchio = d.styles?.line?.color || ASPETTO0.colore, aspetto = completa(d.extendData?.aspetto, vecchio);
      /* I rettangoli fatti prima dell'estensione restano come li avevi disegnati. */
      if (!vp && d.extendData?.aspetto?.estendi === undefined) aspetto.estendi = false;
      const id = g.createOverlay({ ...d, ...(vp ? {} : { styles: stili(aspetto) }), ...(d.name === "rettangolo" ? { zLevel: -1 } : {}), groupId: "disegni", paneId: "candle_pane", ...eventi, extendData: vp ? { ...VP0, ...d.extendData } : { aspetto } });
      if (id && vp) profilo(id);
    }
    /* Gli eventi della libreria arrivano anche in differita: riattivo il salvataggio dopo. */
    await new Promise(r => setTimeout(r, 50));
    if (mio !== giro) return;
    ripristino = false; contesto = dove; pronto = true;
    $("salvato").textContent = disegni.length ? `${disegni.length} ${disegni.length === 1 ? "disegno ripristinato" : "disegni ripristinati"} per ${pref.simbolo}` : "Nessun disegno: quelli che fai si salvano da soli.";
    avvisoEsempio = esempio ? "DATI DI ESEMPIO: prezzi e volumi inventati finché non inserisci le chiavi Alpaca" : ""; avvisa();
    $("messaggio").hidden = true;
    disegnaPosizioni(); visibile(); aggiornaPrezzo(); notaEma(); caricaMercato(mio); caricaBilanci(mio);
  } catch (e) { if (mio === giro) $("messaggio").textContent = e.message; }
}

/* Dentro la giornata le candele nate dal prezzo vivo sono approssimate e mancano quelle passate a pagina nascosta: ogni 5 minuti e al ritorno si rileggono.
   Non mentre disegni o guardi il passato, per non spostarti il grafico. */
async function rinfresca() {
  if (!pronto || document.hidden || griglia.aperta() || inCorso || !INTRAGIORNO.includes(pref.tf) || g.getVisibleRange().to < dati.length) return;
  const mio = giro;
  try {
    const r = await api("candele", { simbolo: pref.simbolo, tf: pref.tf, ore: pref.ore }); if (mio !== giro || inCorso || !pronto || g.getVisibleRange().to < dati.length) return;
    const destra = g.getOffsetRightDistance(); dati = r.candele; g.resetData(); g.setOffsetRightDistance(destra); aggiornaPrezzo();
  } catch {} /* restano le candele di prima */
}
setInterval(rinfresca, 300000);
let nascosta = 0; document.addEventListener("visibilitychange", () => { if (document.hidden) nascosta = Date.now(); else if (Date.now() - nascosta > 60000) rinfresca(); });

/* ---------- Prezzo in tempo reale ---------- */
/* Variazione dall'ultima chiusura ufficiale e, fuori dalla seduta, linea del prezzo attuale sul grafico. */
function adesso(p) {
  const v = chiusura ? (p.prezzo / chiusura.valore - 1) * 100 : null, s = $("variazione");
  s.textContent = v === null ? "" : segno(v) + "%"; s.className = v < 0 ? "giu" : "su";
  s.title = chiusura ? "Dalla chiusura del " + new Date(chiusura.giorno).toLocaleDateString("it-IT") : "";
  prezzoVivo(g, dati.at(-1).timestamp, !esempio && pref.ore === "seduta" && !inSeduta(p.ora || Date.now()) ? p.prezzo : null, v);
}
let prezzoInVolo = false;
async function aggiornaPrezzo() {
  if (!pronto || document.hidden || prezzoInVolo) return;
  prezzoInVolo = true; const mio = giro;
  try {
    const p = await api("prezzo", { simbolo: pref.simbolo }); if (mio !== giro) return;
    avvisa(p.avviso);
    if (!p.fonte) { $("prezzo").textContent = eur.format(dati.at(-1).close); $("fonte").textContent = esempio ? "ultima chiusura di esempio" : "ultima chiusura"; return; }
    $("prezzo").textContent = eur.format(p.prezzo) + " $";
    const quando = p.ora ? new Date(p.ora).toLocaleTimeString("it-IT") : "";
    $("fonte").textContent = `${p.fonte}${p.denaro ? ` ${eur.format(p.denaro)} / ${eur.format(p.lettera)}` : ""} · ${p.ritardato ? "fino a 1 min di ritardo" : quando + (p.ora ? " · " + fase(p.ora) : "")}`;
    if (p.prezzo !== prezzoOra) { prezzoOra = p.prezzo; if (bilanci) mostraValutazione(); }
    adesso(p);
    /* Le candele contengono solo la seduta regolare; mai prezzi veri sopra candele finte. */
    const u = dati.at(-1);
    if (!esempio && live && p.ora && inSeduta(p.ora, pref.ore === "estesa") && !p.ritardato) {
      const t = inizioCandela(p.ora, pref.tf, pref.ore === "estesa");
      if (t === u.timestamp) { u.close = p.prezzo; u.high = Math.max(u.high, p.prezzo); u.low = Math.min(u.low, p.prezzo); live({ ...u }); }
      else if (t > u.timestamp) { const n = { timestamp: t, open: p.prezzo, high: p.prezzo, low: p.prezzo, close: p.prezzo, volume: 0 }; dati.push(n); live({ ...n }); }
    }
  } catch (e) { if (mio === giro) avvisa(e.message); } finally { prezzoInVolo = false; }
}
setInterval(aggiornaPrezzo, 1000);

/* ---------- Posizioni eToro ---------- */
const segno = v => (v > 0 ? "+" : "") + eur.format(v);
/* Prezzo a cui la posizione rende la percentuale scelta (gli short guadagnano scendendo). Le copiate le chiude chi copi. */
const uscita = p => p.copia || !p.corsa ? null : p.media + (p.acquisto ? 1 : -1) * p.corsa * pref.obiettivo / 100;
const resa = p => p.risultato !== null && p.investito ? p.risultato / p.investito * 100 : null;
const raggiunto = p => resa(p) !== null && resa(p) >= pref.obiettivo;
const quote = n => n.toLocaleString("it-IT", { maximumFractionDigits: 4 });
const ACQUISTO = "#a855f7", CHIUSA = "#9aa5bb"; /* viola: il verde si confondeva con le candele */
const quando = t => new Date(t).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Rome" });
let chiuse = [];
const resaChiusa = t => t.investito > 0 && t.risultato != null ? ` (${segno(t.risultato / t.investito * 100)}%)` : "";
function disegnaPosizioni() {
  g.removeOverlay({ groupId: "posizioni" });
  if (esempio || !pronto) return; /* sulle candele finte il tuo prezzo di carico sarebbe fuorviante */
  for (const t of chiuse) {
    if (!t.azione || t.copia || t.simbolo !== pref.simbolo) continue;
    const inizio = inizioCandela(t.aperta, pref.tf, pref.ore === "estesa"), c = dati.findLast(d => d.timestamp <= inizio); if (!c) continue;
    const evidenzia = aperto => ({ overlay }) => g.overrideOverlay({ id: overlay.id, extendData: { ...overlay.extendData, aperto } });
    g.createOverlay({ name: "ingresso", groupId: "posizioni", paneId: "candle_pane", lock: true, zLevel: 2, points: [{ timestamp: c.timestamp, value: t.entrata }], onMouseEnter: evidenzia(true), onMouseLeave: evidenzia(false),
      extendData: { aperto: false, colore: CHIUSA, testo: `${t.acquisto ? "Acquisto" : "Short"} del ${quando(t.aperta)}\n${quote(t.quantita)} azioni a ${eur.format(t.entrata)} $\nChiusa il ${quando(t.chiusa)} a ${eur.format(t.uscita)} $\nRisultato ${segno(t.risultato)} $${resaChiusa(t)}` } });
  }
  for (const p of posizioni.filter(p => p.azione && p.simbolo === pref.simbolo && p.media)) {
    const comune = { groupId: "posizioni", paneId: "candle_pane", lock: true }, ultimo = dati.at(-1).timestamp, n = p.ingressi.length, meta = uscita(p);
    if (meta > 0) g.createOverlay({ name: "posizione", ...comune, points: [{ timestamp: ultimo, value: meta }], extendData: { testo: `+${pref.obiettivo}% ${eur.format(meta)}${raggiunto(p) ? " · raggiunto" : ""}`, colore: "#ffb020", segnala: true } });
    if (!p.copia) for (const i of p.ingressi) {
      /* Il pallino va sulla candela che contiene l'acquisto; se e' piu' vecchio dello storico non si puo' mostrare. */
      const t = i.ora && inizioCandela(i.ora, pref.tf, pref.ore === "estesa"), c = t && dati.findLast(d => d.timestamp <= t); if (!c) continue;
      const evidenzia = aperto => ({ overlay }) => g.overrideOverlay({ id: overlay.id, extendData: { ...overlay.extendData, aperto } });
      g.createOverlay({ name: "ingresso", ...comune, zLevel: 2, points: [{ timestamp: c.timestamp, value: i.prezzo }], onMouseEnter: evidenzia(true), onMouseLeave: evidenzia(false),
        extendData: { aperto: false, colore: p.acquisto ? ACQUISTO : "#ff5c72", testo: `${p.acquisto ? "Acquisto" : "Short"} del ${new Date(i.ora).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Rome" })}\n${quote(i.quantita)} azioni a ${eur.format(i.prezzo)} $${i.risultato === null ? "" : `\nRisultato ${segno(i.risultato)} $`}${i.mercato == null ? "" : `\nS&P 500 da allora ${segno(i.mercato)}%`}` } });
    }
    g.createOverlay({ name: "posizione", ...comune, points: [{ timestamp: ultimo, value: p.media }],
      extendData: { testo: `${p.copia ? "Copy" : n > 1 ? "Medio" : "Entrata"} ${eur.format(p.media)}`, colore: p.risultato < 0 ? "#ff5c72" : "#00d68f" } });
  }
}
/* Storico nel pannello, dalla piu' recente; quelle copiate da altri restano fuori. */
function elencoChiuse(avviso) {
  const mie = chiuse.filter(t => !t.copia), totale = mie.reduce((s, t) => s + (t.risultato || 0), 0);
  $("contaChiuse").textContent = `Operazioni chiuse (${mie.length})`;
  $("chiuse").replaceChildren(...(avviso ? [crea("p", { className: "piccolo", textContent: avviso })] : []),
    crea("p", { className: "piccolo", textContent: mie.length ? `Dal ${new Date(Math.min(...mie.map(t => t.chiusa))).toLocaleDateString("it-IT")}: totale ${segno(totale)} $. Clicca per aprire il titolo.` : "Nessuna operazione chiusa." }),
    ...mie.map(t => { const b = crea("button", { className: "pos", disabled: !t.azione || /\.([A-Z]{2,}|L)$/.test(t.simbolo), title: t.nome || "", onclick: () => vai(t.simbolo) });
      for (const [testo, c] of [[t.simbolo + (t.acquisto ? "" : " · short"), ""], [segno(t.risultato) + " $", t.risultato < 0 ? "giu" : "su"], [`${eur.format(t.entrata)} → ${eur.format(t.uscita)}`, "piccolo"], [resaChiusa(t).trim(), "piccolo"], [`${new Date(t.aperta).toLocaleDateString("it-IT")} → ${new Date(t.chiusa).toLocaleDateString("it-IT")}`, "piccolo meta"]]) b.append(crea("span", { textContent: testo, className: c }));
      return b; }));
}
let firmaChiuse = null;
async function aggiornaChiuse() {
  if (document.hidden) return;
  try { const r = await api("chiuse"), firma = JSON.stringify(r); if (firma === firmaChiuse) return; firmaChiuse = firma; chiuse = r.operazioni; elencoChiuse(r.avviso); disegnaPosizioni(); }
  catch (e) { elencoChiuse(e.message); }
}
setInterval(aggiornaChiuse, 60000);
async function aggiornaPosizioni() {
  if (document.hidden) return;
  try { const r = await api("posizioni"); posizioni = r.posizioni; elencoPosizioni(r.collegato); disegnaPosizioni(); griglia.posizioni(); mostraValutazione(); }
  catch (e) { $("posizioni").textContent = e.message; }
}
function elencoPosizioni(collegato = true) {
    const testo = !collegato ? "Inserisci le chiavi eToro in chiavi.local.env per vedere le tue posizioni." : !posizioni.length ? "Nessuna posizione aperta." : null;
    if (testo) $("posizioni").textContent = testo;
    else $("posizioni").replaceChildren(...posizioni.map(p => {
      const b = document.createElement("button"); b.className = "pos"; b.disabled = !p.azione; b.title = p.nome;
      const perc = resa(p) === null ? "" : ` (${segno(resa(p))}%)`, n = p.ingressi.length, meta = uscita(p);
      const celle = [[p.simbolo + (p.acquisto ? "" : " · short"), ""], [p.risultato === null ? "n.d." : segno(p.risultato) + " $", "soldi " + (p.risultato < 0 ? "giu" : "su")],
        [`${quote(p.quantita)} a ${p.media ? eur.format(p.media) : "–"}${n > 1 ? ` (media di ${n})` : ""}${p.cfd === "misto" ? " · in parte CFD" : p.cfd ? " · CFD" : ""}${p.copia ? " · copy" : ""}`, "piccolo"], [`${eur.format(p.investito)} $${perc}`, "piccolo"]];
      if (p.mercato != null && resa(p) !== null) { const d = p.acquisto ? resa(p) - p.mercato : null; celle.push([`S&P 500 ${segno(p.mercato)}%${d === null ? "" : ` · tu ${segno(d)} punti`}`, "piccolo meta"]); }
      if (meta > 0) celle.push([`+${pref.obiettivo}% a ${eur.format(meta)}${raggiunto(p) ? " · raggiunto: cerca l'uscita" : ""}`, "piccolo meta" + (raggiunto(p) ? " raggiunto" : "")]);
      if (resa(p) !== null) celle.push([segno(resa(p)) + "%", "perc " + (resa(p) < 0 ? "giu" : "su")]); /* si vede solo con la griglia aperta */
      if (raggiunto(p)) { b.classList.add("traguardo"); b.title += " · obiettivo raggiunto"; }
      for (const [t, c] of celle) { const s = document.createElement("span"); s.textContent = t; s.className = c; b.append(s); }
      b.onclick = () => vai(p.simbolo); return b;
    }));
}
$("obiettivo").value = pref.obiettivo;
numero("obiettivo", v => { pref.obiettivo = v; ricorda(); if (posizioni.length) { elencoPosizioni(); disegnaPosizioni(); } });
setInterval(aggiornaPosizioni, 30000);

/* ---------- Avvisi Telegram ---------- */
let avvisi = null, timerAvvisi;
async function caricaAvvisi(dati) {
  clearTimeout(timerAvvisi);
  try { avvisi = await api("avvisi", {}, dati && { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dati) }); mostraAvvisi(); }
  catch (e) { $("statoAvvisi").textContent = e.message; }
  /* Durante il collegamento guarda spesso se hai scritto il codice al bot. */
  timerAvvisi = setTimeout(function giro() { if (document.hidden) timerAvvisi = setTimeout(giro, 5000); else caricaAvvisi(); }, avvisi?.token && !avvisi.collegato && !avvisi.errore ? 3000 : 30000);
}
function mostraAvvisi() {
  const a = avvisi, c = a.config, s = $("statoAvvisi");
  $("impostaAvvisi").hidden = !a.collegato;
  if (!a.token) s.textContent = "Per attivarli crea un bot con @BotFather su Telegram e incolla il suo codice dopo TELEGRAM_TOKEN= nel file chiavi.local.env. Qui comparirà il passo successivo.";
  else if (a.errore) s.textContent = a.errore;
  else if (!a.collegato) s.replaceChildren(collegamento("Collega con un clic", `https://t.me/${a.bot}?start=${a.codice}`), " e poi premi Avvia in Telegram. Oppure scrivi a @" + a.bot + " questo numero: ", crea("code", { textContent: a.codice }));
  else s.textContent = a.ultimoControllo ? "Attivi · ultimo controllo " + new Date(a.ultimoControllo).toLocaleTimeString("it-IT", { timeStyle: "short" }) : "Attivi · primo controllo fra poco";
  for (const x of $("avvisi").querySelectorAll("[data-r]")) x.checked = c.regole[x.dataset.r];
  $("fuoriSeduta").checked = c.fuoriSeduta; $("conClaude").checked = c.claude; metti("soglia", c.soglia); metti("tetto", c.tetto);
  $("mieiAvvisi").replaceChildren(...a.miei.map(m => crea("button", { title: "Apri " + m.simbolo, onclick: () => vai(m.simbolo) }, crea("span", { textContent: `🔔 ${m.simbolo} ${eur.format(m.prezzo)}` }), crea("span", { textContent: m.nome }))));
  $("ultimiAvvisi").hidden = !a.storia.length;
  $("storiaAvvisi").replaceChildren(...a.storia.slice(0, 4).map(m => crea("p", { className: "piccolo", textContent: `${new Date(m.ora).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}\n${m.testo}` })));
}
$("impostaAvvisi").addEventListener("change", e => {
  const x = e.target; if (x.dataset.r) caricaAvvisi({ regole: { [x.dataset.r]: x.checked } });
  else if (x.id === "fuoriSeduta") caricaAvvisi({ fuoriSeduta: x.checked }); else if (x.id === "conClaude") caricaAvvisi({ claude: x.checked });
});
for (const id of ["soglia", "tetto"]) $(id).addEventListener("change", e => caricaAvvisi({ [id]: e.target.value }));
$("nuovoAvviso").onsubmit = e => {
  e.preventDefault(); const v = +$("prezzoAvviso").value; if (!pronto || !(v > 0)) return;
  const aspetto = completa({ ...PROPRI.avviso, ...structuredClone(predefinito("avviso")), testo: $("notaAvviso").value.trim() });
  const id = g.createOverlay({ name: "avviso", groupId: "disegni", paneId: "candle_pane", ...eventi, styles: stili(aspetto), extendData: { aspetto }, points: [{ timestamp: dati.at(-1).timestamp, value: v }] });
  e.target.reset(); mostra(id); salva();
};
$("provaAvviso").onclick = () => caricaAvvisi({ azione: "prova" });
$("scollega").onclick = () => { if (confirm("Scollegare Telegram? Gli avvisi si fermano.")) caricaAvvisi({ azione: "scollega" }); };
/* L'obiettivo serve anche al server, che controlla a pagina chiusa. */
$("obiettivo").addEventListener("change", () => caricaAvvisi({ obiettivo: pref.obiettivo }));

/* ---------- Griglia ---------- */
const griglia = avviaGriglia({ K, api, pref, ricorda, crea, segno, eur, PERIODI, vai, vesti, prezzoVivo, posizioni: () => posizioni,
  stiliBase: () => { const s = K.utils.clone(g.getStyles()); s.candle.priceMark.last.show = true; return s; },
  /* Prima di coprire il grafico grande: ferma prezzi e disegni in corso e salva. */
  lascia: () => { giro++; pronto = false; annulla(); mostra(null); scrivi(); contesto = null; if ($("scheda").open) $("scheda").close(); avvisoEsempio = ""; avvisa(); },
  /* Copia in sola lettura dei tuoi disegni; i volume profile restano nel grafico grande. */
  disegno: d => {
    if (d.name.startsWith("vp")) return null;
    const a = completa(d.extendData?.aspetto, d.styles?.line?.color || ASPETTO0.colore); if (d.extendData?.aspetto?.estendi === undefined) a.estendi = false; a.dimensione = Math.min(a.dimensione, 10);
    return { name: d.name, points: d.points, styles: stili(a), extendData: { aspetto: a }, groupId: "disegni", paneId: "candle_pane", lock: true, ...(d.name === "rettangolo" ? { zLevel: -1 } : {}) };
  } });
addEventListener("keydown", e => { if (e.key.toLowerCase() === "g" && !e.ctrlKey && !e.metaKey && !e.altKey && !$("scheda").open && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) $("apriGriglia").click(); });

/* ---------- Riquadri a tendina: un clic sul titolo li chiude o li riapre ---------- */
if (!Array.isArray(pref.tendine)) pref.tendine = [];
for (const h of document.querySelectorAll("aside>section[id]:not(#scelto)>h2")) {
  const s = h.parentElement, b = crea("button", { type: "button", className: "tendina" }, ...h.childNodes), mostraTendina = () => { const chiusa = pref.tendine.includes(s.id); s.classList.toggle("ripiegata", chiusa); b.setAttribute("aria-expanded", !chiusa); };
  b.onclick = () => { pref.tendine = pref.tendine.includes(s.id) ? pref.tendine.filter(x => x !== s.id) : [...pref.tendine, s.id]; mostraTendina(); ricorda(); };
  h.replaceChildren(b); mostraTendina();
}

/* ---------- Comandi ---------- */
$("cerca").onsubmit = e => { e.preventDefault(); const s = $("simbolo").value.trim().toUpperCase().replace(/^[A-Z]+\s*:\s*/, ""); if (s) { pref.simbolo = s; $("simbolo").blur(); apri(); } };
$("tf").onclick = e => { const v = e.target.dataset.v; if (v && v !== pref.tf) { pref.tf = v; ricarica(); } };
$("ore").onclick = e => { const v = e.target.dataset.v; if (v && v !== pref.ore) { pref.ore = v; ricarica(); } };
$("tipo").onclick = e => { const v = e.target.dataset.v; if (v) { pref.tipo = v; vesti(g, v); attivo("tipo", x => x === v); griglia.tipo(v); ricorda(); } };
$("indicatori").onclick = e => {
  const v = e.target.dataset.v; if (!v) return;
  const si = !pref.indicatori.includes(v); pref.indicatori = si ? [...pref.indicatori, v] : pref.indicatori.filter(x => x !== v);
  ({ VOL: volumi, SP500: disegnaMercato, BIL: disegnaBilanci, PE: disegnaPE })[v](); segnaVolumi(); ricorda();
};
$("finestra").value = pref.finestra;
$("finestra").onchange = e => { pref.finestra = +e.target.value; disegnaMercato(); ricorda(); };
vesti(g, pref.tipo);
if (pref.indicatori.includes("VOL")) volumi();
elencoEma(); disegnaEma();
$("vpVisibile").classList.toggle("on", pref.visibile);
api("modelli").then(m => { modelli = m; if (!$("scelto").hidden) elencoModelli(); }).catch(() => {}); /* senza server ci pensa apri() ad avvisare */
window.__gb = { g, miei, rinfresca, carte: griglia.carte }; /* per le verifiche */
ricarica(); griglia.carica(); aggiornaPosizioni(); aggiornaChiuse(); caricaAvvisi({ obiettivo: pref.obiettivo });
