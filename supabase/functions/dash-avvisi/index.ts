/* Avvisi Telegram della dashboard: gira ogni minuto dal pianificatore, anche a PC e browser spenti.
   Le regole (avvisi.mjs) e gli orari (tempo.mjs) sono gli stessi file usati sul PC. Con {"prova":true} non invia e non salva. */
import { CONFIG0, livelliDi, valuta } from "./avvisi.mjs";
import { CHIUSURA, daNY, giornata, inSeduta, oraNY } from "./tempo.mjs";

const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const SB = env("SUPABASE_URL"), SERVIZIO = env("SUPABASE_SERVICE_ROLE_KEY"), MIN = 60000, GIORNO = 86400000;
const TOKEN = env("TELEGRAM_TOKEN"), ALPACA = { "APCA-API-KEY-ID": env("ALPACA_KEY_ID"), "APCA-API-SECRET-KEY": env("ALPACA_SECRET_KEY") };
type Riga = Record<string, any>;

async function db(metodo: string, percorso: string, corpo?: unknown, prefer = "return=representation") {
  const r = await fetch(`${SB}/rest/v1/${percorso}`, { method: metodo, body: corpo === undefined ? undefined : JSON.stringify(corpo), signal: AbortSignal.timeout(15000),
    headers: { apikey: SERVIZIO, authorization: `Bearer ${SERVIZIO}`, "content-type": "application/json", prefer } });
  const t = await r.text(); if (!r.ok) throw new Error(`database ${r.status} su ${percorso.split("?")[0]}`);
  return t ? JSON.parse(t) : null;
}
const salva = (voce: string, valore: unknown) => db("POST", "dash_archivio?on_conflict=archivio,voce", { archivio: "avvisi", voce, valore, aggiornato: new Date().toISOString() }, "resolution=merge-duplicates,return=minimal");
async function leggi(nome: string, url: string, headers: Record<string, string> = {}) {
  let r: Response;
  try { r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) }); } catch { throw new Error(`${nome} non risponde`); }
  if (!r.ok) { await r.body?.cancel(); throw new Error(`${nome}: errore ${r.status}`); }
  return r.json();
}
const etoro = (p: string) => leggi("eToro", "https://public-api.etoro.com" + p, { "x-api-key": env("ETORO_API_KEY"), "x-user-key": env("ETORO_USER_KEY"), "x-request-id": crypto.randomUUID(), accept: "application/json" });
const sec = (url: string) => leggi("SEC", url, { "User-Agent": "personal-dashboard/1.0" });
async function telegram(metodo: string, corpo: unknown = {}) {
  let j: Riga;
  try { j = await (await fetch(`https://api.telegram.org/bot${TOKEN}/${metodo}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(15000) })).json(); }
  catch { throw new Error("Telegram non risponde"); } /* l'errore originale conterrebbe il codice del bot */
  if (!j.ok) throw new Error("Telegram: " + String(j.description).slice(0, 120));
  return j.result;
}

/* ---------- eToro: posizioni e prezzi ---------- */
const pulito = (s: unknown) => String(s ?? "").toUpperCase().replace(/\.US$/, "");
async function posizioni(stato: Riga) {
  const j = await etoro("/api/v1/trading/info/real/pnl"), c = j.clientPortfolio ?? j, gruppi = new Map<string, Riga>(); stato.nomi ??= {};
  const tutte: [Riga, boolean][] = [...(c.positions ?? []).map((p: Riga) => [p, false]), ...(c.mirrors ?? []).flatMap((m: Riga) => (m.positions ?? []).map((p: Riga) => [p, true]))];
  const id = (p: Riga) => p.instrumentID ?? p.instrumentId, ignoti = [...new Set(tutte.map(([p]) => id(p)))].filter((i) => !stato.nomi[i]);
  for (let i = 0; i < ignoti.length; i += 50) for (const x of (await etoro("/api/v2/market-data/instruments?pageSize=100&instrumentsIds=" + ignoti.slice(i, i + 50).join(","))).results ?? [])
    stato.nomi[x.instrumentId] = { simbolo: pulito(x.symbol), azione: ["Stocks", "ETF"].includes(x.type) };
  for (const [p, copia] of tutte) {
    const chiave = [id(p), p.isBuy, copia].join("|"), g = gruppi.get(chiave) ?? { id: id(p), simbolo: stato.nomi[id(p)]?.simbolo ?? "#" + id(p), azione: !!stato.nomi[id(p)]?.azione, acquisto: p.isBuy !== false, copia, quantita: 0, costo: 0, investito: 0, risultato: 0, ingressi: [] };
    const pnl = [p.unrealizedPnL?.pnL, p.pnL, p.unrealizedPnL].find((x) => typeof x === "number") ?? null;
    g.quantita += p.units || 0; g.costo += (p.units || 0) * (p.openRate || 0); g.investito += p.amount || 0; g.risultato = pnl === null || g.risultato === null ? null : g.risultato + pnl; g.ingressi.push(1);
    gruppi.set(chiave, g);
  }
  return [...gruppi.values()].map((g) => ({ ...g, media: g.quantita ? g.costo / g.quantita : null })) as Riga[];
}
async function prezziDi(simboli: string[], mie: Riga[], stato: Riga) {
  const ids: Record<string, number> = stato.ids ??= {}, uscita: Record<string, number> = {};
  for (const p of mie) ids[p.simbolo] = p.id;
  for (const s of simboli.filter((s) => !ids[s]).slice(0, 10)) try { /* i titoli nuovi si imparano poco per volta */
    const t = ((await etoro("/api/v2/market-data/instruments?symbols=" + encodeURIComponent(s))).results ?? []).find((x: Riga) => pulito(x.symbol) === s && ["Stocks", "ETF"].includes(x.type));
    if (t) ids[s] = t.instrumentId;
  } catch (e) { console.warn(s, (e as Error).message); }
  const noti = simboli.filter((s) => ids[s]); if (!noti.length) return uscita;
  const r: Riga[] = (await etoro("/api/v2/market-data/rates?instrumentIds=" + noti.map((s) => ids[s]).join(","))).results ?? [];
  for (const s of noti) { const x = r.find((x) => (x.instrumentId ?? x.instrumentID) === ids[s]); if (x?.bid && x?.ask) uscita[s] = (x.bid + x.ask) / 2; }
  return uscita;
}
/* Ultima chiusura ufficiale: basta chiederla una volta al giorno, piu' una dopo la fine della seduta. */
async function chiusureDi(simboli: string[], stato: Riga) {
  const o = oraNY(Date.now()), dopo = o.minuti >= CHIUSURA + 17, quale = `${o.giorno}|${dopo}`, oggi = daNY(o.giorno);
  if (stato.chiusure?.quale !== quale) stato.chiusure = { quale, valori: {} };
  const v = stato.chiusure.valori, mancano = simboli.filter((s) => !(s in v));
  if (mancano.length && ALPACA["APCA-API-KEY-ID"]) {
    const q = new URLSearchParams({ symbols: mancano.join(","), timeframe: "1Day", start: new Date(oggi - 10 * GIORNO).toISOString(), end: new Date(Math.min(dopo ? Date.now() : oggi - 1, Date.now() - 16 * MIN)).toISOString(), limit: "10000", adjustment: "split", feed: "sip" });
    const j = await leggi("Alpaca", "https://data.alpaca.markets/v2/stocks/bars?" + q, ALPACA);
    for (const s of mancano) v[s] = j.bars?.[s]?.at(-1)?.c ?? null;
  }
  return v as Record<string, number>;
}

/* ---------- SEC: nuovi documenti dei titoli in portafoglio ---------- */
async function nuoviBilanci(simboli: string[], stato: Riga) {
  const messaggi: Riga[] = []; stato.bilanci ??= {}; stato.cik ??= {};
  if (simboli.some((s) => !(s in stato.cik))) {
    const elenco = Object.values(await sec("https://www.sec.gov/files/company_tickers.json")) as Riga[];
    for (const s of simboli) stato.cik[s] ??= elenco.find((x) => x.ticker === s.replace(".", "-"))?.cik_str ?? 0;
  }
  for (const s of simboli) if (stato.cik[s]) try {
    const a = (await sec(`https://data.sec.gov/submissions/CIK${String(stato.cik[s]).padStart(10, "0")}.json`)).filings.recent, doc: Riga[] = [];
    for (let i = 0; i < a.form.length && doc.length < 40; i++) {
      const m = a.form[i], risultati = m.startsWith("8-K") && (a.items[i] ?? "").split(",").includes("2.02");
      if (!a.primaryDocument[i] || (!risultati && !/^(10-[KQ]|20-F|40-F|6-K)/.test(m))) continue;
      doc.push({ id: a.accessionNumber[i], modulo: m, data: Date.parse(a.filingDate[i]), nome: risultati ? "comunicato sui risultati appena pubblicato" : /^10-Q/.test(m) ? "relazione trimestrale appena pubblicata" : /^6-K/.test(m) ? "comunicazione di società estera appena pubblicata" : "relazione annuale appena pubblicata",
        url: `https://www.sec.gov/Archives/edgar/data/${stato.cik[s]}/${a.accessionNumber[i].replaceAll("-", "")}/${a.primaryDocument[i]}` });
    }
    const visti: string[] | undefined = stato.bilanci[s]; stato.bilanci[s] = doc.map((d) => d.id); /* il primo controllo registra soltanto la situazione */
    if (visti) for (const d of doc.filter((d) => !visti.includes(d.id) && d.data > Date.now() - 5 * GIORNO).slice(0, 3)) messaggi.push({ simbolo: s, tipo: "bilancio", testo: `📄 ${s}: ${d.nome} alla SEC (modulo ${d.modulo}).\n${d.url}` });
  } catch (e) { console.warn("Bilanci:", s, (e as Error).message); }
  return messaggi;
}

/* ---------- Un giro ---------- */
async function giro(dati: Riga, disegni: Riga, prova: boolean) {
  const config = { ...CONFIG0, ...dati.config, regole: { ...CONFIG0.regole, ...dati.config?.regole } }, stato: Riga = dati.stato ?? {}, avvertenze: string[] = [], messaggi: Riga[] = [];
  const aperto = prova || inSeduta(Date.now(), config.fuoriSeduta), documenti = config.regole.bilancio && Date.now() - (stato.sorvegliati ?? 0) >= 10 * MIN;
  let prezzi: Record<string, number> = {}, chiusure: Record<string, number> = {};
  if (aperto || documenti) {
    const tutte = await posizioni(stato), mie = tutte.filter((p) => p.azione && !p.copia), simboli = [...new Set(mie.map((p) => p.simbolo as string))];
    if (documenti) { stato.sorvegliati = Date.now(); try { messaggi.push(...await nuoviBilanci(simboli, stato)); } catch (e) { avvertenze.push((e as Error).message); } }
    if (aperto) {
      const livelli: Record<string, Riga[]> = {};
      for (const [s, d] of Object.entries(disegni)) if (!s.startsWith("esempio:")) { const l = livelliDi(d).filter((l: Riga) => l.mio || config.regole.livelli); if (l.length) livelli[s] = l; }
      prezzi = await prezziDi([...new Set([...simboli, ...Object.keys(livelli)])].slice(0, 60), mie, stato);
      try { chiusure = await chiusureDi(simboli, stato); } catch (e) { avvertenze.push((e as Error).message); } /* senza chiusure gli altri avvisi funzionano lo stesso */
      messaggi.push(...valuta({ config, stato, posizioni: tutte, prezzi, livelli, chiusure, giorno: giornata(Date.now()) }));
    }
  }
  return { stato, messaggi, prezzi, chiusure, avvertenze };
}

Deno.serve(async (req) => {
  const rispondi = (n: number, x: unknown) => new Response(JSON.stringify(x), { status: n, headers: { "content-type": "application/json" } });
  let corpo: Riga = {};
  try {
    const codice = req.headers.get("x-registro") ?? "";
    if (req.method !== "POST" || !codice || await db("POST", "rpc/registro_codice_valido", { codice }) !== true) return rispondi(401, { errore: "Non autorizzato" });
    corpo = await req.json().catch(() => ({}));
  } catch (e) { console.error((e as Error).message); return rispondi(401, { errore: "Non autorizzato" }); }

  if (corpo.prova === true) try {
    const r = await giro({ config: corpo.config, stato: corpo.stato }, corpo.disegni ?? {}, true);
    return rispondi(200, { segreti: { telegram: !!TOKEN, chat: !!env("TELEGRAM_CHAT_ID"), alpaca: !!ALPACA["APCA-API-KEY-ID"] && !!ALPACA["APCA-API-SECRET-KEY"] }, bot: TOKEN ? await telegram("getMe").then((b) => b.username, (e) => "errore: " + e.message) : null,
      messaggi: r.messaggi, prezzi: r.prezzi, chiusure: r.chiusure, avvertenze: r.avvertenze, documenti: Object.fromEntries(Object.entries(r.stato.bilanci ?? {}).map(([s, d]) => [s, (d as string[]).length])) });
  } catch (e) { return rispondi(502, { errore: (e as Error).message }); }

  /* Un giro alla volta: chi arriva mentre l'altro lavora se ne va. Dopo 3 minuti il blocco scade da solo. */
  const adesso = () => encodeURIComponent(new Date().toISOString()), blocco = (fino: number) => db("PATCH", `dash_archivio?archivio=eq.avvisi&voce=eq.blocco&aggiornato=lt.${adesso()}`, { aggiornato: new Date(fino).toISOString() });
  const righe: Riga[] = await db("GET", "dash_archivio?archivio=in.(avvisi,disegni)&select=archivio,voce,valore"), dati = Object.fromEntries(righe.filter((r) => r.archivio === "avvisi").map((r) => [r.voce, r.valore]));
  if (dati.attivo !== true) return rispondi(200, { spento: true });
  if (!(await blocco(Date.now() + 3 * MIN))?.length) return rispondi(200, { occupato: true });
  let errore: string | null = null, inviati = 0;
  try {
    const chat = Number(env("TELEGRAM_CHAT_ID")) || dati.chat; if (!TOKEN || !chat) throw new Error("Telegram non configurato");
    /* Riletto dopo il blocco: il giro precedente puo' averlo appena cambiato. */
    dati.stato = (await db("GET", "dash_archivio?archivio=eq.avvisi&voce=eq.stato&select=valore"))[0]?.valore ?? {};
    const r = await giro(dati, Object.fromEntries(righe.filter((x) => x.archivio === "disegni").map((x) => [x.voce, x.valore])), false), { stato, messaggi } = r, ora = Date.now();
    stato.daInviare = [...(stato.daInviare ?? []), ...messaggi.map((m) => ({ ora, testo: m.testo }))];
    await salva("stato", stato); /* prima si salva, poi si invia: se si ferma a meta' l'avviso non va perso */
    if (messaggi.length) await salva("storia", [...messaggi.map((m) => ({ ora, ...m })), ...(dati.storia ?? [])].slice(0, 100));
    const prima = stato.daInviare.length;
    try {
      while (stato.daInviare.length) {
        const m = stato.daInviare[0];
        if (Date.now() - m.ora < GIORNO) { await telegram("sendMessage", { chat_id: chat, text: m.testo.slice(0, 4000), link_preview_options: { is_disabled: true } }); inviati++; }
        stato.daInviare.shift();
      }
    } finally { if (prima) await salva("stato", stato); }
    errore = r.avvertenze.join("; ") || null;
  } catch (e) { errore = (e as Error).message; console.error(errore); }
  await salva("esito", { ora: Date.now(), errore }).catch(() => {});
  await db("PATCH", "dash_archivio?archivio=eq.avvisi&voce=eq.blocco", { aggiornato: new Date().toISOString() }, "return=minimal").catch(() => {});
  return rispondi(errore ? 502 : 200, { inviati, errore });
});
