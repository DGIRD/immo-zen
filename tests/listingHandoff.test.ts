import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookmarkletCode, cleanListingUrl, HANDOFF_MAX, readHandoffFromHash } from '../src/domain/listingHandoff.ts';
import { parseListing } from '../supabase/functions/_shared/listing.ts';

/** Exécute le favori sur une page simulée et renvoie l'adresse ouverte. */
function runBookmarklet(page: { title: string; href: string; ld: string[]; metas: string[]; text: string }): string {
  const code = bookmarkletCode('https://immo-zen.fr/app/');
  assert.match(code, /^javascript:/);
  const js = decodeURIComponent(code.slice('javascript:'.length));
  let opened = '';
  const document = {
    title: page.title,
    body: { innerText: page.text },
    querySelectorAll: (s: string) => s.startsWith('script')
      ? page.ld.map((textContent) => ({ textContent }))
      : page.metas.map((outerHTML) => ({ outerHTML })),
  };
  const window = { open: (u: string) => { opened = u; } };
  new Function('document', 'window', 'location', js)(document, window, { href: page.href });
  return opened;
}

test('favori « Envoyer à Immo-Zen » : la page lue chez l’utilisateur arrive analysable dans l’application', () => {
  const opened = runBookmarklet({
    title: 'Vente appartement 3 pièces 62 m² Lyon 7e | Portail',
    href: 'https://www.portail-annonces.fr/annonces/achat/appartement/lyon-7eme-69/123456.htm?tracking=1#photos',
    ld: ['{"@type":"Apartment","name":"T3 lumineux Jean Macé","numberOfRooms":3,"floorSize":{"value":62},'
      + '"address":{"postalCode":"69007","addressLocality":"Lyon"},"offers":{"price":"285000"},"description":"a </script> b"}'],
    metas: ['<meta property="og:title" content="Appartement 3 pièces">'],
    text: 'Appartement 3 pièces 62 m²\nLyon 7e (69007)\n285 000 €\nDPE : C\nCharges de copropriété : 150 € par mois\nTaxe foncière : 1 100 €',
  });
  assert.ok(opened.startsWith('https://immo-zen.fr/app/#/bien/nouveau?annonce='), opened.slice(0, 80));
  const hash = opened.slice(opened.indexOf('#'));
  const r = readHandoffFromHash(hash);
  assert.ok(r);
  assert.equal(r.handoff.url, 'https://www.portail-annonces.fr/annonces/achat/appartement/lyon-7eme-69/123456.htm?tracking=1#photos');
  assert.ok(!r.cleanHash.includes('page='), 'extrait retiré de l’adresse');
  assert.match(r.cleanHash, /^#\/bien\/nouveau\?annonce=.+&depuis=favori$/);
  const d = parseListing({ html: r.handoff.html });
  assert.equal(d.title, 'T3 lumineux Jean Macé');
  assert.equal(d.price, 285000);
  assert.equal(d.surface, 62);
  assert.equal(d.rooms, 3);
  assert.equal(d.zip, '69007');
  assert.equal(d.dpe, 'C');
  assert.equal(d.copro_charges_annual, 1800);
  assert.equal(d.property_tax_annual, 1100);
});

test('favori : texte très long tronqué, balises de la page neutralisées', () => {
  const opened = runBookmarklet({ title: '<b>x</b>', href: 'https://exemple.fr/a', ld: [], metas: [], text: '<img src=x onerror=alert(1)> ' + 'a'.repeat(200_000) });
  const r = readHandoffFromHash(opened.slice(opened.indexOf('#')))!;
  assert.ok(r.handoff.html.length <= HANDOFF_MAX);
  assert.ok(!r.handoff.html.includes('<img'), 'le texte visible ne peut pas porter de balise');
  assert.ok(!r.handoff.html.includes('<b>'));
});

test('adresse sans extrait, ou autre écran : rien n’est repris', () => {
  assert.equal(readHandoffFromHash('#/bien/nouveau?annonce=https%3A%2F%2Fx.fr'), null);
  assert.equal(readHandoffFromHash('#/prospection?page=abc'), null);
  assert.equal(readHandoffFromHash(''), null);
});

test('lien d’annonce : http(s) uniquement, sans identifiants', () => {
  assert.equal(cleanListingUrl('https://www.seloger.com/annonces/1.htm'), 'https://www.seloger.com/annonces/1.htm');
  assert.equal(cleanListingUrl('javascript:alert(1)'), null);
  assert.equal(cleanListingUrl('https://user:pw@exemple.fr/'), null);
  assert.equal(cleanListingUrl('pas une adresse'), null);
  assert.equal(cleanListingUrl(null), null);
});
