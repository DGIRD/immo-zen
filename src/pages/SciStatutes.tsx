import { useEffect, useMemo, useState } from 'react';
import { usePlan, useStore } from '../data/store.tsx';
import { describeError } from '../data/repo.ts';
import { isAndroidApp } from '../domain/androidApp.ts';
import { buildDocPdf } from '../domain/docPdf.ts';
import { downloadBlob } from '../domain/exporting.ts';
import { money2 } from '../domain/format.ts';
import {
  buildStatutes, capitalOf, checkStatutes, contribution, emptyPartner, formalitySteps, fullName, MARITAL_LABELS, partsOf, STATUTES_DEFAULTS, STATUTES_MODEL_VERSION,
  type Approval, type Majority, type MaritalStatus, type Partner, type SciStatutesInput,
} from '../domain/sciStatutes.ts';
import { SOCIETY_OFFER } from '../domain/plans.ts';
import { Button, Checkbox, Help, NumberInput, PageHeader, Section, Select, TextInput } from '../ui/components.tsx';
import { href, navigate, useRoute } from '../ui/router.ts';

const KEY = 'immozen:statuts-sci';
const APPROVAL: [Approval, string][] = [
  ['sauf_associes', 'Libres entre associés, agrément pour les tiers'],
  ['sauf_famille', 'Libres entre associés et en famille (conjoint, ascendants, descendants)'],
  ['tous', 'Agrément pour toute cession, même entre associés'],
];
const MAJORITY: [Majority, string][] = [['deux_tiers', 'Deux tiers des parts'], ['trois_quarts', 'Trois quarts des parts'], ['unanimite', 'Unanimité']];

function load(): SciStatutesInput {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...STATUTES_DEFAULTS, ...(JSON.parse(raw) as SciStatutesInput) };
  } catch { /* brouillon illisible */ }
  return { ...STATUTES_DEFAULTS, partners: [emptyPartner(), { ...emptyPartner(), civility: 'Mme' }] };
}

function PartnerFields({ p, k, onChange, onRemove }: { p: Partner; k: number; onChange: (patch: Partial<Partner>) => void; onRemove?: () => void }) {
  return (
    <fieldset className="partner">
      <legend>Associé {k + 1}{onRemove && <Button size="sm" variant="ghost" onClick={onRemove}>Retirer</Button>}</legend>
      <div className="grid">
        <Select label="Civilité" value={p.civility} onChange={(v) => onChange({ civility: v ?? 'M.' })} options={[['M.', 'M.'], ['Mme', 'Mme']]} />
        <TextInput label="Prénom" value={p.firstName} onChange={(v) => onChange({ firstName: v })} maxLength={80} />
        <TextInput label="Nom" value={p.lastName} onChange={(v) => onChange({ lastName: v })} maxLength={80} />
        <TextInput label="Date de naissance" type="date" value={p.birthDate} onChange={(v) => onChange({ birthDate: v })} />
        <TextInput label="Lieu de naissance" value={p.birthPlace} onChange={(v) => onChange({ birthPlace: v })} maxLength={120} />
        <TextInput label="Nationalité" value={p.nationality} onChange={(v) => onChange({ nationality: v })} maxLength={60} />
        <TextInput label="Adresse" wide value={p.address} onChange={(v) => onChange({ address: v })} maxLength={240} />
        <Select label="Situation familiale" value={p.marital} onChange={(v) => onChange({ marital: (v ?? 'celibataire') as MaritalStatus })} options={Object.entries(MARITAL_LABELS) as [MaritalStatus, string][]} />
        {(p.marital === 'marie_communaute' || p.marital === 'marie_separation' || p.marital === 'pacse') && (
          <TextInput label="Nom du conjoint ou partenaire" value={p.spouseName} onChange={(v) => onChange({ spouseName: v })} maxLength={120} />
        )}
        <NumberInput label="Apport en numéraire" suffix="€" value={p.cash} onChange={(v) => onChange({ cash: v ?? 0 })} />
      </div>
      {p.marital === 'marie_communaute' && (
        <Checkbox label="Le conjoint veut être lui-même associé (sinon il y renonce dans les statuts)" checked={!!p.spouseClaims} onChange={(v) => onChange({ spouseClaims: v })} />
      )}
      <Checkbox label="Apport d’un bien immobilier (apport en nature)" checked={!!p.inKind} onChange={(v) => onChange({ inKind: v ? { description: '', value: 0 } : null })} />
      {p.inKind && (
        <div className="grid">
          <TextInput label="Bien apporté" wide value={p.inKind.description} onChange={(v) => onChange({ inKind: { ...p.inKind!, description: v } })} maxLength={400}
            placeholder="Ex. appartement de 45 m² au 2e étage, 3 rue X à Vincennes, lot n° 12" />
          <NumberInput label="Valeur de l’apport" suffix="€" value={p.inKind.value} onChange={(v) => onChange({ inKind: { ...p.inKind!, value: v ?? 0 } })} />
        </div>
      )}
    </fieldset>
  );
}

