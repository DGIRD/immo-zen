// Pages « Outils gratuits » du site vitrine : simulateur de cash-flow, calcul de rentabilité, plafond de loyer à Paris, révision IRL.
// Générées par scripts/guides.mjs (même en-tête, même pied de page). Le calcul est dans site/outils/outils.js.
import { optinForm } from './optin.mjs';

const field = (label, name, value, unit, extra = '') =>
  `<label${extra}>${label}<span class="in"><input inputmode="decimal" name="${name}" value="${value}" autocomplete="off"><i>${unit}</i></span></label>`;
const select = (label, name, options, extra = '') =>
  `<label${extra}>${label}<span class="in"><select name="${name}"${extra.includes('id=') ? '' : ''}>${options}</select></span></label>`;
const opt = (pairs, selected) => pairs.map(([v, t]) => `<option value="${v}"${String(v) === String(selected) ? ' selected' : ''}>${t}</option>`).join('');
const row = (label, id) => `<div><dt>${label}</dt><dd id="${id}">—</dd></div>`;
const share = '<button type="button" class="btn-link" data-share>Copier le lien de cette simulation</button>';
const seoTitle = (t) => (t.length + 11 <= 65 ? `${t} | Immo-Zen` : t);
const MOIS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const dateLong = (d) => { const [y, m, j] = d.split('-').map(Number); return `${j === 1 ? '1er' : j} ${MOIS_FR[m - 1]} ${y}`; };
const faq = (items) => items.map(([q, r]) => `<details><summary>${q}</summary><p>${r}</p></details>`).join('\n');

