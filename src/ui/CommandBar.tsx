/**
 * Barre unique de l'en-tête : chercher une fiche ou un écran, ajouter quelque chose, ou s'adresser à l'assistant.
 * Ouverte par un clic, par Ctrl+K, ou par le bouton « + » de la barre du bas sur téléphone.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { commandGroups, type CommandItem, type Hit } from '../domain/command.ts';
import { date, money } from '../domain/format.ts';
import { NAV } from './nav.ts';
import { navigate } from './router.ts';

function useSearchIndex(): Hit[] {
  const { data, platform } = useStore();
  const isAdmin = !!platform?.access.is_admin;
  return useMemo(() => {
    const prop = (id: string | null | undefined) => data.properties.find((p) => p.id === id)?.title ?? '';
    const leaseOf = (tenantId: string) => {
      const links = data.leaseTenants.filter((lt) => lt.tenant_id === tenantId);
      return (links.find((lt) => !lt.left_on) ?? links[0])?.lease_id;
    };
    const hits: Hit[] = NAV.filter((n) => !n.adminOnly || isAdmin).map((n) => ({ kind: 'Écran', label: n.label, to: n.path }));
    hits.push({ kind: 'Écran', label: 'Abonnement', to: '/abonnement' });
    for (const p of data.properties) hits.push({ kind: p.status === 'acquis' ? 'Bien' : 'Projet d’achat', label: p.title, detail: [p.address, p.city].filter(Boolean).join(', '), to: `/bien/${p.id}` });
    for (const t of data.tenants) {
      const lid = leaseOf(t.id);
      const l = data.leases.find((x) => x.id === lid);
      hits.push({ kind: 'Locataire', label: [t.first_name, t.last_name].filter(Boolean).join(' '), detail: [t.email, l ? prop(l.property_id) : ''].filter(Boolean).join(' · '), to: lid ? `/baux/${lid}` : '/locataires?onglet=locataires' });
    }
    for (const l of data.leases) hits.push({ kind: 'Bail', label: `${prop(l.property_id)}${l.label ? ` – ${l.label}` : ''}`, detail: `depuis le ${date(l.start_date)} · ${money(l.rent_hc + l.charges_amount)} / mois`, to: `/baux/${l.id}` });
    for (const c of data.contacts) if (!c.archived_at) hits.push({ kind: 'Contact', label: c.name, detail: [c.organization_name, c.email].filter(Boolean).join(' · '), to: `/contacts/${c.id}` });
    for (const r of data.receipts) if (!r.cancelled_at) hits.push({ kind: r.kind === 'quittance' ? 'Quittance' : 'Reçu', label: r.number, detail: `${date(r.period_start)} · ${money(r.paid_amount)}`, to: `/baux/${r.lease_id}` });
    for (const e of data.expenses) hits.push({ kind: 'Dépense', label: e.label || 'Dépense', detail: `${date(e.expense_date)} · ${money(e.amount)} · ${prop(e.property_id)}`, to: `/depenses?bien=${e.property_id}` });
    for (const d of data.documents) hits.push({ kind: 'Document', label: d.title, detail: prop(d.property_id), to: '/documents' });
    return hits;
  }, [data, isAdmin]);
}

export function CommandBar({ onOpen }: { onOpen: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) { e.preventDefault(); onOpen(); }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [onOpen]);
  const mac = /mac|iphone|ipad/i.test(navigator.platform);
  return (
    <button type="button" className="command-bar" aria-haspopup="dialog" aria-label="Cherchez, ajoutez ou demandez" onClick={onOpen}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
      <span className="command-text"><span className="command-long">Cherchez, ajoutez ou demandez : « j’ai reçu un loyer »</span><span className="command-short">Cherchez, ajoutez…</span></span>
      <kbd className="search-kbd">{mac ? '⌘' : 'Ctrl'} K</kbd>
      <span className="command-plus" aria-hidden="true">+</span>
    </button>
  );
}

/** `focus` : curseur dans le champ dès l'ouverture (non sur téléphone par le bouton « + », où le clavier cacherait la liste). */
export function CommandDialog({ onClose, onAsk, requests, focus = true }: { onClose: () => void; onAsk: (question?: string) => void; requests: string[]; focus?: boolean }) {
  const index = useSearchIndex();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const groups = useMemo(() => commandGroups(q, index, requests), [q, index, requests]);
  const items = groups.flatMap((g) => g.items);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { (focus ? input.current : box.current)?.focus(); }, [focus]);
  useEffect(() => { document.getElementById(`commande-${sel}`)?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  const run = (it?: CommandItem) => {
    if (!it) return;
    onClose();
    if (it.type === 'demande') onAsk(it.question); else navigate(it.to);
  };
  let n = -1;
  return (
    <div className="search-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} className="search-box" role="dialog" aria-modal="true" aria-label="Cherchez, ajoutez ou demandez" onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
        // le reste de la page est masqué : le clavier reste dans la fenêtre
        if (e.key === 'Tab') {
          const f = [...box.current!.querySelectorAll<HTMLElement>('input, button')];
          const at = f.indexOf(document.activeElement as HTMLElement);
          e.preventDefault();
          f[(at + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
        }
      }}>
        <div className="command-head">
          <input ref={input} type="text" role="combobox" autoComplete="off" value={q} maxLength={2000} placeholder="Un nom, « dépense », ou une question" aria-label="Cherchez, ajoutez ou demandez"
            aria-expanded="true" aria-controls="commandes" aria-activedescendant={items[sel] ? `commande-${sel}` : undefined}
            onChange={(e) => { setQ(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
              else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); run(items[sel]); }
            }} />
          <button type="button" className="icon-btn" aria-label="Fermer" onClick={onClose}>×</button>
        </div>
        <div id="commandes" role="listbox" aria-label="Propositions" className="search-results">
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title} className={`command-group${!q.trim() && g.title === 'Ajouter' ? ' command-grid' : ''}`}>
              <p className="command-title" aria-hidden="true">{g.title}</p>
              {g.items.map((it) => {
                n += 1;
                const i = n;
                return (
                  <div key={`${it.type}${it.label}${i}`} id={`commande-${i}`} role="option" aria-selected={i === sel} className={`command-item${i === sel ? ' on' : ''}`}
                    onMouseMove={() => setSel(i)} onClick={() => run(it)}>
                    {it.type === 'fiche' && <span className="search-kind">{it.kind}</span>}
                    <span className="search-text"><strong>{it.type === 'demande' && q.trim() ? `« ${it.label} »` : it.label}</strong>{it.type !== 'demande' && it.detail && <span className="muted small">{it.detail}</span>}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="command-foot">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onClose(); onAsk(); }}>Ouvrir l’assistant</button>
          <span className="muted small command-keys">Entrée pour valider, Échap pour fermer</span>
        </div>
      </div>
    </div>
  );
}
