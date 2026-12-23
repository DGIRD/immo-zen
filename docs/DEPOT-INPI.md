# Dépôt des SCI à l'INPI (guichet unique)

## Où en est-on
- **Lot 1, préparation (23/12/2026)** : le dossier est mis au format de l'API et contrôlé. **Rien n'est envoyé à l'INPI.**
- Lot 2 : connexion et essais sur la démonstration (compte sur procedures-demo.inpi.fr, conditions d'utilisation à accepter sur le site).
- Lot 3 : relevé quotidien de l'état des dossiers et demandes de correction (pas de notification dans le contrat d'interface).
- Lot 4 : dépôt réel, déclenché par un clic de l'administrateur ; paiement par API avec un compte client INPI (provision de 500 € au moins), ou par carte sur le site.

## Code
- `src/domain/inpi.ts` : adresses et lieux de naissance reconnus (Base Adresse Nationale, geo.api.gouv.fr), formalité (`inpiFormality`), pièces et codes (`inpiAttachments`), contrôles (`inpiCheck`).
- `src/domain/inpiCodes.ts` : nationalités, pays et types de voie du dictionnaire de données de décembre 2026.
- `src/pages/InpiPreparation.tsx` : Administration › Dossiers SCI › « Dépôt à l'INPI » : « Vérifier avant dépôt », « Données INPI (JSON) ». Le JSON contient des données personnelles : ne pas le joindre à une demande publique.
- Pas de migration ni de fonction serveur.

## Mention de conformité
L'INPI demande au mandataire une copie recto verso de la pièce d'identité du client avec une attestation manuscrite de conformité à l'original, datée et signée ([FAQ](https://www.inpi.fr/faq/56), pièce PJ_11 du dictionnaire). Elle est demandée au gérant dans la liste des pièces ; la lecture automatique ne la vérifie pas, d'où le rappel dans « À relire ».

## À confirmer en démonstration
Le dictionnaire ne dit pas tout ce qui est obligatoire. Choix faits ici, à vérifier :
- rôles : gérant associé 29, gérant non associé 30, associé 75 ;
- activité : 07060105 (location de biens loués nus, à titre non professionnel) ; le libellé ne cite pas les logements, que 07060106 classe « à titre professionnel » ;
- fiscalité : IR 120 (revenu foncier), IS 114 avec l'option 211, TVA 316, ou 312 avec 411 sur option ;
- bénéficiaires effectifs : modalité 1 (plus de 25 %) ou 0 (représentant légal) ; voix d'un démembrement comptées selon la catégorie de décisions la plus large ;
- statuts à adresses masquées : version signée confidentielle, version masquée publique, toutes deux en PJ_01 ;
- chemin (`path`) de chaque pièce, bloc `declarant` du mandataire et format des dates : à compléter au lot 2.

Non couverts : pièces en image (à convertir en PDF), représentant d'un gérant personne morale, nom et prénoms séparés d'un bénéficiaire effectif détenant une société associée. Ils sont signalés à l'écran.

## Sources
[Page des API](https://www.inpi.fr/ressources/formalites-dentreprises/acces-aux-api-guichet-unique) : contrat d'interface (juin 2026), dictionnaire de données et catégorisation des activités (décembre 2026).
