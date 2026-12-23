/* Regole degli avvisi: solo calcoli, senza rete, cosi' si possono provare. Nei messaggi ci sono prezzi e percentuali, mai importi. */
export const CONFIG0 = { obiettivo: 30, regole: { obiettivo: true, livelli: true, bilancio: true, movimento: true }, soglia: 5, fuoriSeduta: false, claude: true, tetto: 3 };
const num = (v, d = 2) => v.toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d }), segno = v => (v > 0 ? "+" : "") + num(v, 1) + "%";

/* Livelli orizzontali disegnati sul grafico: linee, semilinee e i due bordi dei rettangoli. */
export function livelliDi(disegni) {
  return disegni.flatMap(d => {
    const nome = d.extendData?.aspetto?.testo?.trim().split("\n")[0].slice(0, 60) || "", valori = d.points?.map(p => p.value).filter(Number.isFinite) || [];
    if (d.name === "avviso" && valori.length) return [{ prezzo: valori[0], nome, mio: true }]; /* messo apposta: vale anche a regola spenta */
    if (d.extendData?.aspetto?.avvisa === false) return [];
    if (["horizontalStraightLine", "semiOrizzontale"].includes(d.name) && valori.length) return [{ prezzo: valori[0], nome: nome || "linea" }];
    if (d.name === "rettangolo" && valori.length > 1) return [{ prezzo: Math.max(...valori), nome: `bordo alto ${nome || "rettangolo"}` }, { prezzo: Math.min(...valori), nome: `bordo basso ${nome || "rettangolo"}` }];
    return [];
  });
}

/* stato: { ultimi: {simbolo: prezzo}, scattati: {chiave: true|data} } viene aggiornato qui. Ritorna i messaggi da inviare. */
export function valuta({ config, stato, posizioni, prezzi, livelli, chiusure, giorno }) {
  const messaggi = [], { regole } = config, manda = (simbolo, tipo, testo) => messaggi.push({ simbolo, tipo, testo });
  stato.ultimi ??= {}; stato.scattati ??= {};
  const mie = posizioni.filter(p => p.azione && !p.copia);
  if (regole.obiettivo) for (const p of mie) {
    if (p.risultato === null || !p.investito) continue;
    const resa = p.risultato / p.investito * 100, k = `obiettivo|${p.simbolo}|${p.acquisto}`;
    if (resa >= config.obiettivo && stato.scattati[k] !== config.obiettivo) {
      stato.scattati[k] = config.obiettivo;
      manda(p.simbolo, "obiettivo", `🎯 ${p.simbolo} è a ${segno(resa)}: obiettivo del ${num(config.obiettivo, 0)}% raggiunto.${prezzi[p.simbolo] ? `\nPrezzo ${num(prezzi[p.simbolo])} $, ${p.ingressi.length > 1 ? "medio" : "entrata"} ${num(p.media)} $.` : ""}\nÈ il momento di cercare un punto di uscita.`);
    } else if (resa < config.obiettivo - 5) delete stato.scattati[k]; /* si riarma solo dopo un vero ritorno indietro */
  }
  for (const [simbolo, prezzo] of Object.entries(prezzi)) {
    const prima = stato.ultimi[simbolo]; stato.ultimi[simbolo] = prezzo;
    for (const l of (livelli[simbolo] || []).filter(l => l.mio || regole.livelli)) {
      const k = `livello|${simbolo}|${l.prezzo.toFixed(4)}`;
      if (Math.abs(prezzo / l.prezzo - 1) >= 0.01) delete stato.scattati[k];
      /* Il prezzo che balla attorno al livello avvisa una volta sola, finche' non se ne allontana dell'1%. */
      if (!prima || (prima < l.prezzo) === (prezzo < l.prezzo) || stato.scattati[k]) continue;
      if (Math.abs(prezzo / l.prezzo - 1) < 0.01) stato.scattati[k] = true;
      manda(simbolo, "livello", `${l.mio ? "🔔" : "📍"} ${simbolo} ${prezzo >= l.prezzo ? "è salito sopra" : "è sceso sotto"} ${num(l.prezzo)} $${l.nome ? ` (${l.nome})` : ""}.\nPrezzo ${num(prezzo)} $.`);
    }
    const c = chiusure[simbolo];
    if (regole.movimento && c && mie.some(p => p.simbolo === simbolo)) {
      const v = (prezzo / c - 1) * 100, k = `movimento|${simbolo}|${v > 0 ? "su" : "giu"}`;
      if (Math.abs(v) >= config.soglia && stato.scattati[k] !== giorno) { stato.scattati[k] = giorno; manda(simbolo, "movimento", `${v > 0 ? "📈" : "📉"} ${simbolo} ${segno(v)} rispetto all'ultima chiusura.\nPrezzo ${num(prezzo)} $.`); }
    }
  }
  return messaggi;
}
