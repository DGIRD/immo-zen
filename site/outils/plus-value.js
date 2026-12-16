/* Immo-Zen — plus-value immobilière d'un bien locatif : régime actuel et réforme votée par le Sénat
   le 24 novembre 2026 (taux global de 20 % après 2 ans, 32 % avant, sans abattement ni surtaxe,
   prix d'achat revalorisé de l'inflation, ventes à partir du 1er janvier 2028). Testé dans tests/site.test.ts. */
(function (root) {
  const IR = 0.19, PS = 0.172;
  // Abattements pour durée de détention (CGI, art. 150 VC), n = années pleines de détention
  function abattementIR(n) { if (n < 6) return 0; if (n >= 22) return 1; return (n - 5) * 0.06; }
  function abattementPS(n) {
    if (n < 6) return 0; if (n >= 30) return 1;
    if (n <= 21) return (n - 5) * 0.0165;
    if (n === 22) return 16 * 0.0165 + 0.016;
    return 16 * 0.0165 + 0.016 + (n - 22) * 0.09;
  }
  // Surtaxe sur les plus-values imposables de plus de 50 000 € (CGI, art. 1609 nonies G)
  function surtaxe(pv) {
    const t = [[50000, 60000, 0.02, 1 / 20], [100000, 110000, 0.03, 1 / 10], [150000, 160000, 0.04, 15 / 100], [200000, 210000, 0.05, 20 / 100], [250000, 260000, 0.06, 25 / 100]];
    if (pv <= 50000) return 0;
    for (let i = 0; i < t.length; i++) {
      const [lo, hi, taux, coef] = t[i];
      if (pv <= hi) return Math.max(0, taux * pv - (hi - pv) * coef);
      const next = t[i + 1];
      if (!next || pv <= next[0]) return taux * pv;
    }
    return 0.06 * pv;
  }
  const r100 = (x) => Math.round(x * 100) / 100;
  function anneesPleines(achat, vente) {
    const a = new Date(achat), v = new Date(vente);
    let n = v.getFullYear() - a.getFullYear();
    if (v.getMonth() < a.getMonth() || (v.getMonth() === a.getMonth() && v.getDate() < a.getDate())) n -= 1;
    return Math.max(0, n);
  }
  /** p : prixAchat, prixVente, fraisReels, travauxReels, amortissements (LMNP, réintégrés), achat, vente (dates ISO), inflation (taux annuel, hypothèse) */
  function calcul(p) {
    const n = anneesPleines(p.achat, p.vente);
    const frais = Math.max(p.fraisReels || 0, p.prixAchat * 0.075);
    const travaux = Math.max(p.travauxReels || 0, n > 5 ? p.prixAchat * 0.15 : 0);
    const amort = p.amortissements || 0;
    const pvBrute = Math.max(0, p.prixVente - p.prixAchat - frais - travaux + amort);
    const pvIR = pvBrute * (1 - abattementIR(n));
    const pvPS = pvBrute * (1 - abattementPS(n));
    const sur = surtaxe(pvIR);
    const actuel = { pvBrute, pvIR, pvPS, ir: pvIR * IR, ps: pvPS * PS, surtaxe: sur, total: pvIR * IR + pvPS * PS + sur };
    const coef = Math.pow(1 + (p.inflation || 0), n);
    const pvReforme = Math.max(0, p.prixVente - p.prixAchat * coef - frais - travaux + amort);
    const taux = n >= 2 ? 0.2 : 0.32;
    const reforme = { pv: pvReforme, taux, total: pvReforme * taux, coef };
    return { annees: n, frais, travaux, actuel: Object.fromEntries(Object.entries(actuel).map(([k, v]) => [k, r100(v)])), reforme: { ...reforme, pv: r100(reforme.pv), total: r100(reforme.total) }, ecart: r100(reforme.total - actuel.total) };
  }
  const api = { calcul, abattementIR, abattementPS, surtaxe, anneesPleines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ImmoZenPlusValue = api;
})(typeof window !== 'undefined' ? window : globalThis);
