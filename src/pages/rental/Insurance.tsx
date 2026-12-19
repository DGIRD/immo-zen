/**
 * Attestation d'assurance habitation : demande au locataire (e-mail avec un lien de dépôt sans compte, rappels
 * automatiques), état par locataire. Partagé par la fiche du bail et la liste des locataires.
 */
import { useCallback, useEffect, useState } from 'react';
import { useStore } from '../../data/store.tsx';
import type { RequestResult } from '../../data/assurance.ts';
import type { Lease, Tenant } from '../../data/types.ts';
import { date, todayParis } from '../../domain/format.ts';
import { INSURANCE_STATE_LABELS, INSURANCE_TONE, insuranceView, needsRequest, type InsuranceRequest, type InsuranceView } from '../../domain/insurance.ts';
import { leaseState, tenantName } from '../../domain/rental.ts';
import { AUTO_REMINDERS, REMINDER_DAYS, insuranceUrl } from '../../../supabase/functions/_shared/assurance.ts';
import { Button, Checkbox, Modal, Pill, useConfirm } from '../../ui/components.tsx';

const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;

export function useInsurance() {
  const store = useStore();
  const { data, repo } = store;
  const { ask, dialog } = useConfirm();
  const [requests, setRequests] = useState<InsuranceRequest[]>([]);
  const [sent, setSent] = useState<{ tenant: Tenant; result: RequestResult } | null>(null);
  const today = todayParis();

  const reload = useCallback(async () => {
    try { setRequests(await repo.platform.assurance.requests()); } catch { setRequests([]); /* migration non exécutée : aucun état affiché */ }
  }, [repo]);
  // les documents changent (attestation ajoutée à la main) : l'état des demandes aussi
  useEffect(() => { void reload(); }, [reload, data.documents.length]);

  const view = (tenantId: string, leaseId: string | null): InsuranceView => insuranceView(tenantId, leaseId, requests, data.documents, today);
  /** Bail en cours (ou à venir) du locataire, sur lequel porte la demande. */
  const currentLease = (t: Tenant): Lease | undefined => data.leaseTenants
    .filter((x) => x.tenant_id === t.id && !x.left_on)
    .map((x) => data.leases.find((l) => l.id === x.lease_id))
    .filter((l): l is Lease => !!l && leaseState(l, today) !== 'termine')
    .sort((a, b) => b.start_date.localeCompare(a.start_date))[0];

  async function requestOne(leaseId: string, t: Tenant) {
    const v = view(t.id, leaseId);
    const again = !!v.pending;
    if (!(await ask(again ? 'Renvoyer la demande d’attestation' : 'Demander l’attestation d’assurance',
      <>
        {t.email
          ? <>{tenantName(t)} recevra à <strong>{t.email}</strong> un lien personnel pour déposer son attestation d’assurance habitation, sans créer de compte.</>
          : <>{tenantName(t)} n’a pas d’adresse e-mail : vous obtiendrez un lien personnel à lui transmettre vous-même (SMS, messagerie).</>}
        {' '}L’attestation déposée est rangée dans vos documents avec le bien, le bail et le locataire.
        {t.email && !again && <> Sans dépôt, {AUTO_REMINDERS} rappels partent automatiquement, à {REMINDER_DAYS} jours d’intervalle.</>}
        {again && <> Le lien déjà envoyé reste valable.</>}
      </>,
      again ? 'Renvoyer' : 'Envoyer la demande', false))) return;
    const r = await store.call((x) => x.platform.assurance.request(leaseId, t.id));
    if (r) { setSent({ tenant: t, result: r }); await reload(); }
  }
  async function request(t: Tenant, leaseId?: string) {
    const l = leaseId ?? currentLease(t)?.id;
    if (!l) { store.notify('Ce locataire n’a pas de bail en cours.', 'error'); return; }
    await requestOne(l, t);
  }
  /** Demande groupée : titulaires des baux en cours sans attestation à jour ni demande en attente. */
  const missing = () => data.leases.filter((l) => leaseState(l, today) !== 'termine').flatMap((l) => data.leaseTenants
    .filter((x) => x.lease_id === l.id && !x.left_on)
    .map((x) => data.tenants.find((t) => t.id === x.tenant_id))
    .filter((t): t is Tenant => !!t && !t.archived_at && !!t.email && needsRequest(view(t.id, l.id)))
    .map((t) => ({ lease: l, tenant: t })));
  async function requestMissing() {
    const list = missing();
    if (!list.length) { store.notify('Tous vos locataires avec une adresse e-mail ont une attestation à jour ou une demande en cours.'); return; }
    if (!(await ask('Demander les attestations manquantes',
      <>{plural(list.length, 'locataire')} sans attestation à jour recevr{list.length > 1 ? 'ont' : 'a'} un e-mail avec un lien personnel de dépôt, sans compte : {list.map((x) => tenantName(x.tenant)).join(', ')}.
        {' '}Sans dépôt, {AUTO_REMINDERS} rappels partent automatiquement.</>, 'Envoyer les demandes', false))) return;
    let ok = 0;
    for (const x of list) if (await store.call((r) => r.platform.assurance.request(x.lease.id, x.tenant.id))) ok++;
    await reload();
    if (ok) store.notify(repo.mode === 'demo' ? `${plural(ok, 'demande')} préparée${ok > 1 ? 's' : ''} (mode démonstration : aucun e-mail n’est envoyé).` : `${plural(ok, 'demande')} envoyée${ok > 1 ? 's' : ''}.`);
  }
  async function cancel(r: InsuranceRequest) {
    if (!(await ask('Annuler la demande', 'Le lien envoyé au locataire ne fonctionnera plus et aucun rappel ne partira.', 'Annuler la demande'))) return;
    if ((await store.call((x) => x.platform.assurance.cancel(r.id))) !== null) { store.notify('Demande annulée.'); await reload(); }
  }
  async function setAuto(r: InsuranceRequest, on: boolean) {
    if ((await store.call((x) => x.platform.assurance.setAutoReminders(r.id, on))) !== null) await reload();
  }

  const link = sent ? insuranceUrl(`${location.origin}${location.pathname}`, sent.result.token) : '';
  const ui = (
    <>
      {dialog}
      <Modal open={!!sent} title="Demande d’attestation envoyée" onClose={() => setSent(null)} footer={<Button variant="primary" onClick={() => setSent(null)}>Fermer</Button>}>
        {sent && <>
          <p>{repo.mode === 'demo'
            ? 'Mode démonstration : aucun e-mail n’est envoyé. En ligne, la demande part automatiquement par e-mail.'
            : sent.result.queued
              ? <>La demande part par e-mail à <strong>{sent.result.email}</strong> dans les prochaines minutes.</>
              : <>Aucun e-mail n’est parti (pas d’adresse e-mail) : transmettez ce lien à {tenantName(sent.tenant)}.</>}</p>
          <p>Lien personnel de dépôt, valable jusqu’au {date(sent.result.expires_at.slice(0, 10))} :</p>
          <p className="code-line"><code>{link}</code> <Button size="sm" onClick={() => void navigator.clipboard?.writeText(link).then(() => store.notify('Lien copié.'))}>Copier</Button></p>
        </>}
      </Modal>
    </>
  );
  return { requests, reload, view, currentLease, request, requestMissing, missing, cancel, setAuto, ui };
}