export function SciStatutesPage() {
  const { create, notify, data, repo } = useStore();
  const plan = usePlan();
  const paidBack = useRoute().query.get('retour') === 'paye';
  const [f, setF] = useState<SciStatutesInput>(load);
  const [busy, setBusy] = useState(false);
  // création de SCI à payer (limites des formules appliquées, aucun crédit pour cette SCI)
  const [toPay, setToPay] = useState(false);
  const proPrice = plan?.tier === 'pro';
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(f)); } catch { /* stockage plein */ } }, [f]);
  const set = <K extends keyof SciStatutesInput>(k: K, v: SciStatutesInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const setPartner = (i: number, patch: Partial<Partner>) => set('partners', f.partners.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const check = useMemo(() => checkStatutes(f), [f]);
  const names = f.partners.filter((p) => p.lastName.trim()).map(fullName);
  const [thirdManager, setThirdManager] = useState(() => f.managers.filter((m) => !names.includes(m)).join(''));
  const capital = capitalOf(f);
  const already = data.entities.some((e) => e.name.trim().toLowerCase() === f.name.trim().toLowerCase());

  async function pay() {
    setBusy(true);
    try { location.assign(await repo.platform.buyAddon('creation_sci')); }
    catch (e) { notify(describeError(e), 'error'); setBusy(false); }
  }

  async function pdf() {
    setBusy(true);
    try {
      const credit = await repo.platform.useSciCredit(f.name).catch((e) => { notify(describeError(e), 'error'); return null; });
      if (!credit) return;
      if (!credit.ok) { setToPay(true); return; }
      setToPay(false);
      const doc = buildStatutes(f);
      const lib = await import('pdf-lib');
      const bytes = await buildDocPdf(lib as never, { title: doc.title, subtitle: doc.subtitle, sections: doc.sections, footer: `${f.name.trim()} – statuts – modèle Immo-Zen ${STATUTES_MODEL_VERSION}` });
      downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), doc.fileName);
    } finally { setBusy(false); }
  }

  async function addEntity() {
    const total = f.partners.reduce((s, p) => s + partsOf(f, p), 0);
    const row = await create('entities', {
      name: f.name.trim(), kind: f.taxRegime === 'is' ? 'sci_is' : 'sci_ir', fiscal_year_end: f.yearEnd, created_on: null,
      members: f.partners.map((p) => ({ name: `${p.firstName.trim()} ${p.lastName.trim()}`, share: Math.round((partsOf(f, p) / total) * 10000) / 100, current_account: null })),
      notes: `Statuts générés le ${new Date().toLocaleDateString('fr-FR')} (capital ${money2(capital)}). SIREN à compléter après immatriculation.`,
    });
    if (row) { notify('SCI ajoutée à vos sociétés : rattachez-y les biens une fois achetés.'); navigate(`/societes/${row.id}`); }
  }

  return (
    <>
      <PageHeader title="Créer une SCI" subtitle="Répondez au questionnaire : Immo-Zen complète des statuts types de SCI et liste les formalités. Vous relisez, signez et déposez le dossier." />
      <div className="note">
        <p>Statuts types de SCI (modèle {STATUTES_MODEL_VERSION}), complétés avec vos réponses. Le texte est le même pour tous : seules les options du questionnaire changent. Immo-Zen ne donne pas de conseil juridique ou fiscal personnalisé : pour une situation particulière (démembrement, clauses sur mesure, apport d’un bien), faites appel à un avocat ou à un notaire.</p>
        <p className="small muted">Tarif : {SOCIETY_OFFER.sciCreationHt} € HT ({SOCIETY_OFFER.sciCreationProHt} € HT avec la formule Pro), hors frais légaux (annonce légale, greffe, bénéficiaires effectifs : environ 310 €). Gratuit pendant la phase de lancement, jusqu’au 28 février 2027.</p>
      </div>

      <Section title="1. La société">
        <div className="grid">
          <TextInput label="Dénomination" required value={f.name} onChange={(v) => set('name', v)} maxLength={120} placeholder="Ex. SCI Les Tilleuls" />
          <TextInput label="Adresse du siège social" wide value={f.seat} onChange={(v) => set('seat', v)} maxLength={240} hint="Souvent le domicile d’un associé (à justifier au dépôt)." />
          <Select label="Régime fiscal" value={f.taxRegime} onChange={(v) => set('taxRegime', v ?? 'ir')}
            options={[['ir', 'Impôt sur le revenu (location nue, revenus fonciers)'], ['is', 'Impôt sur les sociétés (amortissements, meublé possible)']]}
            hint={<a href={href('/structures')}>Comparer avant de choisir</a>} />
          <NumberInput label="Durée" suffix="ans" value={f.duration} onChange={(v) => set('duration', Math.round(v ?? 99))} />
          <TextInput label="Clôture de l’exercice (MM-JJ)" value={f.yearEnd} onChange={(v) => set('yearEnd', v)} maxLength={5} />
          <TextInput label="Fin du premier exercice (facultatif)" type="date" value={f.firstYearEnd ?? ''} onChange={(v) => set('firstYearEnd', v || undefined)} />
        </div>
      </Section>

      <Section title="2. Associés et apports" actions={<Button size="sm" onClick={() => set('partners', [...f.partners, emptyPartner()])}>Ajouter un associé</Button>}>
        {f.partners.map((p, i) => <PartnerFields key={i} p={p} k={i} onChange={(patch) => setPartner(i, patch)} onRemove={f.partners.length > 2 ? () => set('partners', f.partners.filter((_, j) => j !== i)) : undefined} />)}
        <div className="grid">
          <NumberInput label="Valeur d’une part" suffix="€" value={f.nominal} onChange={(v) => set('nominal', v ?? 10)} hint="Chaque apport doit en être un multiple." />
        </div>
        <p><strong>Capital : {money2(capital)}</strong>{f.nominal > 0 && capital > 0 && <> · {f.partners.map((p) => `${p.firstName || '?'} ${Math.round(partsOf(f, p) * 100) / 100} parts (${capital ? Math.round((contribution(p) / capital) * 1000) / 10 : 0} %)`).join(' · ')}</>}</p>
        <Help>Le capital peut rester modeste : l’achat est financé par l’emprunt et par les comptes courants d’associés, remboursables sans impôt.</Help>
      </Section>

      <Section title="3. Gérance et règles de fonctionnement">
        <p className="small">Gérant(s) :</p>
        <div className="stack">
          {names.map((n) => <Checkbox key={n} label={n} checked={f.managers.includes(n)} onChange={(v) => set('managers', v ? [...f.managers, n] : f.managers.filter((m) => m !== n))} />)}
        </div>
        <div className="grid">
          <TextInput label="Gérant non associé (facultatif)" value={thirdManager} maxLength={120}
            onChange={(v) => { setThirdManager(v); set('managers', [...f.managers.filter((m) => names.includes(m)), ...(v.trim() ? [v.trim()] : [])]); }} />
          <NumberInput label="Emprunts sans accord des associés jusqu’à" suffix="€" value={f.borrowLimit} onChange={(v) => set('borrowLimit', v ?? 0)} hint="0 : tout emprunt nécessite l’accord des associés." />
          <Select label="Cession des parts" value={f.approval} onChange={(v) => set('approval', v ?? 'sauf_associes')} options={APPROVAL} />
          <Select label="Majorité des décisions importantes" value={f.majority} onChange={(v) => set('majority', v ?? 'deux_tiers')} options={MAJORITY} />
          <NumberInput label="Préavis de remboursement des comptes courants" suffix="mois" value={f.currentAccountNotice} onChange={(v) => set('currentAccountNotice', Math.round(v ?? 3))} />
        </div>
        <Checkbox label="Le gérant peut être rémunéré" checked={f.managerPaid} onChange={(v) => set('managerPaid', v)} />
      </Section>

      <Section title="4. Signature et documents">
        <div className="grid">
          <TextInput label="Lieu de signature" value={f.signPlace} onChange={(v) => set('signPlace', v)} maxLength={120} />
          <TextInput label="Date de signature" type="date" value={f.signDate} onChange={(v) => set('signDate', v)} />
        </div>
        {check.errors.length > 0 && <div className="note note-warn"><p><strong>À compléter avant de générer les statuts :</strong></p><ul>{check.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>}
        {check.warnings.length > 0 && <ul className="warnings">{check.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
        {paidBack && <p className="note" role="status">Paiement transmis : les statuts se téléchargent dès que Stripe confirme le paiement (quelques secondes par carte). Cliquez à nouveau sur « Télécharger les statuts ».</p>}
        {toPay && (
          <div className="note note-warn">
            <p><strong>Création de SCI : {proPrice ? SOCIETY_OFFER.sciCreationProHt : SOCIETY_OFFER.sciCreationHt} € HT</strong>{proPrice ? ' (tarif formule Pro)' : ` (${SOCIETY_OFFER.sciCreationProHt} € HT avec la formule Pro)`}, hors frais légaux. Une fois payés, les statuts de cette SCI se téléchargent autant de fois que nécessaire. Un bilan de structuration payé comprend la création de SCI.</p>
            {isAndroidApp() ? <p className="muted small">Le paiement se fait depuis le site immo-zen.fr.</p>
              : <Button variant="primary" disabled={busy || repo.mode === 'demo'} onClick={() => void pay()}>{busy ? 'Redirection…' : 'Payer la création de SCI'}</Button>}
          </div>
        )}
        <div className="actions-row">
          <Button variant="primary" disabled={busy || check.errors.length > 0} onClick={() => void pdf()}>Télécharger les statuts (PDF)</Button>
          <Button disabled={check.errors.length > 0 || already} onClick={() => void addEntity()}>{already ? 'SCI déjà dans vos sociétés' : 'Ajouter la SCI à mes sociétés'}</Button>
          <Button variant="ghost" onClick={() => { localStorage.removeItem(KEY); setF(load()); setThirdManager(''); }}>Recommencer</Button>
        </div>
        <h3>Ensuite</h3>
        <ol>{formalitySteps(f).map((s) => <li key={s.label}><strong>{s.label}</strong> : {s.detail}</li>)}</ol>
        <Help>Statuts types complétés à partir de vos réponses, sans conseil juridique ni fiscal personnalisé. Pour un apport d’immeuble, un démembrement ou une situation familiale particulière, faites relire les statuts par un avocat ou un notaire.</Help>
      </Section>
    </>
  );
}
