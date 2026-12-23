-- Annulation de 20261223000300_droits_textes.sql : anciens e-mails de bienvenue et droits par défaut de Supabase.
-- Les droits superflus retirés ne sont volontairement pas rendus : aucun écran ni aucune fonction ne s'en sert.
alter default privileges in schema public grant all on tables to anon, authenticated;

CREATE OR REPLACE FUNCTION public.iz_welcome_message(p_step integer, p_unsub uuid, OUT subject text, OUT body text)
 RETURNS record
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare v_end text := chr(10) || chr(10) || 'Suivez Immo-Zen sur LinkedIn : https://www.linkedin.com/company/immo-zen-investissement/' || chr(10) || chr(10) || 'L’équipe Immo-Zen' || chr(10) || chr(10) ||
  'Vous recevez ce message parce que vous avez accepté de recevoir les conseils et offres d’Immo-Zen. Se désinscrire : https://immo-zen.fr/inscription.html?desinscrire=' || p_unsub;
begin
  if p_step = 1 then
    subject := 'Bienvenue chez Immo-Zen';
    body := 'Bonjour,' || chr(10) || chr(10) ||
      'Merci d’avoir confirmé votre inscription. Environ une fois par mois, vous recevrez une actualité, un calcul et un conseil pour les propriétaires bailleurs.' || chr(10) || chr(10) ||
      'Pour commencer : si vous avez un bien en vue, le simulateur de cash-flow vous donne en une minute ce qu’il vous coûtera ou rapportera chaque mois.' || chr(10) ||
      'https://immo-zen.fr/outils/simulateur-cash-flow.html' || chr(10) || chr(10) ||
      'Et pour un bien déjà loué, l’outil de révision de loyer calcule le nouveau loyer avec le dernier indice publié :' || chr(10) ||
      'https://immo-zen.fr/outils/revision-loyer-irl.html' || v_end;
  elsif p_step = 2 then
    subject := '800 € de loyer : combien vous coûterait une agence ?';
    body := 'Bonjour,' || chr(10) || chr(10) ||
      'Une agence vous coûterait environ 1 070 € par an, pour un seul logement loué 800 € par mois (8,4 % TTC des loyers, et un changement de locataire tous les 3 ans). Et si vous gardiez cet argent ?' || chr(10) || chr(10) ||
      'Avec Immo-Zen : 69 € par an, jusqu’à 3 biens (formule Essentiel en annuel, −30 % à vie pour les 300 premiers abonnés).' || chr(10) || chr(10) ||
      'Ce que vous payez vraiment à une agence, c’est le suivi. Immo-Zen le prépare pour vous :' || chr(10) ||
      '✓ les échéances de chaque bail, suivies automatiquement' || chr(10) ||
      '✓ les loyers encaissés, rapprochés chaque mois' || chr(10) ||
      '✓ les quittances, générées et envoyées en PDF' || chr(10) ||
      '✓ les relances d’impayés, prêtes à partir' || chr(10) ||
      '✓ la révision annuelle du loyer, calculée avec le bon indice' || chr(10) || chr(10) ||
      'Et vous gardez la main : aucune relance ne part à vos locataires sans votre accord.' || chr(10) || chr(10) ||
      'Faites le calcul avec vos loyers, en 30 secondes :' || chr(10) || 'https://immo-zen.fr/#economies' || chr(10) || chr(10) ||
      'Estimation indicative, avant impôts.' || chr(10) || chr(10) ||
      'P.-S. Vous gérez déjà vous-même ? Alors vous connaissez le temps que ça prend. C’est exactement ce temps qu’Immo-Zen vous rend.' || v_end;
  else
    subject := 'Votre essai de 30 jours vous attend (sans carte bancaire)';
    body := 'Bonjour,' || chr(10) || chr(10) ||
      '30 jours pour voir la différence, avec vos vrais biens. Sans carte bancaire, sans engagement.' || chr(10) || chr(10) ||
      'En quelques minutes, vous avez :' || chr(10) ||
      '✓ vos biens et vos baux, tout au même endroit' || chr(10) ||
      '✓ vos loyers rapprochés : payé, en retard, partiel, vous savez' || chr(10) ||
      '✓ vos quittances, générées et envoyées en un clic' || chr(10) ||
      '✓ les montants à reporter sur votre déclaration' || chr(10) || chr(10) ||
      'Offre fondateurs : −30 % à vie sur l’abonnement annuel pour les 300 premiers abonnés, dès 69 € par an.' || chr(10) || chr(10) ||
      'Démarrer mon essai gratuit : https://immo-zen.fr/app/' || chr(10) ||
      'Vos données restent exportables à tout moment, et à la fin de l’essai rien n’est supprimé.' || chr(10) || chr(10) ||
      'P.-S. Besoin d’un coup de main pour démarrer ? Répondez à cet e-mail : nous vous aidons à saisir votre premier bien.' || v_end;
  end if;
end $function$
;
