import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePlan, useStore } from '../data/store.tsx';
import { describeError } from '../data/repo.ts';
import { isAndroidApp } from '../domain/androidApp.ts';
import { buildDocPdf } from '../domain/docPdf.ts';
import { downloadBlob } from '../domain/exporting.ts';
import { money2 } from '../domain/format.ts';
import {
  baremeSplit, buildStatutes, capitalOf, checkStatutes, controlWarnings, emptyPartner, firstClosing, fullName, isCompany, lotParts, MARITAL_LABELS, pendingClauses, personName, rightsOf, votingPower,
  hasPreMandate, STATUTES_DEFAULTS, totalParts, type PreMandate,
  type Approval, type CompanyPartner, type Controller, type DismemberedLot, type Majority, type MaritalStatus, type Partner, type ThirdManager,
} from '../domain/sciStatutes.ts';
import {
  beneficialOwners, confidentialAddresses, doneFromServer, dossierErrors, dossierProgress, dossierSheet, dossierSteps, managerPeople, migratePieceKeys, fingerprint, missingBeforeSigning, nonConvictionDeclaration, powerOfAttorney, requiredPieces, SEAT_LABELS,
  type Piece, type SciDossier, type SeatType, type StepKey,
} from '../domain/sciDossier.ts';
import { SCI_STATUS_LABELS, type SciDossierRow, type SciMessage, type SciPiece } from '../data/sciDossiers.ts';
import { SOCIETY_OFFER } from '../domain/plans.ts';
import { Button, Checkbox, Help, Modal, NumberInput, PageHeader, Select, TextArea, TextInput } from '../ui/components.tsx';
import { href, navigate, useRoute } from '../ui/router.ts';
import { openDocument, useUpload } from './rental/Documents.tsx';
import { AddressInput } from '../ui/AddressInput.tsx';
import { CityInput } from '../ui/CityInput.tsx';
import { searchCompanies, type CompanyHit } from '../domain/companyLookup.ts';
import { companyPatch, identityPatch, pieceFound, type PieceData } from '../../supabase/functions/_shared/identityDoc.ts';
import { RECEIPT_MAX_BYTES, type ReceiptMedia } from '../../supabase/functions/_shared/receipt.ts';
import { base64, shrinkImage } from './rental/receiptRead.ts';
import { useSignRequests } from './esign/SignRequests.tsx';
import { SciESign } from './SciESign.tsx';
import { checkablePiece, checkPiece, checkSummary, type PieceCheck } from '../domain/pieceCheck.ts';

/** Début d'activité proposé : délai habituel entre le questionnaire et l'immatriculation (signature, annonce, greffe). */
const START_DELAY_DAYS = 21;
const proposedStart = () => new Date(Date.now() + START_DELAY_DAYS * 86_400_000).toISOString().slice(0, 10);

const KEY = 'immozen:statuts-sci';
const PREF = 'dossier_sci';
const APPROVAL: [Approval, string][] = [
  ['sauf_associes', 'Libres entre associés, agrément pour les tiers'],
  ['sauf_famille', 'Libres entre associés et en famille (conjoint, ascendants, descendants)'],
  ['tous', 'Agrément pour toute cession, même entre associés'],
];
const MAJORITY: [Majority, string][] = [['deux_tiers', 'Deux tiers des parts'], ['trois_quarts', 'Trois quarts des parts'], ['unanimite', 'Unanimité']];

const fresh = (): SciDossier => ({ ...STATUTES_DEFAULTS, mode: 'modele', partners: [emptyPartner(), { ...emptyPartner(), civility: 'Mme' }] });

/** Brouillon : ancien format (questionnaire d'une page) repris tel quel ; gérant tiers saisi en texte libre converti. */
function normalize(raw: Partial<SciDossier> | null | undefined): SciDossier | null {
  if (!raw || !Array.isArray(raw.partners)) return null;
  const d: SciDossier = { ...fresh(), ...raw, mode: raw.mode === 'propres' ? 'propres' : 'modele' };
  const names = d.partners.map(fullName);
  const third = d.managers.find((m) => !names.includes(m));
  if (third && !d.thirdManager) d.thirdManager = { ...emptyThird(), lastName: third };
  d.pieceDocs = migratePieceKeys(d.pieceDocs);
  return d;
}
function loadLocal(): SciDossier | null {
  try { return normalize(JSON.parse(localStorage.getItem(KEY) ?? 'null') as SciDossier); } catch { return null; }
}
const emptyThird = (): ThirdManager => ({ civility: 'M.', firstName: '', lastName: '', birthDate: '', birthPlace: '', nationality: 'française', address: '', fatherName: '', motherName: '' });
const emptyCompany = (): CompanyPartner => ({ name: '', form: '', capital: 0, seat: '', rcsCity: '', siren: '', representative: '', representativeRole: 'gérant' });
const emptyController = (): Controller => ({ name: '', birthDate: '', birthPlace: '', nationality: 'française', address: '', pct: 100 });

function Errors({ list }: { list?: string[] }) {
  if (!list?.length) return null;
  return <div className="note note-warn"><p><strong>À compléter :</strong></p><ul>{list.map((e) => <li key={e}>{e}</li>)}</ul></div>;
}

/**
 * Lecture automatique d'une pièce (photo ou PDF) : pièce d'identité ou justificatif de domicile pour une personne, Kbis pour
 * une société. Une pièce d'identité lue pour un associé ou le gérant est aussi rangée comme pièce du dossier (KeepIdentity) ;
 * les autres documents sont lus puis oubliés.
 */
/** Pièce d'identité lue pour remplir le formulaire : gardée comme pièce du dossier (clé id-<nom>), sans second dépôt. */
const KeepIdentity = createContext<((key: string, file: File) => void) | null>(null);
const IDENTITY_TYPES = ['carte_identite', 'passeport', 'titre_sejour'];

function PieceReader({ kbis, onRead }: { kbis?: boolean; onRead: (p: PieceData, file: File) => void }) {
  const { repo } = useStore();
  const ref = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ busy?: boolean; msg?: string; warn?: boolean }>({});
  const read = async (f: File) => {
    setState({ busy: true, msg: 'Lecture du document…' });
    try {
      const pdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
      const file = pdf ? f : await shrinkImage(f);
      if (!file) throw new Error('Format de photo non lu par ce navigateur (HEIC ?) : reprenez la photo en JPEG.');
      if (file.size > RECEIPT_MAX_BYTES) throw new Error('Document trop lourd pour la lecture automatique (4 Mo au plus).');
      const p = await repo.platform.readPiece({ data: await base64(file), media_type: pdf ? 'application/pdf' : (file.type || 'image/jpeg') as ReceiptMedia });
      if (kbis && p.type !== 'kbis') { setState({ msg: 'Ce document ne ressemble pas à un extrait Kbis : rien n’a été rempli.', warn: true }); return; }
      if (!kbis && p.type === 'kbis') { setState({ msg: 'C’est un Kbis : déposez-le dans la fiche de la société associée. Rien n’a été rempli.', warn: true }); return; }
      const found = pieceFound(p);
      if (!found.length) { setState({ msg: 'Aucune information lue sur ce document : remplissez les champs à la main.', warn: true }); return; }
      onRead(p, f);
      setState({ msg: `Rempli depuis le document : ${found.join(', ')}. Vérifiez chaque champ avant de continuer.` });
    } catch (e) {
      setState({ msg: describeError(e), warn: true });
    }
  };
  return (
    <div className="field-full piece-reader">
      <Button size="sm" disabled={state.busy} onClick={() => ref.current?.click()}>
        {kbis ? 'Remplir depuis le Kbis (photo ou PDF)' : 'Remplir depuis une pièce d’identité ou un justificatif de domicile'}
      </Button>
      <input ref={ref} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" aria-label={kbis ? 'Kbis à lire' : 'Pièce à lire'}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f); }} />
      <p className={`small ${state.warn ? 'field-error' : 'muted'}`}>{state.msg ?? (kbis
        ? 'Dénomination, forme, capital, siège, greffe, SIREN et représentant sont recopiés du Kbis.'
        : 'Nom, prénoms, naissance et nationalité sont recopiés de la pièce d’identité ; l’adresse, du justificatif de domicile.')}</p>
    </div>
  );
}

function IdentityFields({ p, onChange, filiation, address = true, nameOf }: {
  p: { civility: Partner['civility']; firstName: string; lastName: string; birthName?: string; birthDate: string; birthPlace: string; nationality: string; address: string; fatherName?: string; motherName?: string; hideAddress?: boolean };
  onChange: (patch: Partial<ThirdManager>) => void; filiation?: boolean; address?: boolean;
  /** Nom de la personne une fois la pièce lue (clé de sa pièce d'identité dans le dossier). */
  nameOf?: (patch: Partial<ThirdManager>) => string;
}) {
  const keep = useContext(KeepIdentity);
  return (
    <div className="grid">
      <PieceReader onRead={(x, file) => {
        const patch = identityPatch(x); if (!address) delete patch.address; onChange(patch);
        const name = nameOf?.(patch).trim();
        if (keep && name && IDENTITY_TYPES.includes(x.type)) keep(`id-${name}`, file);
      }} />
      <Select label="Civilité" value={p.civility} onChange={(v) => onChange({ civility: v ?? 'M.' })} options={[['M.', 'M.'], ['Mme', 'Mme']]} />
      <TextInput label="Prénom" value={p.firstName} onChange={(v) => onChange({ firstName: v })} maxLength={80} hint="Tous les prénoms, comme sur la pièce d’identité." />
      <TextInput label="Nom" value={p.lastName} onChange={(v) => onChange({ lastName: v })} maxLength={80} />
      <TextInput label="Nom de naissance (s’il diffère)" value={p.birthName ?? ''} onChange={(v) => onChange({ birthName: v || undefined })} maxLength={80} />
      <TextInput label="Date de naissance" type="date" value={p.birthDate} onChange={(v) => onChange({ birthDate: v })} />
      <CityInput label="Lieu de naissance" value={p.birthPlace} onChange={(v) => onChange({ birthPlace: v })} hint="Tapez la commune et choisissez-la ; né à l’étranger : « ville (pays) »." placeholder="Ex. Vincennes (94)" />
      <TextInput label="Nationalité" value={p.nationality} onChange={(v) => onChange({ nationality: v })} maxLength={60} />
      {address && <AddressInput label="Adresse" wide value={p.address} onChange={(v) => onChange({ address: v })} maxLength={240} />}
      {address && <div className="field-full"><Checkbox label="Confidentialité : ne pas publier mon domicile au registre" checked={!!p.hideAddress} onChange={(v) => onChange({ hideAddress: v })} />
        <p className="small muted">Depuis la loi du 13 juin 2024, les associés et dirigeants d’une SCI peuvent demander que leur adresse ne soit pas visible au registre. Les statuts signés la contiennent toujours. Une version où elle est masquée est alors déposée pour la publication.</p></div>}
      {filiation && <>
        <TextInput label="Nom et prénom du père" value={p.fatherName ?? ''} onChange={(v) => onChange({ fatherName: v })} maxLength={120} />
        <TextInput label="Nom de naissance et prénom de la mère" value={p.motherName ?? ''} onChange={(v) => onChange({ motherName: v })} maxLength={120} />
      </>}
    </div>
  );
}