export function InsurancePill({ v }: { v: InsuranceView }) {
  const title = v.pending
    ? `Demandée le ${date(v.pending.created_at.slice(0, 10))}${v.pending.reminders_sent ? `, ${plural(v.pending.reminders_sent, 'rappel')}` : ''}`
    : v.validUntil ? `${v.estimated ? 'Valable (estimé, un an après l’ajout)' : 'Valable'} jusqu’au ${date(v.validUntil)}` : undefined;
  return <span title={title}><Pill tone={INSURANCE_TONE[v.state]}>{INSURANCE_STATE_LABELS[v.state]}</Pill></span>;
}

/** Ligne de détail sous un titulaire du bail : état, document, actions. */
export function InsuranceLine({ ins, leaseId, tenant }: { ins: ReturnType<typeof useInsurance>; leaseId: string; tenant: Tenant }) {
  const v = ins.view(tenant.id, leaseId);
  const p = v.pending;
  return (
    <span className="row insurance-line">
      <InsurancePill v={v} />
      <span className="muted small">
        {p ? <>demandée le {date(p.created_at.slice(0, 10))}{p.reminders_sent ? `, ${plural(p.reminders_sent, 'rappel')} envoyé${p.reminders_sent > 1 ? 's' : ''}` : ''}</>
          : v.document ? <><a href="#/documents" title={v.document.title}>Voir l’attestation</a>{v.validUntil ? `, valable jusqu’au ${date(v.validUntil)}${v.estimated ? ' (estimé, un an après l’ajout)' : ''}` : ''}</> : null}
      </span>
      <Button size="sm" variant={needsRequest(v) ? 'primary' : 'secondary'} onClick={() => void ins.request(tenant, leaseId)}>
        {p ? 'Renvoyer la demande' : 'Demander l’attestation d’assurance'}
      </Button>
      {p && <>
        <Checkbox label="Rappels automatiques" checked={p.auto_reminders} onChange={(on) => void ins.setAuto(p, on)} />
        <Button size="sm" variant="ghost" onClick={() => void ins.cancel(p)}>Annuler la demande</Button>
      </>}
    </span>
  );
}
