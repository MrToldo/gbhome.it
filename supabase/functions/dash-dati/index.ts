/* Tramite della dashboard: custodisce le chiavi e inoltra solo le letture elencate qui sotto. I calcoli li fa la pagina.
   Risponde solo al proprietario con 2FA: lo decide il database, con le stesse regole delle tabelle. */
const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const SITI = ["https://gbhome.it", "https://www.gbhome.it"];
const CORS = (o: string | null) => ({ "access-control-allow-origin": o && SITI.includes(o) ? o : SITI[0], "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-max-age": "86400", vary: "origin" });
const alpaca = () => ({ "APCA-API-KEY-ID": env("ALPACA_KEY_ID"), "APCA-API-SECRET-KEY": env("ALPACA_SECRET_KEY") });
const etoro = () => ({ "x-api-key": env("ETORO_API_KEY"), "x-user-key": env("ETORO_USER_KEY"), "x-request-id": crypto.randomUUID() });
const lettore = () => ({ "User-Agent": "personal-dashboard/1.0" });
const PERMESSI: [string, RegExp, () => Record<string, string>][] = [
  ["data.alpaca.markets", /^\/(v2\/stocks\/([A-Z0-9.-]{1,10}\/(bars|auctions|trades\/latest)|trades\/latest)|v1beta1\/news)$/, alpaca],
  ["public-api.etoro.com", /^\/api\/(v1\/trading\/info\/(real\/pnl|trade\/history)|v2\/market-data\/(instruments|rates))$/, etoro],
  ["data.sec.gov", /^\/(api\/xbrl\/companyfacts|submissions)\/[\w-]+\.json$/, lettore],
  ["www.sec.gov", /^\/(files\/company_tickers(_exchange)?\.json|Archives\/edgar\/data\/\d+\/\d+\/[\d-]+-index\.htm)$/, lettore],
  ["feeds.finance.yahoo.com", /^\/rss\/2\.0\/headline$/, lettore], ["www.nasdaq.com", /^\/feed\/rssoutbound$/, lettore],
  ["seekingalpha.com", /^\/api\/sa\/combined\/[A-Z0-9.-]{1,10}\.xml$/, lettore], ["news.google.com", /^\/rss\/search$/, lettore],
];

const ammessi = new Map<string, number>();
async function proprietario(req: Request) {
  const t = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""); if (t.split(".").length !== 3) return false;
  if ((ammessi.get(t) ?? 0) > Date.now()) return true;
  const r = await fetch(env("SUPABASE_URL") + "/rest/v1/etoro_saldi?select=giorno&limit=1", { headers: { apikey: env("SUPABASE_ANON_KEY"), authorization: "Bearer " + t } });
  const righe = r.ok ? await r.json() : (await r.body?.cancel(), []); if (!righe.length) return false;
  if (ammessi.size > 20) ammessi.clear(); ammessi.set(t, Date.now() + 60000); return true;
}

/* Prezzi in tempo reale: un filo con eToro, riassunto ogni mezzo secondo. Si chiude da solo prima del limite e la pagina lo riapre. */
function flusso(ids: string[]) {
  let ws: WebSocket, chiudi = () => {};
  return new ReadableStream({
    start(c) {
      const testo = new TextEncoder(), nuovi = new Map<string, Record<string, number>>(); let finito = false;
      const manda = (x: unknown) => { if (!finito) try { c.enqueue(testo.encode(JSON.stringify(x) + "\n")); } catch { chiudi(); } };
      const giro = setInterval(() => { if (nuovi.size) { manda(Object.fromEntries(nuovi)); nuovi.clear(); } }, 500), vivo = setInterval(() => manda({}), 15000), fine = setTimeout(() => chiudi(), 135000);
      chiudi = () => { if (finito) return; finito = true; clearInterval(giro); clearInterval(vivo); clearTimeout(fine); try { ws.close(); } catch { /* gia' chiuso */ } try { c.close(); } catch { /* gia' chiuso */ } };
      const invia = (operation: string, data: unknown) => ws.send(JSON.stringify({ id: crypto.randomUUID(), operation, data }));
      ws = new WebSocket("wss://ws.etoro.com/ws"); ws.binaryType = "arraybuffer";
      ws.onopen = () => invia("Authenticate", { userKey: env("ETORO_USER_KEY"), apiKey: env("ETORO_API_KEY") });
      ws.onclose = ws.onerror = () => chiudi();
      ws.onmessage = (e) => {
        const t = typeof e.data === "string" ? e.data : new TextDecoder().decode(e.data); if (t[0] !== "{") return;
        try {
          const m = JSON.parse(t); if (m.operation && m.success === false) return chiudi();
          if (m.operation === "Authenticate") invia("Subscribe", { topics: ids.map((i) => "instrument:" + i), snapshot: true });
          for (const x of m.messages ?? []) if (x.topic?.startsWith("instrument:")) {
            const p = JSON.parse(x.content), id = x.topic.slice(11), r = nuovi.get(id) ?? {};
            if (Number(p.Bid) > 0) r.denaro = Number(p.Bid); if (Number(p.Ask) > 0) r.lettera = Number(p.Ask); if (p.Date) r.ora = Date.parse(p.Date); nuovi.set(id, r);
          }
        } catch { /* messaggio illeggibile: si aspetta il prossimo */ }
      };
    },
    cancel() { chiudi(); },
  });
}

Deno.serve(async (req) => {
  const cors = CORS(req.headers.get("origin")), rispondi = (n: number, x: unknown) => new Response(JSON.stringify(x), { status: n, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  try {
    if (!await proprietario(req)) return rispondi(401, { errore: "Accesso scaduto: rientra dal login" });
    const q = new URL(req.url).searchParams;
    if (req.method === "POST") {
      if (q.get("azione") !== "prova") return rispondi(404, { errore: "Non trovato" });
      const r = await fetch(`https://api.telegram.org/bot${env("TELEGRAM_TOKEN")}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: Number(env("TELEGRAM_CHAT_ID")), text: "🔔 Messaggio di prova dalla tua dashboard." }) }).catch(() => null);
      await r?.body?.cancel(); return r?.ok ? rispondi(200, { ok: true }) : rispondi(502, { errore: "Telegram non ha accettato il messaggio" });
    }
    if (req.method !== "GET") return rispondi(405, { errore: "Metodo non consentito" });
    const ids = q.get("flusso")?.split(",").filter((x) => /^\d{1,9}$/.test(x)).slice(0, 100);
    if (ids?.length) return new Response(flusso(ids), { headers: { ...cors, "content-type": "application/x-ndjson", "cache-control": "no-store" } });
    const u = new URL(q.get("u") ?? "http://niente"), p = u.protocol === "https:" && !u.port && !u.username ? PERMESSI.find(([h, r]) => h === u.hostname && r.test(u.pathname)) : null;
    if (!p) return rispondi(400, { errore: "Indirizzo non consentito" });
    const segreto = p[2] !== lettore, r = await fetch(u, { headers: p[2](), redirect: segreto ? "error" : "follow", signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (!r) return rispondi(504, { errore: "Nessuna risposta" });
    /* 401 e' riservato all'accesso della pagina: un rifiuto delle chiavi diventa 403. */
    return new Response(r.body, { status: r.status === 401 ? 403 : r.status, headers: { ...cors, "content-type": u.pathname.endsWith(".json") || segreto ? "application/json" : "text/plain; charset=utf-8", "cache-control": "no-store" } });
  } catch (e) { console.error((e as Error).message); return rispondi(500, { errore: "Errore interno" }); }
});
