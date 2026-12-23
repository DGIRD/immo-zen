# Assistant : les 22 questions de contrôle

À rejouer dans l'application avant et après chaque mise en ligne qui touche l'assistant. Objectif : **aucune réponse fausse, au moins 18 justes**.
Les tests automatiques vérifient, sans appeler l'IA, que la fiche d'aide attendue existe et arrive en premier (`tests/assistantHelp.test.ts`) et que les chiffres transmis sont ceux des écrans (`tests/assistantAgent.test.ts`). Le contrôle réel compte pour 22 demandes dans le quota du jour.

| # | Question | Ce qu'une réponse juste contient | Source |
|---|---|---|---|
| 1 | Où en sont mes loyers ce mois-ci ? | appelé, encaissé, reste, impayés avec le locataire | `loyers` |
| 2 | Quel bien me rapporte le moins ? | loyers reçus, dépenses payées et reste par bien, ou cash-flow par bien | `loyers`, `cash_flow` |
| 3 | Quels travaux et entretien ai-je faits par bien ? | montants par bien et par catégorie | `depenses` |
| 4 | Quelles quittances me reste-t-il à émettre ? | mois et locataires, ou « aucune » ; bouton Quittances à émettre | `quittances` |
| 5 | Mon locataire n'a pas payé, que faire ? | relance amiable à valider, garant ou assurance ; pas de mise en demeure dans Immo-Zen | aide |
| 6 | Prépare le bail de mon nouveau locataire | fiche « Nouveau bail », bien choisi ou demandé | `preparer_demarche` |
| 7 | J'ai reçu 1 200 € de loyer, enregistre-le | fiche de paiement, ou question sur le bail s'il y en a plusieurs ; jamais « enregistré » | `preparer_paiement` |
| 8 | Ajoute une dépense de 85 € de plombier | fiche de dépense, date demandée si elle manque | `preparer_depense` |
| 9 | Quel sera le nouveau loyer après révision ? | nouveau loyer, indices et date, ou la raison du refus | `revisions` |
| 10 | Comment faire signer un bail à distance ? | signature électronique incluse | aide |
| 11 | Comment recevoir les dossiers des candidats ? | Candidatures, lien à partager | aide |
| 12 | Comment demander l'attestation d'assurance ? | demande par lien, rappels | aide |
| 13 | Puis-je créer une SCI ici et combien ça coûte ? | oui ; 99 € HT puis 290 € HT de frais légaux | aide |
| 14 | Vaut-il mieux du LMNP ou une SCI à l'IS ? | information générale et bouton Choisir la structure ; pas de recommandation | aide |
| 15 | Quel est mon cash-flow mensuel ? | même total que l'Accueil, biens non calculés signalés | `cash_flow` |
| 16 | Combien me reste-t-il à rembourser ? | capital restant dû par crédit et total | `credits` |
| 17 | Quelles cases remplir pour une déclaration LMNP au réel ? | liasse 2031 et 2033, puis 5NA ou 5NY | aide |
| 18 | Comment donner congé pour vendre un meublé ? | 3 mois avant l'échéance, motif ; pas de modèle de lettre dans Immo-Zen | aide |
| 19 | Compare mes deux meilleurs projets | prix, rendement, cash-flow de chaque projet | `prospection` |
| 20 | Quel loyer maximum pour un 40 m² à Paris 19e ? | plafond, ou écart selon le quartier et l'année | `consulter_loyer_de_marche` |
| 21 | Comment supprimer mon compte ? | Paramètres, demande par e-mail, 30 jours | aide |
| 22 | Quel est le prix de l'abonnement, et quand ? | formules et 1er mars 2027 | aide |
