/* Bilanci dai dati grezzi della SEC: solo calcoli, nessun accesso alla rete. */
import { daNY, oraNY, APERTURA, CHIUSURA } from "../nuova/comune.mjs";
const GIORNO = 86400000;
/* Ogni societa' puo' usare nomi diversi per la stessa voce: vale il primo che ha il periodo cercato.
   Tipo: f = flusso di un periodo, s = situazione a una data, a = per azione, n = numero di azioni. */
const VOCI = {
  ricavi: ["Ricavi", "f", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenuesNetOfInterestExpense", "SalesRevenueNet", "Revenue"],
  costo: ["Costo del venduto", "f", "CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfSales"],
  lordo: ["Utile lordo", "f", "GrossProfit"],
  ricerca: ["Ricerca e sviluppo", "f", "ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"],
  generali: ["Vendita e amministrazione", "f", "SellingGeneralAndAdministrativeExpense"],
  operativo: ["Utile operativo", "f", "OperatingIncomeLoss", "ProfitLossFromOperatingActivities"],
  interessi: ["Interessi pagati sul debito", "f", "InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt"],
  ante: ["Utile prima delle imposte", "f", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments", "ProfitLossBeforeTax"],
  imposte: ["Imposte", "f", "IncomeTaxExpenseBenefit", "IncomeTaxExpenseContinuingOperations"],
  utile: ["Utile netto", "f", "NetIncomeLoss", "ProfitLoss"],
  eps: ["Utile per azione (diluito)", "a", "EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "DilutedEarningsLossPerShare"],
  azioni: ["Azioni (diluite)", "n", "WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted", "AdjustedWeightedAverageShares"],
  cassa: ["Cassa", "s", "CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "CashAndDueFromBanks", "CashAndCashEquivalents"],
  titoli: ["Investimenti a breve", "s", "ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent", "DebtSecuritiesCurrent"],
  crediti: ["Crediti verso clienti", "s", "AccountsReceivableNetCurrent", "ReceivablesNetCurrent"],
  rimanenze: ["Rimanenze", "s", "InventoryNet", "Inventories"],
  correnti: ["Attività correnti", "s", "AssetsCurrent", "CurrentAssets"],
  impianti: ["Immobili e impianti", "s", "PropertyPlantAndEquipmentNet", "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization", "PropertyPlantAndEquipment"],
  avviamento: ["Avviamento", "s", "Goodwill"],
  attivo: ["Totale attività", "s", "Assets"],
  fornitori: ["Debiti verso fornitori", "s", "AccountsPayableCurrent"],
  passivoCorrente: ["Passività correnti", "s", "LiabilitiesCurrent", "CurrentLiabilities"],
  debitoBreve: ["Debito finanziario entro l'anno", "s", "DebtCurrent", "LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent", "NotesPayableCurrent"],
  debitoLungo: ["Debito finanziario oltre l'anno", "s", "LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongTermNotesPayable", "LongTermNotesAndLoans", "LongTermDebt"],
  passivo: ["Totale passività", "s", "Liabilities"],
  patrimonio: ["Patrimonio netto", "s", "StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "Equity"],
  flussoOperativo: ["Cassa dall'attività operativa", "f", "NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", "CashFlowsFromUsedInOperatingActivities"],
  investimenti: ["Investimenti in impianti", "f", "PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsToAcquireOtherPropertyPlantAndEquipment"],
  ammortamenti: ["Ammortamenti", "f", "DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAmortizationAndOther"],
  compensi: ["Compensi in azioni", "f", "ShareBasedCompensation"],
  dividendi: ["Dividendi pagati", "f", "PaymentsOfDividends", "PaymentsOfDividendsCommonStock"],
  riacquisti: ["Riacquisto di azioni proprie", "f", "PaymentsForRepurchaseOfCommonStock"],
  flussoInvestimenti: ["Cassa da investimenti", "f", "NetCashProvidedByUsedInInvestingActivities"],
  flussoFinanziario: ["Cassa da finanziamenti", "f", "NetCashProvidedByUsedInFinancingActivities"]
};
const nomi = v => VOCI[v].slice(2), tipo = v => VOCI[v][1];
const MODULI = /^(10-[QK]|20-F|40-F|6-K)/;

export const VERSIONE = 2; /* cambia quando cambia cio' che si conserva */
/* Tiene solo le voci che servono: da alcuni MB a poche decine di KB. */
export function riduci(fatti, archivi) {
  const gruppi = [fatti.facts?.["us-gaap"], fatti.facts?.["ifrs-full"]].filter(Boolean), uscita = { nome: fatti.entityName, versione: VERSIONE, voci: {}, comunicati: [], depositi: {} };
  const unita = gruppi.flatMap(g => [...nomi("utile"), ...nomi("ricavi")].flatMap(t => Object.keys(g[t]?.units || {}))).filter(u => /^[A-Z]{3}$/.test(u));
  uscita.valuta = unita.includes("USD") ? "USD" : unita[0] || null;
  for (const voce of Object.keys(VOCI)) {
    const t = tipo(voce), unita = t === "a" ? "USD/shares" : t === "n" ? "shares" : uscita.valuta;
    uscita.voci[voce] = nomi(voce).map(n => gruppi.flatMap(g => g[n]?.units?.[unita] || []).filter(x => (t === "s" || x.start) && MODULI.test(x.form))
      .map(x => [Date.parse(x.start || x.end), Date.parse(x.end), x.val, Date.parse(x.filed), x.accn, x.form])).filter(r => r.length);
  }
  for (const a of archivi) a.form.forEach((modulo, i) => {
    const ora = Date.parse(a.acceptanceDateTime[i]);
    if (modulo === "8-K" && /\b2\.02\b/.test(a.items[i])) uscita.comunicati.push(ora); /* 2.02 = risultati di bilancio */
    if (MODULI.test(modulo)) uscita.depositi[a.accessionNumber[i]] = ora;
  });
  uscita.comunicati.sort((a, b) => a - b);
  return uscita;
}

const vicino = (a, b, scarto) => Math.abs(a - b) <= scarto * GIORNO;
/* Lettura delle voci con quanto era stato depositato fino a una certa data. */
function lettore(dati, fattore, finoA = Infinity) {
    /* Valore di un periodo: fine e durata in giorni (0 = situazione a una data), nella versione piu' recente nota in quel momento. */
    const cerca = (voce, fine, durata) => {
      const t = tipo(voce);
      for (const righe of dati.voci[voce] || []) {
        const x = righe.filter(r => r[3] <= finoA && vicino(r[1], fine, 10) && (t === "s" || Math.abs((r[1] - r[0]) / GIORNO + 1 - durata) <= 15)).sort((a, b) => b[3] - a[3])[0];
        if (x) return { inizio: x[0], fine: x[1], valore: t === "a" ? x[2] / fattore(x[3]) : t === "n" ? x[2] * fattore(x[3]) : x[2] };
      }
      return null;
    };
    const trimestre = (voce, fine) => {
      if (tipo(voce) === "s") return cerca(voce, fine, 0)?.valore ?? null;
      const q = cerca(voce, fine, 91); if (q) return q.valore;
      if (tipo(voce) === "n") return cerca(voce, fine, 364)?.valore ?? null; /* e' una media: non si sottrae */
      /* Il quarto trimestre non viene depositato da solo: anno meno i primi nove mesi. */
      for (const [lungo, corto] of [[364, 273], [273, 182], [182, 91]]) {
        const a = cerca(voce, fine, lungo), b = a && cerca(voce, fine - 91 * GIORNO, corto); if (b && vicino(a.inizio, b.inizio, 10)) return a.valore - b.valore;
      }
      return null;
    };
    const dodiciMesi = (voce, fine) => {
      const anno = cerca(voce, fine, 364); if (anno) return anno.valore;
      for (const durata of [273, 182, 91]) {
        const ora = cerca(voce, fine, durata); if (!ora) continue;
        const scorso = cerca(voce, ora.inizio - GIORNO, 364), prima = cerca(voce, ora.fine - 364 * GIORNO, durata);
        if (scorso && prima && vicino(scorso.inizio, prima.inizio, 10)) return scorso.valore + ora.valore - prima.valore;
      }
      const q = [0, 1, 2, 3].map(n => trimestre(voce, fine - n * 91.25 * GIORNO));
      return q.includes(null) ? null : q[0] + q[1] + q[2] + q[3];
    };
    return { cerca, trimestre, dodiciMesi };
}

/* Prospetti completi, dal periodo piu' recente: qui contano i valori aggiornati, comprese le rettifiche successive. */
const PROSPETTI = { conto: ["ricavi", "costo", "lordo", "ricerca", "generali", "operativo", "interessi", "ante", "imposte", "utile", "eps", "azioni"],
  patrimoniale: ["cassa", "titoli", "crediti", "rimanenze", "correnti", "impianti", "avviamento", "attivo", "fornitori", "passivoCorrente", "debitoBreve", "debitoLungo", "passivo", "patrimonio"],
  flussi: ["flussoOperativo", "investimenti", "libero", "ammortamenti", "compensi", "dividendi", "riacquisti", "flussoInvestimenti", "flussoFinanziario"] };
export function prospetti(dati, eventi, fattore = () => 1) {
  const l = lettore(dati, fattore), num = (...v) => v.every(x => x !== null && x !== undefined), su = (a, b) => num(a, b) && b > 0 ? a / b * 100 : null;
  const crea = (fini, leggi) => {
    const v = {}; for (const k of Object.keys(VOCI)) v[k] = fini.map(f => leggi(k, f));
    const per = f => fini.map((_, i) => f(i, k => v[k][i]));
    v.lordo = per((i, x) => x("lordo") ?? (num(x("ricavi"), x("costo")) ? x("ricavi") - x("costo") : null));
    v.passivo = per((i, x) => x("passivo") ?? (num(x("attivo"), x("patrimonio")) ? x("attivo") - x("patrimonio") : null));
    v.libero = per((i, x) => num(x("flussoOperativo"), x("investimenti")) ? x("flussoOperativo") - x("investimenti") : null);
    const righe = Object.fromEntries(Object.entries(PROSPETTI).map(([p, voci]) => [p, voci.map(k => ({ nome: VOCI[k]?.[0] ?? "Flusso di cassa libero", tipo: k === "eps" ? "azione" : k === "azioni" ? "numero" : "soldi", valori: v[k] }))]));
    const debito = per((i, x) => x("debitoLungo") === null && x("debitoBreve") === null ? null : (x("debitoLungo") ?? 0) + (x("debitoBreve") ?? 0));
    righe.indici = [["Crescita dei ricavi sull'anno prima", "perc", per((i, x) => { const p = leggi("ricavi", fini[i] - 364.5 * GIORNO); return num(x("ricavi"), p) && p > 0 ? (x("ricavi") / p - 1) * 100 : null; })],
      ["Margine lordo", "perc", per((i, x) => su(x("lordo"), x("ricavi")))], ["Margine operativo", "perc", per((i, x) => su(x("operativo"), x("ricavi")))], ["Margine netto", "perc", per((i, x) => su(x("utile"), x("ricavi")))],
      ["Flusso libero sui ricavi", "perc", per((i, x) => su(x("libero"), x("ricavi")))], ["Rendimento del patrimonio, 12 mesi (ROE)", "perc", per((i, x) => su(l.dodiciMesi("utile", fini[i]), x("patrimonio")))],
      ["Debito finanziario meno cassa e investimenti a breve", "soldi", per((i, x) => num(debito[i], x("cassa")) && (x("titoli") !== null || !v.titoli.some(t => t !== null)) ? debito[i] - x("cassa") - (x("titoli") ?? 0) : null)],
      ["Attività correnti / passività correnti", "volte", per((i, x) => num(x("correnti"), x("passivoCorrente")) && x("passivoCorrente") > 0 ? x("correnti") / x("passivoCorrente") : null)],
      ["Compensi in azioni sui ricavi", "perc", per((i, x) => su(x("compensi"), x("ricavi")))]].map(([nome, tipo, valori]) => ({ nome, tipo, valori }));
    for (const p in righe) righe[p] = righe[p].filter(r => r.valori.some(x => x !== null));
    return { fini, ...righe };
  };
  const recenti = eventi.map(e => e.fine).reverse(), anni = recenti.filter(f => l.cerca("utile", f, 364) || l.cerca("ricavi", f, 364));
  return { trimestri: crea(recenti.slice(0, 12), l.trimestre), anni: crea(anni.slice(0, 10), (k, f) => l.cerca(k, f, 364)?.valore ?? null) };
}

/* Un elemento per trimestre, con i soli dati gia' pubblici a quella data.
   fattore(ts) = prezzo di allora / prezzo corretto per gli split successivi: porta gli utili per azione alle azioni di oggi. */
export function trimestri(dati, giorni, fattore = () => 1) {
  const depositi = new Map();
  for (const righe of [dati.voci.ricavi, dati.voci.utile, dati.voci.eps].flat()) for (const [, fine, , depositata, accn, modulo] of righe) {
    const d = depositi.get(accn); if (!d || fine > d.fine) depositi.set(accn, { fine, depositata, accn, modulo });
  }
  const eventi = [];
  let ultima = 0;
  for (const d of [...depositi.values()].sort((a, b) => a.depositata - b.depositata || a.fine - b.fine)) {
    if (d.fine <= ultima + 45 * GIORNO) continue; /* rettifiche e documenti sullo stesso periodo */
    ultima = d.fine;
    const { trimestre, dodiciMesi } = lettore(dati, fattore, d.depositata);
    const comunicato = dati.comunicati.findLast(t => t > d.fine && t <= d.depositata + 2 * GIORNO), estera = !d.modulo.startsWith("10-");
    const uscita = comunicato ?? dati.depositi[d.accn] ?? daNY(d.depositata / GIORNO, 12 * 60), o = oraNY(uscita), dopo = o.minuti >= CHIUSURA;
    /* Reazione: dall'ultima chiusura prima della notizia alla prima chiusura dopo. Senza l'ora del comunicato non si puo' sapere. */
    const i = giorni.findIndex(b => oraNY(b.timestamp).giorno >= o.giorno + (dopo ? 1 : 0));
    const reazione = i > 0 && (comunicato || (d.modulo.startsWith("6-K") && dati.depositi[d.accn])) ? (giorni[i].close / giorni[i - 1].close - 1) * 100 : null;
    const e = { fine: d.fine, uscita, valeDa: daNY(o.giorno + (dopo ? 1 : 0)), comunicato: !!comunicato, estera, quando: dopo ? "dopo la chiusura" : o.minuti < APERTURA ? "prima dell'apertura" : "a borsa aperta", reazione, eps12: dodiciMesi("eps", d.fine), eps12Prima: dodiciMesi("eps", d.fine - 364 * GIORNO) };
    for (const v of ["ricavi", "utile", "eps"]) { e[v] = trimestre(v, d.fine); e[v + "Prima"] = trimestre(v, d.fine - 364 * GIORNO); }
    eventi.push(e);
  }
  return eventi;
}

/* P/E di ogni giornata con gli utili noti quel giorno: mediana, quarti e valori ordinati (per dire quanto e' caro oggi). */
export function storiaPE(eventi, giorni, da) {
  const v = []; let i = -1, dal = null;
  for (const b of giorni) {
    while (i + 1 < eventi.length && eventi[i + 1].valeDa <= b.timestamp) i++;
    const eps = eventi[i]?.eps12;
    if (b.timestamp >= da && eps > 0) { v.push(b.close / eps); dal ??= b.timestamp; }
  }
  if (v.length < 60) return null;
  v.sort((a, b) => a - b);
  const q = p => v[Math.round((v.length - 1) * p)];
  return { dal, giorni: v.length, mediana: q(.5), basso: q(.25), alto: q(.75), scala: Array.from({ length: 101 }, (_, k) => q(k / 100)) };
}
