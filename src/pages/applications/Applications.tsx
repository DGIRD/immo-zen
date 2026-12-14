import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePlan, useStore } from '../../data/store.tsx';
import { describeError } from '../../data/repo.ts';
import type { ApplicationView, FileRow, LinkInput, LinkRow, PersonRow } from '../../data/candidatures.ts';
import type { LeaseContract, Tenant } from '../../data/types.ts';
import {
  APPLICATION_STATUS_LABELS, FILE_CATEGORIES, RETENTION_MONTHS, SITUATION_LABELS, applyUrl, monthlyIncome,
} from '../../../supabase/functions/_shared/candidature.ts';
import { effortRate, leaseFromApplication } from '../../domain/applicationLease.ts';
import { maxDeposit } from '../../domain/leaseContract.ts';
import { todayParis } from '../../domain/format.ts';
import { Button, EmptyState, Modal, NumberInput, PageHeader, Pill, Section, Select, Tabs, TextArea, TextInput, useConfirm } from '../../ui/components.tsx';
import { href, navigate } from '../../ui/router.ts';
import { openFile } from '../esign/SignRequests.tsx';

const eur = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €`;
const frDate = (iso: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);
const name = (p: Pick<PersonRow, 'first_name' | 'last_name'>) => [p.first_name, p.last_name].filter(Boolean).join(' ');
const appUrl = () => `${location.origin}${location.pathname}`;
const tone = (s: ApplicationView['status']) => (s === 'retenue' ? 'ok' : s === 'refusee' ? 'bad' : 'warn') as 'ok' | 'bad' | 'warn';

/** Liens et dossiers du bailleur, rechargés à la demande. */
function useCandidatures() {
  const { repo } = useStore();
  const api = repo.platform.candidatures;
  const [links, setLinks] = useState<LinkRow[] | null>(null);
  const [apps, setApps] = useState<ApplicationView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([api.links(), api.applications()]);
      setLinks(l); setApps(a); setError(null);
    } catch (e) { setError(describeError(e)); setLinks([]); setApps([]); }
  }, [api]);
  useEffect(() => { void reload(); }, [reload]);
  return { links, apps, error, reload };
}

// ---------------------------------------------------------------------- liens

function LinkForm({ link, onClose, onSaved }: { link: LinkRow | 'new'; onClose: () => void; onSaved: () => void }) {
  const { repo, data, notify } = useStore();
  const owned = data.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif');
  const existing = link === 'new' ? null : link;
  const first = owned[0];
  const [d, setD] = useState<LinkInput>(() => existing ? {
    property_id: existing.property_id, title: existing.title, furnished: existing.furnished, rent_hc: Number(existing.rent_hc), charges_amount: Number(existing.charges_amount),
    deposit_amount: Number(existing.deposit_amount), available_from: existing.available_from, max_candidates: existing.max_candidates, landlord_message: existing.landlord_message,
  } : {
    property_id: first?.id ?? '', title: first?.title ?? '', furnished: !!first?.furnished, rent_hc: first?.estimated_rent ?? 0, charges_amount: first?.charges_provision ?? 0,
    deposit_amount: first?.furnished ? (first?.estimated_rent ?? 0) * 2 : first?.estimated_rent ?? 0, available_from: null, max_candidates: 1, landlord_message: null,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof LinkInput>(k: K, v: LinkInput[K]) => setD((x) => ({ ...x, [k]: v }));
  function pickProperty(id: string | null) {
    const p = owned.find((x) => x.id === id);
    if (!p) return;
    setD((x) => ({ ...x, property_id: p.id, title: p.title, furnished: !!p.furnished, rent_hc: p.estimated_rent ?? x.rent_hc, charges_amount: p.charges_provision ?? x.charges_amount,
      deposit_amount: (p.estimated_rent ?? x.rent_hc) * (p.furnished ? 2 : 1) }));
  }
  async function save() {
    const e: Record<string, string> = {};
    if (!d.property_id) e.property_id = 'Choisissez le bien.';
    if (!d.title.trim()) e.title = 'Titre requis.';
    for (const k of ['rent_hc', 'charges_amount', 'deposit_amount'] as const) if (!(Number.isFinite(d[k]) && d[k] >= 0)) e[k] = 'Montant positif attendu.';
    const max = maxDeposit({ kind: d.furnished ? 'meuble' : 'vide' } as LeaseContract, d.rent_hc);
    if (!e.deposit_amount && max != null && d.deposit_amount > max) e.deposit_amount = `${eur(max)} au plus (${d.furnished ? 'deux mois' : 'un mois'} de loyer hors charges).`;
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const payload = { ...d, title: d.title.trim(), landlord_message: d.landlord_message?.trim() || null };
      if (existing) await repo.platform.candidatures.updateLink(existing.id, payload);
      else await repo.platform.candidatures.createLink(payload);
      notify(existing ? 'Lien de candidature enregistré.' : 'Lien de candidature créé : copiez-le pour le diffuser.');
      onSaved(); onClose();
    } catch (err) { notify(describeError(err), 'error'); } finally { setBusy(false); }
  }
  return (
    <Modal open title={existing ? 'Modifier le lien de candidature' : 'Nouveau lien de candidature'} onClose={onClose}
      footer={<><Button onClick={onClose}>Annuler</Button><Button variant="primary" onClick={() => void save()} disabled={busy}>{existing ? 'Enregistrer' : 'Créer le lien'}</Button></>}>
      {!owned.length ? <p>Ajoutez d’abord le logement dans <a href={href('/biens')}>Mes biens</a>.</p> : (
        <div className="grid">
          <Select label="Bien" value={d.property_id} onChange={pickProperty} options={owned.map((p) => [p.id, p.title] as const)} error={errors.property_id} />
          <TextInput label="Titre affiché aux candidats" required value={d.title} onChange={(v) => set('title', v)} error={errors.title} maxLength={200} wide />
          <Select label="Location" value={d.furnished ? 'meuble' : 'vide'} onChange={(v) => set('furnished', v === 'meuble')} options={[['vide', 'Vide'], ['meuble', 'Meublée']] as const} />
          <NumberInput label="Loyer hors charges" value={d.rent_hc} onChange={(v) => set('rent_hc', v ?? Number.NaN)} suffix="€" error={errors.rent_hc} />
          <NumberInput label="Provision sur charges" value={d.charges_amount} onChange={(v) => set('charges_amount', v ?? 0)} suffix="€" error={errors.charges_amount} />
          <NumberInput label="Dépôt de garantie" value={d.deposit_amount} onChange={(v) => set('deposit_amount', v ?? 0)} suffix="€" error={errors.deposit_amount} />
          <TextInput label="Disponible à partir du" type="date" value={d.available_from} onChange={(v) => set('available_from', v || null)} />
          <Select label="Locataires" value={String(d.max_candidates) as '1'} onChange={(v) => set('max_candidates', Number(v ?? 1))}
            options={[['1', 'Un locataire (ou un couple)'], ['2', 'Colocation : 2 au plus'], ['3', 'Colocation : 3 au plus'], ['4', 'Colocation : 4 au plus'], ['5', 'Colocation : 5 au plus'], ['6', 'Colocation : 6 au plus']] as const} />
          <TextArea label="Message aux candidats (facultatif)" value={d.landlord_message} onChange={(v) => set('landlord_message', v.slice(0, 1500))} rows={3}
            hint="Par exemple les dates de visite. Ne demandez pas de pièce hors de la liste officielle." />
        </div>
      )}
    </Modal>
  );
}

function LinksSection({ links, apps, reload }: { links: LinkRow[]; apps: ApplicationView[]; reload: () => void }) {
  const { repo, data, notify } = useStore();
  const api = repo.platform.candidatures;
  const [edit, setEdit] = useState<LinkRow | 'new' | null>(null);
  const { ask, dialog } = useConfirm();
  const copy = async (l: LinkRow) => {
    const url = applyUrl(appUrl(), l.token);
    try { await navigator.clipboard.writeText(url); notify('Lien copié : collez-le dans votre annonce ou votre message.'); } catch { window.prompt('Lien de candidature', url); }
  };
  const run = async (fn: () => Promise<void>) => { try { await fn(); } catch (e) { notify(describeError(e), 'error'); } finally { reload(); } };
  return (
    <Section title="Liens de candidature" actions={<Button size="sm" variant="primary" onClick={() => setEdit('new')}>Créer un lien</Button>}
      info="Un lien par logement à louer : collez-le dans votre annonce. Les candidats remplissent le formulaire et déposent leurs justificatifs sans créer de compte.">
      {!links.length ? <p className="muted small">Aucun lien. Créez-en un pour recevoir les dossiers des candidats en ligne.</p> : (
        <ul className="apply-links">
          {links.map((l) => {
            const p = data.properties.find((x) => x.id === l.property_id);
            const n = apps.filter((a) => a.link_id === l.id).length;
            return (
              <li key={l.id}>
                <div>
                  <strong>{l.title}</strong> {l.active ? <Pill tone="ok">Ouvert</Pill> : <Pill>Fermé</Pill>}
                  <div className="muted small">{p?.title ?? 'Bien supprimé'} · {eur(Number(l.rent_hc))} + {eur(Number(l.charges_amount))} de charges · {l.max_candidates > 1 ? `colocation (${l.max_candidates})` : 'un locataire'}
                    {l.available_from ? ` · dès le ${frDate(l.available_from)}` : ''} · {n} dossier{n > 1 ? 's' : ''}</div>
                </div>
                <div className="row">
                  <Button size="sm" onClick={() => void copy(l)} disabled={!l.active}>Copier le lien</Button>
                  <Button size="sm" variant="ghost" onClick={() => window.open(applyUrl(appUrl(), l.token), '_blank')}>Aperçu</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEdit(l)}>Modifier</Button>
                  <Button size="sm" variant="ghost" onClick={() => void run(() => api.updateLink(l.id, { active: !l.active }))}>{l.active ? 'Fermer' : 'Rouvrir'}</Button>
                  <Button size="sm" variant="ghost" onClick={async () => {
                    if (await ask('Supprimer ce lien ?', <p>Le lien ne fonctionnera plus. Les dossiers déjà reçus sont conservés.</p>, 'Supprimer le lien')) void run(() => api.deleteLink(l.id));
                  }}>Supprimer</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {edit && <LinkForm link={edit} onClose={() => setEdit(null)} onSaved={reload} />}
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------------- dossiers

function PersonBlock({ p, files, onOpen, onDelete, guarantor }: { p: PersonRow; files: FileRow[]; onOpen: (f: FileRow) => void; onDelete: (f: FileRow) => void; guarantor?: boolean }) {
  const income = monthlyIncome(p);
  return (
    <div className={`apply-person-view${guarantor ? ' apply-guarantor' : ''}`}>
      <p><strong>{guarantor ? (p.guarantor_kind === 'visale' ? 'Garantie Visale' : `Garant : ${name(p)}`) : name(p)}</strong></p>
      {p.guarantor_kind === 'visale' ? <p className="small">Visa n° {p.visale_number}</p> : (
        <ul className="small plain">
          <li>{p.email ?? '—'} · {p.phone ?? '—'}</li>
          {p.address && <li>{p.address}</li>}
          <li>{p.situation ? SITUATION_LABELS[p.situation] : 'Situation non précisée'}{p.employer ? ` · ${p.employer}` : ''}</li>
          <li>Revenus déclarés : {income != null ? `${eur(income)} par mois` : '—'}{p.income_period === 'annuel' && p.income_amount != null ? ` (${eur(p.income_amount)} par an)` : ''}</li>
        </ul>
      )}
      {files.length ? (
        <ul className="apply-file-list">
          {files.map((f) => (
            <li key={f.id}>
              <span><strong>{FILE_CATEGORIES[f.category].label}</strong> · {f.file_name} <span className="muted small">({size(f.size_bytes)})</span></span>
              <span className="row">
                <button type="button" className="link" onClick={() => onOpen(f)}>Ouvrir</button>
                <button type="button" className="link" onClick={() => onDelete(f)}>Supprimer</button>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="muted small">Aucun justificatif.</p>}
    </div>
  );
}

function ApplicationCard({ a, link, reload }: { a: ApplicationView; link: LinkRow | null; reload: () => void }) {
  const store = useStore();
  const { repo, data, notify } = store;
  const api = repo.platform.candidatures;
  const auto = usePlan().features.automations;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { ask, dialog } = useConfirm();
  const candidates = a.people.filter((p) => p.role === 'candidat');
  const property = data.properties.find((p) => p.id === a.property_id);
  const rentCc = link ? Number(link.rent_hc) + Number(link.charges_amount) : null;
  const effort = rentCc != null ? effortRate(a.people, rentCc) : null;
  const totalIncome = candidates.reduce((s, p) => s + (monthlyIncome(p) ?? 0), 0);
  const lease = a.lease_id ? data.leases.find((l) => l.id === a.lease_id) : undefined;
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(false); reload(); } };
  const openF = async (f: FileRow) => { try { await openFile(await api.fileUrl(f.storage_path)); } catch (e) { notify(describeError(e), 'error'); } };
  const delF = async (f: FileRow) => {
    if (await ask('Supprimer ce justificatif ?', <p>« {f.file_name} » sera supprimé définitivement (pièce superflue ou demande du candidat).</p>, 'Supprimer')) void run(() => api.deleteFile(f));
  };
  const sameTenant = (email: string | null | undefined): Tenant | undefined => email ? data.tenants.find((t) => !t.archived_at && t.email?.trim().toLowerCase() === email.toLowerCase()) : undefined;

  /** Un clic : locataires, bail, garants, puis ouverture du contrat de bail à relire et signer. */
  async function generateLease() {
    const rs = data.settings?.rental_settings ?? {};
    const draft = leaseFromApplication(a, link, { today: todayParis(), landlordName: rs.landlord_name ?? null, landlordAddress: rs.landlord_address ?? null, automations: auto });
    const known = draft.tenants.map((t) => sameTenant(t.email));
    const ok = await ask('Générer le bail ?', <>
      <p>Immo-Zen crée le bail du logement <strong>{property?.title ?? link?.title}</strong> à partir de la candidature, puis ouvre le contrat à relire et à signer :</p>
      <ul>
        <li>{draft.tenants.length > 1 ? 'Colocataires' : 'Locataire'} : {draft.tenants.map((t) => [t.first_name, t.last_name].filter(Boolean).join(' ')).join(', ')}</li>
        <li>Loyer {eur(draft.lease.rent_hc ?? 0)} hors charges + {eur(draft.lease.charges_amount ?? 0)} de charges, dépôt de garantie {eur(draft.lease.deposit_amount ?? 0)}</li>
        <li>Début du bail le {frDate(draft.lease.start_date ?? null)} ({draft.lease.furnished ? 'meublé' : 'vide'})</li>
        {draft.lease.contract?.guarantor && <li>Garant : {draft.lease.contract.guarantor}</li>}
      </ul>
      {known.some(Boolean) && <p className="small">Fiche locataire existante réutilisée (même adresse e-mail) : {known.filter(Boolean).map((t) => [t!.first_name, t!.last_name].filter(Boolean).join(' ')).join(', ')}.</p>}
      {!link && <p className="small form-error">Le lien de candidature a été supprimé : loyer, charges et dépôt sont à saisir dans le bail.</p>}
      <p className="muted small">Le dossier passe à « Retenue » : il est conservé avec le bail. Vous pourrez ajuster le bail et le contrat avant de les envoyer.</p>
    </>, 'Générer le bail');
    if (!ok) return;
    setBusy(true);
    try {
      const ids: string[] = [];
      for (const [i, t] of draft.tenants.entries()) {
        const k = known[i];
        if (k) { ids.push(k.id); continue; }
        const row = await store.create('tenants', t);
        if (!row) return;
        ids.push(row.id);
      }
      const created = await store.create('leases', draft.lease);
      if (!created) return;
      await store.createMany('lease_tenants', ids.map((tenant_id) => ({ lease_id: created.id, tenant_id })));
      await store.call((r) => r.generateCharges(created.id));
      await api.setLease(a.id, created.id);
      notify('Bail créé à partir de la candidature : relisez le contrat puis envoyez-le en signature.');
      navigate(`/baux/${created.id}/contrat`);
    } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(false); reload(); }
  }

  return (
    <div className="sign-request apply-card">
      <div className="sign-request-head">
        <div>
          <strong>{candidates.map(name).join(', ') || 'Candidature'}</strong> <Pill tone={tone(a.status)}>{APPLICATION_STATUS_LABELS[a.status]}</Pill>
          <div className="muted small">
            {link?.title ?? property?.title ?? 'Logement'} · reçue le {frDate(a.submitted_at ?? a.created_at)} · revenus des candidats {eur(totalIncome)} par mois
            {effort != null ? ` · taux d’effort ${Math.round(effort * 100)} %` : ''}
            {a.people.some((p) => p.role === 'garant') ? ` · ${a.people.filter((p) => p.role === 'garant').length} garant(s)` : ' · sans garant'}
            {' · '}{a.files.length} justificatif{a.files.length > 1 ? 's' : ''}
            {a.move_in_date ? ` · entrée souhaitée le ${frDate(a.move_in_date)}` : ''}
          </div>
          {a.purge_after && <div className="muted small">Suppression automatique le {frDate(a.purge_after)} si le dossier n’est pas retenu.</div>}
        </div>
        <div className="row">
          {lease ? <Button size="sm" variant="primary" onClick={() => navigate(`/baux/${lease.id}/contrat`)}>Ouvrir le bail</Button>
            : <Button size="sm" variant="primary" disabled={busy || a.status === 'refusee'} onClick={() => void generateLease()}>Générer le bail</Button>}
          <Button size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Masquer le dossier' : 'Voir le dossier'}</Button>
        </div>
      </div>
      {open && (
        <div className="apply-detail">
          {a.message && <p className="note small"><strong>Message du candidat :</strong> {a.message}</p>}
          {candidates.map((c) => (
            <div key={c.id}>
              <PersonBlock p={c} files={a.files.filter((f) => f.person_id === c.id)} onOpen={(f) => void openF(f)} onDelete={(f) => void delF(f)} />
              {a.people.filter((g) => g.candidate_id === c.id).map((g) => (
                <PersonBlock key={g.id} p={g} guarantor files={a.files.filter((f) => f.person_id === g.id)} onOpen={(f) => void openF(f)} onDelete={(f) => void delF(f)} />
              ))}
            </div>
          ))}
          <div className="row">
            {a.status !== 'retenue' && <Button size="sm" disabled={busy} onClick={() => void run(() => api.setStatus(a.id, 'retenue'))}>Retenir</Button>}
            {a.status !== 'refusee' && !a.lease_id && <Button size="sm" disabled={busy} onClick={() => void run(() => api.setStatus(a.id, 'refusee'))}>Refuser</Button>}
            {a.status !== 'recue' && !a.lease_id && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => api.setStatus(a.id, 'recue'))}>Remettre à l’étude</Button>}
            <Button size="sm" variant="danger" disabled={busy} onClick={async () => {
              if (await ask('Supprimer ce dossier ?', <p>Le dossier et tous ses justificatifs seront supprimés définitivement (par exemple à la demande du candidat).</p>, 'Supprimer le dossier')) void run(() => api.deleteApplication(a.id));
            }}>Supprimer le dossier</Button>
          </div>
          <p className="muted small">Consentement du candidat : « {a.consent_text} »</p>
        </div>
      )}
      {dialog}
    </div>
  );
}

/** Page « Candidatures » : liens diffusés et dossiers reçus. */
export function CandidaturesPage() {
  const { links, apps, error, reload } = useCandidatures();
  const [tab, setTab] = useState<'recue' | 'retenue' | 'refusee'>('recue');
  const shown = useMemo(() => (apps ?? []).filter((a) => a.status === tab), [apps, tab]);
  const count = (s: ApplicationView['status']) => (apps ?? []).filter((a) => a.status === s).length;
  const linkById = new Map((links ?? []).map((l) => [l.id, l]));
  return (
    <>
      <PageHeader title="Candidatures" subtitle="Recevez les dossiers des candidats par un lien, comparez-les et générez le bail en un clic."
        actions={<Button onClick={() => void reload()}>Actualiser</Button>} />
      {error && <p className="form-error" role="alert">{error}</p>}
      {links === null || apps === null ? <p className="muted">Chargement…</p> : (
        <>
          <LinksSection links={links} apps={apps} reload={() => void reload()} />
          <Section title="Dossiers reçus" info={`Seules les pièces du décret n° 2015-1437 sont demandées aux candidats. Un dossier non retenu est supprimé automatiquement ${RETENTION_MONTHS} mois après son dépôt ; un dossier retenu est conservé avec le bail.`}>
            <Tabs tabs={[['recue', `À étudier (${count('recue')})`], ['retenue', `Retenues (${count('retenue')})`], ['refusee', `Refusées (${count('refusee')})`]]} value={tab} onChange={setTab} />
            {!apps.length ? (
              <EmptyState title="Aucune candidature reçue">Créez un lien de candidature et collez-le dans votre annonce : les dossiers complets arriveront ici, avec les justificatifs.</EmptyState>
            ) : shown.length ? shown.map((a) => <ApplicationCard key={a.id} a={a} link={a.link_id ? linkById.get(a.link_id) ?? null : null} reload={() => void reload()} />)
              : <p className="muted small">Aucun dossier dans cette catégorie.</p>}
          </Section>
        </>
      )}
    </>
  );
}
