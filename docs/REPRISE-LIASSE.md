# Reprise de la liasse de l'an dernier (Déclaration fiscale)

Bouton « Reprendre la liasse de l’an dernier » de la page Déclaration fiscale, visible dès qu'un meublé au réel est déclaré par le foyer (nom propre ou indivision).

1. L'utilisateur choisit le PDF de sa liasse LMNP (2031 et 2033) déposée l'an dernier. Le PDF est lu dans le navigateur (pdf.js) ; il n'est ni envoyé ni conservé.
2. `parseLiasse` (src/domain/liasseImport.ts) lit :
   - liasses decla.fr : récapitulatif du résultat par bien, suivi des amortissements excédentaires reportables par bien (stock de début et de fin), détail des immobilisations ;
   - autres liasses (imprimés officiels seuls) : totaux du 2033-B (lignes 232/218, 254, 264, 294, 310, 352/354), déficits du 2033-D (870), stock indiqué en texte (« Amortissements restants à reporter »). La répartition par bien se saisit à la vérification.
3. Écran de vérification : totaux modifiables, rapprochement des biens par l'adresse (`suggestMapping` : deux indices parmi code postal, numéro, nom de la voie), stock de fin par bien modifiable, comparaison des dotations avec le calcul d'Immo-Zen, immobilisations, et proposition de compléter la décomposition du coût d'acquisition (`breakdownFromAssets`) des biens qui n'en ont pas.
4. Validation (`applyLiasse`) : stock de fin N → `deferred_opening` de N + 1 par bien (fait foi sur le calcul), option stock d'ouverture de N, option montants déclarés de N (`filed_*`, contrôle « Comparer avec la déclaration déposée »), `liasse_imported_from` sur le foyer de N + 1. Saisies enregistrées tout de suite ; la page passe sur N + 1.

## Plafond LMNP 2027

Dans « Mes chiffres », bloc « Effet du plafond LMNP » (`lmnpCapEffect`, src/domain/lmnpCap.ts) : amortissement du bien (construction et frais) limité à 2,5 % de sa valeur puis à 10 000 € par foyer, mobilier et travaux hors plafond, stock antérieur à 2027 déductible hors plafond jusqu'en 2036. Projection sur 2027 depuis l'année affichée. Le calcul de la déclaration n'applique pas encore le plafond (à faire après la promulgation de la loi de finances pour 2027).

Tests : tests/liasseImport.test.ts (fixture anonymisée tests/fixtures/liasseDecla.ts, liasse 2025 à trois biens, stock 28 939 €), étape « déclaration fiscale » de tests/e2e/run.ts (PDF reconstitué avec pdf-lib).
