import { useMemo, useState } from 'react';
import { AddressInput } from '../ui/AddressInput.tsx';
import { useStore } from '../data/store.tsx';
import { bankDossierDoc, debtRatio, GUARANTEE_LABELS, HCSF_MAX, RENT_MODE_LABELS, RENT_WEIGHT, rentModeOf, rentWeightOf, type Borrower, type CompanyInfo, type DossierProperty, type Guarantee, type RentMode } from '../domain/bankDossier.ts';
import { breakEvenOccupancy, debtServiceCoverage, IS_DEFAULTS, sciIsProjection, type IsOptions } from '../domain/sciIs.ts';
import { buildBankDossierPdf } from '../domain/bankDossierPdf.ts';
import { downloadBlob } from '../domain/exporting.ts';
import { money, pct, todayParis } from '../domain/format.ts';
import { patrimonyLines, patrimonyTotals } from '../domain/patrimony.ts';
import { borrowerFromProfile, companyFromProfile, missingFields } from '../domain/personalInfo.ts';
import { href } from '../ui/router.ts';
import type { SimulationInputs, SimulationResult } from '../domain/simulator.ts';
import { Button, Checkbox, Modal, NumberInput, Select, TextArea, TextInput } from '../ui/components.tsx';

/**
 * Export « Dossier banque » d'une simulation : PDF de présentation du projet à une banque ou à un courtier.
 * La situation de l'emprunteur est pré-remplie depuis Mon compte > Informations personnelles ; les retouches faites ici
 * ne servent qu'au document et ne sont pas enregistrées.
 */
