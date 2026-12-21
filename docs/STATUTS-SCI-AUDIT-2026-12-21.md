# Réponse à l'audit des 7 statuts fictifs (21/12/2026)

Modèle corrigé : version « 2026-12-21 (corrigé après l'audit de l'avocat) ». Les 7 exemples ont été régénérés avec ce modèle (mêmes configurations, données complétées là où l'audit demandait des informations).

## Corrections du modèle commun

| Point de l'audit | Correction |
|---|---|
| Démembrement : répartition de l'apport entre usufruitier et nu-propriétaire | Chaque acte d'apport indique la somme versée par l'usufruitier (valeur de l'usufruit) et par le nu-propriétaire (valeur de la nue-propriété). Le total doit égaler l'apport (contrôle bloquant). La méthode est indiquée : barème de l'art. 669 du CGI selon l'âge du plus jeune usufruitier (proposé automatiquement), ou valeur économique convenue. |
| Démembrement : origine des fonds du nu-propriétaire | Question obligatoire : fonds propres ou donation de l'usufruitier. La déclaration figure dans l'acte. Si c'est une donation, une alerte rappelle qu'elle doit être déclarée avant l'apport. |
| Usufruit indivis | Un mandataire commun doit être désigné parmi les usufruitiers (contrôle bloquant) et il est nommé dans l'art. 8. L'usufruit est attribué « indivisément et à parts égales entre eux ». |
| Art. 8 : participation aux décisions | Clause de base, présente dans tous les statuts : usufruitier et nu-propriétaire sont tous deux convoqués et peuvent participer, même sans droit de vote (art. 1844). Le périmètre du vote suit l'option choisie. Dans l'option « usufruitier », le nu-propriétaire garde son vote sur toute décision qui augmenterait ses engagements ou toucherait la substance de ses droits. |
| Art. 8 : droits financiers | Les bénéfices courants distribués vont à l'usufruitier. Les distributions de réserves, le boni de liquidation et le remboursement des apports vont à l'usufruitier en quasi-usufruit (art. 587 C. civ.), avec restitution au nu-propriétaire, sauf convention contraire notifiée. L'art. 18 (liquidation) y renvoie. |
| Majorités en cas de démembrement | Les majorités sont calculées résolution par résolution, selon qui détient le vote. L'appli affiche un tableau « Qui décide ? » (décisions ordinaires, extraordinaires, affectation des bénéfices) et signale tout associé qui emporte seul une catégorie de décisions. |
| Conjoint commun en biens | Nouvelle section « Intervention du conjoint », placée hors des articles : avertissement (art. 1832-2), renonciation expresse à la qualité d'associé, et reconnaissance que les parts restent communes en valeur. Le conjoint a son propre cadre de signature, avec la mention « Bon pour renonciation à la qualité d'associé ». |
| Signatures | Les intervenants non associés (conjoint, gérant tiers) signent dans des cadres distincts. Une société associée signe « représentée par X, sa qualité ». Quand X est aussi associé en son nom, il signe dans les deux cadres. |
| Art. 9 : agrément | Le projet est notifié par LRAR ou par acte de commissaire de justice. Les associés statuent dans les 3 mois. En cas de refus, rachat selon l'art. 1862 (ou rachat par la société), prix fixé selon l'art. 1843-4. Sans offre dans les 6 mois, l'agrément est réputé acquis, sauf dissolution décidée par les associés, que le cédant peut rendre caduque dans le mois en renonçant (art. 1863). L'agrément vise la pleine propriété, l'usufruit et la nue-propriété. Le décès fait l'objet d'un paragraphe distinct ; la réunion de l'usufruit à la nue-propriété se fait sans agrément. |
| Art. 11 : nomination et révocation du gérant | Toujours à plus de la moitié des parts (art. 1846 et 1851), quelle que soit la majorité extraordinaire choisie. |
| Gérant personne morale | Clause de l'art. 1847 : ses dirigeants ont les mêmes responsabilités, tout changement de représentant est notifié, et il ne prend pas les décisions réservées aux associés. Le représentant est nommé. |
| Cogérance | Les actes courants peuvent être faits séparément. Les actes soumis à autorisation sont signés conjointement. L'opposition d'un gérant est inopposable aux tiers sauf s'ils en ont eu connaissance (art. 1849). Un désaccord entre gérants est soumis aux associés. |
| Gérant non associé | Il est entièrement identifié (naissance, nationalité, domicile, filiation). Il accepte ses fonctions et déclare n'être frappé d'aucune interdiction. Contrôle : un gérant doit être un associé ou ce gérant tiers, sous la même identité. |
| Rémunération du gérant | Elle est fixée par une décision collective ordinaire distincte. |
| Plafond d'emprunt | Au choix, par opération ou sur l'encours total des emprunts. |
| Art. 12 : convocations | Par LRAR. L'e-mail est possible seulement pour les associés qui l'ont accepté au préalable par écrit, avec accusé de réception. La consultation écrite donne 15 jours pour répondre ; sans réponse, l'associé est réputé s'être abstenu. |
| Art. 14 : premier exercice | La date de clôture est toujours écrite en toutes lettres. Par défaut, c'est la première clôture qui tombe au moins 3 mois après la signature ; sinon la date choisie, qui est contrôlée. |
| Art. 16 : option IS | La gérance la notifie au SIE avant la fin du 3e mois. La société n'est à l'IS qu'une fois cette notification faite dans le délai. |
| Art. 17 : trésorerie disponible | Définie : sommes en compte, moins les dettes exigibles et les échéances et charges des 3 mois suivants. |
| Contestations | Une tentative de règlement amiable ou de médiation a lieu d'abord, puis le tribunal du siège après 2 mois. |
| Annexe des actes antérieurs | Elle ne contient plus de mention à compléter. Seuls y figurent les actes réels : dépôt des fonds (s'il y a du numéraire) et les actes déclarés dans le questionnaire. Sans acte, il n'y a pas d'annexe et l'art. 20 le dit. |
| Apport d'immeuble | Origine de propriété, charges et base d'évaluation sont obligatoires. Les parts sont libérées et la propriété transférée à la signature de l'acte authentique. Le document s'intitule « Projet de statuts », avec un avertissement « Projet à remettre au notaire », et ne doit pas être signé sous seing privé. Le dossier en ligne exige l'acte notarié d'apport. |

## Contrôles automatiques ajoutés

- **A, capital** : le capital, le nombre de parts et la numérotation sont vérifiés (contrôle bloquant). La génération s'arrête en cas d'écart.
- **B, démembrement** : usufruit + nue-propriété = apport. La méthode, l'origine des fonds et le mandataire commun sont obligatoires. Un écart avec le barème déclenche une alerte.
- **C, sociétés et conjoints** : SIREN, RCS et représentant sont contrôlés. Le conjoint commun en biens est obligatoire et sa civilité est demandée. Les accords en genre (né/née, marié/mariée, lié/liée, frappé/frappée…) suivent la civilité.
- **D, immeuble** : origine, charges et évaluation sont obligatoires, et un projet notarié est produit.
- Un gérant doit être un associé ou le gérant tiers, sous la même identité. Cela corrige l'incohérence de l'exemple 02 (« DUPRÉFICTIF » / « Duprefictif »).

## Exemples

- **02** : le nom du gérant est aligné sur l'associé. Le conjoint intervient dans une section dédiée et signe à part.
- **03** : c'est désormais un projet pour le notaire (origine, charges, évaluation, libération à l'acte). L'annexe contient un acte réel.
- **05** : valeurs selon le barème (usufruit 40 %), mandataire commun, fonds des enfants reçus par donation déclarée.
- **06** : valeurs selon le barème (usufruit 30 %), gérant tiers entièrement identifié.
- **07** : usufruit à sa valeur économique, plafond d'emprunt sur l'encours, intervention de la conjointe.

Le fichier LISEZ-MOI.md signale, pour chaque exemple, l'associé qui emporte seul une catégorie de décisions.
