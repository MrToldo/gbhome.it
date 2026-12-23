/* Lista dei titoli e griglia con piu' grafici insieme (9 per pagina). Il grafico grande resta in pagina.mjs. */
import { inizioCandela, inSeduta, fase, giornata, oraNY, daNY, APERTURA, SERA } from "./comune.mjs";
const $ = id => document.getElementById(id), PER_PAGINA = 9;
const TINTE = { none: ["Nessuno", null], green: ["Verde", "#00d68f"], red: ["Rosso", "#ff3b5c"], orange: ["Arancione", "#ff9f43"], yellow: ["Giallo", "#ffd43b"], purple: ["Viola", "#a855f7"] };
const BORSE_USA = ["NASDAQ", "NYSE", "AMEX", "ARCA", "NYSEARCA", "BATS", "CBOE", "TXSE"], SIMBOLO = /^[A-Z][A-Z0-9.-]{0,9}$/;

export function avviaGriglia({ K, api, pref, ricorda, crea, segno, eur, PERIODI, stiliBase, vai, vesti, prezzoVivo, disegno, posizioni, lascia }) {
  let titoli = [], pagina = 0, prezzi = {}, carte = new Map(), timer = null, trascinato = null, caricata = false, coloreAperto = null;
  const aperta = () => pref.vista === "griglia", attivi = () => titoli.filter(t => t.attivo), nota = t => { $("notaLista").textContent = t; $("notaLista").hidden = !t; };

  /* ---------- Lista ---------- */
  async function salva() {
    disegnaLista(); if (aperta()) disegnaGriglia();
    try { await api("lista", {}, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(titoli), keepalive: true }); }
    catch (e) { nota("Lista NON salvata: " + e.message); }
  }
  /* Completa la borsa dove manca; se la SEC non risponde si riprova alla prossima apertura. */
  async function completaBorse() {
    const senza = titoli.filter(t => !t.borsa); if (!senza.length) return;
    try { const b = await api("borse", { simboli: senza.map(t => t.simbolo).join(",") }); let nuove = false; for (const t of senza) if (b[t.simbolo]) { t.borsa = b[t.simbolo]; nuove = true; } if (nuove) await salva(); } catch {}
  }
  function disegnaLista() {
    $("lista").replaceChildren(...titoli.flatMap((t, i) => {
      const colore = TINTE[t.colore]?.[1];
      const pallino = crea("button", { type: "button", className: "pallino", title: "Cambia colore", onclick: () => { coloreAperto = coloreAperto === t.simbolo ? null : t.simbolo; disegnaLista(); } });
      pallino.setAttribute("aria-label", `Colore di ${t.simbolo}: ${TINTE[t.colore]?.[0]}`); if (colore) pallino.style.background = colore;
      const spunta = crea("input", { type: "checkbox", checked: t.attivo, title: "Mostra nella griglia", onchange: e => { t.attivo = e.target.checked; salva(); } }); spunta.setAttribute("aria-label", `${t.simbolo} nella griglia`);
      const nome = crea("button", { type: "button", className: "nome", title: "Apri il grafico di " + t.simbolo, onclick: () => vai(t.simbolo) }, t.simbolo, crea("small", { textContent: t.borsa || "" })); if (colore) nome.style.color = colore;
      const via = crea("button", { type: "button", className: "via", textContent: "×", title: "Togli dalla lista", onclick: () => { titoli.splice(titoli.indexOf(t), 1); salva(); } }); via.setAttribute("aria-label", `Togli ${t.simbolo} dalla lista`);
      const riga = crea("div", { className: "titolo", draggable: true }, spunta, pallino, nome, crea("span", { className: "var" }), via); riga.dataset.simbolo = t.simbolo;
      riga.classList.toggle("scelta", !aperta() && t.simbolo === pref.simbolo);
      riga.ondragstart = e => { trascinato = t; e.dataTransfer.effectAllowed = "move"; };
      riga.ondragover = e => { if (trascinato) { e.preventDefault(); riga.classList.add("sopra"); } };
      riga.ondragleave = () => riga.classList.remove("sopra");
      riga.ondragend = () => { trascinato = null; };
      riga.ondrop = e => { e.preventDefault(); if (!trascinato || trascinato === t) return disegnaLista(); titoli.splice(titoli.indexOf(trascinato), 1); titoli.splice(i, 0, trascinato); trascinato = null; salva(); };
      if (coloreAperto !== t.simbolo) return [riga];
      return [riga, crea("div", { className: "tavolozza" }, ...Object.entries(TINTE).map(([k, [testo, c]]) => { const b = crea("button", { type: "button", title: testo, onclick: () => { t.colore = k; coloreAperto = null; salva(); } }); b.setAttribute("aria-label", testo); if (c) b.style.background = c; return b; }))];
    }));
    $("contaLista").textContent = titoli.length ? `${attivi().length} di ${titoli.length} nella griglia` : "Lista vuota: aggiungi un titolo.";
    mostraPrezzi();
  }
  function aggiungi(scritto) {
    const [, prefisso = "", simbolo] = scritto.match(/^(?:([A-Z]+)\s*:\s*)?(.*)$/);
    if (prefisso && !BORSE_USA.includes(prefisso)) return nota(prefisso + " non è una borsa USA: qui ci sono solo azioni americane.");
    if (!SIMBOLO.test(simbolo)) return nota("Scrivi il simbolo di un titolo USA, per esempio NVDA.");
    if (titoli.some(t => t.simbolo === simbolo)) return nota(simbolo + " è già nella lista.");
    nota(""); const t = { simbolo, colore: "none", attivo: true, borsa: "" }; titoli.push(t); aggiornaPrezzi();
    /* La borsa ufficiale vince su quella scritta a mano. */
    salva().then(completaBorse).then(() => { if (!t.borsa && prefisso) { t.borsa = prefisso; salva(); } });
  }
  $("nuovoTitolo").onsubmit = e => { e.preventDefault(); const s = $("simboloNuovo").value.trim().toUpperCase(); if (s) aggiungi(s); e.target.reset(); };
  $("tuttiSi").onclick = () => { titoli.forEach(t => { t.attivo = true; }); salva(); };
  $("tuttiNo").onclick = () => { titoli.forEach(t => { t.attivo = false; }); salva(); };
  /* File di "Esporta file" della dashboard su gbhome.it: [{symbol, exchange, active, color}]. */
  $("importaLista").onclick = () => $("fileLista").click();
  $("fileLista").onchange = async e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      const letti = JSON.parse(await f.text()); if (!Array.isArray(letti)) throw new Error();
      const buoni = [], fuori = [];
      for (const x of letti) {
        const simbolo = String(x?.symbol ?? "").toUpperCase(); if (!simbolo || buoni.some(b => b.simbolo === simbolo)) continue;
        if (!SIMBOLO.test(simbolo) || !BORSE_USA.includes(String(x.exchange).toUpperCase())) { fuori.push(`${x.exchange}:${simbolo}`); continue; }
        buoni.push({ simbolo, colore: TINTE[x.color] ? x.color : "none", attivo: x.active !== false, borsa: String(x.exchange).toUpperCase() });
      }
      if (!buoni.length) throw new Error();
      titoli = [...buoni, ...titoli.filter(t => !buoni.some(b => b.simbolo === t.simbolo))]; pagina = 0; await salva(); aggiornaPrezzi();
      nota(`Importati ${buoni.length} titoli.${fuori.length ? " Esclusi perché non sono azioni USA: " + fuori.join(", ") + "." : ""}`);
    } catch { nota("File non valido: usa quello di \"Esporta file\" della dashboard su gbhome.it."); }
  };

  /* ---------- Prezzi ---------- */
  const variazione = p => p?.prezzo && p.chiusura ? (p.prezzo / p.chiusura - 1) * 100 : null;
  function mostraPrezzi() {
    for (const r of $("lista").querySelectorAll(".titolo")) { const v = variazione(prezzi[r.dataset.simbolo]), s = r.querySelector(".var"); s.textContent = v === null ? "" : segno(v) + "%"; s.className = "var " + (v < 0 ? "giu" : "su"); }
    for (const [s, c] of carte) {
      const p = prezzi[s], v = variazione(p); if (p?.prezzo) c.prezzo.textContent = eur.format(p.prezzo); c.var.textContent = v === null ? "" : segno(v) + "%"; c.var.className = v < 0 ? "giu" : "su";
      if (c.dati?.length) prezzoVivo(c.grafico, c.dati.at(-1).timestamp, !c.esempio && p?.prezzo && !inSeduta(p.ora || Date.now(), c.estesa) ? p.prezzo : null, v); const u = c.dati?.at(-1); if (!u || !c.live || c.esempio || !p?.ora || p.ritardato || !inSeduta(p.ora, c.estesa)) continue;
      const t = inizioCandela(p.ora, c.tf, c.estesa);
      if (t === u.timestamp) { u.close = p.prezzo; u.high = Math.max(u.high, p.prezzo); u.low = Math.min(u.low, p.prezzo); c.live({ ...u }); }
      else if (t > u.timestamp) { const n = { timestamp: t, open: p.prezzo, high: p.prezzo, low: p.prezzo, close: p.prezzo, volume: 0 }; c.dati.push(n); c.live({ ...n }); }
    }
  }
  /* Stato della borsa in alto a destra. Nei festivi l'orologio non basta: se non arrivano prezzi nuovi la borsa e' ferma. */
  const orario = t => new Date(t).toLocaleTimeString("it-IT", { timeStyle: "short", timeZone: "Europe/Rome" });
  function mercato() {
    const ore = Object.values(prezzi).map(p => p?.ora).filter(Boolean), ora = Date.now(); if (!ore.length) return;
    const f = fase(ora), m = $("mercato"), chiuso = ["pausa", "mercato fermo"].includes(f), fermo = !chiuso && ora - Math.max(...ore) > 600000; m.hidden = false;
    m.dataset.stato = chiuso || fermo ? "fermo" : f === "seduta" ? "aperto" : "fuori";
    /* La giornata riparte alle 21:00 di New York della sera prima, dalla domenica al giovedi'. */
    let g = f === "pausa" ? oraNY(ora).giorno + 1 : giornata(ora); while ([0, 6].includes((g + 4) % 7)) g++;
    const riapre = daNY(g - 1, SERA), giorno = riapre - ora > 86400000 ? new Date(riapre).toLocaleDateString("it-IT", { weekday: "long", timeZone: "Europe/Rome" }) + " " : "";
    m.lastElementChild.textContent = chiuso ? `Mercato chiuso · riapre ${giorno}alle ${orario(riapre)}` : fermo ? "Mercato fermo: nessun prezzo nuovo"
      : "Mercato aperto · " + { seduta: "seduta", notte: "notte", "dopo chiusura": "dopo la seduta", "pre-apertura": "seduta alle " + orario(daNY(oraNY(ora).giorno, APERTURA)) }[f];
  }
  async function aggiornaPrezzi() {
    clearTimeout(timer);
    if (!document.hidden && titoli.length) try { prezzi = await api("prezzi", { simboli: titoli.slice(0, 60).map(t => t.simbolo).join(",") }); mostraPrezzi(); mercato(); } catch {} /* resta l'ultimo prezzo letto */
    clearTimeout(timer); timer = setTimeout(aggiornaPrezzi, aperta() ? 1000 : 5000);
  }

  /* ---------- Griglia ---------- */
  function chiudiCarta(s) { const c = carte.get(s); if (!c) return; carte.delete(s); c.osserva.disconnect(); K.dispose(c.tela); c.nodo.remove(); }
  function nuovaCarta(t) {
    const tela = crea("div", { className: "tela" }), prezzo = crea("span"), v = crea("span"), stato = crea("div", { className: "attesa", textContent: "Carico…" });
    const testa = crea("button", { type: "button", className: "testa", title: "Apri il grafico grande", onclick: () => vai(t.simbolo) }, crea("b", { textContent: t.simbolo }), crea("small", { className: "borsa" }), prezzo, v);
    const nodo = crea("article", { className: "carta" }, testa, crea("div", { className: "corpo" }, tela, stato)); $("carte").append(nodo);
    /* Un clic apre il grafico grande, un trascinamento sposta le candele. */
    let giu = null; tela.addEventListener("pointerdown", e => { giu = [e.clientX, e.clientY]; }, true);
    tela.addEventListener("click", e => { if (giu && Math.hypot(e.clientX - giu[0], e.clientY - giu[1]) < 4) vai(t.simbolo); });
    const grafico = K.init(tela, { locale: "it-IT", timezone: "Europe/Rome" }), c = { nodo, tela, prezzo, var: v, stato, grafico, dati: null, live: null, tf: null, giro: 0, osserva: new ResizeObserver(() => grafico.resize()) };
    grafico.setStyles(stiliBase()); grafico.setStyles({ candle: { tooltip: { showRule: "none" }, priceMark: { high: { show: false }, low: { show: false } } } }); vesti(grafico, pref.tipo);
    grafico.setDataLoader({ getBars: ({ callback }) => callback((c.dati || []).map(d => ({ ...d })), false), subscribeBar: ({ callback }) => { c.live = callback; }, unsubscribeBar: () => { c.live = null; } });
    c.osserva.observe(tela); carte.set(t.simbolo, c); return c;
  }
  async function riempi(s, c) {
    const mio = ++c.giro, tf = pref.tf, estesa = pref.ore === "estesa";
    try {
      const r = await api("mini", { simbolo: s, tf, ore: pref.ore }), disegni = await api("disegni", { simbolo: s, esempio: r.esempio ? "1" : "0" });
      if (mio !== c.giro || carte.get(s) !== c) return;
      const cambia = c.tf !== tf; c.dati = r.candele; c.esempio = r.esempio; c.tf = tf; c.estesa = estesa; c.grafico.removeOverlay();
      if (cambia) { c.grafico.setSymbol({ ticker: s, pricePrecision: 2, volumePrecision: 0 }); c.grafico.setPeriod(PERIODI[tf]); c.grafico.setBarSpace(Math.max(2, Math.min(9, c.tela.clientWidth / 95))); c.grafico.setOffsetRightDistance(20); } else c.grafico.resetData();
      for (const d of disegni) { const o = disegno(d); if (o) c.grafico.createOverlay(o); }
      c.stato.hidden = true; if (!prezzi[s]?.prezzo) c.prezzo.textContent = eur.format(c.dati.at(-1).close); segnaPosizione(s, c); mostraPrezzi();
    } catch (e) { if (mio === c.giro && !c.dati) { c.stato.hidden = false; c.stato.textContent = e.message; } }
  }
  function segnaPosizione(s, c) {
    c.grafico.removeOverlay({ groupId: "posizioni" }); if (c.esempio || !c.dati) return;
    for (const p of posizioni().filter(p => p.azione && !p.copia && p.simbolo === s && p.media))
      c.grafico.createOverlay({ name: "posizione", groupId: "posizioni", paneId: "candle_pane", lock: true, points: [{ timestamp: c.dati.at(-1).timestamp, value: p.media }], extendData: { testo: `${p.ingressi.length > 1 ? "Medio" : "Entrata"} ${eur.format(p.media)}`, colore: p.risultato < 0 ? "#ff5c72" : "#00d68f" } });
  }
  function disegnaGriglia(ricarica) {
    const tutti = attivi(), pagine = Math.max(1, Math.ceil(tutti.length / PER_PAGINA)); pagina = Math.max(0, Math.min(pagina, pagine - 1));
    const qui = tutti.slice(pagina * PER_PAGINA, (pagina + 1) * PER_PAGINA), n = qui.length;
    for (const s of [...carte.keys()]) if (!qui.some(t => t.simbolo === s)) chiudiCarta(s);
    const colonne = n <= 1 ? 1 : n <= 4 ? 2 : 3; $("carte").style.setProperty("--colonne", colonne); $("carte").style.setProperty("--righe", Math.max(1, Math.ceil(n / colonne)));
    qui.forEach((t, i) => {
      const vecchia = carte.get(t.simbolo), c = vecchia || nuovaCarta(t); c.nodo.style.order = i; c.nodo.style.setProperty("--tinta", TINTE[t.colore]?.[1] || "transparent"); c.nodo.classList.toggle("tinta", !!TINTE[t.colore]?.[1]); c.nodo.querySelector(".borsa").textContent = t.borsa || "";
      if (!vecchia || ricarica) riempi(t.simbolo, c);
    });
    $("vuota").hidden = n > 0; $("vuota").textContent = !caricata ? "Carico la lista…" : titoli.length ? "Nessun titolo selezionato: metti una spunta nella lista a destra." : "La lista è vuota: aggiungi un titolo o importa quella di gbhome.it.";
    $("pagine").hidden = pagine < 2; $("numeroPagina").textContent = `Pagina ${pagina + 1} di ${pagine}`; $("paginaPrima").disabled = pagina === 0; $("paginaDopo").disabled = pagina === pagine - 1;
  }
  $("paginaPrima").onclick = () => { pagina--; disegnaGriglia(); }; $("paginaDopo").onclick = () => { pagina++; disegnaGriglia(); };

  function segnaVista() { document.body.classList.toggle("griglia", aperta()); $("griglia").hidden = !aperta(); $("apriGriglia").classList.toggle("on", aperta()); for (const b of $("tf").children) b.classList.toggle("on", b.dataset.v === pref.tf); for (const b of $("ore").children) b.classList.toggle("on", b.dataset.v === pref.ore); for (const b of $("tipo").children) b.classList.toggle("on", b.dataset.v === pref.tipo); }
  function apri() { lascia(); pref.vista = "griglia"; ricorda(); segnaVista(); disegnaLista(); disegnaGriglia(true); aggiornaPrezzi(); }
  function chiudi() { pref.vista = "grafico"; segnaVista(); for (const s of [...carte.keys()]) chiudiCarta(s); disegnaLista(); }
  $("apriGriglia").onclick = () => aperta() ? vai(pref.simbolo) : apri();
  const rinfresca = () => { if (aperta() && !document.hidden) for (const [s, c] of carte) riempi(s, c); };
  setInterval(rinfresca, 300000);
  /* Con la pagina nascosta i prezzi non arrivano: al ritorno si riempiono le candele mancanti. */
  let nascosta = 0; document.addEventListener("visibilitychange", () => { if (document.hidden) nascosta = Date.now(); else if (Date.now() - nascosta > 60000) rinfresca(); });

  /* Prima volta: la lista parte dai titoli in portafoglio. */
  async function carica() {
    try {
      const l = await api("lista");
      titoli = l ?? [...new Set((await api("posizioni").catch(() => ({ posizioni: [] }))).posizioni.filter(p => p.azione && !p.copia).map(p => p.simbolo))].map(simbolo => ({ simbolo, colore: "none", attivo: true }));
      caricata = true; if (!l && titoli.length) await salva(); else { disegnaLista(); if (aperta()) disegnaGriglia(); }
      aggiornaPrezzi(); completaBorse();
    } catch (e) { nota(e.message); $("nuovoTitolo").querySelector("button").disabled = true; } /* lista illeggibile: non la sovrascrivo */
  }
  return { carte, apri, chiudi, aperta, carica, tipo: v => { for (const c of carte.values()) vesti(c.grafico, v); }, posizioni: () => { for (const [s, c] of carte) segnaPosizione(s, c); } };
}
