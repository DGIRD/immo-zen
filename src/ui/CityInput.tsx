import { useEffect, useRef, useState, type ReactNode } from 'react';
import { searchCommunes } from '../domain/address.ts';
import { TextInput } from './components.tsx';

/**
 * Commune avec suggestions (geo.api.gouv.fr) : « Vincennes (94) ». Saisie libre possible (naissance à l'étranger :
 * « Casablanca (Maroc) »). Mêmes règles que AddressInput : la liste ne s'ouvre que si le champ a le focus.
 */
export function CityInput({ label, value, onChange, hint, placeholder, maxLength = 120, wide }: {
  label: string; value: string | null | undefined; onChange: (v: string) => void; hint?: ReactNode; placeholder?: string; maxLength?: number; wide?: boolean;
}) {
  const [items, setItems] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useRef(false);
  const focused = useRef(false);
  useEffect(() => {
    const q = value ?? '';
    if (!typed.current || q.trim().length < 2) { setItems([]); setOpen(false); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      searchCommunes(q, ctl.signal).then((r) => { setItems(r); setOpen(focused.current && r.length > 0); setActive(-1); }).catch(() => { setItems([]); setOpen(false); });
    }, 200);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [value]);
  const pick = (s: string) => { typed.current = false; onChange(s); setOpen(false); setItems([]); };
  return (
    <div className={`address-field${wide ? ' field-wide' : ''}`}
      onKeyDown={(e) => {
        if (!open || !items.length) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % items.length); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a <= 0 ? items.length - 1 : a - 1)); }
        else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(items[active]!); }
        else if (e.key === 'Escape') setOpen(false);
      }}
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; setTimeout(() => setOpen(false), 150); }}>
      <TextInput label={label} full value={value} placeholder={placeholder} maxLength={maxLength} autoComplete="off" hint={hint}
        onChange={(v) => { typed.current = true; onChange(v); }} />
      {open && (
        <ul className="address-list" role="listbox" aria-label="Propositions">
          {items.map((s, k) => (
            <li key={s} role="option" aria-selected={k === active} className={k === active ? 'active' : undefined}
              onMouseDown={(e) => { e.preventDefault(); pick(s); }}>{s}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
