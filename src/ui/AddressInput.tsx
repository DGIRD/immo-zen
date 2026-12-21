import { useEffect, useRef, useState, type ReactNode } from 'react';
import { searchAddress, type AddressSuggestion } from '../domain/address.ts';
import { TextInput } from './components.tsx';

/** Adresse sur une ligne : « voie, code postal ville ». */
export const oneLine = (s: AddressSuggestion) => (s.address ? `${s.address}, ${s.zip} ${s.city}` : `${s.zip} ${s.city}`);

/**
 * Champ d'adresse sur une ligne avec suggestions pendant la saisie (Base Adresse Nationale, voir domain/address.ts).
 * Choisir une suggestion écrit l'adresse complète ; avec onPick, l'appelant répartit lui-même voie, code postal et ville.
 * Si le service ne répond pas, la saisie libre reste possible.
 */
export function AddressInput({ label, value, onChange, onPick, wide, full, placeholder, hint, maxLength = 300, required, error }: {
  label: string; value: string | null | undefined; onChange: (v: string) => void; onPick?: (s: AddressSuggestion) => void;
  wide?: boolean; full?: boolean; placeholder?: string; hint?: ReactNode; maxLength?: number; required?: boolean; error?: string;
}) {
  const [items, setItems] = useState<AddressSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useRef(false);
  const focused = useRef(false);
  useEffect(() => {
    const q = value ?? '';
    if (!typed.current || q.trim().length < 3) { setItems([]); setOpen(false); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      searchAddress(q, ctl.signal).then((r) => { setItems(r); setOpen(focused.current && r.length > 0); setActive(-1); }).catch(() => { setItems([]); setOpen(false); });
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [value]);
  const pick = (s: AddressSuggestion) => {
    typed.current = false;
    if (onPick) onPick(s); else onChange(oneLine(s).slice(0, maxLength));
    setOpen(false); setItems([]);
  };
  return (
    <div className={`address-field${wide ? ' field-wide' : ''}${full ? ' field-full' : ''}`}
      onKeyDown={(e) => {
        if (!open || !items.length) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % items.length); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a <= 0 ? items.length - 1 : a - 1)); }
        else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(items[active]!); }
        else if (e.key === 'Escape') setOpen(false);
      }}
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; setTimeout(() => setOpen(false), 150); }}>
      <TextInput label={label} full value={value} placeholder={placeholder} maxLength={maxLength} autoComplete="off" required={required} error={error}
        hint={hint ?? 'Tapez le début de l’adresse puis choisissez une suggestion.'}
        onChange={(v) => { typed.current = true; onChange(v); }} />
      {open && (
        <ul className="address-list" role="listbox" aria-label="Propositions">
          {items.map((s, k) => (
            <li key={s.label} role="option" aria-selected={k === active} className={k === active ? 'active' : undefined}
              onMouseDown={(e) => { e.preventDefault(); pick(s); }}>{s.label}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
