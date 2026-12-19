import { useMemo, useState } from 'react';
import { useStore } from '../data/store.tsx';
import type { Entity, EntityKind, EntityMember, Insert, Property } from '../data/types.ts';
import {
  allowedRegimes, currentAccountsTotal, defaultRegime, ENTITY_KIND_HINTS, ENTITY_KIND_LABELS, entityDeclarations, entityOf, householdLmnp, memberIssues,
  ownershipModeFor, propertyEntityIssues,
} from '../domain/entities.ts';
import { money2 } from '../domain/format.ts';
import { TAX_REGIME_LABELS } from '../domain/labels.ts';
import { Button, Checkbox, EmptyState, Help, KeyValue, PageHeader, Section, Select, TextArea, TextInput, useConfirm } from '../ui/components.tsx';
import { href, navigate } from '../ui/router.ts';

const KINDS = (Object.entries(ENTITY_KIND_LABELS) as [EntityKind, string][]).filter(([k]) => k !== 'foyer');
const TELE: Record<'disponible' | 'prevue' | 'hors_edi', string> = {
  disponible: 'télétransmission Immo-Zen', prevue: 'télétransmission en préparation', hors_edi: 'sur impots.gouv',
};
const isRented = (p: Property) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif';

function Declarations({ kind, props }: { kind: EntityKind; props: Property[] }) {
  const list = entityDeclarations(kind, props.map((p) => p.tax_regime).filter((r): r is NonNullable<typeof r> => !!r));
  if (!list.length) return null;
  return (
    <>
      <h3>Déclarations chaque année</h3>
      <ul className="plain">
        {list.map((d) => <li key={d.form}><strong>{d.form}</strong> : {d.label} <span className="muted small">({TELE[d.teletransmission]})</span></li>)}
      </ul>
    </>
  );
}

function PropertyList({ props }: { props: Property[] }) {
  if (!props.length) return <p className="muted">Aucun bien rattaché.</p>;
  return (
    <ul className="plain">
      {props.map((p) => (
        <li key={p.id}><a href={href(`/bien/${p.id}`)}>{p.title}</a> <span className="muted small">{p.tax_regime ? TAX_REGIME_LABELS[p.tax_regime] : 'régime à choisir'}{p.acquisition_cost ? ` · ${money2(p.acquisition_cost)}` : ''}</span></li>
      ))}
    </ul>
  );
}

export function EntitiesPage() {
  const { data } = useStore();
  const owned = data.properties.filter((p) => p.status === 'acquis');
  const active = data.entities.filter((e) => !e.archived_at);
  const household = owned.filter((p) => !entityOf(p, data.entities) && isRented(p));
  const residences = owned.filter((p) => !isRented(p));
  const lmnp = householdLmnp(data.properties, data.entities);
  const issues = owned.flatMap((p) => propertyEntityIssues(p, entityOf(p, data.entities)));

  return (
    <>
      <PageHeader title="Sociétés et indivisions" subtitle="Qui détient vos biens : le foyer, une indivision, une SCI, une SARL de famille ou une holding. Les déclarations et le plafond LMNP en dépendent."
        actions={<>
          <Button onClick={() => navigate('/creer-sci')}>Créer une SCI</Button>
          <Button variant="primary" onClick={() => navigate('/societes/nouvelle')}>Ajouter une structure</Button>
        </>} />
      {lmnp.message && (
        <div className={`note ${lmnp.capBinding ? 'note-warn' : 'note-info'}`}>
          <p>{lmnp.message}</p>
          <p className="small"><a href={href('/structures')}>Comparer LMNP, SCI à l’IS et Jeanbrun →</a> · <a href={href('/structures?onglet=transfert')}>Chiffrer le passage d’un bien en société →</a></p>
          <p className="muted small">Plafond prévu par le budget 2027, sous réserve du texte définitif. Simulations indicatives, sans conseil personnalisé.</p>
        </div>
      )}
      {issues.length > 0 && <ul className="warnings">{issues.map((m) => <li key={m}>{m}</li>)}</ul>}

      <div className="entity-grid">
        <Section title="Le foyer (nom propre)" info={ENTITY_KIND_HINTS.foyer}>
          <PropertyList props={household} />
          {residences.length > 0 && <p className="muted small">Résidences (hors déclarations locatives) : {residences.map((p) => p.title).join(', ')}.</p>}
          <Declarations kind="foyer" props={household} />
        </Section>
        {active.map((e) => {
          const props = owned.filter((p) => p.entity_id === e.id);
          const mi = memberIssues(e.kind, e.members);
          return (
            <Section key={e.id} title={e.name} info={ENTITY_KIND_HINTS[e.kind]}
              actions={<Button size="sm" onClick={() => navigate(`/societes/${e.id}`)}>Modifier</Button>}>
              <KeyValue items={[
                ['Type', ENTITY_KIND_LABELS[e.kind]],
                ['SIREN', e.siren ?? '—'],
                ['Associés', e.members.length ? e.members.map((m) => `${m.name} (${m.share.toLocaleString('fr-FR')} %)`).join(', ') : '—'],
                ...(e.kind !== 'indivision' ? [['Comptes courants', money2(currentAccountsTotal(e.members))] as [string, string]] : []),
              ]} />
              {mi.length > 0 && <ul className="warnings">{mi.map((m) => <li key={m}>{m}</li>)}</ul>}
              <h3>Biens</h3>
              <PropertyList props={props} />
              {(e.kind === 'sci_is' || e.kind === 'holding') && <p className="small"><a href={href('/structures?onglet=sortie')}>Sortir l’argent : compte courant, dividendes ou rémunération →</a></p>}
              <Declarations kind={e.kind} props={props.filter(isRented)} />
            </Section>
          );
        })}
      </div>
      {active.length === 0 && (
        <EmptyState title="Tous vos biens sont au nom du foyer"
          action={<Button onClick={() => navigate('/societes/nouvelle')}>Déclarer une SCI, une indivision ou une holding</Button>}>
          Si un bien appartient à une société ou à plusieurs personnes, déclarez la structure : Immo-Zen vérifie le régime fiscal de chaque bien et liste les déclarations à déposer.
        </EmptyState>
      )}
      <Help>Immo-Zen calcule et vérifie à partir de vos saisies. Le choix d’une structure, la rédaction des statuts et la tenue de la comptabilité d’une société relèvent d’un expert-comptable, d’un avocat ou d’un notaire.</Help>
    </>
  );
}

