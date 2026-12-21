/**
 * Recherche d'une société immatriculée par nom ou SIREN : API Recherche d'entreprises (annuaire-entreprises,
 * DINUM), publique, sans clé. Sert à préremplir un associé personne morale. Ni le capital ni la ville du greffe
 * ne sont fournis : l'utilisateur les complète (Kbis).
 */
export const COMPANY_SEARCH_URL = 'https://recherche-entreprises.api.gouv.fr/search';

export interface CompanyHit { name: string; siren: string; form: string; seat: string; representative: string; representativeRole: string; active: boolean }

/** Catégories juridiques INSEE les plus courantes. */
const FORMS: Record<string, string> = {
  '5499': 'SARL', '5498': 'EURL', '5410': 'SARL', '5422': 'SARL', '5426': 'SARL', '5485': 'SELARL',
  '5710': 'SAS', '5720': 'SASU', '5785': 'SELAS', '5599': 'SA', '5505': 'SA', '5699': 'SA',
  '6540': 'SCI', '6541': 'SCI', '6542': 'SCI', '6543': 'SCI', '6544': 'SCI', '6599': 'société civile', '6532': 'SCP', '6521': 'SCPI',
  '5202': 'SNC', '5306': 'SCS', '5308': 'SCA',
};
export const formOf = (code: string | null | undefined) => (code && FORMS[code]) || '';

const title = (s: string) => s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase());

interface Raw {
  siren?: string; nom_complet?: string; nom_raison_sociale?: string; nature_juridique?: string; etat_administratif?: string;
  siege?: { adresse?: string; geo_adresse?: string };
  dirigeants?: { type_dirigeant?: string; nom?: string; prenoms?: string; denomination?: string; qualite?: string }[];
}

export function parseCompanies(json: unknown): CompanyHit[] {
  const results = (json as { results?: Raw[] } | null)?.results ?? [];
  return results.filter((r) => r.siren && /^\d{9}$/.test(r.siren)).map((r) => {
    const d = (r.dirigeants ?? [])[0];
    const rep = !d ? '' : d.type_dirigeant === 'personne morale' ? (d.denomination ?? '') : `${title((d.prenoms ?? '').split(' ')[0] ?? '')} ${(d.nom ?? '').toUpperCase()}`.trim();
    return {
      name: r.nom_raison_sociale || r.nom_complet || '',
      siren: r.siren!,
      form: formOf(r.nature_juridique),
      seat: r.siege?.adresse || r.siege?.geo_adresse || '',
      representative: rep,
      representativeRole: d?.qualite ? d.qualite.replace(/\s+(de|du) (la )?(SAS|SASU|SARL|EURL|SA|SCI|société).*$/i, '').toLowerCase() : '',
      active: r.etat_administratif !== 'C',
    };
  });
}

export async function searchCompanies(q: string, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<CompanyHit[]> {
  const text = q.replace(/\s+/g, ' ').trim();
  const digits = text.replace(/\s/g, '');
  if (text.length < 3) return [];
  const query = /^\d{9}(\d{5})?$/.test(digits) ? digits.slice(0, 9) : text;
  const res = await fetcher(`${COMPANY_SEARCH_URL}?${new URLSearchParams({ q: query, per_page: '6', page: '1' })}`, { signal });
  if (!res.ok) throw new Error(`Recherche d’entreprises indisponible (${res.status})`);
  return parseCompanies(await res.json());
}