export function BankDossierButton({ property, inputs, result, notify, propertyId, kind }: {
  property: DossierProperty; inputs: SimulationInputs; result: SimulationResult | null; notify: (m: string) => void;
  /** Bien de la simulation, exclu du bilan patrimonial s'il est déjà détenu (pas de double compte). */
  propertyId?: string | null;
  /** Dossier particulier (emprunt en nom propre) ou dossier société à l'IS (la société emprunte, vous êtes caution). */
  kind: 'particulier' | 'societe';
}) {
  const { data } = useStore();
  const lines = useMemo(() => patrimonyLines(data.properties.filter((p) => p.id !== propertyId), todayParis()), [data.properties, propertyId]);
  const totals = patrimonyTotals(lines);
  const [withPatrimony, setWithPatrimony] = useState(true);
  const [open, setOpen] = useState(false);
  const info = data.settings?.personal_info ?? {};
  const fromProfile = () => borrowerFromProfile(info, { patrimony: lines, equity: result?.equity ?? 0, today: todayParis() });
  const [b, setB] = useState<Borrower>({});
  const savedCompany = companyFromProfile(info);
  const pro = kind === 'societe';
  const [co, setCo] = useState<CompanyInfo>(savedCompany ?? { name: '', form: 'SCI' });
  const [isOpts, setIsOpts] = useState<IsOptions>(IS_DEFAULTS);
  const openModal = () => { setB(fromProfile()); setCo(companyFromProfile(info) ?? { name: '', form: 'SCI' }); setOpen(true); };
  const setC = <K extends keyof CompanyInfo>(k: K, v: CompanyInfo[K]) => setCo((x) => ({ ...x, [k]: v }));
  const proj = pro && result ? sciIsProjection(inputs, result, isOpts, Math.min(10, Math.max(1, inputs.loanYears || 10))) : [];
  const dscr = result ? debtServiceCoverage(result) : null;
  const missing = missingFields(info);
  const [schedule, setSchedule] = useState(true);
  const [docs, setDocs] = useState(true);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Borrower>(k: K, v: Borrower[K]) => setB((x) => ({ ...x, [k]: v }));
  const mode = rentModeOf(b);
  const ratio = result ? debtRatio(b, pro ? 0 : result.monthlyPaymentWithInsurance, pro ? 0 : result.monthlyRent) : null;

  async function generate() {
    if (!result) return;
    setBusy(true);
    try {
      const lib = await import('pdf-lib');
      const doc = bankDossierDoc({ property, inputs, result, borrower: b, editedOn: todayParis(), withSchedule: schedule, withDocuments: docs, patrimony: withPatrimony ? lines : undefined,
        company: pro ? co : undefined, isOptions: isOpts });
      const bytes = await buildBankDossierPdf(lib as never, doc);
      const slug = (property.title || 'projet').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
      downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `dossier-${pro ? 'sci' : 'particulier'}-${slug || 'projet'}.pdf`);
      notify('Dossier de financement téléchargé.');
      setOpen(false);
    } catch (e) {
      console.error(e);
      notify('Le PDF n’a pas pu être généré. Réessayez ; si le problème persiste, contactez le support.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button onClick={openModal} disabled={!result}>{pro ? 'Dossier banque SCI à l’IS' : 'Dossier banque particulier'}</Button>
      {open && (
        <Modal open wide title={pro ? 'Dossier de financement · SCI à l’IS' : 'Dossier de financement · particulier'} onClose={() => setOpen(false)}
          footer={<><Button onClick={() => setOpen(false)}>Annuler</Button><Button variant="primary" disabled={busy || !result || (pro && !co.name.trim())} onClick={() => void generate()}>{busy ? 'Préparation…' : 'Télécharger le PDF'}</Button></>}>
          {pro
            ? <p>La société emprunte et vous vous portez caution personnelle et solidaire. Le dossier met en avant le <strong>cash-flow</strong> de la société (avant et après impôt sur les sociétés), le taux de couverture de la dette, les garanties proposées, puis votre situation complète de caution : revenus, crédits, épargne et patrimoine.</p>
            : <p>Dossier d’emprunt en votre nom : points forts, votre situation (revenus, crédits, épargne), bilan patrimonial, le bien, le plan de financement, le prêt demandé, la rentabilité et les pièces à fournir.</p>}
          {pro && (
            <>
              <h3>Société emprunteuse</h3>
              <div className="grid">
                <TextInput label="Forme" value={co.form ?? 'SCI'} onChange={(v) => setC('form', v)} hint="SCI, SARL de famille, SAS…" />
                <TextInput label="Dénomination" value={co.name} onChange={(v) => setC('name', v)} />
                <NumberInput label="Capital social" suffix="€" value={co.capital ?? null} onChange={(v) => setC('capital', v)} />
                <TextInput label="SIREN" value={co.siren ?? ''} onChange={(v) => setC('siren', v)} hint="Vide si en cours de constitution" />
                <AddressInput label="Siège social" wide value={co.address ?? ''} onChange={(v) => setC('address', v)} />
                <TextInput label="Gérance" value={co.manager ?? ''} onChange={(v) => setC('manager', v)} />
                <TextInput label="Associés" wide value={co.partners ?? ''} onChange={(v) => setC('partners', v)} hint="Ex. : Holding 99 %, Alex Exemple 1 %" />
                <TextArea label="Situation des associés personnes morales" value={co.partnersDetail ?? ''} onChange={(v) => setC('partnersDetail', v)} rows={2} hint="Holding : trésorerie, comptes courants, derniers résultats" />
              </div>
              {!savedCompany && <p className="muted small">Enregistrez votre société dans <a href={href('/compte')}>Mon compte › Informations personnelles</a> pour ne plus la ressaisir.</p>}
              <h3>Garanties proposées</h3>
              <p className="muted small">Votre caution personnelle et solidaire figure toujours au dossier.</p>
              <Checkbox label="Apport en compte courant d’associé, bloqué pendant la durée du prêt" checked={!!co.blockedAccount} onChange={(v) => setC('blockedAccount', v)} />
              {(Object.entries(GUARANTEE_LABELS) as [Guarantee, string][]).map(([g, label]) => (
                <Checkbox key={g} label={label} checked={!!co.guarantees?.includes(g)}
                  onChange={(v) => setC('guarantees', v ? [...(co.guarantees ?? []).filter((x) => x !== g), g] : (co.guarantees ?? []).filter((x) => x !== g))} />
              ))}
              <details className="dossier-is">
                <summary>Hypothèses d’impôt sur les sociétés</summary>
                <div className="grid">
                  <NumberInput label="Part du terrain" suffix="%" value={isOpts.landShare} onChange={(v) => setIsOpts((x) => ({ ...x, landShare: v ?? IS_DEFAULTS.landShare }))} hint="Non amortissable" />
                  <NumberInput label="Amortissement du bâti" suffix="ans" value={isOpts.buildingYears} onChange={(v) => setIsOpts((x) => ({ ...x, buildingYears: v ?? IS_DEFAULTS.buildingYears }))} />
                  <NumberInput label="Amortissement des travaux" suffix="ans" value={isOpts.worksYears} onChange={(v) => setIsOpts((x) => ({ ...x, worksYears: v ?? IS_DEFAULTS.worksYears }))} />
                  <NumberInput label="Amortissement du mobilier" suffix="ans" value={isOpts.furnitureYears} onChange={(v) => setIsOpts((x) => ({ ...x, furnitureYears: v ?? IS_DEFAULTS.furnitureYears }))} />
                </div>
              </details>
              {result && proj[0] && (
                <p className="note" role="status">
                  Cash-flow mensuel : <strong>{money(result.cashflowMonthlySteady)}</strong> avant impôt, <strong>{money(proj[0].cashflowAfterTax / 12)}</strong> après IS l’année 1 ;
                  cumul après IS sur {proj.length} ans : <strong>{money(proj.reduce((s2, y) => s2 + y.cashflowAfterTax, 0))}</strong>.
                  {dscr != null && <> Couverture de la dette : <strong>{String(dscr).replace('.', ',')}</strong>{dscr < 1 ? ' (les loyers nets ne couvrent pas l’annuité : la banque demandera un apport ou des garanties)' : dscr < 1.2 ? ' (juste : les banques visent souvent 1,2 ou plus)' : ''}.</>}
                  {breakEvenOccupancy(result) != null && <> Point mort locatif : {pct(breakEvenOccupancy(result)!)} d’occupation.</>}
                </p>
              )}
              <h3>Caution personnelle</h3>
            </>
          )}
          {missing.length === 0
            ? <p className="muted small">Pré-rempli depuis <a href={href('/compte')}>Mon compte › Informations personnelles</a> et « Mes biens ». Vos retouches ici ne servent qu’au document.</p>
            : <p className="note">Pour remplir ce dossier automatiquement, complétez <a href={href('/compte')}>Mon compte › Informations personnelles</a> (à renseigner : {missing.join(', ')}). Vos retouches ici ne servent qu’au document.</p>}
          <div className="grid">
            <TextInput label={pro ? 'Caution(s)' : 'Emprunteur(s)'} wide value={b.names ?? ''} onChange={(v) => set('names', v)} hint="Ex. : David et Marie Dupont" />
            <TextInput label="Situation" wide value={b.situation ?? ''} onChange={(v) => set('situation', v)} hint={b.people?.length ? 'Situation familiale ; profession et contrat de chaque emprunteur sont repris de Mon compte' : 'Ex. : marié, 2 enfants · salarié en CDI depuis 2015'} />
            <NumberInput label="Revenus nets mensuels du foyer" suffix="€" value={b.income ?? null} onChange={(v) => set('income', v)} hint="Avant impôt" />
            <NumberInput label="Crédits en cours" suffix="€ / mois" value={b.currentLoans ?? null} onChange={(v) => set('currentLoans', v)} hint={b.loans?.length ? `Mensualités, assurance comprise : ${b.loans.map((l) => `${l.label.replace(/ \(détail.*\)$/, '')} ${money(l.monthly)}`).join(' ; ')}` : 'Mensualités, assurance comprise'} />
            <NumberInput label="Loyers déjà perçus" suffix="€ / mois" value={b.currentRents ?? null} onChange={(v) => set('currentRents', v)} />
            <Select<RentMode> label={pro ? 'Taux d’endettement de la caution' : 'Taux d’endettement'} wide value={mode} onChange={(v) => set('rentMode', v ?? 'aucun')}
              options={Object.entries(RENT_MODE_LABELS) as [RentMode, string][]} hint="Choix par défaut dans Mon compte › Informations personnelles" />
            {mode === 'ponderation' && <NumberInput label="Part des loyers retenue" suffix="%" value={b.rentWeight ?? null} onChange={(v) => set('rentWeight', v)}
              hint={`Selon la banque ; vide : ${RENT_WEIGHT * 100} %`} />}
            <NumberInput label="Épargne disponible" suffix="€" value={b.savings ?? null}
              onChange={(v) => setB((x) => ({ ...x, savings: v, savingsAfter: v != null && !Number.isNaN(v) ? Math.max(0, Math.round(v - (result?.equity ?? 0))) : x.savingsAfter }))}
              hint={`Avant l’apport du projet (${money(result?.equity ?? 0)})`} />
            <NumberInput label="Épargne restante après l’apport" suffix="€" value={b.savingsAfter ?? null} onChange={(v) => set('savingsAfter', v)} hint="Épargne de précaution" />
            <TextArea label="Présentation du projet (facultatif)" value={b.presentation ?? ''} onChange={(v) => set('presentation', v)} rows={3} />
            <Checkbox label="Joindre le tableau d’amortissement annuel" checked={schedule} onChange={setSchedule} />
            <Checkbox label="Joindre la liste des pièces à fournir" checked={docs} onChange={setDocs} />
            {lines.length > 0 && <Checkbox label="Joindre le bilan patrimonial immobilier" checked={withPatrimony} onChange={setWithPatrimony} />}
          </div>
          {lines.length > 0 ? withPatrimony && (
            <p className="note">
              Bilan patrimonial : {lines.length} bien{lines.length > 1 ? 's' : ''} détenu{lines.length > 1 ? 's' : ''} (résidences comprises), valeur estimée <strong>{money(totals.value)}</strong>,
              capital restant dû <strong>{money(totals.remaining)}</strong>, patrimoine net <strong>{money(totals.net)}</strong>.
              {totals.missingValue ? ` ${totals.missingValue} bien${totals.missingValue > 1 ? 's' : ''} sans estimation : lancez l’estimation depuis sa fiche.` : ''}
            </p>
          ) : (
            <p className="muted small">Ajoutez vos biens détenus et votre résidence principale dans « Mes biens » pour joindre un bilan patrimonial.</p>
          )}
          {ratio && (
            <p className={ratio.after > HCSF_MAX ? 'form-error' : 'note'} role="status">
              {pro ? <>Taux d’endettement de la caution aujourd’hui : <strong>{pct(ratio.after)}</strong></>
                : <>Taux d’endettement après le projet : <strong>{pct(ratio.after)}</strong>{ratio.before != null ? ` (aujourd’hui ${pct(ratio.before)})` : ''}</>}
              {ratio.mode === 'differentiel' ? ', méthode différentielle.' : `, loyers retenus à ${Math.round(rentWeightOf(b) * 100)} %.`}
              {ratio.after > HCSF_MAX ? ` Au-dessus du plafond de ${HCSF_MAX} % recommandé : la banque peut accorder une dérogation, mais il faudra la justifier (épargne, reste à vivre).` : ` Sous le plafond de ${HCSF_MAX} % recommandé.`}
            </p>
          )}
          {mode === 'aucun' && <p className="muted small">Pas de taux d’endettement dans le dossier : revenus, crédits et loyers y figurent bruts, sans pondération.</p>}
        </Modal>
      )}
    </>
  );
}
