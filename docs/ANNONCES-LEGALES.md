# Annonces légales (création de SCI clé en main)

L'annonce légale de constitution des SCI clé en main est commandée chez **Pappers Services** par API,
depuis **Administration › Dossiers et achats › Dossiers SCI**, dossier ouvert, bloc « Annonce légale ».

## Déroulé

1. À l'ouverture du dossier (statut « Reçu, en relecture »), la fonction `annonce-legale` lit le département du siège
   (code postal), la liste des journaux habilités de ce département et le type « Constitution SCI ».
2. Le texte est prérempli avec `legalNotice()` (src/domain/sciDossier.ts). Relisez-le : c'est le texte publié.
   Une ligne = un paragraphe, « Intitulé : » passe en gras (seules les balises `p` et `b` sont acceptées par Pappers).
3. « Calculer le devis » : tarif réglementé (191 € HT pour une SCI en 2026), date de parution et de bouclage.
4. « Commander l'annonce (Pappers) » :
   - une ligne `legal_notice_orders` est créée **avant** l'appel (verrou : une seule commande active par dossier) ;
   - en production, le solde prépayé Pappers est débité ;
   - l'attestation de parution (immédiate) est rangée dans les documents du client et dans les pièces du dossier (clé `annonce`) ;
   - le dossier passe à l'étape « Annonce légale commandée » et le client reçoit un e-mail (journal, date de parution).
5. « Suivre l'annonce » relit le statut ; une fois « Publiée », le justificatif de parution est rangé (clé `justificatif_annonce`).

En **préproduction** (mode `test`), rien n'est débité, le client n'est ni prévenu ni modifié, et l'attestation d'essai va
dans les documents de l'administrateur.

## Configuration (secrets des fonctions Supabase)

Dans Supabase › Edge Functions › Secrets (projet sbxnjvjsapnsdeenmvtm) :

| Secret | Valeur |
| --- | --- |
| `PAPPERS_SERVICES_API_KEY_TEST` | clé de préproduction (services.pappers.fr › Mon compte › Mes informations) |
| `PAPPERS_SERVICES_API_KEY` | clé de production |
| `PAPPERS_SERVICES_MODE` | `test` (défaut) ou `production` |

Les clés ne vont ni dans le dépôt ni dans les secrets GitHub : le workflow « Fonctions serveur Supabase » ne les écrase pas.
Avant de passer en `production`, rechargez le solde (Pappers Services › Moyens de paiement et solde). Une facture est
émise à chaque recharge ; la rétro-commission (5 %) fait l'objet d'un reporting mensuel de Pappers.

## Mise en ligne

1. Appliquer la migration `20261221000200_annonces_legales.sql` (après `20261221000100_dossiers_sci.sql`).
2. Déployer la fonction `annonce-legale` (workflow « Fonctions serveur Supabase »).
3. Poser les secrets ci-dessus, faire une commande d'essai en `test` sur un dossier, puis passer en `production`.

Annulation : `supabase/rollback/20261221000200_annonces_legales.down.sql`.

## API Pappers Services

Documentation : https://services.pappers.fr/api/documentation. Bases : `https://test-api-services.pappers.fr/v1/annonces-legales/`
(test) et `https://api-services.pappers.fr/v1/annonces-legales/` (production). Clé en en-tête `Authorization: Bearer`.
Pas de webhook : le statut se lit à la demande. Code : `supabase/functions/_shared/pappers.ts` (client),
`_shared/annonceLegale.ts` (déroulé), `annonce-legale/index.ts` (fonction), tests `tests/pappers.test.ts` et
`supabase/tests/99p_annonces_legales.test.sql`.
