import { useEffect, useRef, useState } from 'react';
import { AddressInput } from '../../ui/AddressInput.tsx';
import { useStore } from '../../data/store.tsx';
import { describeError } from '../../data/repo.ts';
import type { PublicLink } from '../../data/candidatures.ts';
import {
  CONSENT_TEXT, FILE_CATEGORIES, FORBIDDEN_DOCUMENTS, MAX_GUARANTORS, RETENTION_MONTHS, SITUATION_LABELS,
  emptyCandidate, emptyGuarantor, fileMime, personKey, validateApplication,
  type ApplicationInput, type CandidateInput, type FileCategory, type FileDecl, type GuarantorInput, type PersonInput, type Situation,
} from '../../../supabase/functions/_shared/candidature.ts';
import { Button, Checkbox, NumberInput, Select, TextArea, TextInput } from '../../ui/components.tsx';

const eur = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €`;
const frDate = (iso: string) => iso.split('-').reverse().join('/');
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);
const SITUATIONS = Object.entries(SITUATION_LABELS) as [Situation, string][];
const CANDIDATE_CATEGORIES: FileCategory[] = ['identite', 'domicile', 'activite', 'avis_imposition', 'bulletins_salaire', 'autres_ressources', 'autre'];
const GUARANTOR_CATEGORIES: FileCategory[] = ['identite', 'domicile', 'activite', 'avis_imposition', 'bulletins_salaire', 'autres_ressources', 'autre'];
const TYPE_LABELS: Record<string, string> = { appartement: 'Appartement', maison: 'Maison', studio: 'Studio', immeuble: 'Immeuble', parking: 'Parking', local: 'Local' };

interface Picked { category: FileCategory; file: File }

/** Justificatifs d'une personne : plusieurs fichiers par catégorie. */
function FilePicker({ id, categories, files, onChange, error }: { id: string; categories: FileCategory[]; files: Picked[]; onChange: (f: Picked[]) => void; error?: string }) {
  const [picked, setCat] = useState<FileCategory>(categories[0]!);
  // liste des types changée (garant passé à Visale) : premier type proposé
  const cat = categories.includes(picked) ? picked : categories[0]!;
  const input = useRef<HTMLInputElement>(null);
  const add = (list: FileList | null) => {
    if (!list?.length) return;
    onChange([...files, ...[...list].map((file) => ({ category: cat, file }))]);
    if (input.current) input.current.value = '';
  };
  return (
    <div className="apply-files">
      <div className="apply-files-add">
        <Select label="Type de justificatif" value={cat} onChange={(v) => v && setCat(v)} options={categories.map((c) => [c, FILE_CATEGORIES[c].label] as const)} />
        <div className="field">
          <span className="field-label"><label htmlFor={`${id}-file`}>Fichiers (plusieurs possibles)</label></span>
          <input id={`${id}-file`} ref={input} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf,image/*" onChange={(e) => add(e.target.files)} />
        </div>
      </div>
      <p className="muted small">{FILE_CATEGORIES[cat].hint} PDF, JPEG, PNG, WebP ou HEIC, 20 Mo au plus par document.</p>
      {files.length > 0 && (
        <ul className="apply-file-list">
          {files.map((f, i) => (
            <li key={i}>
              <span><strong>{FILE_CATEGORIES[f.category].label}</strong> · {f.file.name} <span className="muted small">({size(f.file.size)}{fileMime(f.file.name, f.file.type) ? '' : ', format non accepté'})</span></span>
              <button type="button" className="link" onClick={() => onChange(files.filter((_, j) => j !== i))} aria-label={`Retirer ${f.file.name}`}>Retirer</button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}

/** Identité, coordonnées, situation et revenus (candidat ou garant). */
function PersonFields({ k, p, set, errors, garant }: { k: string; p: PersonInput; set: (patch: Partial<PersonInput>) => void; errors: Record<string, string>; garant?: boolean }) {
  const err = (f: string) => errors[`${k}.${f}`];
  return (
    <div className="grid">
      <TextInput label="Prénom" required value={p.first_name} onChange={(v) => set({ first_name: v })} error={err('first_name')} maxLength={120} autoComplete={garant ? 'off' : 'given-name'} />
      <TextInput label="Nom" required value={p.last_name} onChange={(v) => set({ last_name: v })} error={err('last_name')} maxLength={120} autoComplete={garant ? 'off' : 'family-name'} />
      <TextInput label="E-mail" type="email" required value={p.email} onChange={(v) => set({ email: v })} error={err('email')} maxLength={200} autoComplete={garant ? 'off' : 'email'} />
      <TextInput label="Téléphone" type="tel" required value={p.phone} onChange={(v) => set({ phone: v })} error={err('phone')} maxLength={40} autoComplete={garant ? 'off' : 'tel'} />
      <AddressInput label="Adresse actuelle" required={garant} wide value={p.address} onChange={(v) => set({ address: v })} error={err('address')} maxLength={300}
        hint={garant ? 'Reprise dans l’acte de cautionnement.' : undefined} />
      <Select label="Situation professionnelle *" value={p.situation || null} onChange={(v) => set({ situation: v ?? '' })} options={SITUATIONS} allowEmpty="Choisir…" error={err('situation')} />
      <TextInput label="Employeur ou établissement" value={p.employer} onChange={(v) => set({ employer: v })} error={err('employer')} maxLength={200} />
      <NumberInput label="Revenus nets *" value={p.income_amount} onChange={(v) => set({ income_amount: v })} suffix="€" error={err('income_amount')} min={0} />
      <Select label="Revenus exprimés" value={p.income_period} onChange={(v) => v && set({ income_period: v })} options={[['mensuel', 'par mois'], ['annuel', 'par an']] as const} />
    </div>
  );
}

/** Formulaire public de candidature (sans compte) : lien diffusé par le bailleur. */
export function ApplyPage({ token }: { token: string }) {
  const { repo } = useStore();
  const api = repo.platform.candidatures;
  const [link, setLink] = useState<PublicLink | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<CandidateInput[]>([emptyCandidate()]);
  const [files, setFiles] = useState<Record<string, Picked[]>>({});
  const [moveIn, setMoveIn] = useState('');
  const [message, setMessage] = useState('');
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => { api.link(token).then(setLink, (e) => setLoadError(describeError(e))); }, [api, token]);

  const setCandidate = (i: number, patch: Partial<CandidateInput>) => setCandidates((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const setGuarantor = (i: number, g: number, patch: Partial<GuarantorInput>) =>
    setCandidates((cs) => cs.map((c, j) => (j === i ? { ...c, guarantors: c.guarantors.map((x, h) => (h === g ? { ...x, ...patch } : x)) } : c)));
  /** Retire une personne : ses justificatifs et ceux des personnes suivantes sont renumérotés. */
  function reindex(keep: (key: string) => string | null) {
    setFiles((fs) => Object.fromEntries(Object.entries(fs).flatMap(([k, v]) => { const n = keep(k); return n ? [[n, v]] : []; })));
  }
  function removeCandidate(i: number) {
    setCandidates((cs) => cs.filter((_, j) => j !== i));
    reindex((k) => { const m = /^c(\d+)(g\d+)?$/.exec(k)!; const c = Number(m[1]); return c === i ? null : `c${c > i ? c - 1 : c}${m[2] ?? ''}`; });
  }
  function removeGuarantor(i: number, g: number) {
    setCandidates((cs) => cs.map((c, j) => (j === i ? { ...c, guarantors: c.guarantors.filter((_, h) => h !== g) } : c)));
    reindex((k) => { const m = /^c(\d+)(?:g(\d+))?$/.exec(k)!; if (Number(m[1]) !== i || m[2] === undefined) return k; const h = Number(m[2]); return h === g ? null : personKey(i, h > g ? h - 1 : h); });
  }

  function build(): { input: ApplicationInput; list: File[] } {
    const decl: FileDecl[] = [];
    const list: File[] = [];
    const keys = candidates.flatMap((c, i) => [personKey(i), ...c.guarantors.map((_, j) => personKey(i, j))]);
    for (const k of keys) for (const f of files[k] ?? []) { decl.push({ person: k, category: f.category, name: f.file.name, size: f.file.size, type: fileMime(f.file.name, f.file.type) ?? f.file.type }); list.push(f.file); }
    return { input: { candidates, move_in_date: moveIn || null, message, consent, files: decl, website }, list };
  }

  async function submit() {
    if (!link) return;
    const { input, list } = build();
    const e = validateApplication(input, link);
    setErrors(e);
    if (Object.keys(e).length) {
      setError('Le dossier est incomplet : corrigez les champs signalés.');
      requestAnimationFrame(() => document.querySelector('.has-error, .apply-files .field-error, .apply-consent .field-error')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      return;
    }
    setBusy(true); setError(null);
    try {
      await api.submit(token, input, list, (d, t) => setProgress([d, t]));
      setDone(true);
      window.scrollTo?.({ top: 0 });
    } catch (err) { setError(describeError(err)); } finally { setBusy(false); setProgress(null); }
  }

  const header = (
    <div className="sign-page-brand">
      <svg viewBox="0 0 32 32" aria-hidden="true" className="brand-mark"><path d="M4 17 16 6l12 11" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/><path d="M9 26h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"/><circle cx="16" cy="19" r="2.4" fill="currentColor"/></svg>
      <span>Immo-Zen · Candidature à une location</span>
    </div>
  );
  if (loadError) return <main className="sign-page">{header}<h1>Lien de candidature</h1><p className="form-error" role="alert">{loadError}</p></main>;
  if (!link) return <main className="sign-page">{header}<p className="muted">Chargement…</p></main>;
  if (done) {
    return (
      <main className="sign-page">{header}
        <h1>Candidature envoyée</h1>
        <div className="note" role="status">
          <p><strong>Votre dossier a bien été transmis au bailleur.</strong> Il vous répondra directement. Un e-mail de confirmation vous a été envoyé.</p>
          <p className="small">Si votre candidature n’est pas retenue, votre dossier est supprimé au plus tard {RETENTION_MONTHS} mois après son dépôt. Vous pouvez en demander la suppression au bailleur à tout moment.</p>
        </div>
      </main>
    );
  }
  const p = link.property;
  const cc = link.rent_hc + link.charges_amount;

  return (
    <main className="sign-page apply-page">
      {header}
      <h1>{link.title}</h1>
      <p className="muted">
        {[TYPE_LABELS[p.property_type] ?? null, p.rooms ? `${p.rooms} pièce${p.rooms > 1 ? 's' : ''}` : null, p.surface ? `${p.surface} m²` : null, link.furnished ? 'meublé' : 'vide',
          [p.zip, p.city].filter(Boolean).join(' ') || null].filter(Boolean).join(' · ')}
      </p>
      <ul className="apply-terms">
        <li>Loyer : <strong>{eur(link.rent_hc)}</strong> hors charges + {eur(link.charges_amount)} de charges, soit <strong>{eur(cc)} par mois</strong></li>
        <li>Dépôt de garantie : {link.deposit_amount ? eur(link.deposit_amount) : 'aucun'}</li>
        {link.available_from && <li>Disponible à partir du {frDate(link.available_from)}</li>}
        {link.max_candidates > 1 && <li>Colocation possible : {link.max_candidates} locataires au plus</li>}
      </ul>
      {link.landlord_message && <div className="note"><p className="small"><strong>Message du bailleur :</strong> {link.landlord_message}</p></div>}

      <details className="note note-info">
        <summary><strong>Pièces demandées et protection de vos données</strong></summary>
        <p className="small">Pour chaque candidat et chaque garant : une <strong>pièce d’identité</strong> et au moins un <strong>justificatif de ressources</strong> (avis d’imposition, bulletins de salaire ou autre). Vous pouvez ajouter un justificatif de domicile et d’activité. Seules les pièces prévues par le décret n° 2015-1437 du 5 novembre 2015 sont acceptées.</p>
        <p className="small">Le bailleur ne peut pas vous demander : {FORBIDDEN_DOCUMENTS.join(', ')}. N’en envoyez pas.</p>
        <p className="small">Conseil : ajoutez un filigrane sur vos copies (par exemple « Pour candidature location, {new Date().toLocaleDateString('fr-FR')} », avec le service gratuit FiligraneFacile de l’État).</p>
        <p className="small">Vos informations et justificatifs ne servent qu’à l’étude de ce dossier par le bailleur. Ils sont conservés dans un espace privé et supprimés au plus tard {RETENTION_MONTHS} mois après le dépôt si la candidature n’est pas retenue.</p>
      </details>

      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        {candidates.map((c, i) => (
          <fieldset key={i} className="apply-person">
            <legend>{candidates.length > 1 ? `Colocataire ${i + 1}` : 'Candidat'}</legend>
            {candidates.length > 1 && <Button size="sm" variant="ghost" onClick={() => removeCandidate(i)}>Retirer ce colocataire</Button>}
            <PersonFields k={personKey(i)} p={c} set={(patch) => setCandidate(i, patch)} errors={errors} />
            <h3>Justificatifs</h3>
            <FilePicker id={personKey(i)} categories={CANDIDATE_CATEGORIES} files={files[personKey(i)] ?? []} onChange={(f) => setFiles((x) => ({ ...x, [personKey(i)]: f }))} error={errors[`${personKey(i)}.files`]} />

            {c.guarantors.map((g, j) => {
              const k = personKey(i, j);
              return (
                <fieldset key={j} className="apply-person apply-guarantor">
                  <legend>Garant {c.guarantors.length > 1 ? j + 1 : ''}{candidates.length > 1 ? ` du colocataire ${i + 1}` : ''}</legend>
                  <Button size="sm" variant="ghost" onClick={() => removeGuarantor(i, j)}>Retirer ce garant</Button>
                  <div className="grid">
                    <Select label="Type de garantie" value={g.kind} onChange={(v) => v && setGuarantor(i, j, { kind: v })} options={[['physique', 'Une personne se porte caution'], ['visale', 'Garantie Visale (Action Logement)']] as const} />
                    {g.kind === 'visale' && <TextInput label="Numéro du visa Visale" required value={g.visale_number} onChange={(v) => setGuarantor(i, j, { visale_number: v })} error={errors[`${k}.visale_number`]} maxLength={40} />}
                  </div>
                  {g.kind === 'physique' && <PersonFields k={k} p={g} set={(patch) => setGuarantor(i, j, patch)} errors={errors} garant />}
                  <h4>Justificatifs du garant</h4>
                  <FilePicker id={k} categories={g.kind === 'visale' ? ['visale'] : GUARANTOR_CATEGORIES} files={files[k] ?? []} onChange={(f) => setFiles((x) => ({ ...x, [k]: f }))} error={errors[`${k}.files`]} />
                </fieldset>
              );
            })}
            {c.guarantors.length < MAX_GUARANTORS && (
              <Button size="sm" onClick={() => setCandidate(i, { guarantors: [...c.guarantors, emptyGuarantor()] })}>{c.guarantors.length ? 'Ajouter un autre garant' : 'Ajouter un garant'}</Button>
            )}
          </fieldset>
        ))}
        {errors.candidates && <p className="form-error" role="alert">{errors.candidates}</p>}
        {candidates.length < link.max_candidates && (
          <Button onClick={() => setCandidates((cs) => [...cs, emptyCandidate()])}>Ajouter un colocataire</Button>
        )}

        <fieldset className="apply-person">
          <legend>Votre projet</legend>
          <div className="grid">
            <TextInput label="Date d’entrée souhaitée" type="date" value={moveIn} onChange={setMoveIn} error={errors.move_in_date} />
          </div>
          <TextArea label="Message au bailleur (facultatif)" value={message} onChange={setMessage} rows={3} />
          {errors.message && <p className="field-error">{errors.message}</p>}
          {/* champ piège : invisible pour les personnes, rempli par les robots */}
          <div className="sr-only" aria-hidden="true"><label>Site web<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label></div>
        </fieldset>

        <div className="apply-consent">
          <Checkbox label={CONSENT_TEXT} checked={consent} onChange={(v) => { setConsent(v); setErrors(({ consent: _c, ...rest }) => rest); }} />
          {errors.consent && <p className="field-error" role="alert">{errors.consent}</p>}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {progress && <p className="small" role="status">Envoi des justificatifs : {progress[0]} sur {progress[1]}…</p>}
        <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Envoi en cours…' : 'Envoyer ma candidature'}</Button>
      </form>
      <p className="muted small">Une question sur le logement ? Contactez le bailleur. Sur le service : contact@immo-zen.fr</p>
    </main>
  );
}