export const TOOLS = [
  {
    slug: 'simulateur-cash-flow',
    short: 'Simulateur de cash-flow',
    title: 'Simulateur de cash-flow locatif gratuit (crédit et charges)',
    updated: '2026-12-07',
    h1: 'Simulateur de cash-flow d’un investissement locatif',
    description: 'Calculez gratuitement le cash-flow mensuel d’un investissement locatif : mensualité du crédit, charges, vacance, rendement brut et net, capital remboursé. Sans inscription.',
    pitch: 'Ce que le bien vous coûte ou vous rapporte chaque mois, crédit et charges compris, avant impôts.',
    card: 'Mensualité, charges, vacance : le cash-flow mensuel et le rendement, en direct.',
    guides: [['cash-flow-investissement-locatif', 'Cash-flow positif ou négatif : quand l’accepter'], ['calculer-rentabilite-locative', 'Calculer la rentabilité : brut, net et net-net'], ['financer-investissement-locatif', 'Financer : apport, durée, taux d’endettement']],
    form: `<form class="calc tool-form" id="calc-cashflow" aria-labelledby="form-title">
          <h2 id="form-title">Le bien et son financement</h2>
          <div class="calc-grid">
            ${field('Prix d’achat (frais d’agence inclus)', 'prix', '180000', '€')}
            ${field('Frais de notaire', 'notaire', '7,5', '%')}
            ${field('Travaux', 'travaux', '5000', '€')}
            ${field('Apport', 'apport', '20000', '€')}
            ${field('Taux du crédit', 'taux', '3,4', '%')}
            ${select('Durée du crédit', 'duree', opt([[10, '10 ans'], [15, '15 ans'], [20, '20 ans'], [25, '25 ans']], 20))}
            ${field('Assurance emprunteur', 'assurance', '0,30', '% / an')}
          </div>
          <h2>Les loyers et les charges</h2>
          <div class="calc-grid">
            ${field('Loyer hors charges', 'loyer', '850', '€ / mois')}
            ${field('Vacance locative', 'vacance', '0,5', 'mois / an')}
            ${field('Taxe foncière', 'tf', '900', '€ / an')}
            ${field('Copropriété non récupérable', 'copro', '600', '€ / an')}
            ${field('Assurance propriétaire (PNO)', 'pno', '120', '€ / an')}
            ${field('Entretien et petits travaux', 'entretien', '300', '€ / an')}
            ${field('Gestion par une agence', 'gestion', '0', '% des loyers')}
          </div>
        </form>`,
    out: `<div class="tool-out" aria-live="polite">
          <p class="calc-label">Cash-flow mensuel, avant impôts</p>
          <p class="calc-figure" id="cf-result">—</p>
          <p class="calc-verdict" id="cf-verdict"></p>
          <dl class="tool-dl">
            ${row('Crédit et assurance', 'cf-credit')}
            ${row('Charges et vacance', 'cf-charges')}
            ${row('Montant emprunté', 'cf-emprunt')}
            ${row('Coût total de l’opération', 'cf-cout')}
            ${row('Rendement brut', 'cf-brut')}
            ${row('Rendement net de charges', 'cf-net')}
            ${row('Capital remboursé', 'cf-capital')}
            ${row('Enrichissement (cash-flow + capital)', 'cf-enrichi')}
          </dl>
          <div class="calc-cta">
            <p id="cf-cta-text"></p>
            <a class="btn btn-main" href="../app/">Essayer Immo-Zen gratuitement 30 jours</a>
          </div>
          ${share}
        </div>`,
    body: `<h2 id="methode">Comment le cash-flow est calculé</h2>
<p>Le cash-flow mensuel est ce qui reste chaque mois une fois le loyer encaissé et toutes les dépenses payées, crédit compris :</p>
<p class="formula">Cash-flow = (loyers encaissés − charges) ÷ 12 − mensualité du crédit − assurance emprunteur</p>
<ul>
<li><strong>Loyers encaissés</strong> : le loyer hors charges multiplié par les mois réellement loués (12 moins la vacance).</li>
<li><strong>Charges</strong> : taxe foncière, part non récupérable de la copropriété, assurance propriétaire non occupant, entretien, et frais de gestion si une agence gère le bien.</li>
<li><strong>Montant emprunté</strong> : prix + frais de notaire + travaux − apport.</li>
<li><strong>Capital remboursé</strong> : la part de vos mensualités qui réduit la dette. Elle n’est pas une dépense : c’est votre patrimoine qui augmente.</li>
</ul>
<p>Le résultat est calculé avant impôts : la fiscalité dépend du régime choisi (micro-foncier, réel, LMNP) et de votre taux d’imposition.</p>
<h2 id="lire">Bien lire le résultat</h2>
<p>Un cash-flow négatif n’est pas forcément un mauvais investissement : si l’effort mensuel est inférieur au capital remboursé, vous vous enrichissez quand même. La vraie question est de savoir si cet effort est supportable dans la durée, y compris en cas de vacance ou de travaux imprévus.</p>
<h2 id="exemples">Deux exemples chiffrés</h2>
<p>Mêmes hypothèses de crédit dans les deux cas : 3,5 % sur 25 ans, assurance de 0,30 % par an, un mois de vacance par an. Ce sont des hypothèses d’illustration, à remplacer par les vôtres dans le simulateur.</p>
<table>
  <thead><tr><th>Bien</th><th class="num">Coût total</th><th class="num">Loyer hors charges</th><th class="num">Rendement brut</th><th class="num">Cash-flow mensuel</th></tr></thead>
  <tbody>
    <tr><td>T2 en grande ville, 160 000 € empruntés</td><td class="num">169 250 €</td><td class="num">750 €</td><td class="num">5,3 %</td><td class="num">− 316 €</td></tr>
    <tr><td>Studio en ville moyenne, 70 000 € empruntés</td><td class="num">78 250 €</td><td class="num">520 €</td><td class="num">8,0 %</td><td class="num">+ 5 €</td></tr>
  </tbody>
</table>
<p>Avec un crédit à 3,5 % sur 25 ans, un bien s’autofinance à partir d’environ <strong>8 % de rendement brut</strong>. En dessous, il faut un apport plus élevé ou accepter un effort mensuel. Le détail des deux calculs est dans le guide <a href="../guides/cash-flow-investissement-locatif.html">cash-flow positif en investissement locatif</a>.</p>
<h2 id="bon">Qu’est-ce qu’un bon cash-flow ?</h2>
<p>Un bon cash-flow est un cash-flow <strong>supportable même dans le mauvais scénario</strong> : deux mois de vacance, une taxe foncière en hausse, une dépense imprévue de 1 500 €. Refaites la simulation avec ces hypothèses dégradées : si l’effort reste dans votre budget sans toucher à votre épargne de précaution, le projet tient.</p>
<p>Comparez ensuite le cash-flow au capital remboursé, affiché sous le résultat. Tant que la somme des deux (l’enrichissement) est positive, l’opération crée du patrimoine, à condition de revendre au moins au prix d’achat.</p>
<h2 id="erreurs">Les erreurs fréquentes</h2>
<ul>
<li><strong>Oublier les frais de notaire et les travaux</strong> dans le montant emprunté : la mensualité réelle est plus élevée que prévu.</li>
<li><strong>Ne compter aucune vacance</strong> : un mois sans locataire tous les deux ou trois ans est courant, davantage pour une petite surface étudiante.</li>
<li><strong>Prendre le loyer de l’annonce</strong> sans le vérifier : comparez avec les annonces de logements similaires du quartier et, à Paris, avec le <a href="plafond-loyer-paris.html">plafond de loyer</a>.</li>
<li><strong>Raisonner après impôts trop tôt</strong> : le simulateur donne un cash-flow avant impôts. Au régime réel ou en LMNP au réel, l’impôt des premières années est souvent faible, mais il augmente avec le temps.</li>
</ul>
<h2 id="faq">Questions fréquentes</h2>
${faq([
  ['Quel cash-flow viser pour un premier investissement ?', 'Il n’y a pas de seuil universel. Beaucoup d’investisseurs visent un cash-flow proche de zéro ou positif pour que le bien se finance seul ; d’autres acceptent un effort mensuel en échange d’un bien mieux placé. L’essentiel est que l’effort reste supportable même avec un mois de vacance.'],
  ['Pourquoi compter de la vacance locative ?', 'Entre deux locataires, le logement reste souvent vide quelques semaines. Prévoir un demi-mois à un mois par an évite de surestimer les loyers.'],
  ['Les charges récupérables doivent-elles être saisies ?', 'Non : les charges récupérables sont refacturées au locataire. Seule la part non récupérable de la copropriété reste à votre charge.'],
  ['Le calcul tient-il compte des impôts ?', 'Non, le résultat est avant impôts. Dans Immo-Zen, la simulation complète intègre le régime fiscal de chaque bien.'],
])}`,
  },
  {
    slug: 'calcul-rentabilite-locative',
    short: 'Calcul de rentabilité locative',
    title: 'Calcul de rentabilité locative gratuit : brute, nette, net-net',
    updated: '2026-12-07',
    h1: 'Calcul de la rentabilité locative',
    description: 'Calculez gratuitement la rentabilité locative d’un bien : rendement brut, net de charges et net-net après impôts (micro-foncier, réel, micro-BIC), et le prix maximal à payer. Sans inscription.',
    pitch: 'Les trois rendements d’un bien (brut, net et net-net après impôts) et le prix maximal à payer pour atteindre votre objectif.',
    card: 'Rendement brut, net et net-net après impôts, et le prix maximal à payer.',
    script: 'rentabilite.js',
    guides: [['calculer-rentabilite-locative', 'Calculer la rentabilité : brut, net et net-net'], ['location-nue-ou-meublee-lmnp', 'Location nue ou meublée : quel régime fiscal ?'], ['rentabilite-patrimoine-projet-de-vie', 'Rentabilité, patrimoine et projet de vie']],
    form: `<form class="calc tool-form" id="calc-rentabilite" aria-labelledby="form-title">
          <h2 id="form-title">Le coût du bien</h2>
          <div class="calc-grid">
            ${field('Prix d’achat', 'prix', '150000', '€')}
            ${field('Frais de notaire', 'notaire', '7,5', '%')}
            ${field('Frais d’agence à votre charge', 'agence', '0', '€')}
            ${field('Travaux', 'travaux', '8000', '€')}
            ${field('Mobilier (location meublée)', 'mobilier', '0', '€')}
          </div>
          <h2>Les loyers et les charges</h2>
          <div class="calc-grid">
            ${field('Loyer hors charges', 'loyer', '750', '€ / mois')}
            ${field('Vacance locative', 'vacance', '1', 'mois / an')}
            ${field('Taxe foncière', 'tf', '900', '€ / an')}
            ${field('Copropriété non récupérable', 'copro', '600', '€ / an')}
            ${field('Assurance propriétaire (PNO)', 'pno', '150', '€ / an')}
            ${field('Entretien et petits travaux', 'entretien', '300', '€ / an')}
            ${field('Gestion par une agence', 'gestion', '0', '% des loyers')}
          </div>
          <h2>La fiscalité</h2>
          <div class="calc-grid">
            ${select('Régime fiscal', 'regime', opt([['micro-foncier', 'Location nue : micro-foncier'], ['reel', 'Location nue : régime réel'], ['micro-bic', 'Location meublée : micro-BIC']], 'micro-foncier'))}
            ${select('Votre tranche d’imposition', 'tmi', opt([[0, '0 %'], [11, '11 %'], [30, '30 %'], [41, '41 %'], [45, '45 %']], 30))}
            ${field('Rendement net visé', 'objectif', '4', '%')}
          </div>
        </form>`,
    out: `<div class="tool-out" aria-live="polite">
          <p class="calc-label">Rendement net-net, après impôts</p>
          <p class="calc-figure" id="rt-result">—</p>
          <p class="calc-verdict" id="rt-verdict"></p>
          <dl class="tool-dl">
            ${row('Coût total de l’opération', 'rt-cout')}
            ${row('Rendement brut sur le prix (annonce)', 'rt-brut-prix')}
            ${row('Rendement brut sur le coût total', 'rt-brut')}
            ${row('Rendement net de charges', 'rt-net')}
            ${row('Résultat net annuel', 'rt-resultat')}
            ${row('Impôt et prélèvements sociaux', 'rt-impot')}
            ${row('Prix maximal pour le rendement net visé', 'rt-prixmax')}
          </dl>
          <div class="calc-cta">
            <p id="rt-cta-text"></p>
            <a class="btn btn-main" href="../app/">Essayer Immo-Zen gratuitement 30 jours</a>
          </div>
          ${share}
        </div>`,
    body: `<h2 id="methode">Comment la rentabilité est calculée</h2>
<p>Les trois rendements se calculent sur le <strong>coût total de l’opération</strong>, et non sur le seul prix affiché :</p>
<p class="formula">Coût total = prix + frais de notaire + frais d’agence à votre charge + travaux + mobilier</p>
<ul>
<li><strong>Rendement brut</strong> = loyer annuel hors charges ÷ coût total. Utile pour trier des annonces, jamais pour décider. Le rendement « sur le prix » des annonces est plus flatteur.</li>
<li><strong>Rendement net</strong> = (loyers encaissés − charges non récupérables) ÷ coût total. Les loyers encaissés tiennent compte de la vacance ; les charges sont la taxe foncière, la copropriété non récupérable, l’assurance, l’entretien et la gestion éventuelle.</li>
<li><strong>Rendement net-net</strong> = (résultat net − impôt sur le revenu − prélèvements sociaux) ÷ coût total. C’est ce que le bien vous rapporte vraiment.</li>
</ul>
<h2 id="impots">Les impôts retenus</h2>
<ul>
<li><strong>Micro-foncier</strong> (location nue, jusqu’à 15 000 € de loyers par an) : 30 % d’abattement sur les loyers encaissés, puis impôt à votre tranche et 17,2 % de prélèvements sociaux.</li>
<li><strong>Régime réel</strong> (location nue) : les charges saisies sont déduites des loyers. Les intérêts d’emprunt, aussi déductibles, ne sont pas comptés ici : la rentabilité se mesure indépendamment du financement. Un éventuel déficit n’est pas imputé.</li>
<li><strong>Micro-BIC</strong> (location meublée de longue durée) : 50 % d’abattement sur les loyers, puis impôt à votre tranche et 18,6 % de prélèvements sociaux depuis la loi de financement de la sécurité sociale pour 2026.</li>
</ul>
<p>En location meublée au régime réel (LMNP), l’amortissement du bien efface souvent l’impôt pendant des années : le guide <a href="../guides/location-nue-ou-meublee-lmnp.html">location nue ou meublée</a> compare les quatre régimes sur un même bien.</p>
<h2 id="exemple">Exemple chiffré</h2>
<p>Un T2 ancien acheté 150 000 € avec 11 250 € de frais de notaire (7,5 %) et 8 000 € de travaux, loué 750 € par mois hors charges avec un mois de vacance par an, et 1 950 € de charges non récupérables par an (hypothèses d’illustration) :</p>
<table>
  <thead><tr><th>Étape</th><th class="num">Montant</th></tr></thead>
  <tbody>
    <tr><td>Coût total : 150 000 + 11 250 + 8 000</td><td class="num">169 250 €</td></tr>
    <tr><td>Loyer annuel : 750 × 12</td><td class="num">9 000 €</td></tr>
    <tr><td><strong>Rendement brut</strong> : 9 000 ÷ 169 250</td><td class="num"><strong>5,32 %</strong></td></tr>
    <tr><td>Loyers encaissés (11 mois) − charges : 8 250 − 1 950</td><td class="num">6 300 €</td></tr>
    <tr><td><strong>Rendement net</strong> : 6 300 ÷ 169 250</td><td class="num"><strong>3,72 %</strong></td></tr>
  </tbody>
</table>
<p>Le rendement net-net dépend ensuite du régime fiscal et de votre tranche d’imposition : le simulateur le calcule pour le micro-foncier, le réel et le micro-BIC. Le guide <a href="../guides/calculer-rentabilite-locative.html">rentabilité locative</a> détaille le même exemple jusqu’au net-net.</p>
<h2 id="reperes">Quelle rentabilité selon le type de ville ?</h2>
<table>
  <thead><tr><th>Type de marché</th><th class="num">Rendement brut courant</th><th>Ce qu’il faut surveiller</th></tr></thead>
  <tbody>
    <tr><td>Paris et grandes villes chères</td><td class="num">3 à 4 %</td><td>Cash-flow souvent négatif, valeur patrimoniale élevée, encadrement des loyers</td></tr>
    <tr><td>Grandes villes régionales</td><td class="num">4 à 6 %</td><td>Équilibre entre rendement et demande locative</td></tr>
    <tr><td>Villes moyennes</td><td class="num">6 à 8 %</td><td>Dynamisme de l’emploi et de la population, vacance</td></tr>
    <tr><td>Petites villes et zones peu tendues</td><td class="num">8 % et plus</td><td>Revente plus difficile, risque de vacance et de travaux</td></tr>
  </tbody>
</table>
<p>Ces fourchettes sont des ordres de grandeur, pas des seuils : un rendement élevé rémunère souvent un risque plus élevé. Comparez toujours des biens du même secteur.</p>
<h2 id="prixmax">Le prix maximal à payer</h2>
<p>Le calcul inverse la formule du rendement net : coût total maximal = résultat net ÷ rendement visé, puis on retire les travaux, les frais d’agence et le mobilier, et on divise par 1 + frais de notaire. C’est le prix d’achat à viser pour atteindre votre objectif, à justifier dans votre offre par les travaux et les ventes comparables.</p>
<h2 id="faq">Questions fréquentes</h2>
${faq([
  ['Quelle est une bonne rentabilité locative ?', 'Il n’y a pas de seuil universel. Une rentabilité brute de 3 à 4 % est courante dans les grandes villes chères, de 6 à 8 % dans de nombreuses villes moyennes. Comparez plutôt la rentabilité nette de biens comparables dans le même secteur, en tenant compte du risque et de la valeur future du bien.'],
  ['Faut-il inclure les frais de notaire ?', 'Oui. La rentabilité se calcule sur le coût total : prix, frais de notaire, frais d’agence à la charge de l’acheteur, travaux et mobilier. Calculée sur le seul prix, elle paraît plus élevée qu’elle n’est.'],
  ['Le crédit entre-t-il dans la rentabilité ?', 'Non : la rentabilité mesure ce que rapporte le bien, quel que soit son financement. L’effet du crédit se mesure avec le cash-flow : utilisez le simulateur de cash-flow pour le calculer.'],
  ['Pourquoi le résultat diffère-t-il de mon impôt réel ?', 'Le calcul applique votre tranche marginale à ce seul revenu, sans tenir compte du quotient familial, des seuils des régimes micro ni des autres revenus du foyer. C’est une estimation pour comparer des biens, pas un calcul d’impôt.'],
])}`,
  },
  {
    slug: 'plafond-loyer-paris',
    short: 'Plafond de loyer à Paris',
    title: 'Encadrement des loyers Paris 2026 : calcul du plafond',
    updated: '2026-12-07',
    h1: 'Calcul du plafond de loyer à Paris',
    description: 'Calculez le loyer maximum autorisé à Paris selon le quartier, le nombre de pièces, l’époque de construction et la location vide ou meublée. Barème de l’arrêté du 12 juin 2026.',
    pitch: 'Le loyer de référence majoré de votre quartier, multiplié par la surface : le loyer hors charges à ne pas dépasser.',
    card: 'Quartier, pièces, époque, vide ou meublé : le loyer maximum autorisé.',
    guides: [['location-nue-ou-meublee-lmnp', 'Location nue ou meublée : quel régime choisir'], ['revision-loyer-irl', 'Révision du loyer avec l’IRL']],
    form: `<form class="calc tool-form" id="calc-plafond" aria-labelledby="form-title">
          <h2 id="form-title">Le logement</h2>
          <div class="calc-grid">
            <label>Arrondissement<span class="in"><select name="arr" id="pl-arr">${opt(Array.from({ length: 20 }, (_, i) => [i + 1, i === 0 ? '1er' : `${i + 1}e`]), 18)}</select></span></label>
            <label>Quartier<span class="in"><select name="quartier" id="pl-quartier"></select></span></label>
            ${select('Nombre de pièces', 'pieces', opt([[1, '1 pièce'], [2, '2 pièces'], [3, '3 pièces'], [4, '4 pièces et plus']], 2))}
            ${select('Construction', 'epoque', opt([[0, 'Avant 1946'], [1, '1946 à 1970'], [2, '1971 à 1990'], [3, 'Après 1990']], 0))}
            ${select('Location', 'type', opt([['vide', 'Vide'], ['meuble', 'Meublée']], 'meuble'))}
            ${field('Surface habitable', 'surface', '40', 'm²')}
            ${field('Loyer envisagé (facultatif)', 'loyer', '1300', '€ HC / mois', ' class="wide"')}
          </div>
          <p class="small">Le quartier administratif figure sur l’avis de taxe foncière ou sur la carte officielle de la Ville de Paris (loyers.paris.fr). Un doute sur l’époque de construction : retenez celle du permis de construire.</p>
        </form>`,
    out: `<div class="tool-out" aria-live="polite">
          <p class="calc-label">Loyer maximum hors charges</p>
          <p class="calc-figure" id="pl-result">—</p>
          <p class="calc-verdict" id="pl-verdict"></p>
          <dl class="tool-dl">
            ${row('Quartier', 'pl-quartier-nom')}
            ${row('Loyer de référence majoré', 'pl-maj-m2')}
            ${row('Loyer de référence', 'pl-ref-m2')}
            ${row('Loyer de référence minoré', 'pl-min-m2')}
            ${row('Loyer de référence × surface', 'pl-ref')}
            ${row('Loyer minoré × surface', 'pl-min')}
          </dl>
          <p class="tool-note">Barème de l’arrêté préfectoral du 12 juin 2026, prorogé par l’arrêté du 23 novembre 2026 : il s’applique aux baux signés ou renouvelés depuis le 1er juillet 2026, jusqu’à la publication de la grille suivante. L’encadrement est prolongé jusqu’au 23 novembre 2028.</p>
          <div class="calc-cta">
            <p>Immo-Zen vérifie le plafond pour chaque bien en zone encadrée, à côté du loyer de marché et de la simulation de rentabilité.</p>
            <a class="btn btn-main" href="../app/">Essayer Immo-Zen gratuitement 30 jours</a>
          </div>
          ${share}
        </div>`,
    script: 'plafonds-paris-2026.js',
    body: `<h2 id="regle">La règle à Paris</h2>
<p>À Paris, le loyer hors charges d’un logement loué vide ou meublé ne peut pas dépasser le <strong>loyer de référence majoré</strong> fixé chaque année par arrêté préfectoral, multiplié par la surface habitable. Il dépend de quatre critères :</p>
<ul>
<li>le quartier (80 quartiers regroupés en 14 secteurs) ;</li>
<li>le nombre de pièces principales (1, 2, 3, 4 et plus) ;</li>
<li>l’époque de construction (avant 1946, 1946 à 1970, 1971 à 1990, après 1990) ;</li>
<li>la location vide ou meublée.</li>
</ul>
<p class="formula">Loyer maximum = loyer de référence majoré (€/m²) × surface habitable (m²)</p>
<p>Le loyer de référence majoré vaut 120 % du loyer de référence, le loyer minoré 70 %. Le bail doit mentionner le loyer de référence et le loyer de référence majoré.</p>
<h2 id="arrondissements">Loyers de référence majorés par arrondissement</h2>
<p>Pour un deux-pièces construit avant 1946, le cas le plus fréquent à Paris, voici la fourchette des loyers de référence majorés selon les quartiers de chaque arrondissement (barème en vigueur du {{PARIS_FROM}} au {{PARIS_TO}}). Le simulateur ci-dessus donne le montant exact pour votre quartier, votre époque de construction et votre nombre de pièces.</p>
{{PARIS_TABLE}}
<p>Exemple : un deux-pièces de 40 m² construit avant 1946 et loué vide dans un quartier à {{PARIS_EX_RATE}} €/m² ne peut pas être loué plus de <strong>{{PARIS_EX_RENT}} € hors charges</strong> par mois (hors complément de loyer).</p>
<h2 id="complement">Le complément de loyer</h2>
<p>Un loyer au-dessus du plafond n’est possible qu’avec un complément de loyer, justifié par des caractéristiques de localisation ou de confort exceptionnelles par rapport aux logements comparables du quartier. Il doit être mentionné et justifié dans le bail, et le locataire peut le contester dans un délai d’un an après la signature (trois mois auparavant).</p>
<h2 id="faq">Questions fréquentes</h2>
${faq([
  ['L’encadrement des loyers continue-t-il après le 24 novembre 2026 ?', 'Oui. La loi du 21 novembre 2026 prolonge l’expérimentation de deux ans, jusqu’au 23 novembre 2028. À Paris, un arrêté du 23 novembre 2026 proroge les loyers de référence du 12 juin 2026, sans changer les montants.'],
  ['Comment connaître le quartier de mon logement ?', 'Le quartier administratif figure sur l’avis de taxe foncière. La Ville de Paris propose aussi une carte des loyers de référence où l’on peut saisir l’adresse.'],
  ['Le plafond s’applique-t-il aux charges ?', 'Non : le plafond porte sur le loyer hors charges. Les charges récupérables ou le forfait de charges s’ajoutent.'],
  ['Que risque un bailleur qui dépasse le plafond ?', 'Le locataire peut demander la mise en conformité et le remboursement du trop-perçu, dans un délai d’un an depuis la loi du 21 novembre 2026. Le préfet peut aussi prononcer une amende administrative, jusqu’à 5 000 € pour un particulier et 15 000 € pour une société.'],
])}`,
  },
  {
    slug: 'revision-loyer-irl',
    short: 'Révision de loyer (IRL)',
    title: 'Calcul de révision de loyer IRL 2026 : nouveau loyer',
    updated: '2026-12-07',
    h1: 'Calcul de la révision de loyer (IRL)',
    description: 'Calculez le nouveau loyer après révision annuelle selon l’indice de référence des loyers (IRL) de l’INSEE, avec le dernier indice publié et une lettre type à envoyer au locataire.',
    pitch: 'Le nouveau loyer selon le dernier indice publié par l’INSEE, avec la lettre à envoyer à votre locataire.',
    card: 'Le nouveau loyer selon le dernier IRL publié, et la lettre au locataire.',
    guides: [['revision-loyer-irl', 'Révision du loyer : calcul, délais et lettre type'], ['regularisation-charges-locatives', 'Régularisation des charges locatives']],
    form: `<form class="calc tool-form" id="calc-irl" aria-labelledby="form-title">
          <h2 id="form-title">Le bail</h2>
          <div class="calc-grid">
            ${field('Loyer actuel hors charges', 'loyer', '850', '€ / mois')}
            ${select('Trimestre de référence du bail', 'trimestre', opt([[1, '1er trimestre'], [2, '2e trimestre'], [3, '3e trimestre'], [4, '4e trimestre']], 3))}
            <label class="wide">Date de la révision<span class="in"><input type="date" name="date" value=""></span></label>
            <label class="wide check"><input type="checkbox" name="dpe"> Le logement est classé F ou G au DPE</label>
          </div>
          <p class="small">Le trimestre de référence est indiqué dans le bail. À défaut, c’est celui du dernier indice publié à la date de signature.</p>
        </form>`,
    out: `<div class="tool-out" id="irl-out" aria-live="polite">
          <p class="calc-label">Nouveau loyer hors charges</p>
          <p class="calc-figure" id="irl-result">—</p>
          <p class="calc-verdict" id="irl-verdict"></p>
          <dl class="tool-dl">
            ${row('Hausse', 'irl-hausse')}
            ${row('Indices retenus', 'irl-indices')}
          </dl>
          <p class="calc-detail" id="irl-detail"></p>
          <label class="tool-letter">Lettre au locataire<textarea id="irl-lettre" rows="9" readonly></textarea></label>
          <button type="button" class="btn-link" id="irl-copier">Copier la lettre</button>
          <div class="calc-cta">
            <p>Dans Immo-Zen, la révision est proposée chaque année à la bonne date et le nouvel avis d’échéance est prêt.</p>
            <a class="btn btn-main" href="../app/">Essayer Immo-Zen gratuitement 30 jours</a>
          </div>
          ${share}
        </div>`,
    script: 'irl.js',
    body: `<h2 id="calcul">Le calcul</h2>
<p class="formula">Nouveau loyer = loyer actuel × IRL du trimestre de référence ÷ IRL du même trimestre un an plus tôt</p>
<p>L’indice retenu est le dernier publié par l’INSEE à la date de révision pour le trimestre mentionné au bail. L’INSEE publie l’IRL vers le 15 avril (1er trimestre), le 15 juillet (2e), le 15 octobre (3e) et le 15 janvier (4e).</p>
<h2 id="indices">Les derniers indices publiés</h2>
{{IRL_TABLE}}
<p>Exemple : un loyer de 750 € révisé avec l’indice du {{IRL_EX_Q}} passe à <strong>{{IRL_EX_RENT}} €</strong> (750 × {{IRL_EX_NEW}} ÷ {{IRL_EX_OLD}}). Le guide <a href="../guides/revision-loyer-irl.html">révision du loyer avec l’IRL</a> explique quel trimestre retenir et fournit une lettre type.</p>
<h2 id="regles">Les règles à respecter</h2>
<ul>
<li>Le bail doit contenir une clause de révision ; la révision a lieu au plus une fois par an, à la date anniversaire ou à la date prévue au bail.</li>
<li>Elle n’est pas rétroactive : demandée après la date prévue, elle s’applique à la date de la demande. Le bailleur dispose d’un an pour la demander.</li>
<li>Un logement classé F ou G au DPE ne peut pas voir son loyer révisé (métropole, depuis le 24 août 2022).</li>
</ul>
<h2 id="faq">Questions fréquentes</h2>
${faq([
  ['Quel est le dernier IRL publié ?', '{{LAST_IRL}}'],
  ['Faut-il envoyer un courrier recommandé ?', 'Ce n’est pas obligatoire, mais un écrit (courrier ou courriel) daté permet de prouver la date de la demande, qui compte puisque la révision n’est pas rétroactive.'],
  ['Le locataire peut-il refuser la révision ?', 'Non, si le bail prévoit la clause de révision et que le calcul respecte l’IRL. Il peut en revanche contester un calcul erroné.'],
  ['Et en cas de travaux d’amélioration ?', 'Une majoration de loyer pour travaux est possible si le bail la prévoit, selon des règles distinctes de la révision annuelle.'],
])}`,
  },
];

