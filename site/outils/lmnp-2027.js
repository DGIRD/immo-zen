/* Immo-Zen — plafonnement des amortissements LMNP prévu par la loi de finances pour 2027 (article 7, texte adopté
   en nouvelle lecture le 16 décembre 2026, amendement n° 1834) : amortissement du bien limité à 2,5 % de sa valeur
   par an (1,5 % en meublé de tourisme), puis à 10 000 € par foyer et par an (5 000 € en meublé de tourisme,
   10 000 € au total en cas de cumul). Toutes les locations sont concernées, y compris celles commencées avant
   le 1er octobre 2026. Le stock d'amortissements non déduits avant 2027 reste déductible, hors plafond, jusqu'en
   2036. Testé dans tests/site.test.ts. */
(function (root) {
  const PS = 0.186;
  const PLAFOND_FOYER = 10000, PLAFOND_TOURISME = 5000;
  /** biens : [{ base, duree, tourisme }], resultat : résultat avant amortissement du foyer, stock : amortissements
   *  non déduits à fin 2026 (reportables jusqu'en 2036), tmi */
  function calcul({ biens, resultat, stock = 0, tmi }) {
    const lignes = biens.filter((b) => b.base > 0 && b.duree > 0).map((b) => {
      const actuel = b.base / b.duree;
      const taux = b.tourisme ? 0.015 : 0.025;
      return { ...b, actuel, plafonne: Math.min(actuel, b.base * taux) };
    });
    const actuel = lignes.reduce((s, l) => s + l.actuel, 0);
    const somme = (tourisme) => lignes.filter((l) => !!l.tourisme === tourisme).reduce((s, l) => s + l.plafonne, 0);
    const apres = Math.min(PLAFOND_FOYER, somme(false) + Math.min(PLAFOND_TOURISME, somme(true)));
    const res = Math.max(0, resultat), reporte = Math.max(0, stock || 0);
    // L'amortissement ne peut pas créer de déficit : seule la part utilisée réduit l'impôt. Le stock d'avant 2027
    // s'impute dans les deux cas (sans limite aujourd'hui, hors plafond jusqu'en 2036 avec la réforme).
    const imposableAvant = Math.max(0, res - actuel - reporte), imposableApres = Math.max(0, res - apres - reporte);
    const surplus = imposableApres - imposableAvant;
    return {
      lignes, actuel, apres, perte: actuel - apres, concerne: apres < actuel - 0.5,
      imposableAvant, imposableApres, surplus, impot: surplus * (tmi + PS),
    };
  }
  const api = { calcul, PS, PLAFOND_FOYER, PLAFOND_TOURISME };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ImmoZenLmnp2027 = api;
})(typeof window !== 'undefined' ? window : globalThis);
