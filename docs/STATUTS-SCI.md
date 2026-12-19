# Création de SCI en ligne : statuts types

Page `#/creer-sci` (menu Prospection), ouverte à tous les comptes depuis le 19/12/2026 : le modèle a été validé par un avocat. Toute modification du texte des statuts doit lui être soumise à nouveau avant mise en ligne, puis `STATUTES_MODEL_VERSION` mis à jour.
Code : `src/domain/sciStatutes.ts` (modèle, contrôles, formalités), `src/pages/SciStatutes.tsx` (questionnaire, PDF, ajout aux sociétés).

## Principe (modèle « legaltech »)
- Un **modèle unique** de statuts, complété par les réponses du client, avec des **options fermées** : pas de rédaction sur mesure.
- Le client relit, signe et dépose lui-même (ou mandate Immo-Zen pour le dépôt au guichet unique).
- Aucune recommandation personnalisée : le choix IR / IS renvoie vers le comparateur et les guides.
- Loi n° 71-1130 du 31 décembre 1971, art. 54 et suivants : la rédaction d'actes pour autrui est réservée. Le modèle doit être **rédigé ou validé par un avocat**, et le site ne doit pas parler de « conseil juridique ».

## Options proposées au client
| Sujet | Choix |
|---|---|
| Régime fiscal | IR (objet limité à la location nue) ou option IS (art. 206-3 et 239 du CGI, révocable jusqu'au 5e exercice) |
| Apports | numéraire ; apport d'un immeuble (acte notarié obligatoire, signalé) |
| Époux communs en biens | clause art. 1832-2 du Code civil (le conjoint renonce ; s'il revendique, il faut l'ajouter comme associé) |
| Cessions | libres entre associés / libres en famille / agrément pour toutes |
| Décisions extraordinaires | 2/3, 3/4 ou unanimité |
| Gérance | associés et/ou un tiers ; gratuite ou rémunérée ; plafond d'emprunt sans accord des associés |
| Comptes courants | sans intérêt, préavis de remboursement en mois |

## Points soumis à l'avocat (modèle validé le 19/12/2026)
1. La rédaction de chaque article, en particulier l'agrément (art. 1861 à 1863), la transmission par décès et le démembrement des droits de vote.
2. La clause sur l'option IS : délai de notification et rédaction de la révocation.
3. Le traitement de l'apport en nature : faut-il le renvoyer systématiquement vers un notaire, sans le générer ?
4. Les mentions du PDF (pied de page, avertissement) et les conditions générales du service.
5. Le mandat de dépôt au guichet unique, si Immo-Zen dépose pour le client.

Exemples générés : `statuts-type-sci-ir.pdf` et `statuts-type-sci-is.pdf` (dossier du projet `statuts/`).