const DISCLAIMER = (date) => `<p class="small disclaimer">Ce calcul donne une estimation à titre indicatif, à jour au ${date}. Vérifiez les règles applicables avec les textes officiels (service-public.fr, paris.fr, insee.fr) ou un professionnel avant de décider.</p>`;

const OPTIN_FOR = { 'simulateur-cash-flow': 'calcul-cash-flow', 'plafond-loyer-paris': 'calcul-plafond', 'revision-loyer-irl': 'calcul-irl' };

export function toolPage(t, { site, dateFr, lastIrl, tokens = {} }) {
  const fill = (html) => html.replace('{{LAST_IRL}}', lastIrl).replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => tokens[k] ?? m);
  const canonical = `${site}/outils/${t.slug}.html`;
  const guides = t.guides.map(([s, l]) => `<li><a href="../guides/${s}.html"><span class="cat">Guide</span>${l}</a></li>`).join('');
  const others = TOOLS.filter((x) => x.slug !== t.slug).map((x) => `<li><a href="${x.slug}.html"><span class="cat">Outil</span>${x.short}</a></li>`).join('');
  const body = `    <div class="wrap tool">
      <nav class="breadcrumb" aria-label="Fil d'Ariane"><a href="../">Accueil</a> › <a href="./">Outils gratuits</a> › <span>${t.short}</span></nav>
      <h1>${t.h1}</h1>
      <p class="tool-pitch">${t.pitch} Gratuit, sans inscription.</p>
      <div class="tool-grid">
        ${t.form}
        ${t.out}
      </div>
      ${OPTIN_FOR[t.slug] ? optinForm({ source: OPTIN_FOR[t.slug], prefix: '../', heading: 'h2' }) : ''}
      <div class="prose tool-prose">
${fill(t.body)}
        ${DISCLAIMER(t.updated ? dateLong(t.updated) : dateFr)}
        <section class="related" aria-labelledby="related-title">
          <h2 id="related-title">Pour aller plus loin</h2>
          <ul>${guides}${others}</ul>
        </section>
      </div>
    </div>
    ${t.script ? `<script src="${t.script}" defer></script>` : ''}
    <script src="outils.js" defer></script>`;
  const jsonld = {
    '@context': 'https://schema.org', '@type': 'WebApplication', name: t.short, description: t.description, url: canonical,
    applicationCategory: 'FinanceApplication', operatingSystem: 'Tous navigateurs', inLanguage: 'fr-FR',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
    publisher: { '@type': 'Organization', name: 'Immo-Zen', url: site },
  };
  const qa = [...fill(t.body).matchAll(/<details><summary>([\s\S]*?)<\/summary><p>([\s\S]*?)<\/p><\/details>/g)]
    .map(([, q, r]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: r } }));
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Accueil', item: `${site}/` }, { '@type': 'ListItem', position: 2, name: 'Outils gratuits', item: `${site}/outils/` }, { '@type': 'ListItem', position: 3, name: t.short }] };
  return { canonical, body, title: seoTitle(t.title), description: t.description, jsonld: [jsonld, { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: qa }, crumbs] };
}

export function toolsIndex({ site }) {
  const canonical = `${site}/outils/`;
  const cards = TOOLS.map((t) => `<li><a href="${t.slug}.html"><span class="cat">Gratuit</span><strong>${t.short}</strong><span>${t.card}</span></a></li>`).join('\n          ');
  const body = `    <div class="wrap tool">
      <nav class="breadcrumb" aria-label="Fil d'Ariane"><a href="../">Accueil</a> › <span>Outils gratuits</span></nav>
      <h1>Outils gratuits pour investisseurs et bailleurs</h1>
      <p class="tool-pitch">Des calculettes sans inscription, issues des fonctions de l’application Immo-Zen.</p>
      <ul class="tool-cards">
          ${cards}
      </ul>
    </div>`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Outils gratuits Immo-Zen', url: canonical, inLanguage: 'fr-FR' };
  return { canonical, body, title: 'Outils gratuits pour investir dans le locatif | Immo-Zen', description: 'Calculettes gratuites et sans inscription pour l’investissement locatif : calcul de rentabilité locative, simulateur de cash-flow, plafond de loyer à Paris, révision de loyer avec l’IRL.', jsonld };
}