/** Recherche d'une société immatriculée (nom ou SIREN) pour préremplir l'associé personne morale. */
function CompanySearch({ onPick }: { onPick: (h: CompanyHit) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<CompanyHit[] | null>(null);
  const [status, setStatus] = useState<'' | 'loading' | 'error'>('');
  useEffect(() => {
    if (q.trim().length < 3) { setHits(null); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      setStatus('loading');
      searchCompanies(q, ctl.signal).then((r) => { setHits(r); setStatus(''); }).catch((e: Error) => { if (e.name !== 'AbortError') { setHits(null); setStatus('error'); } });
    }, 350);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);
  return (
    <div className="company-search">
      <TextInput label="Rechercher la société (nom ou SIREN)" full value={q} onChange={setQ} autoComplete="off" placeholder="Ex. DG Holding ou 901 234 567"
        hint={status === 'error' ? 'Recherche indisponible : remplissez les champs à la main.' : status === 'loading' ? 'Recherche…' : 'Choisissez la société pour remplir SIREN, forme, siège et représentant ; complétez le capital et le greffe (voir le Kbis).'} />
      {hits && (hits.length ? (
        <ul className="company-hits">
          {hits.map((h) => (
            <li key={h.siren}>
              <button type="button" onClick={() => { onPick(h); setQ(''); setHits(null); }}>
                <strong>{h.name}</strong>{h.form && ` · ${h.form}`} · SIREN {h.siren.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')}{!h.active && ' · fermée'}<br /><small className="muted">{h.seat}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="small muted">Aucune société trouvée.</p>)}
    </div>
  );
}

function PartnerFields({ p, k, onChange, onRemove }: { p: Partner; k: number; onChange: (patch: Partial<Partner>) => void; onRemove?: () => void }) {
  const company = isCompany(p);
  const c = p.company ?? emptyCompany();
  const setC = (patch: Partial<CompanyPartner>) => onChange({ company: { ...c, ...patch } });
  return (
    <fieldset className="partner">
      <legend>Associé {k + 1}{onRemove && <Button size="sm" variant="ghost" onClick={onRemove}>Retirer</Button>}</legend>
      <Select label="Type d’associé" value={company ? 'societe' : 'personne'} onChange={(v) => onChange(v === 'societe' ? { kind: 'societe', company: p.company ?? emptyCompany(), inKind: null } : { kind: 'personne' })}
        options={[['personne', 'Une personne'], ['societe', 'Une société (holding, SARL, SCI…)']]} />
      {company ? (
        <div className="grid">
          <CompanySearch onPick={(h) => setC({ name: h.name, siren: h.siren, form: h.form || c.form, seat: h.seat || c.seat, representative: h.representative || c.representative, representativeRole: h.representativeRole || c.representativeRole })} />
          <PieceReader kbis onRead={(x) => setC(companyPatch(x))} />
          <TextInput label="Dénomination de la société associée" value={c.name} onChange={(v) => setC({ name: v })} maxLength={120} />
          <TextInput label="Forme juridique" value={c.form} onChange={(v) => setC({ form: v })} maxLength={60} placeholder="Ex. SARL, SAS, SCI" />
          <NumberInput label="Capital de la société associée" suffix="€" value={c.capital} onChange={(v) => setC({ capital: v ?? 0 })} />
          <AddressInput label="Siège de la société associée" wide value={c.seat} onChange={(v) => setC({ seat: v })} maxLength={240} />
          <TextInput label="SIREN" value={c.siren} onChange={(v) => setC({ siren: v })} maxLength={11} />
          <TextInput label="Ville du greffe (RCS)" value={c.rcsCity} onChange={(v) => setC({ rcsCity: v })} maxLength={80} />
          <TextInput label="Représentée par" value={c.representative} onChange={(v) => setC({ representative: v })} maxLength={120} placeholder="Ex. M. Jean MARTIN" />
          <TextInput label="Qualité du représentant" value={c.representativeRole} onChange={(v) => setC({ representativeRole: v })} maxLength={60} placeholder="gérant, président…" />
        </div>
      ) : (
        <>
          <IdentityFields p={p} onChange={(patch) => onChange(patch as Partial<Partner>)} nameOf={(patch) => fullName({ ...p, ...(patch as Partial<Partner>) })} />
          <div className="grid">
            <Select label="Situation familiale" value={p.marital} onChange={(v) => onChange({ marital: (v ?? 'celibataire') as MaritalStatus })} options={Object.entries(MARITAL_LABELS) as [MaritalStatus, string][]} />
            {(p.marital === 'marie_communaute' || p.marital === 'marie_separation' || p.marital === 'pacse') && (
              <TextInput label="Nom du conjoint ou partenaire" value={p.spouseName} onChange={(v) => onChange({ spouseName: v })} maxLength={120} placeholder="Ex. Mme Anne MARTIN" />
            )}
            {p.marital === 'marie_communaute' && (
              <Select label="Civilité du conjoint" value={p.spouseCivility ?? (p.civility === 'Mme' ? 'M.' : 'Mme')} onChange={(v) => onChange({ spouseCivility: v ?? undefined })} options={[['M.', 'M.'], ['Mme', 'Mme']]} hint="Le conjoint intervient aux statuts et les signe." />
            )}
          </div>
          {p.marital === 'marie_communaute' && (
            <Checkbox label="Le conjoint veut être lui-même associé (sinon il y renonce dans les statuts)" checked={!!p.spouseClaims} onChange={(v) => onChange({ spouseClaims: v })} />
          )}
        </>
      )}
      <div className="grid">
        <NumberInput label="Apport en numéraire (pleine propriété)" suffix="€" value={p.cash} onChange={(v) => onChange({ cash: v ?? 0 })} />
      </div>
      {!company && <Checkbox label="Apport d’un bien immobilier (apport en nature)" checked={!!p.inKind} onChange={(v) => onChange({ inKind: v ? { description: '', value: 0 } : null })} />}
      {p.inKind && (
        <div className="grid">
          <TextInput label="Bien apporté" wide value={p.inKind.description} onChange={(v) => onChange({ inKind: { ...p.inKind!, description: v } })} maxLength={400}
            placeholder="Ex. appartement de 45 m² au 2e étage, 3 rue X à Vincennes, lot n° 12" />
          <NumberInput label="Valeur de l’apport" suffix="€" value={p.inKind.value} onChange={(v) => onChange({ inKind: { ...p.inKind!, value: v ?? 0 } })} />
          <TextInput label="Origine de propriété" wide value={p.inKind.origin ?? ''} onChange={(v) => onChange({ inKind: { ...p.inKind!, origin: v } })} maxLength={300}
            placeholder="Ex. acquis le 3 mars 2015 par acte de Me Durand, notaire à Vincennes" />
          <TextInput label="Charges (prêt, hypothèque, bail, servitudes)" wide value={p.inKind.encumbrances ?? ''} onChange={(v) => onChange({ inKind: { ...p.inKind!, encumbrances: v } })} maxLength={300}
            placeholder="« aucune » s’il n’y en a pas" />
          <TextInput label="Base de l’évaluation" wide value={p.inKind.valuation ?? ''} onChange={(v) => onChange({ inKind: { ...p.inKind!, valuation: v } })} maxLength={300}
            placeholder="Ex. avis de valeur de l’agence X du 10/01/2027" />
          <Help>Avec un apport d’immeuble, Immo-Zen produit un projet de statuts à remettre au notaire : l’apport est fait par acte authentique.</Help>
        </div>
      )}
    </fieldset>
  );
}

function LotFields({ d, l, k, onChange, onRemove }: { d: SciDossier; l: DismemberedLot; k: number; onChange: (patch: Partial<DismemberedLot>) => void; onRemove: () => void }) {
  const people = d.partners.map((p, j) => [String(j), fullName(p).trim() || `Associé ${j + 1}`] as [string, string]);
  const sug = baremeSplit(d, l);
  return (
    <fieldset className="partner">
      <legend>Groupe de parts démembrées n° {k + 1}<Button size="sm" variant="ghost" onClick={onRemove}>Retirer</Button></legend>
      <div className="grid">
        <Select label="Usufruitier" hint="Celui qui percevra les revenus (souvent un parent)." value={String(l.usufructuaries[0] ?? '')} allowEmpty="—" onChange={(v) => onChange({ usufructuaries: v == null ? [] : [Number(v), ...l.usufructuaries.slice(1).filter((u) => u !== Number(v))] })} options={people.filter(([j]) => !isCompany(d.partners[Number(j)]!))} />
        <Select label="Second usufruitier (facultatif)" value={String(l.usufructuaries[1] ?? '')} allowEmpty="Aucun" onChange={(v) => onChange({ usufructuaries: [...l.usufructuaries.slice(0, 1), ...(v == null ? [] : [Number(v)])] })} options={people.filter(([j]) => !isCompany(d.partners[Number(j)]!) && Number(j) !== l.usufructuaries[0])} hint="Ex. les deux parents, usufruit en indivision." />
        <Select label="Nu-propriétaire" hint="Celui qui recevra la pleine propriété au décès de l’usufruitier (souvent un enfant). Ajoutez-le d’abord comme associé, avec un apport de 0 € s’il n’apporte rien d’autre." value={String(l.bareOwner)} onChange={(v) => onChange({ bareOwner: Number(v ?? 0) })} options={people} />
        <NumberInput label="Montant total apporté pour ces parts" suffix="€" value={l.cash} onChange={(v) => onChange({ cash: v ?? 0 })} hint={d.nominal > 0 && l.cash > 0 ? `Soit ${Math.round(lotParts(d, l) * 100) / 100} parts. Somme versée par l’usufruitier et le nu-propriétaire ensemble.` : 'Somme versée par l’usufruitier et le nu-propriétaire ensemble.'} />
        <Select label="Valorisation de l’usufruit" value={l.valuation ?? ''} allowEmpty="—" onChange={(v) => onChange({ valuation: (v ?? undefined) as DismemberedLot['valuation'] })}
          options={[['bareme', 'Barème fiscal (art. 669 du CGI, selon l’âge)'], ['economique', 'Valeur économique convenue']]}
          hint="Le barème fiscal est le plus simple et le plus sûr. La valeur économique suppose un calcul justifié (notaire)." />
        <NumberInput label="Payé par l’usufruitier (valeur de l’usufruit)" hint="Le nu-propriétaire paie le reste." suffix="€" value={l.usufructValue ?? 0} onChange={(v) => onChange({ usufructValue: v ?? 0, bareValue: l.cash - (v ?? 0) })} />
        <NumberInput label="Payé par le nu-propriétaire (valeur de la nue-propriété)" suffix="€" value={l.bareValue ?? 0} onChange={(v) => onChange({ bareValue: v ?? 0 })} />
        <Select label="Fonds du nu-propriétaire" value={l.bareFunds ?? ''} allowEmpty="—" onChange={(v) => onChange({ bareFunds: (v ?? undefined) as DismemberedLot['bareFunds'] })}
          options={[['propres', 'Ses fonds propres'], ['donation', 'Donation de l’usufruitier (à déclarer)']]}
          hint="Si l’usufruitier donne l’argent au nu-propriétaire, déclarez ce don avant l’apport (formulaire 2735 ou acte notarié)." />
        {l.usufructuaries.length > 1 && (
          <Select label="Mandataire commun des usufruitiers" value={l.mandatary === undefined ? '' : String(l.mandatary)} allowEmpty="—" onChange={(v) => onChange({ mandatary: v == null ? undefined : Number(v) })}
            options={people.filter(([j]) => l.usufructuaries.includes(Number(j)))} hint="Il vote pour les usufruitiers en indivision." />
        )}
      </div>
      {sug && (
        <p className="small">Barème fiscal : usufruit {Math.round(sug.share * 100)} % soit {money2(sug.usufruct)}, nue-propriété {money2(sug.bare)}.{' '}
          <Button size="sm" variant="ghost" onClick={() => onChange({ usufructValue: sug.usufruct, bareValue: sug.bare, valuation: 'bareme' })}>Appliquer</Button></p>
      )}
    </fieldset>
  );
}

/** Voix de chacun selon la nature de la décision (démembrement, mandataire commun) et majorités emportées seul. */
function VotingTable({ d }: { d: SciDossier }) {
  const total = totalParts(d);
  if (!(total > 0)) return null;
  const pct = (n: number) => `${Math.round((n / total) * 1000) / 10} %`;
  const warn = controlWarnings(d);
  return (
    <>
      <h3>Qui décide ?</h3>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Associé</th><th>Décisions ordinaires</th><th>Décisions extraordinaires</th><th>Affectation des bénéfices</th></tr></thead>
          <tbody>{votingPower(d).map((v) => <tr key={v.name}><td>{v.name}</td><td>{pct(v.ordinary)}</td><td>{pct(v.extraordinary)}</td><td>{pct(v.profits)}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="small muted">Décisions ordinaires : plus de la moitié des voix (dont nomination et révocation du gérant). Décisions extraordinaires : {MAJORITY.find(([k]) => k === d.majority)?.[1].toLowerCase()}.</p>
      {warn.length > 0 && <div className="note"><ul>{warn.map((w) => <li key={w}>{w}</li>)}</ul></div>}
    </>
  );
}

/** Démembrement : question d'abord, explications, puis les parts démembrées. */
function DismemberSection({ d, set }: { d: SciDossier; set: (patch: Partial<SciDossier>) => void }) {
  const lots = d.lots ?? [];
  const on = d.dismember ?? lots.length > 0;
  const addLot = () => set({ dismember: true, lots: [...lots, { usufructuaries: [], bareOwner: 0, cash: 0, valuation: 'bareme', bareFunds: 'propres' }] });
  return (
    <section className="sci-dismember">
      <h3>Démembrement de parts</h3>
      <p>Souhaitez-vous démembrer des parts, c’est-à-dire séparer l’usufruit et la nue-propriété ?</p>
      <div className="choice-cards">
        <label className={`choice-card${!on ? ' on' : ''}`}>
          <input type="radio" name="dismember" checked={!on} onChange={() => set({ dismember: false, lots: [], dismemberVote: undefined })} />
          <strong>Non</strong>
          <span>Chaque associé détient ses parts en pleine propriété. C’est le cas le plus courant.</span>
        </label>
        <label className={`choice-card${on ? ' on' : ''}`}>
          <input type="radio" name="dismember" checked={on} onChange={() => (lots.length ? set({ dismember: true }) : addLot())} />
          <strong>Oui</strong>
          <span>Souvent des parents (usufruit) et leurs enfants (nue-propriété), pour préparer la transmission.</span>
        </label>
      </div>
      {on && (
        <>
          <div className="note sci-explain">
            <p><strong>Comment ça marche ?</strong></p>
            <ul>
              <li><strong>L’usufruitier</strong> perçoit les revenus de ses parts : sa part des bénéfices (loyers moins charges). Il vote l’affectation des bénéfices.</li>
              <li><strong>Le nu-propriétaire</strong> ne perçoit pas les revenus, mais il est propriétaire des parts. Au décès de l’usufruitier, il récupère la pleine propriété <strong>sans droits de succession</strong> sur ces parts. Il vote les décisions importantes (modification des statuts, vente d’un bien…).</li>
              <li><strong>Qui paie quoi ?</strong> L’apport se partage selon la valeur de chacun des droits. Le barème fiscal (art. 669 du CGI) fixe la part de l’usufruit selon l’âge de l’usufruitier : 50 % de 51 à 60 ans, 40 % de 61 à 70 ans, 30 % de 71 à 80 ans.</li>
              <li><strong>Exemple :</strong> pour 100 000 € apportés par une mère de 65 ans (usufruit) et son fils (nue-propriété), elle verse 40 000 € et lui 60 000 €. S’il n’a pas cette somme, elle peut la lui donner : cette donation doit être déclarée aux impôts avant l’apport.</li>
              <li><strong>Deux parents usufruitiers :</strong> ils désignent l’un d’eux comme mandataire commun, qui vote pour les deux.</li>
            </ul>
            <p className="small muted">Le démembrement a des effets fiscaux et successoraux durables : faites valider le montage par votre notaire avant de signer.</p>
          </div>
          {lots.map((l, k) => <LotFields key={k} d={d} l={l} k={k} onChange={(patch) => set({ lots: lots.map((x, j) => (j === k ? { ...x, ...patch } : x)) })} onRemove={() => set({ lots: lots.filter((_, j) => j !== k), dismember: lots.length > 1 })} />)}
          <div className="actions-row"><Button size="sm" onClick={addLot}>Ajouter un autre groupe de parts démembrées</Button></div>
          {lots.length > 0 && d.mode === 'modele' && (
            <Select label="Qui vote pour les parts démembrées ?" value={d.dismemberVote ?? 'legal'} onChange={(v) => set({ dismemberVote: v ?? 'legal' })}
              options={[['legal', 'Règle légale : le nu-propriétaire, sauf l’affectation des bénéfices (usufruitier)'], ['usufruitier', 'L’usufruitier pour les décisions courantes, le nu-propriétaire pour les décisions importantes']]}
              hint="Dans les deux cas, usufruitier et nu-propriétaire sont convoqués et peuvent s’exprimer. La seconde option donne plus de poids aux parents dans la gestion courante." />
          )}
        </>
      )}
    </section>
  );
}

function Timeline({ d, current, errors, onGo }: { d: SciDossier; current: StepKey; errors: Partial<Record<StepKey, string[]>>; onGo: (k: StepKey) => void }) {
  const steps = dossierSteps(d);
  const prog = dossierProgress(d);
  const state = (k: StepKey, phase: string) => {
    if (phase === 'formalites') return d.done?.[k] ? 'done' : 'todo';
    if (errors[k]?.length) return 'missing';
    if (k === 'statuts') return d.done?.statuts ? 'done' : 'todo';
    return 'done';
  };
  const phases: [string, string][] = [['saisie', 'Saisie du dossier'], ['formalites', 'Formalités jusqu’au Kbis']];
  return (
    <nav className="sci-timeline" aria-label="Avancement du dossier">
      <p className="sci-progress"><strong>{Math.round((prog.done / prog.total) * 100)} %</strong> du dossier<span className="sci-bar"><span style={{ width: `${(prog.done / prog.total) * 100}%` }} /></span></p>
      {phases.map(([ph, label]) => (
        <div key={ph}>
          <p className="sci-phase">{label}</p>
          <ol>
            {steps.filter((s) => s.phase === ph).map((s) => {
              const st = state(s.key, s.phase);
              return (
                <li key={s.key} className={`tl-${st}${s.key === current ? ' tl-current' : ''}`}>
                  <button type="button" onClick={() => onGo(s.key)} aria-current={s.key === current ? 'step' : undefined}>
                    <span className="tl-dot" aria-hidden="true">{st === 'done' ? '✓' : st === 'missing' ? '!' : ''}</span>
                    <span>{s.label}{s.by === 'immozen' && <small className="muted"> · Immo-Zen</small>}{s.phase === 'formalites' && d.done?.[s.key] && <small className="muted"> · {new Date(d.done[s.key]!).toLocaleDateString('fr-FR')}</small>}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </nav>
  );
}

function DoneToggle({ d, k, set, label = 'Étape faite' }: { d: SciDossier; k: StepKey; set: (patch: Partial<SciDossier>) => void; label?: string }) {
  const date = d.done?.[k];
  const mark = (v: string | null) => { const next = { ...(d.done ?? {}) }; if (v) next[k] = v; else delete next[k]; set({ done: next }); };
  return (
    <div className="sci-done">
      {date
        ? <><span className="pill pill-ok">Fait le {new Date(date).toLocaleDateString('fr-FR')}</span> <Button size="sm" variant="ghost" onClick={() => mark(null)}>Annuler</Button></>
        : <Button variant="primary" onClick={() => mark(new Date().toISOString().slice(0, 10))}>{label}</Button>}
    </div>
  );
}

function Tracking({ row }: { row: SciDossierRow }) {
  return (
    <div className="sci-tracking">
      <p>Statut : <span className={`pill ${row.status === 'regularisation' ? 'pill-warn' : 'pill-ok'}`}>{SCI_STATUS_LABELS[row.status]}</span></p>
      <ol className="timeline">
        {row.events.map((e, k) => <li key={k}><time>{new Date(e.at).toLocaleDateString('fr-FR')}</time><div><strong>{SCI_STATUS_LABELS[e.status]}</strong>{e.note && <p className="small">{e.note}</p>}</div></li>)}
      </ol>
    </div>
  );
}

export function SciStatutesPage() {
  const { create, notify, data, repo, platform, saveSettings, session, refresh } = useStore();
  const plan = usePlan();
  const upload = useUpload();
  const back = useRoute().query.get('retour');
  const paidBack = back === 'paye';
  const sentBack = back === 'envoye';
  const [d, setD] = useState<SciDossier>(() => loadLocal() ?? fresh());
  const [step, setStep] = useState<StepKey>(() => (paidBack ? 'statuts' : sentBack ? 'envoi' : ((localStorage.getItem(`${KEY}:etape`) as StepKey | null) ?? 'depart')));
  const [busy, setBusy] = useState(false);
  const [toPay, setToPay] = useState(false);
  const proPrice = plan?.tier === 'pro';
  const isAdmin = !!platform?.access.is_admin;
  const fileRef = useRef<HTMLInputElement>(null);
  const pieceRef = useRef<HTMLInputElement>(null);
  const [pieceKey, setPieceKey] = useState<string | null>(null);
  const [row, setRow] = useState<SciDossierRow | null>(null);
  const [panel, setPanel] = useState<'contact' | 'documents' | null>(null);
  const [messages, setMessages] = useState<SciMessage[] | null>(null);
  const [draft, setDraft] = useState('');
  const api = repo.platform.sciDossiers;
  // dossier envoyé : étapes faites par Immo-Zen reprises du serveur
  useEffect(() => {
    if (!d.serverId) return;
    let live = true;
    void api.get(d.serverId).then((r) => {
      if (!live || !r) return;
      setRow(r);
      const done = doneFromServer(r);
      setD((x) => ({ ...x, done: { ...(x.done ?? {}), ...done }, siren: r.siren ?? x.siren }));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [d.serverId, api, back]); // eslint-disable-line react-hooks/exhaustive-deps
  const sent = !!row && row.status !== 'brouillon';
  const refusedKeys = sent ? Object.keys(row?.refused ?? {}) : [];

  // signatures électroniques des documents du dossier ; un document signé par tous devient la pièce du dossier
  const signs = useSignRequests();
  // retour sur l'onglet (après une signature faite ailleurs) : suivi relu
  useEffect(() => { const f = () => void signs.reload(); window.addEventListener('focus', f); return () => window.removeEventListener('focus', f); }, [signs.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const signReqs = useMemo(() => (d.serverId ? (signs.list ?? []).filter((r) => r.sci_dossier_id === d.serverId) : []), [signs.list, d.serverId]);
  useEffect(() => {
    const done = signReqs.filter((r) => r.status === 'signe' && r.doc_key && r.signed_path && r.document_id);
    const fresh = done.filter((r) => { const p = d.pieceDocs?.[r.doc_key!]; return !p || (p.esign && p.esign !== r.id && !done.some((o) => o.id === p.esign && o.completed_at! > r.completed_at!)); });
    if (!fresh.length) return;
    const pieceDocs = { ...(d.pieceDocs ?? {}) };
    for (const r of fresh) pieceDocs[r.doc_key!] = { doc: r.document_id!, path: r.signed_path!, title: `${r.title} (signé électroniquement)`.slice(0, 200), esign: r.id };
    const today = new Date().toISOString().slice(0, 10);
    const statuts = fresh.some((r) => r.doc_key === 'statuts');
    const x = { ...d, pieceDocs, ...(statuts ? { done: { ...(d.done ?? {}), signature: d.done?.signature ?? today, statuts: d.done?.statuts ?? today } } : {}), savedAt: Date.now() };
    setD(x); sync(x); void refresh();
    notify(statuts ? 'Statuts signés électroniquement par tous : ajoutés au dossier.' : 'Document signé électroniquement : ajouté au dossier.');
  }, [signReqs]); // eslint-disable-line react-hooks/exhaustive-deps

  // reprise du dossier enregistré sur le compte s'il est plus récent (autre appareil)
  const prefs = (data.settings?.ui_prefs ?? {}) as Record<string, unknown>;
  const remote = prefs[PREF] as SciDossier | undefined;
  const synced = useRef(false);
  useEffect(() => {
    if (synced.current || !data.settings) return;
    synced.current = true;
    const r = normalize(remote);
    if (r && (r.savedAt ?? 0) > (d.savedAt ?? 0)) setD(r);
  }, [data.settings]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* stockage plein */ } }, [d]);
  useEffect(() => { try { localStorage.setItem(`${KEY}:etape`, step); } catch { /* stockage plein */ } }, [step]);
  // début d'activité et e-mail de contact proposés à l'arrivée sur l'étape (modifiables)
  useEffect(() => {
    if (step !== 'siege') return;
    const patch: Partial<SciDossier> = {};
    if (!d.startDate) patch.startDate = proposedStart();
    if (!d.email && session?.email) patch.email = session.email;
    if (Object.keys(patch).length) set(patch);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  const [savedTo, setSavedTo] = useState<'' | 'appareil' | 'compte'>('');
  const lastSynced = useRef(d.savedAt ?? 0);
  const sync = (x: SciDossier) => {
    lastSynced.current = x.savedAt ?? Date.now();
    if (repo.mode !== 'demo' && data.settings) void saveSettings({ ui_prefs: { ...prefs, [PREF]: x } }).then((ok) => setSavedTo(ok ? 'compte' : 'appareil'), () => setSavedTo('appareil'));
  };
  // enregistrement automatique sur le compte 2 s après la dernière modification (l'appareil l'est à chaque frappe)
  useEffect(() => {
    if (!d.savedAt || d.savedAt === lastSynced.current) return;
    setSavedTo('appareil');
    const t = setTimeout(() => sync(d), 2000);
    return () => clearTimeout(t);
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<SciDossier>) => setD((x) => ({ ...x, ...patch, savedAt: Date.now() }));
  /** Mandat avant le Kbis : vidé quand l'adresse et les montants sont effacés. */
  const setMandate = (patch: Partial<PreMandate>) => setD((x) => {
    const m: PreMandate = { address: '', maxPrice: null, ...(x.preMandate ?? {}), ...patch };
    const empty = !m.address.trim() && !m.maxPrice && !m.loanAmount;
    return { ...x, preMandate: empty ? null : m, savedAt: Date.now() };
  });
  const setPartner = (i: number, patch: Partial<Partner>) => set({ partners: d.partners.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const removePartner = (i: number) => set({
    partners: d.partners.filter((_, j) => j !== i),
    managers: d.managers.filter((m) => m !== fullName(d.partners[i]!)),
    lots: (d.lots ?? []).filter((l) => l.bareOwner !== i && !l.usufructuaries.includes(i))
      .map((l) => ({ ...l, bareOwner: l.bareOwner > i ? l.bareOwner - 1 : l.bareOwner, usufructuaries: l.usufructuaries.map((u) => (u > i ? u - 1 : u)) })),
  });
  const steps = dossierSteps(d);
  const idx = Math.max(0, steps.findIndex((s) => s.key === step));
  const cur = steps[idx]!;
  const errors = useMemo(() => dossierErrors(d), [d]);
  const warnings = useMemo(() => checkStatutes(d).warnings, [d]);
  const allErrors = steps.filter((s) => s.phase === 'saisie' && s.key !== 'statuts').flatMap((s) => errors[s.key] ?? []);
  const capital = capitalOf(d);
  const already = data.entities.some((e) => e.name.trim().toLowerCase() === d.name.trim().toLowerCase());
  const pending = pendingClauses(d);
  const people = d.partners.filter((p) => !isCompany(p) && p.lastName.trim()).map(fullName);
  const companies = d.partners.filter((p) => isCompany(p) && p.company?.name.trim()).map(fullName);

  const go = (k: StepKey) => { setStep(k); sync(d); window.scrollTo(0, 0); };

  async function pay() {
    setBusy(true);
    try { location.assign(await repo.platform.buyAddon('creation_sci')); }
    catch (e) { notify(describeError(e), 'error'); setBusy(false); }
  }

  async function savePdf(doc: { title: string; subtitle: string; sections: Parameters<typeof buildDocPdf>[1]['sections']; fileName: string }, footer: string, airy = false) {
    const lib = await import('pdf-lib');
    const bytes = await buildDocPdf(lib as never, { title: doc.title, subtitle: doc.subtitle, sections: doc.sections, footer, airy });
    downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), doc.fileName);
  }

  /** Création de SCI payée (ou crédit disponible) : condition pour obtenir les statuts, en PDF ou en signature électronique. */
  async function statutesPaid(): Promise<boolean> {
    const credit = await repo.platform.useSciCredit(d.name).catch((e) => { notify(describeError(e), 'error'); return null; });
    if (!credit) return false;
    if (!credit.ok) { setToPay(true); if (step !== 'statuts') { notify('Réglez d’abord la création de SCI (étape « Statuts »).', 'error'); } return false; }
    setToPay(false);
    return true;
  }

  async function statutesPdf(occulted = false) {
    setBusy(true);
    try {
      if (!(await statutesPaid())) return;
      await savePdf(buildStatutes(d, { occulted }), `${d.name.trim()} – statuts${occulted ? ' – version occultée pour le dépôt' : ''}`, true);
      if (occulted) return;
      if (!d.done?.statuts) { const x = { ...d, done: { ...(d.done ?? {}), statuts: new Date().toISOString().slice(0, 10) }, savedAt: Date.now() }; setD(x); sync(x); }
    } finally { setBusy(false); }
  }

  async function ownStatutes(file: File) {
    setBusy(true);
    try {
      const row = await upload(file, { title: `Statuts de ${d.name.trim() || 'la SCI'}`, category: 'autre', notes: 'Statuts fournis pour le dossier de création de SCI.' });
      if (!row) return;
      const x = { ...d, ownStatutes: { docId: row.id, title: row.title }, pieceDocs: { ...(d.pieceDocs ?? {}), statuts: { doc: row.id, path: row.storage_path, title: row.title } }, done: { ...(d.done ?? {}), statuts: new Date().toISOString().slice(0, 10) }, savedAt: Date.now() };
      setD(x); sync(x);
      notify('Statuts enregistrés dans vos documents.');
    } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  }

  async function uploadPiece(file: File) {
    const key = pieceKey;
    if (!key) return;
    const label = requiredPieces(d).find((x) => x.key === key)?.label ?? 'Pièce';
    setBusy(true);
    try {
      const doc = await upload(file, { title: `${d.name.trim() || 'SCI'} – ${label}`.slice(0, 200), category: key.startsWith('id-') ? 'identite' : 'autre', notes: 'Pièce du dossier de création de SCI.' });
      if (!doc) return;
      const print = docPrint(key);
      const x = { ...d, pieceDocs: { ...(d.pieceDocs ?? {}), [key]: { doc: doc.id, path: doc.storage_path, title: doc.title } }, ...(print ? { signPrints: { ...(d.signPrints ?? {}), [key]: print } } : {}), savedAt: Date.now() };
      setD(x); sync(x);
      if (sent && row?.refused?.[key]) {
        // pièce refusée par Immo-Zen : nouvelle version transmise au dossier envoyé (support prévenu)
        const check = checkablePiece(key) ? await autoCheck(key, doc.id, file) : undefined;
        setRow(await api.replacePiece(row.id, key, { doc: doc.id, path: doc.storage_path, title: doc.title, ...(check ? { check } : {}) }));
        notify('Nouvelle pièce transmise à Immo-Zen.');
      } else if (checkablePiece(key)) void autoCheck(key, doc.id, file);
    } catch (e) { notify(describeError(e), 'error');
    } finally { setBusy(false); setPieceKey(null); if (pieceRef.current) pieceRef.current.value = ''; }
  }

  /** Pièce d'identité lue pour remplir le formulaire : rangée aussi comme pièce du dossier, si aucune n'est encore déposée pour cette personne. */
  async function keepIdentity(key: string, file: File) {
    if (sent || d.pieceDocs?.[key]) return;
    try {
      const doc = await upload(file, { title: `${d.name.trim() || 'SCI'} – Pièce d’identité de ${key.slice(3)}`.slice(0, 200), category: 'identite', notes: 'Pièce du dossier de création de SCI.' });
      if (!doc) return;
      setD((cur) => {
        if (cur.pieceDocs?.[key]) return cur;
        const x = { ...cur, pieceDocs: { ...(cur.pieceDocs ?? {}), [key]: { doc: doc.id, path: doc.storage_path, title: doc.title } }, savedAt: Date.now() };
        sync(x); return x;
      });
      notify('Pièce d’identité ajoutée au dossier : inutile de la déposer de nouveau.');
      void autoCheck(key, doc.id, file);
    } catch (e) { notify(describeError(e), 'error'); }
  }

  /** Contrôle automatique de la pièce déposée (lecture assistée) : résultat gardé avec la pièce, relu par Immo-Zen. */
  async function autoCheck(key: string, docId: string, f: File): Promise<PieceCheck> {
    const today = new Date().toISOString().slice(0, 10);
    let check: PieceCheck;
    try {
      const pdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
      const file = pdf ? f : await shrinkImage(f);
      if (!file || file.size > RECEIPT_MAX_BYTES) throw new Error('illisible');
      const p = await repo.platform.readPiece({ data: await base64(file), media_type: pdf ? 'application/pdf' : (file.type || 'image/jpeg') as ReceiptMedia });
      check = checkPiece(key, p, { today, seatType: d.seatType, managers: managerPeople(d).map((g) => g.name) });
    } catch { check = { ok: null, notes: ['Lecture automatique impossible : pièce à relire à la main.'], at: today }; }
    setD((cur) => {
      const piece = cur.pieceDocs?.[key];
      if (!piece || piece.doc !== docId) return cur;
      const x = { ...cur, pieceDocs: { ...(cur.pieceDocs ?? {}), [key]: { ...piece, check } }, savedAt: Date.now() };
      sync(x); return x;
    });
    if (check.ok === false) notify(`Pièce à vérifier : ${check.notes.join(' ')}`, 'error');
    return check;
  }

  function openPiece(p: SciPiece) {
    const doc = data.documents?.find((x) => x.id === p.doc);
    if (doc) void openDocument(repo, doc).catch((e) => notify(describeError(e), 'error'));
    else void repo.fileUrl(p.path, 60).then((u) => window.open(u, '_blank')).catch((e) => notify(describeError(e), 'error'));
  }

  /** Modèle prérempli à signer, pour les pièces qu'Immo-Zen fournit (pouvoir, déclaration du gérant). */
  function template(x: Piece) {
    if (x.key === 'pouvoir') return <Button size="sm" variant="ghost" onClick={() => void savePdf(powerOfAttorney(d), `${d.name.trim()} – pouvoir – Immo-Zen`)}>Modèle à signer (PDF)</Button>;
    if (x.key.startsWith('dnc-')) { const g = x.key.slice(4); return <Button size="sm" variant="ghost" onClick={() => void savePdf(nonConvictionDeclaration(d, g), `${d.name.trim()} – déclaration du gérant`)}>Modèle prérempli (PDF)</Button>; }
    return null;
  }

  /** Empreinte du texte d'un document Immo-Zen (version papier) : change dès qu'une information du dossier qu'il reprend change. */
  function docPrint(key: string): string | null {
    const doc = key === 'statuts' ? (d.mode === 'modele' ? buildStatutes(d) : null)
      // pouvoir et déclaration : demandés dès la gérance, avant le lieu de signature, qui ne les rend pas périmés
      : key === 'pouvoir' ? powerOfAttorney({ ...d, signPlace: '' })
      : key.startsWith('dnc-') ? nonConvictionDeclaration({ ...d, signPlace: '' }, key.slice(4)) : null;
    return doc ? fingerprint(JSON.stringify([doc.title, doc.subtitle, doc.sections])) : null;
  }
  /** Document signé (ou en signature) dont le texte ne correspond plus au dossier. */
  const outdated = (key: string) => !sent && !!d.signPrints?.[key] && d.signPrints[key] !== docPrint(key);
  const markSigned = (key: string) => setD((cur) => { const p = docPrint(key); if (!p) return cur; const x = { ...cur, signPrints: { ...(cur.signPrints ?? {}), [key]: p }, savedAt: Date.now() }; sync(x); return x; });

  /** Signature électronique d'un document fourni par Immo-Zen (statuts types, pouvoir, déclaration du gérant). */
  function esign(key: string) {
    const common = { outdated: outdated(key), onCreated: () => markSigned(key), ensureSaved, ownerName: d.name.trim() || 'SCI en formation', emails: d.signerEmails ?? {}, requests: signReqs, reload: () => void signs.reload(),
      onEmails: (m: Record<string, string>) => setD((cur) => { const x = { ...cur, signerEmails: { ...(cur.signerEmails ?? {}), ...m }, savedAt: Date.now() }; sync(x); return x; }), disabled: busy || sent };
    if (key === 'statuts') {
      if (d.mode !== 'modele' || d.partners.some((p) => p.inKind)) return null;
      return <SciESign {...common} docKey="statuts" kind="statuts" title={`Statuts de ${d.name.trim()}`} airy footer={`${d.name.trim()} – statuts`}
        build={() => buildStatutes(d, { electronic: true })} beforeBuild={statutesPaid} disabled={common.disabled || allErrors.length > 0 || (pending.length > 0 && !isAdmin)} />;
    }
    if (key === 'pouvoir') return <SciESign {...common} docKey="pouvoir" kind="pouvoir" title={`Pouvoir pour les formalités de constitution – ${d.name.trim()}`} footer={`${d.name.trim()} – pouvoir – Immo-Zen`} build={() => powerOfAttorney(d, { electronic: true })} />;
    if (key.startsWith('dnc-')) { const g = key.slice(4); return <SciESign {...common} docKey={key} kind="dnc" title={`Déclaration de non-condamnation de ${g} – ${d.name.trim()}`} footer={`${d.name.trim()} – déclaration du gérant`} build={() => nonConvictionDeclaration(d, g, { electronic: true })} />; }
    return null;
  }

  /** Pièces à déposer : celles d'une étape, ou toutes (filter). Le dossier est complet avant la signature des statuts. */
  function piecesBlock(filter: (x: Piece) => boolean, title = 'Pièces à déposer') {
    const pieces = requiredPieces(d).filter(filter);
    if (!pieces.length) return null;
    const have = d.pieceDocs ?? {};
    const missing = pieces.filter((x) => !x.optional && !have[x.key]);
    return (
      <div className="sci-pieces-block">
        <h3>{title} {missing.length ? <span className="muted small">({pieces.filter((x) => have[x.key]).length}/{pieces.length})</span> : <span className="pill pill-ok">complet</span>}</h3>
        <ul className="sci-pieces">
          {pieces.map((x) => (
            <li key={x.key} className={have[x.key] ? 'ok' : ''}>
              <div><strong>{x.label}</strong>{x.optional ? <span className="muted small"> (facultatif)</span> : !have[x.key] && <span className="field-error small"> (obligatoire)</span>}{x.detail && <p className="small muted">{x.detail}</p>}
                {have[x.key] && !have[x.key]!.esign && outdated(x.key) && <p className="field-error small" role="alert">Le dossier a été modifié depuis la signature de ce document : il ne correspond plus. Téléchargez la version à jour, faites-la signer et déposez-la à la place.</p>}
                {row?.refused?.[x.key] && <p className="field-error small" role="alert">Pièce refusée par Immo-Zen : {row.refused[x.key]!.reason} Déposez une nouvelle version.</p>}
                {have[x.key]?.check && <p className={`small ${have[x.key]!.check!.ok === false ? 'field-error' : 'muted'}`}>{have[x.key]!.check!.ok ? '✓ Contrôle automatique : conforme' : checkSummary(have[x.key]!.check)}</p>}</div>
              <div className="row">
                {template(x)}
                {have[x.key] && <><span className="pill pill-ok">Déposée</span><Button size="sm" variant="ghost" onClick={() => openPiece(have[x.key]!)}>Ouvrir</Button></>}
                <Button size="sm" disabled={busy || (sent && !row?.refused?.[x.key])} onClick={() => { setPieceKey(x.key); pieceRef.current?.click(); }}>{have[x.key] ? 'Remplacer' : 'Déposer'}</Button>
              </div>
              {(!have[x.key] || have[x.key]!.esign) && x.key !== 'statuts' && esign(x.key)}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  async function send() {
    setBusy(true);
    try {
      const saved = await api.save(d.serverId ?? null, d.name, d as unknown as Record<string, unknown>, d.pieceDocs ?? {});
      const x = { ...d, serverId: saved.id, savedAt: Date.now() };
      setD(x); sync(x); setRow(saved);
      if (saved.status !== 'brouillon') return;
      location.assign(await api.send(saved.id));
    } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(false); }
  }

  /** Dossier enregistré côté serveur (création au besoin) : nécessaire pour écrire à Immo-Zen. */
  async function ensureSaved(): Promise<string> {
    if (d.serverId) return d.serverId;
    const saved = await api.save(null, d.name.trim() || 'SCI en création', d as unknown as Record<string, unknown>, d.pieceDocs ?? {});
    const x = { ...d, serverId: saved.id, savedAt: Date.now() };
    setD(x); sync(x); setRow(saved);
    return saved.id;
  }

  async function openContact() {
    setPanel('contact');
    setMessages(d.serverId ? await api.messages(d.serverId).catch(() => []) : []);
  }

  async function sendMessage() {
    if (!draft.trim()) return;
    setBusy(true);
    try {
      const id = await ensureSaved();
      await api.postMessage(id, draft);
      setDraft('');
      setMessages(await api.messages(id));
      notify('Message envoyé à Immo-Zen : la réponse arrive ici et par e-mail.');
    } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(false); }
  }

  /** Tout payer d'avance (création + frais légaux) : le dossier part plus tard, sans nouveau paiement. */
  async function prepay() {
    setBusy(true);
    try {
      const saved = await api.save(d.serverId ?? null, d.name, d as unknown as Record<string, unknown>, d.pieceDocs ?? {});
      const x = { ...d, serverId: saved.id, savedAt: Date.now() };
      setD(x); sync(x); setRow(saved);
      location.assign(await api.prepay(saved.id));
    } catch (e) { notify(describeError(e), 'error'); setBusy(false); }
  }

  /** Envoi d'un dossier dont les frais légaux sont déjà payés. */
  async function submitPaid() {
    setBusy(true);
    try {
      const saved = await api.save(d.serverId ?? null, d.name, d as unknown as Record<string, unknown>, d.pieceDocs ?? {});
      await api.submit(saved.id);
      setRow(await api.get(saved.id));
      notify('Dossier envoyé à Immo-Zen : vous serez prévenu par e-mail à chaque étape.');
    } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(false); }
  }

  async function addEntity() {
    const total = totalParts(d) || 1;
    const row = await create('entities', {
      name: d.name.trim(), kind: d.taxRegime === 'is' ? 'sci_is' : 'sci_ir', fiscal_year_end: d.yearEnd, created_on: d.done?.kbis ?? null,
      siren: /^\d{9}$/.test((d.siren ?? '').replace(/\s/g, '')) ? d.siren!.replace(/\s/g, '') : null,
      // quote-part de résultat : pleine propriété + usufruit (l'usufruitier perçoit les revenus)
      members: d.partners.map((p, k) => { const r = rightsOf(d, k); return { name: isCompany(p) ? fullName(p) : `${p.firstName.trim()} ${p.lastName.trim()}`, share: Math.round(((r.full + r.usufruct) / total) * 10000) / 100, current_account: null }; }),
      notes: `Créée avec le dossier Immo-Zen (capital ${money2(capital)}).${(d.lots ?? []).length ? ' Parts démembrées : quote-parts de résultat attribuées aux usufruitiers.' : ''}`,
    });
    if (row) { notify('SCI ajoutée à vos sociétés : rattachez-y les biens une fois achetés.'); navigate(`/societes/${row.id}`); }
  }

  const nav = (
    <div className="actions-row sci-nav">
      {idx > 0 && <Button onClick={() => go(steps[idx - 1]!.key)}>Précédent</Button>}
      {idx < steps.length - 1 && <Button variant="primary" onClick={() => go(steps[idx + 1]!.key)}>Continuer</Button>}
    </div>
  );

  let body: ReactNode;
  switch (cur.key) {
    case 'depart': body = (
      <>
        <p>Le dossier vous guide écran par écran, de la saisie jusqu’au Kbis. La frise à gauche montre où vous en êtes ; vos réponses sont enregistrées au fur et à mesure.</p>
        <div className="choice-cards">
          <label className={`choice-card${d.mode === 'modele' ? ' on' : ''}`}>
            <input type="radio" name="mode" checked={d.mode === 'modele'} onChange={() => set({ mode: 'modele' })} />
            <strong>Générer mes statuts</strong>
            <span>Statuts types Immo-Zen validés par un avocat, complétés avec vos réponses. {SOCIETY_OFFER.sciCreationHt} € HT ({SOCIETY_OFFER.sciCreationProHt} € HT avec Pro).</span>
          </label>
          <label className={`choice-card${d.mode === 'propres' ? ' on' : ''}`}>
            <input type="radio" name="mode" checked={d.mode === 'propres'} onChange={() => set({ mode: 'propres' })} />
            <strong>J’ai déjà mes statuts</strong>
            <span>Rédigés par votre avocat ou notaire : déposez-les, Immo-Zen prépare le reste du dossier et suit les formalités.</span>
          </label>
        </div>
        <p className="small muted">Immo-Zen ne donne pas de conseil juridique ou fiscal personnalisé. L’apport d’un immeuble passe par un notaire. Frais légaux en plus : {SOCIETY_OFFER.sciLegalFeesHt} € HT, soit {SOCIETY_OFFER.sciLegalFeesTtc} € TTC (annonce légale, greffe, bénéficiaires effectifs), à l’envoi du dossier.</p>
      </>
    ); break;
    case 'societe': body = (
      <div className="grid">
        <TextInput label="Dénomination" required value={d.name} onChange={(v) => set({ name: v })} maxLength={120} placeholder="Ex. SCI Les Tilleuls" />
        <Select label="Régime fiscal" value={d.taxRegime} onChange={(v) => set({ taxRegime: v ?? 'ir' })}
          options={[['ir', 'Impôt sur le revenu (location nue, revenus fonciers)'], ['is', 'Impôt sur les sociétés (amortissements, meublé possible)']]}
          hint={<a href={href('/structures')}>Comparer avant de choisir</a>} />
        <NumberInput label="Durée" suffix="ans" value={d.duration} onChange={(v) => set({ duration: Math.round(v ?? 99) })} />
        <TextInput label="Clôture de l’exercice (MM-JJ)" value={d.yearEnd} onChange={(v) => set({ yearEnd: v })} maxLength={5} />
        <TextInput label="Fin du premier exercice (facultatif)" type="date" value={d.firstYearEnd ?? ''} onChange={(v) => set({ firstYearEnd: v || undefined })}
          hint={!d.firstYearEnd && firstClosing(d) ? `Par défaut : ${new Date(`${firstClosing(d)}T00:00:00`).toLocaleDateString('fr-FR')} (au moins 3 mois après la signature).` : 'Écrite en toutes lettres dans les statuts.'} />
      </div>
    ); break;
    case 'siege': body = (
      <>
        <div className="grid">
          <AddressInput label="Adresse du siège social" wide value={d.seat} onChange={(v) => set({ seat: v })} placeholder="12 rue des Lilas, 94120 Fontenay-sous-Bois" />
          <Select label="Le siège est installé" value={d.seatType ?? ''} allowEmpty="Choisir…" onChange={(v) => set({ seatType: (v || undefined) as SeatType | undefined })} options={Object.entries(SEAT_LABELS) as [SeatType, string][]} />
          {d.seatType === 'domiciliation' && <TextInput label="Société de domiciliation" value={d.domiciliataire ?? ''} onChange={(v) => set({ domiciliataire: v })} maxLength={120} />}
          <TextInput label="Début d’activité" type="date" value={d.startDate ?? ''} onChange={(v) => set({ startDate: v || undefined })}
            hint={`Proposé : dans ${START_DELAY_DAYS} jours, délai habituel pour signer, publier l’annonce et obtenir le Kbis. Mettez plutôt la date du premier achat si elle est connue.`} />
          <TextInput label="E-mail de contact de la société" type="email" value={d.email ?? ''} onChange={(v) => set({ email: v })} maxLength={160} placeholder={session?.email}
            hint="Pas besoin d’une adresse dédiée : celle du gérant convient. Le greffe et Immo-Zen s’en servent pour suivre le dossier." />
          <TextInput label="Téléphone (facultatif)" value={d.phone ?? ''} onChange={(v) => set({ phone: v })} maxLength={30} hint="Numéro français à 10 chiffres : le guichet unique peut le demander." />
        </div>
        <Checkbox label="Opter pour la TVA (location de locaux professionnels nus)" checked={!!d.vatOption} onChange={(v) => set({ vatOption: v })} />
        <Help>Siège au domicile d’un gérant : c’est possible, même si un bail ou un règlement de copropriété l’interdit, pendant 5 ans au plus (art. L123-11-1 du Code de commerce). Mettez le nom de la SCI sur la boîte aux lettres.</Help>
      </>
    ); break;
    case 'associes': body = (
      <>
        {d.partners.map((p, i) => <PartnerFields key={i} p={p} k={i} onChange={(patch) => setPartner(i, patch)} onRemove={d.partners.length > 2 ? () => removePartner(i) : undefined} />)}
        <div className="actions-row"><Button size="sm" onClick={() => set({ partners: [...d.partners, emptyPartner()] })}>Ajouter un associé</Button></div>
        <DismemberSection d={d} set={set} />
        <div className="grid">
          <NumberInput label="Valeur d’une part" suffix="€" value={d.nominal} onChange={(v) => set({ nominal: v ?? 10 })} hint="Chaque apport doit en être un multiple." />
          {d.mode === 'modele' && (
            <Select label="Versement du capital en numéraire" value={d.cashPaid ?? 'creation'} onChange={(v) => set({ cashPaid: v ?? 'creation' })}
              options={[['creation', 'Versé à la création (dépôt sur le compte de la SCI)'], ['appel', 'Versé plus tard, sur appel du gérant']]}
              hint="Pour une SCI, le greffe n’exige ni dépôt du capital ni attestation. Les associés peuvent verser leurs apports plus tard, quand la société en a besoin." />
          )}
        </div>
        <p><strong>Capital : {money2(capital)}</strong>{d.nominal > 0 && capital > 0 && <> · {d.partners.map((p, k) => { const r = rightsOf(d, k); const n = r.full + r.bare; return `${isCompany(p) ? fullName(p) : p.firstName || '?'} ${Math.round(n * 100) / 100} parts${r.bare ? ' (dont nue-propriété)' : ''}${r.usufruct ? ` · usufruit de ${Math.round(r.usufruct * 100) / 100}` : ''}`; }).join(' · ')}</>}</p>
        <Help>Le capital peut rester modeste : l’achat est financé par l’emprunt et par les comptes courants d’associés, remboursables sans impôt.</Help>
      </>
    ); break;
    case 'gerance': body = (
      <>
        <p className="small">Gérant(s) :</p>
        <div className="stack">
          {[...people, ...companies].map((n) => <Checkbox key={n} label={n} checked={d.managers.includes(n)} onChange={(v) => set({ managers: v ? [...d.managers, n] : d.managers.filter((m) => m !== n) })} />)}
          <Checkbox label="Un gérant qui n’est pas associé" checked={!!d.thirdManager} onChange={(v) => set(v ? { thirdManager: emptyThird() } : { thirdManager: null, managers: d.managers.filter((m) => d.partners.some((p) => fullName(p) === m)) })} />
        </div>
        {d.thirdManager && (
          <fieldset className="partner">
            <legend>Gérant non associé</legend>
            <IdentityFields p={d.thirdManager} filiation nameOf={(patch) => personName({ ...d.thirdManager!, ...patch })} onChange={(patch) => {
              const t = { ...d.thirdManager!, ...patch };
              const old = personName(d.thirdManager!);
              set({ thirdManager: t, managers: [...d.managers.filter((m) => m !== old), personName(t)] });
            }} />
          </fieldset>
        )}
        {managerPeople(d).filter((g) => g.partner !== null).map((g) => (
          <fieldset className="partner" key={g.name}>
            <legend>Filiation de {g.name}</legend>
            <p className="small muted">Demandée pour la déclaration de non-condamnation et de filiation du gérant.</p>
            <div className="grid">
              <TextInput label="Nom et prénom du père" value={g.fatherName ?? ''} onChange={(v) => setPartner(g.partner!, { fatherName: v })} maxLength={120} />
              <TextInput label="Nom de naissance et prénom de la mère" value={g.motherName ?? ''} onChange={(v) => setPartner(g.partner!, { motherName: v })} maxLength={120} />
            </div>
          </fieldset>
        ))}
        <Checkbox label="Le gérant peut être rémunéré" checked={d.managerPaid} onChange={(v) => set({ managerPaid: v })} />
      </>
    ); break;
    case 'regles': body = (
      <>
      <div className="grid">
        <NumberInput label="Emprunts sans accord des associés jusqu’à" suffix="€" value={d.borrowLimit} onChange={(v) => set({ borrowLimit: v ?? 0 })} hint="0 : tout emprunt nécessite l’accord des associés." />
        {d.borrowLimit > 0 && <Select label="Ce plafond s’apprécie" value={d.borrowBasis ?? 'operation'} onChange={(v) => set({ borrowBasis: v ?? 'operation' })} options={[['operation', 'Par opération'], ['encours', 'Sur l’encours total des emprunts']]} />}
        <Select label="Cession des parts" value={d.approval} onChange={(v) => set({ approval: v ?? 'sauf_associes' })} options={APPROVAL} />
        <Select label="Majorité des décisions importantes" value={d.majority} onChange={(v) => set({ majority: v ?? 'deux_tiers' })} options={MAJORITY} />
        <NumberInput label="Préavis de remboursement des comptes courants" suffix="mois" value={d.currentAccountNotice} onChange={(v) => set({ currentAccountNotice: Math.round(v ?? 3) })} />
        <TextArea label="Actes déjà accomplis pour la société (un par ligne, facultatif)" rows={3} value={d.preActs ?? ''} onChange={(v) => set({ preActs: v })}
          hint={d.cashPaid === 'appel' ? 'Ex. compromis de vente signé avec faculté de substitution.' : 'Ex. compromis de vente signé avec faculté de substitution. Le dépôt des fonds est ajouté automatiquement.'} />
      </div>
      <fieldset className="partner">
        <legend>Achat à signer avant le Kbis (facultatif)</legend>
        <p className="small muted">Si le gérant doit signer un compromis ou demander un prêt au nom de la SCI avant son immatriculation, décrivez le projet : les statuts lui donnent un mandat précis, repris par la société dès le Kbis. Laissez vide sinon.</p>
        <div className="grid">
          <AddressInput label="Adresse du bien" wide value={d.preMandate?.address ?? ''} onChange={(v) => setMandate({ address: v })} maxLength={240} />
          <NumberInput label="Prix maximum" suffix="€" value={d.preMandate?.maxPrice ?? null} onChange={(v) => setMandate({ maxPrice: v })} />
          <NumberInput label="Prêt : montant maximum" suffix="€" value={d.preMandate?.loanAmount ?? null} onChange={(v) => setMandate({ loanAmount: v })} hint="Vide : pas de prêt." />
          {(d.preMandate?.loanAmount ?? 0) > 0 && <>
            <NumberInput label="Prêt : durée maximale" suffix="ans" value={d.preMandate?.loanYears ?? null} onChange={(v) => setMandate({ loanYears: v })} />
            <NumberInput label="Prêt : taux maximal hors assurance" suffix="%" value={d.preMandate?.loanRate ?? null} onChange={(v) => setMandate({ loanRate: v })} />
          </>}
        </div>
        {d.preMandate && !hasPreMandate(d.preMandate) && ((d.preMandate as PreMandate).address.trim() || (d.preMandate as PreMandate).maxPrice) ? <p className="small field-error">Indiquez l’adresse et le prix maximum : sans eux, le mandat n’est pas ajouté aux statuts.</p> : null}
      </fieldset>
      <VotingTable d={d} />
      </>
    ); break;
    case 'beneficiaires': {
      const owners = beneficialOwners(d);
      body = (
        <>
          <p>Personnes physiques qui détiennent, directement ou par une société, plus de 25 % du capital ou des droits de vote. À défaut, le ou les gérants. Cette déclaration se fait en ligne lors du dépôt.</p>
          {d.partners.map((p, k) => isCompany(p) && (
            <fieldset className="partner" key={k}>
              <legend>Qui détient {fullName(p)} ?</legend>
              {(p.controllers ?? []).map((c, j) => {
                const setCtl = (patch: Partial<Controller>) => setPartner(k, { controllers: (p.controllers ?? []).map((x, i) => (i === j ? { ...x, ...patch } : x)) });
                const known = d.partners.filter((x) => !isCompany(x) && x.lastName.trim());
                return (
                  <div className="grid" key={j}>
                    {known.length > 0 && (
                      <Select label="Reprendre l’identité d’un associé" value="" allowEmpty="Choisir…" wide
                        onChange={(v) => { const x = known.find((y) => fullName(y) === v); if (x) setCtl({ name: fullName(x), birthDate: x.birthDate, birthPlace: x.birthPlace, nationality: x.nationality, address: x.address }); }}
                        options={known.map((x) => [fullName(x), fullName(x)] as [string, string])} hint="Si cette personne est déjà associée de la SCI, ses informations sont recopiées." />
                    )}
                    <PieceReader onRead={(x) => {
                      const id = identityPatch(x);
                      const name = x.lastName ? `${x.civility ? x.civility + ' ' : ''}${x.firstName ?? ''} ${x.lastName.toUpperCase()}`.replace(/\s+/g, ' ').trim() : undefined;
                      setCtl({ ...(name ? { name } : {}), ...(id.birthDate ? { birthDate: id.birthDate } : {}), ...(id.birthPlace ? { birthPlace: id.birthPlace } : {}),
                        ...(id.nationality ? { nationality: id.nationality } : {}), ...(id.address ? { address: id.address } : {}) });
                    }} />
                    <TextInput label="Nom et prénom" value={c.name} onChange={(v) => setCtl({ name: v })} maxLength={120} />
                    <NumberInput label="Part détenue dans cette société" suffix="%" value={c.pct} onChange={(v) => setCtl({ pct: v ?? 0 })} />
                    <TextInput label="Date de naissance" type="date" value={c.birthDate} onChange={(v) => setCtl({ birthDate: v })} />
                    <CityInput label="Lieu de naissance" value={c.birthPlace} onChange={(v) => setCtl({ birthPlace: v })} placeholder="Ex. Vincennes (94)" />
                    <TextInput label="Nationalité" value={c.nationality} onChange={(v) => setCtl({ nationality: v })} maxLength={60} />
                    <AddressInput label="Adresse" wide value={c.address} onChange={(v) => setCtl({ address: v })} maxLength={240} />
                    <Button size="sm" variant="ghost" onClick={() => setPartner(k, { controllers: (p.controllers ?? []).filter((_, i) => i !== j) })}>Retirer</Button>
                  </div>
                );
              })}
              {!(p.controllers ?? []).length && <p className="small">Indiquez la ou les personnes physiques qui détiennent plus de 25 % de {fullName(p)}. Si personne ne dépasse 25 %, indiquez son dirigeant ({p.company?.representative || 'représentant légal'}).</p>}
              <Button size="sm" onClick={() => {
                const rep = p.company?.representative.trim() ?? '';
                const same = d.partners.find((x) => !isCompany(x) && fullName(x).toLowerCase() === rep.toLowerCase());
                const first = !(p.controllers ?? []).length;
                setPartner(k, { controllers: [...(p.controllers ?? []), { ...emptyController(), ...(first && same ? { name: fullName(same), birthDate: same.birthDate, birthPlace: same.birthPlace, nationality: same.nationality, address: same.address } : first && rep ? { name: rep } : {}) }] });
              }}>Ajouter une personne</Button>
            </fieldset>
          ))}
          <h3>Bénéficiaires effectifs à déclarer</h3>
          {owners.length ? <ul>{owners.map((b) => <li key={b.name}><strong>{b.name}</strong> : {b.reason}</li>)}</ul> : <p className="muted">Complétez les associés et leurs apports.</p>}
          {(d.lots ?? []).length > 0 && <Help>Parts démembrées : par prudence, usufruitier et nu-propriétaire sont déclarés tous les deux (la loi ne tranche pas).</Help>}
        </>
      );
      break;
    }
    case 'statuts': body = d.mode === 'propres' ? (
      <>
        <p>Déposez vos statuts (PDF signé ou version définitive). Ils sont rangés dans vos documents et cités dans la fiche du dossier.</p>
        {d.ownStatutes
          ? <p><span className="pill pill-ok">Statuts déposés</span> {d.ownStatutes.title} <Button size="sm" variant="ghost" onClick={() => { const doc = data.documents?.find((x) => x.id === d.ownStatutes!.docId); if (doc) void openDocument(repo, doc).catch((e) => notify(describeError(e), 'error')); }}>Ouvrir</Button></p>
          : null}
        <input ref={fileRef} type="file" accept="application/pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void ownStatutes(f); }} />
        <div className="actions-row">
          <Button variant={d.ownStatutes ? 'secondary' : 'primary'} disabled={busy} onClick={() => fileRef.current?.click()}>{d.ownStatutes ? 'Remplacer mes statuts' : 'Déposer mes statuts (PDF)'}</Button>
          <Button disabled={busy} onClick={() => void savePdf(dossierSheet(d), `${d.name.trim()} – dossier d’immatriculation – Immo-Zen`)}>Fiche du dossier (PDF)</Button>
        </div>
        <Errors list={allErrors} />
      </>
    ) : (
      <>
        <div className="grid">
          <TextInput label="Lieu de signature" value={d.signPlace} onChange={(v) => set({ signPlace: v })} maxLength={120} />
          <TextInput label="Date de signature" type="date" value={d.signDate} onChange={(v) => set({ signDate: v })} />
        </div>
        <Errors list={allErrors} />
        {warnings.length > 0 && <ul className="warnings">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
        {pending.length > 0 && (
          <div className="note note-warn"><p><strong>Clauses en cours de validation par notre avocat : {pending.join(', ')}.</strong> {isAdmin ? 'Administrateur : vous pouvez générer ces statuts pour les lui soumettre.' : 'Les statuts avec ces options seront disponibles dès leur validation. En attendant, vous pouvez préparer le reste du dossier, ou faire rédiger vos statuts et choisir « J’ai déjà mes statuts ».'}</p></div>
        )}
        {paidBack && <p className="note" role="status">Paiement transmis : les statuts se téléchargent dès que Stripe confirme le paiement (quelques secondes par carte). Cliquez à nouveau sur « Télécharger les statuts ».</p>}
        {row?.fees_paid_at && <p className="note"><span className="pill pill-ok">Création et frais légaux réglés</span> Le dossier partira sans nouveau paiement à l’étape « Envoi du dossier ».</p>}
        {toPay && (
          <div className="note note-warn">
            <p><strong>Création de SCI : {proPrice ? SOCIETY_OFFER.sciCreationProHt : SOCIETY_OFFER.sciCreationHt} € HT</strong>{proPrice ? ' (tarif formule Pro)' : ` (${SOCIETY_OFFER.sciCreationProHt} € HT avec la formule Pro)`}, à régler avant le téléchargement des statuts. Une fois payée, les statuts de cette SCI se téléchargent autant de fois que nécessaire. Un bilan de structuration payé comprend la création de SCI.</p>
            <p>Les <strong>frais légaux ({SOCIETY_OFFER.sciLegalFeesHt} € HT, {SOCIETY_OFFER.sciLegalFeesTtc} € TTC)</strong> : annonce légale, greffe et bénéficiaires effectifs, se règlent à l’envoi du dossier, ou dès maintenant avec la création.</p>
            {isAndroidApp() ? <p className="muted small">Le paiement se fait depuis le site immo-zen.fr.</p>
              : <div className="actions-row">
                <Button variant="primary" disabled={busy || repo.mode === 'demo'} onClick={() => void pay()}>{busy ? 'Redirection…' : 'Payer la création de SCI'}</Button>
                <Button disabled={busy || repo.mode === 'demo' || !!row?.fees_paid_at} onClick={() => void prepay()}>Tout payer maintenant (création + frais légaux)</Button>
              </div>}
          </div>
        )}
        <div className="actions-row">
          <Button variant="primary" disabled={busy || allErrors.length > 0 || (pending.length > 0 && !isAdmin)} onClick={() => void statutesPdf()}>Télécharger les statuts (PDF)</Button>
          {confidentialAddresses(d).length > 0 && <Button disabled={busy || allErrors.length > 0 || (pending.length > 0 && !isAdmin)} onClick={() => void statutesPdf(true)}>Version à adresses masquées (PDF)</Button>}
          <Button disabled={busy} onClick={() => void savePdf(dossierSheet(d), `${d.name.trim()} – dossier d’immatriculation – Immo-Zen`)}>Fiche du dossier (PDF)</Button>
        </div>
        <Help>Statuts types validés par un avocat, complétés à partir de vos réponses (sans conseil juridique ni fiscal personnalisé).</Help>
      </>
    ); break;
    case 'apports': body = (
      <>
        {d.cashPaid === 'appel'
          ? <p>Le capital sera versé plus tard, sur appel du gérant : aucun dépôt ni attestation n’est nécessaire pour immatriculer la SCI. Ouvrez simplement le compte bancaire de la société (souvent après réception du Kbis).</p>
          : <p>Ouvrez un compte au nom de la société en formation et déposez-y les apports en numéraire ({money2(capital - d.partners.reduce((s, p) => s + (p.inKind?.value ?? 0), 0))}). Demandez l’attestation de dépôt des fonds : les statuts types y font référence (le greffe ne l’exige pas pour une SCI) et la banque débloque les fonds sur présentation du Kbis.</p>}
        <DoneToggle d={d} k="apports" set={set} label={d.cashPaid === 'appel' ? 'Compte ouvert' : 'Apports déposés'} />
      </>
    ); break;
    case 'notaire': body = (
      <>
        <p>L’apport d’un immeuble est constaté par un acte notarié publié au service de la publicité foncière. Le notaire vous indiquera les droits d’enregistrement et l’éventuelle plus-value. Transmettez-lui les statuts.</p>
        <ul>{d.partners.filter((p) => p.inKind).map((p) => <li key={fullName(p)}>{fullName(p)} : {p.inKind!.description} ({money2(p.inKind!.value)})</li>)}</ul>
        <DoneToggle d={d} k="notaire" set={set} label="Acte d’apport signé" />
      </>
    ); break;
    case 'signature': body = (
      <>
        <p><strong>Signature électronique</strong> (recommandée) : chaque associé signe en ligne depuis un lien personnel, après un code reçu par e-mail ; vous signez avec votre signature enregistrée. Les statuts signés sont ajoutés au dossier automatiquement.</p>
        <p className="small muted">Ou sur papier : chaque associé paraphe chaque page et signe avec la mention « Bon pour acceptation des présents statuts » (une société associée signe par son représentant, un gérant non associé ajoute « Bon pour acceptation des fonctions de gérant »), en un original par associé, plus un pour le dépôt et un pour les archives. Déposez ensuite les statuts signés à l’étape « Envoi ».</p>
        {piecesBlock((x) => x.key !== 'statuts', 'Avant de signer : pièces du dossier')}
        {missingBeforeSigning(d).length > 0 && !d.done?.signature
          ? <p className="note note-warn">Déposez d’abord les {missingBeforeSigning(d).length} pièce(s) manquante(s) : le dossier doit être complet avant la signature, pour ne rien avoir à refaire ensuite.</p>
          : <>
            {d.mode === 'modele' && !d.partners.some((p) => p.inKind) && (!d.pieceDocs?.statuts || d.pieceDocs.statuts.esign) && <div className="sci-esign-statuts"><h3>Statuts</h3>{esign('statuts')}</div>}
            <DoneToggle d={d} k="signature" set={set} label="Statuts signés" />
          </>}
      </>
    ); break;
    case 'envoi': {
      const missing = requiredPieces(d).filter((x) => !x.optional && !d.pieceDocs?.[x.key]);
      const statutesReady = !!d.done?.statuts;
      const stale = requiredPieces(d).filter((x) => d.pieceDocs?.[x.key] && outdated(x.key));
      const blocked = allErrors.length > 0 || missing.length > 0 || stale.length > 0 || !statutesReady || (pending.length > 0 && !isAdmin && d.mode === 'modele');
      body = sent ? <><Tracking row={row!} />{refusedKeys.length > 0 && piecesBlock((x) => refusedKeys.includes(x.key), 'Pièces à remplacer')}</> : (
        <>
          <p>Immo-Zen s’occupe du reste : relecture, publication de l’annonce légale, dépôt au guichet unique en votre nom, réponses au greffe et suivi jusqu’au Kbis. Il ne reste en principe qu’à déposer les statuts signés : les autres pièces ont été demandées au fil des étapes.</p>
          {piecesBlock(() => true, 'Pièces du dossier')}
          {!statutesReady && <p className="note note-warn">Générez d’abord vos statuts (étape « Statuts »), puis déposez-les signés.</p>}
          <Errors list={allErrors} />
          <div className="note">
            {row?.fees_paid_at
              ? <p><span className="pill pill-ok">Création et frais légaux réglés</span> Il ne reste qu’à envoyer le dossier.</p>
              : <p><strong>Création clé en main : {proPrice ? SOCIETY_OFFER.sciCreationProHt : SOCIETY_OFFER.sciCreationHt} € HT</strong> (si elle n’est pas déjà réglée) <strong>+ frais légaux {SOCIETY_OFFER.sciLegalFeesHt} € HT ({SOCIETY_OFFER.sciLegalFeesTtc} € TTC)</strong> : annonce légale, greffe et dépôt des bénéficiaires effectifs.</p>}
            {row?.fees_paid_at
              ? <Button variant="primary" disabled={busy || blocked} onClick={() => void submitPaid()}>{busy ? 'Envoi…' : 'Envoyer le dossier à Immo-Zen'}</Button>
              : isAndroidApp() ? <p className="muted small">Le paiement se fait depuis le site immo-zen.fr.</p>
              : <Button variant="primary" disabled={busy || blocked} onClick={() => void send()}>{busy ? 'Envoi…' : 'Payer et envoyer le dossier'}</Button>}
            {blocked && <p className="small muted">{missing.length ? `Pièces manquantes : ${missing.length}.` : ''} {stale.length ? `Documents à faire signer de nouveau (dossier modifié depuis) : ${stale.map((x) => x.label).join(', ')}.` : ''} {pending.length > 0 && !isAdmin && d.mode === 'modele' ? 'Clauses en cours de validation : envoi possible dès leur validation.' : ''}</p>}
          </div>
        </>
      );
      break;
    }
    case 'annonce':
    case 'guichet': body = (
      <>
        <p>{cur.key === 'annonce'
          ? 'Immo-Zen fait publier l’avis de constitution dans un journal d’annonces légales du département du siège.'
          : 'Immo-Zen dépose le dossier au guichet unique (formalites.entreprises.gouv.fr) en votre nom, avec la déclaration des bénéficiaires effectifs, et répond aux demandes du greffe. Comptez une à deux semaines d’instruction.'}</p>
        {row && sent ? <Tracking row={row} /> : <p className="muted">Cette étape démarre dès l’envoi du dossier.</p>}
      </>
    ); break;
    case 'kbis': body = (
      <>
        <p>Dès l’immatriculation, vous recevez le Kbis et le numéro SIREN par e-mail. La banque débloque alors les apports ; la société reprend les actes faits pendant sa formation.</p>
        {row && sent && <Tracking row={row} />}
        {d.siren && <p>SIREN : <strong>{d.siren.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')}</strong></p>}
        {d.done?.kbis && <p className="note">🎉 Votre SCI est immatriculée. Ajoutez-la à vos sociétés pour y rattacher vos biens et préparer ses déclarations.</p>}
        <div className="actions-row">
          {row?.pieces.kbis && <Button onClick={() => openPiece(row.pieces.kbis!)}>Ouvrir le Kbis</Button>}
          <Button variant={d.done?.kbis ? 'primary' : 'secondary'} disabled={!d.name.trim() || already} onClick={() => void addEntity()}>{already ? 'SCI déjà dans vos sociétés' : 'Ajouter la SCI à mes sociétés'}</Button>
        </div>
      </>
    ); break;
  }

  return (
    <KeepIdentity.Provider value={(key, file) => void keepIdentity(key, file)}>
      <PageHeader title="Créer une SCI" subtitle="Un dossier guidé de la saisie jusqu’au Kbis : statuts, informations du guichet unique, pièces et formalités." />
      <div className="sci-quick actions-row" role="toolbar" aria-label="Accès rapide au dossier">
        <Button onClick={() => void openContact()}>💬 Contact</Button>
        <Button onClick={() => setPanel('documents')}>📁 Documents</Button>
      </div>
      <Modal open={panel === 'contact'} title="Contacter Immo-Zen" onClose={() => setPanel(null)}>
        <p className="small muted">Une question sur votre dossier ? Votre message est transmis à contact@immo-zen.fr ; la réponse s’affiche ici et vous est envoyée par e-mail.</p>
        <ol className="sci-chat" aria-label="Messages">
          {messages === null ? <li className="muted">Chargement…</li> : messages.length ? messages.map((m) => (
            <li key={m.id} className={m.author === 'immozen' ? 'from-immozen' : 'from-client'}>
              <small className="muted">{m.author === 'immozen' ? 'Immo-Zen' : 'Vous'} · {new Date(m.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</small>
              <p>{m.body}</p>
            </li>
          )) : <li className="muted">Aucun message pour l’instant.</li>}
        </ol>
        <TextArea label="Votre message" value={draft} onChange={(v) => setDraft(v.slice(0, 4000))} rows={4} full />
        <Button variant="primary" disabled={busy || !draft.trim()} onClick={() => void sendMessage()}>Envoyer</Button>
      </Modal>
      <Modal open={panel === 'documents'} title={`Documents de ${d.name.trim() || 'la SCI'}`} onClose={() => setPanel(null)} wide>
        <h3>À télécharger</h3>
        <ul className="sci-docs">
          <li><span>Statuts{d.done?.statuts ? '' : ' (après paiement de la création)'}</span><Button size="sm" disabled={busy || allErrors.length > 0 || d.mode === 'propres'} onClick={() => void statutesPdf()}>PDF</Button></li>
          {confidentialAddresses(d).length > 0 && <li><span>Statuts, version à adresses masquées</span><Button size="sm" disabled={busy || allErrors.length > 0 || d.mode === 'propres'} onClick={() => void statutesPdf(true)}>PDF</Button></li>}
          <li><span>Fiche du dossier d’immatriculation</span><Button size="sm" onClick={() => void savePdf(dossierSheet(d), `${d.name.trim()} – dossier d’immatriculation – Immo-Zen`)}>PDF</Button></li>
          <li><span>Pouvoir à signer par le ou les gérants</span><Button size="sm" onClick={() => void savePdf(powerOfAttorney(d), `${d.name.trim()} – pouvoir – Immo-Zen`)}>PDF</Button></li>
          {managerPeople(d).map((g) => <li key={g.name}><span>Déclaration de non-condamnation de {g.name}</span><Button size="sm" onClick={() => void savePdf(nonConvictionDeclaration(d, g.name), `${d.name.trim()} – déclaration du gérant`)}>PDF</Button></li>)}
        </ul>
        <h3>Pièces déposées</h3>
        {Object.keys(d.pieceDocs ?? {}).length ? (
          <ul className="sci-docs">
            {requiredPieces(d).filter((x) => d.pieceDocs?.[x.key]).map((x) => <li key={x.key}><span>{x.label}</span><Button size="sm" variant="ghost" onClick={() => openPiece(d.pieceDocs![x.key]!)}>Ouvrir</Button></li>)}
          </ul>
        ) : <p className="muted small">Aucune pièce déposée : elles se déposent au fil des étapes.</p>}
        {row?.pieces.kbis && <ul className="sci-docs"><li><span>Extrait Kbis de la SCI</span><Button size="sm" variant="ghost" onClick={() => openPiece(row.pieces.kbis!)}>Ouvrir</Button></li></ul>}
        <h3>Reçus d’Immo-Zen</h3>
        {(() => {
          const name = d.name.trim().toLowerCase();
          const used = new Set([...Object.values(d.pieceDocs ?? {}).map((x) => x.doc), row?.pieces.kbis?.doc]);
          const docs = name ? (data.documents ?? []).filter((x) => !used.has(x.id) && x.title.toLowerCase().includes(name)) : [];
          return docs.length ? <ul className="sci-docs">{docs.map((x) => <li key={x.id}><span>{x.title}</span><Button size="sm" variant="ghost" onClick={() => void openDocument(repo, x).catch((e) => notify(describeError(e), 'error'))}>Ouvrir</Button></li>)}</ul>
            : <p className="muted small">L’attestation de parution de l’annonce légale et le Kbis apparaîtront ici.</p>;
        })()}
      </Modal>
      <div className="sci-wizard">
        <Timeline d={d} current={cur.key} errors={errors} onGo={go} />
        <section className="section sci-step" aria-labelledby="sci-step-title">
          <p className="muted small">{cur.phase === 'saisie' ? 'Saisie' : 'Formalités'} · étape {idx + 1} sur {steps.length}
            {d.savedAt ? <span className="sci-autosave" role="status"> · {savedTo === 'compte' || repo.mode === 'demo' ? 'Enregistré automatiquement' : 'Enregistré sur cet appareil'} à {new Date(d.savedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span> : null}</p>
          <h2 id="sci-step-title">{cur.label}</h2>
          {cur.key !== 'statuts' && cur.phase === 'saisie' && <Errors list={errors[cur.key]} />}
          {refusedKeys.length > 0 && cur.key !== 'envoi' && <div className="note note-warn" role="alert"><p>Immo-Zen vous demande de remplacer {refusedKeys.length > 1 ? `${refusedKeys.length} pièces` : 'une pièce'} du dossier.</p><Button size="sm" variant="primary" onClick={() => go('envoi')}>Voir et remplacer</Button></div>}
          {sentBack && cur.key === 'envoi' && <p className="note" role="status">Paiement transmis : le dossier part chez Immo-Zen dès que Stripe confirme le paiement (quelques secondes par carte). Vous recevrez un e-mail à chaque étape.</p>}
          {sent && cur.phase === 'saisie' && <p className="note">Dossier envoyé à Immo-Zen : pour corriger une information, écrivez à contact@immo-zen.fr.</p>}
          {body}
          {(cur.key === 'siege' || cur.key === 'associes' || cur.key === 'gerance' || cur.key === 'apports') && !sent && (
            <>{piecesBlock((x) => x.step === cur.key)}<p className="small muted">Pièces obligatoires : les statuts ne peuvent être générés qu’une fois toutes déposées. Le pouvoir et la déclaration du gérant se signent dès maintenant, avant les statuts.</p></>
          )}
          <input ref={pieceRef} type="file" accept="application/pdf,image/jpeg,image/png,image/heic,image/webp" hidden aria-label="Pièce à déposer" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadPiece(f); }} />
          {nav}
          {cur.key === 'depart' && (
            <p className="small"><Button size="sm" variant="ghost" onClick={() => { localStorage.removeItem(KEY); const x = { ...fresh(), savedAt: Date.now() }; setD(x); sync(x); }}>Recommencer un nouveau dossier</Button></p>
          )}
        </section>
      </div>
    </KeepIdentity.Provider>
  );
}