type Draft = Insert<Entity> & { name: string; kind: EntityKind; members: EntityMember[] };
const SIREN = /^[0-9]{9}$/;
const YEAR_END = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

export function EntityFormPage({ id }: { id?: string }) {
  const { data, create, update, remove, notify } = useStore();
  const { ask, dialog } = useConfirm();
  const existing = id ? data.entities.find((e) => e.id === id) : undefined;
  const [draft, setDraft] = useState<Draft>(() => existing
    ? { ...existing, members: existing.members.map((m) => ({ ...m })) }
    : { name: '', kind: 'sci_is', fiscal_year_end: '12-31', members: [{ name: '', share: 50 }, { name: '', share: 50 }] });
  const owned = useMemo(() => data.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif'), [data.properties]);
  const [attached, setAttached] = useState<Set<string>>(() => new Set(existing ? owned.filter((p) => p.entity_id === existing.id).map((p) => p.id) : []));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const setMember = (i: number, patch: Partial<EntityMember>) => set('members', draft.members.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const mi = memberIssues(draft.kind, draft.members.filter((m) => m.name.trim() || m.share));

  if (id && !existing) return <EmptyState title="Structure introuvable" action={<Button onClick={() => navigate('/societes')}>Retour</Button>} />;

  async function save() {
    const e: Record<string, string> = {};
    if (!draft.name.trim()) e.name = 'Nom obligatoire.';
    if (draft.siren && !SIREN.test(draft.siren.replace(/\s/g, ''))) e.siren = '9 chiffres.';
    if (!YEAR_END.test(draft.fiscal_year_end ?? '12-31')) e.fiscal_year_end = 'Format MM-JJ, par exemple 12-31.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const row = {
        name: draft.name.trim(), kind: draft.kind, siren: draft.siren ? draft.siren.replace(/\s/g, '') : null, fiscal_year_end: draft.fiscal_year_end ?? '12-31',
        created_on: draft.created_on || null, notes: draft.notes || null,
        members: draft.kind === 'foyer' ? [] : draft.members.filter((m) => m.name.trim()).map((m) => ({ name: m.name.trim(), share: Number(m.share) || 0, current_account: m.current_account ?? null })),
      };
      const saved = existing ? await update('entities', existing, row, 'La structure') : await create('entities', row);
      if (!saved) return;
      // rattachement des biens : mode de détention et régime fiscal mis en cohérence
      let changedRegime = 0;
      for (const p of owned) {
        const want = attached.has(p.id);
        const has = p.entity_id === saved.id;
        if (want === has) continue;
        if (want) {
          const mode = ownershipModeFor(saved.kind);
          const regime = p.tax_regime && allowedRegimes(saved.kind).includes(p.tax_regime) ? p.tax_regime : defaultRegime(saved.kind) ?? p.tax_regime;
          if (regime !== p.tax_regime) changedRegime++;
          await update('properties', p, { entity_id: saved.id, ownership_mode: mode === 'autre' ? p.ownership_mode ?? 'autre' : mode, tax_regime: regime }, `Le bien « ${p.title} »`);
        } else {
          await update('properties', p, { entity_id: null, ownership_mode: 'nom_propre' }, `Le bien « ${p.title} »`);
        }
      }
      notify(changedRegime ? `Structure enregistrée. Régime fiscal ajusté sur ${changedRegime} bien(s) : vérifiez-le sur leur fiche.` : 'Structure enregistrée.');
      navigate('/societes');
    } finally {
      setBusy(false);
    }
  }

  async function del() {
    if (!existing) return;
    const n = owned.filter((p) => p.entity_id === existing.id).length;
    if (await ask('Supprimer la structure', <>« {existing.name} » sera supprimée. {n ? `${n} bien(s) repasseront au nom du foyer ; leur régime fiscal ne change pas.` : ''}</>, 'Supprimer')) {
      if (await remove('entities', existing.id)) { notify('Structure supprimée.'); navigate('/societes'); }
    }
  }

  const total = draft.members.reduce((s, m) => s + (Number(m.share) || 0), 0);
  return (
    <>
      <p className="crumbs"><a href={href('/societes')}>Sociétés et indivisions</a></p>
      <PageHeader title={existing ? existing.name : 'Nouvelle structure'}
        actions={<>
          {existing && <Button variant="danger" onClick={() => void del()}>Supprimer</Button>}
          <Button onClick={() => navigate('/societes')}>Annuler</Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>Enregistrer</Button>
        </>} />
      <Section>
        <div className="grid">
          <TextInput label="Nom" required wide value={draft.name} onChange={(v) => set('name', v)} error={errors.name} maxLength={160} placeholder="Ex. SCI Les Tilleuls" />
          <Select label="Type" value={draft.kind} onChange={(v) => set('kind', v ?? 'sci_is')} options={KINDS} hint={ENTITY_KIND_HINTS[draft.kind]} />
          {draft.kind !== 'indivision' && <TextInput label="SIREN" value={draft.siren} onChange={(v) => set('siren', v || null)} error={errors.siren} maxLength={11} />}
          {draft.kind !== 'indivision' && <TextInput label="Clôture de l’exercice (MM-JJ)" value={draft.fiscal_year_end} onChange={(v) => set('fiscal_year_end', v)} error={errors.fiscal_year_end} maxLength={5} />}
          <TextInput label={draft.kind === 'indivision' ? 'Date d’achat en indivision' : 'Date de création'} type="date" value={draft.created_on} onChange={(v) => set('created_on', v || null)} />
        </div>
      </Section>
      <Section title={draft.kind === 'indivision' ? 'Indivisaires' : 'Associés'}
        actions={<Button size="sm" onClick={() => set('members', [...draft.members, { name: '', share: 0 }])}>Ajouter</Button>}>
        <table className="dt-table entity-members">
          <thead><tr><th>Nom</th><th className="num">Quote-part (%)</th>{draft.kind !== 'indivision' && <th className="num">Compte courant (€)</th>}<th /></tr></thead>
          <tbody>
            {draft.members.map((m, i) => (
              <tr key={i}>
                <td><input aria-label={`Nom de l’associé ${i + 1}`} value={m.name} maxLength={120} onChange={(e) => setMember(i, { name: e.target.value })} /></td>
                <td className="num"><input aria-label={`Quote-part de l’associé ${i + 1}`} inputMode="decimal" value={String(m.share).replace('.', ',')}
                  onChange={(e) => setMember(i, { share: Number(e.target.value.replace(',', '.')) || 0 })} /></td>
                {draft.kind !== 'indivision' && <td className="num"><input aria-label={`Compte courant de l’associé ${i + 1}`} inputMode="decimal" value={m.current_account == null ? '' : String(m.current_account).replace('.', ',')}
                  onChange={(e) => setMember(i, { current_account: e.target.value.trim() ? Number(e.target.value.replace(/\s/g, '').replace(',', '.')) || 0 : null })} /></td>}
                <td><Button size="sm" variant="ghost" aria-label={`Retirer l’associé ${i + 1}`} onClick={() => set('members', draft.members.filter((_, j) => j !== i))}>Retirer</Button></td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><th>Total</th><th className="num">{total.toLocaleString('fr-FR')} %</th>{draft.kind !== 'indivision' && <th className="num">{money2(currentAccountsTotal(draft.members))}</th>}<th /></tr></tfoot>
        </table>
        {mi.length > 0 && <ul className="warnings">{mi.map((m) => <li key={m}>{m}</li>)}</ul>}
        {draft.kind !== 'indivision' && <Help>Le compte courant correspond aux sommes que chaque associé a prêtées à la société (apport pour l’achat, travaux, échéances). La société peut les rembourser sans impôt.</Help>}
      </Section>
      <Section title="Biens détenus">
        {owned.length === 0 ? <p className="muted">Aucun bien loué dans Mes biens.</p> : (
          <div className="stack">
            {owned.map((p) => {
              const other = p.entity_id && p.entity_id !== existing?.id ? data.entities.find((x) => x.id === p.entity_id) : null;
              return (
                <Checkbox key={p.id} checked={attached.has(p.id)} label={`${p.title}${other ? ` (actuellement : ${other.name})` : ''}`}
                  onChange={(v) => setAttached((s) => { const n = new Set(s); if (v) n.add(p.id); else n.delete(p.id); return n; })} />
              );
            })}
          </div>
        )}
        <Help>Un bien rattaché prend le mode de détention de la structure ; si son régime fiscal n’est pas possible dans cette structure, il est ajusté (IS pour une SCI à l’IS ou une holding, réel BIC pour une SARL de famille, réel foncier pour une SCI à l’IR).</Help>
      </Section>
      <Section title="Notes">
        <TextArea label="Notes" value={draft.notes} onChange={(v) => set('notes', v || null)} />
      </Section>
      {dialog}
    </>
  );
}
