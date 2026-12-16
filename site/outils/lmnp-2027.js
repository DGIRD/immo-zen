/* Immo-Zen — plafonnement des amortissements LMNP prévu par le projet de loi de finances pour 2027
   (version adoptée par le Sénat le 9 décembre 2026, non définitive) : amortissement du bien limité à 2,5 % de sa
   valeur par an (1,5 % en meublé de tourisme), et à 7 000 € par foyer et par an (5 000 € en tourisme), sauf pour les
   locations commencées au plus tard le 1er octobre 2026. Testé dans tests/site.test.ts. */
(function (root) {
  const PS = 0.186;
  /** biens : [{ base, duree, avant (location commencée au plus tard le 1/10/2026), tourisme }], resultat : résultat avant amortissement du foyer, tmi */
  function calcul({ biens, resultat, tmi }) {
    const lignes = biens.filter((b) => b.base > 0 && b.duree > 0).map((b) => {
      const actuel = b.base / b.duree;
      const taux = b.tourisme ? 0.015 : 0.025;
      return { ...b, actuel, plafonne: b.avant ? actuel : Math.min(actuel, b.base * taux) };
    });
    const actuel = lignes.reduce((s, l) => s + l.actuel, 0);
    const exempte = lignes.filter((l) => l.avant).reduce((s, l) => s + l.plafonne, 0);
    const soumis = lignes.filter((l) => !l.avant);
    const plafondFoyer = soumis.some((l) => !l.tourisme) ? 7000 : 5000;
    const soumisTotal = soumis.reduce((s, l) => s + l.plafonne, 0);
    const apres = exempte + Math.min(soumisTotal, soumis.length ? plafondFoyer : 0);
    const res = Math.max(0, resultat);
    // L'amortissement ne peut pas créer de déficit : seule la part utilisée réduit l'impôt.
    const imposableAvant = Math.max(0, res - actuel), imposableApres = Math.max(0, res - apres);
    const surplus = imposableApres - imposableAvant;
    return {
      lignes, actuel, apres, perte: actuel - apres, concerne: soumis.length > 0 && apres < actuel,
      imposableAvant, imposableApres, surplus, impot: surplus * (tmi + PS),
    };
  }
  const api = { calcul, PS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ImmoZenLmnp2027 = api;
})(typeof window !== 'undefined' ? window : globalThis);
