/* Registro del conto eToro: ogni giorno aggiunge operazioni chiuse, posizioni aperte e valore del conto.
   Non cancella mai nulla. Parte solo dal pianificatore del database, con un codice custodito nel Vault. */
const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const SB = env("SUPABASE_URL"), SERVIZIO = env("SUPABASE_SERVICE_ROLE_KEY"), GIORNO = 86400000;
const intesta = { apikey: SERVIZIO, authorization: `Bearer ${SERVIZIO}`, "content-type": "application/json" };
type Riga = Record<string, any>;

async function db(percorso: string, corpo: unknown, extra: Record<string, string> = {}) {
  const r = await fetch(`${SB}/rest/v1/${percorso}`, { method: "POST", headers: { ...intesta, ...extra }, body: JSON.stringify(corpo) });
  if (!r.ok) throw new Error(`database ${r.status} su ${percorso.split("?")[0]}: ${(await r.text()).slice(0, 200)}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const salva = (tabella: string, righe: Riga[]) => righe.length ? db(tabella, righe, { prefer: "resolution=merge-duplicates,return=minimal" }) : null;

async function etoro(percorso: string) {
  for (let prova = 0; ; prova++) {
    const r = await fetch("https://public-api.etoro.com" + percorso, { signal: AbortSignal.timeout(40000),
      headers: { "x-api-key": env("ETORO_API_KEY"), "x-user-key": env("ETORO_USER_KEY"), "x-request-id": crypto.randomUUID(), accept: "application/json" } });
    if (r.ok) return r.json();
    await r.body?.cancel();
    if (r.status !== 429 || prova >= 2) throw new Error(`eToro ${r.status} su ${percorso.split("?")[0]}`);
    await new Promise((x) => setTimeout(x, 10000));
  }
}
const giorno = (t: number) => new Date(t).toISOString().slice(0, 10);
const finiti = (...v: unknown[]) => v.every((x) => typeof x === "number" && Number.isFinite(x));

async function nomi(ids: number[]) {
  const m = new Map<number, Riga>();
  for (let i = 0; i < ids.length; i += 50) {
    const r = await etoro("/api/v2/market-data/instruments?pageSize=100&instrumentsIds=" + ids.slice(i, i + 50).join(","));
    for (const x of r.results ?? []) m.set(x.instrumentId, { simbolo: String(x.symbol ?? "").toUpperCase().replace(/\.US$/, ""), nome: x.displayName ?? "", azione: ["Stocks", "ETF"].includes(x.type) });
  }
  return m;
}
/* Senza il nome del titolo la riga non si scrive: ci riprova il giro dopo, e non rovina quella gia' salvata. */
const conNome = (righe: Riga[], m: Map<number, Riga>) => righe.filter((r) => m.get(r.strumento)?.simbolo).map((r) => ({ ...r, ...m.get(r.strumento) }));

async function operazioni() {
  const da = giorno(Date.now() - 363 * GIORNO), righe = new Map<string, Riga>(); let scartate = 0;
  for (let pagina = 1; pagina <= 50; pagina++) {
    const j = await etoro(`/api/v1/trading/info/trade/history?minDate=${da}&page=${pagina}&pageSize=100`), r: Riga[] = Array.isArray(j) ? j : j.trades ?? [], prima = righe.size;
    for (const t of r) {
      if (!finiti(t.openRate, t.closeRate, t.units, t.netProfit) || !Date.parse(t.openTimestamp) || !Date.parse(t.closeTimestamp)) { scartate++; continue; }
      const chiave = `${t.positionId}|${t.closeTimestamp}`; /* una chiusura parziale puo' riusare lo stesso numero */
      righe.set(chiave, { chiave, posizione: t.positionId, strumento: t.instrumentId, acquisto: t.isBuy !== false, aperta: t.openTimestamp, chiusa: t.closeTimestamp, entrata: t.openRate, uscita: t.closeRate,
        quantita: t.units, investito: t.investment ?? null, risultato: t.netProfit, commissioni: t.fees ?? null, leva: t.leverage || 1, copia: t.socialTradeId > 0, aggiornata: new Date().toISOString() });
    }
    if (!r.length || righe.size === prima) break;
  }
  const tutte = [...righe.values()], complete = conNome(tutte, await nomi([...new Set(tutte.map((t) => t.strumento))]));
  await salva("etoro_operazioni?on_conflict=chiave", complete);
  return { salvate: complete.length, scartate: scartate + tutte.length - complete.length };
}
async function aperte() {
  const j = await etoro("/api/v1/trading/info/real/pnl"), c = j.clientPortfolio ?? j, adesso = new Date().toISOString();
  const elenco: [Riga, boolean][] = [...(c.positions ?? []).map((p: Riga) => [p, false]), ...(c.mirrors ?? []).flatMap((m: Riga) => (m.positions ?? []).map((p: Riga) => [p, true]))];
  const righe = elenco.map(([p, copia]) => ({ posizione: p.positionID ?? p.positionId, strumento: p.instrumentID ?? p.instrumentId, acquisto: p.isBuy !== false, aperta: p.openDateTime, entrata: p.openRate,
    quantita: p.units, investito: p.amount ?? null, risultato: [p.unrealizedPnL?.pnL, p.pnL, p.unrealizedPnL].find((x) => typeof x === "number") ?? null, leva: p.leverage || 1, copia, vista: adesso }))
    .filter((r) => r.posizione && finiti(r.entrata, r.quantita));
  const complete = conNome(righe, await nomi([...new Set(righe.map((r) => r.strumento))]));
  await salva("etoro_aperte?on_conflict=posizione", complete);
  return { salvate: complete.length, scartate: elenco.length - complete.length };
}
async function saldi() {
  const j = await etoro(`/api/v1/balances/history?fromDate=${giorno(Date.now() - 360 * GIORNO)}&toDate=${giorno(Date.now())}&includeSubAccounts=true`), viste: Riga[] = j.snapshots ?? [];
  const righe = new Map<string, Riga>();
  for (const s of viste) {
    const g = String(s.date ?? s.snapshotDate ?? s.balanceDate ?? "").slice(0, 10); if (!/^\d{4}-\d\d-\d\d$/.test(g) || !finiti(s.totalBalance)) continue;
    righe.set(g, { giorno: g, valuta: j.displayCurrency ?? null, liquidita: s.totalCash ?? null, investito: s.totalInvestedAmount ?? null, guadagno: s.totalPnl ?? null, totale: s.totalBalance, aggiornato: new Date().toISOString() });
  }
  await salva("etoro_saldi?on_conflict=giorno", [...righe.values()]);
  return { salvate: righe.size, scartate: viste.length - righe.size, ...(viste.length && !righe.size ? { campi: Object.keys(viste[0]) } : {}) };
}

Deno.serve(async (req) => {
  const rispondi = (stato: number, x: unknown) => new Response(JSON.stringify(x), { status: stato, headers: { "content-type": "application/json" } });
  try {
    const codice = req.headers.get("x-registro") ?? "";
    if (req.method !== "POST" || !codice || await db("rpc/registro_codice_valido", { codice }) !== true) return rispondi(401, { errore: "Non autorizzato" });
  } catch (e) { console.error(e); return rispondi(401, { errore: "Non autorizzato" }); }
  /* Ogni parte per conto suo: se una fallisce le altre si salvano lo stesso. */
  const esito: Riga = {}; let ok = true;
  await Promise.all(Object.entries({ operazioni, aperte, saldi }).map(async ([nome, fai]) => {
    try { esito[nome] = await fai(); } catch (e) { ok = false; esito[nome] = { errore: String((e as Error).message ?? e) }; }
  }));
  await db("etoro_registro_giri", { ok, esito }, { prefer: "return=minimal" }).catch((e) => console.error(e));
  return rispondi(ok ? 200 : 502, esito);
});
