/**
 * Administration › Dossiers SCI › Dépôt à l'INPI : contrôle du dossier avant dépôt au guichet unique, codes des
 * pièces et données au format de l'API. Rien n'est envoyé à l'INPI (voir docs/DEPOT-INPI.md).
 */
import { useState } from 'react';
import { useStore } from '../data/store.tsx';
import type { SciDossierRow } from '../data/sciDossiers.ts';
import { downloadBlob } from '../domain/exporting.ts';
import { holdings, inpiAttachments, inpiCheck, inpiFormality, publicationFromEvents, resolvePlaces, type InpiPlaces } from '../domain/inpi.ts';
import type { SciDossier } from '../domain/sciDossier.ts';
import { Button, TextInput } from '../ui/components.tsx';

const SOURCE = { depose: 'déposée', genere: 'à produire par Immo-Zen', manquante: 'manquante' };
const getJson = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Service indisponible (${res.status})`);
  return res.json() as Promise<unknown>;
};

export function InpiPreparation({ row }: { row: SciDossierRow }) {
  const { notify } = useStore();
  const d = row.data as unknown as SciDossier;
  const known = publicationFromEvents(row.events);
  const [journal, setJournal] = useState(known.journal ?? '');
  const [date, setDate] = useState(known.date ?? '');
  const [places, setPlaces] = useState<InpiPlaces | null>(null);
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    try { setPlaces(await resolvePlaces(d, getJson)); }
    catch { notify('Service d’adresses indisponible : réessayez dans quelques minutes.', 'error'); }
    finally { setBusy(false); }
  }
  const files = inpiAttachments(d, row.pieces);
  const publication = { journal: journal.trim(), date };
  const result = places && inpiCheck(d, places, files, publication, new Date().toISOString().slice(0, 10));
  const slug = row.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'sci';

  function download() {
    if (!places) return;
    const body = { formalite: inpiFormality(d, places, { reference: row.id, publication: publication.journal && date ? publication : null }), pieces: files };
    downloadBlob(new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' }), `donnees-inpi-${slug}.json`);
  }

  return (
    <div className="inpi-prep">
      <p className="muted small">Vérifie le dossier et le met au format du guichet unique. Rien n’est envoyé à l’INPI : le dépôt se fait encore sur son site.</p>
      <div className="grid">
        <TextInput label="Journal de l’annonce légale" value={journal} onChange={setJournal} maxLength={160} />
        <TextInput label="Date de parution" type="date" value={date} onChange={setDate} />
      </div>
      <div className="actions-row">
        <Button disabled={busy} onClick={() => void check()}>{busy ? 'Vérification…' : 'Vérifier avant dépôt'}</Button>
        {places && <Button onClick={download}>Données INPI (JSON)</Button>}
      </div>
      {result && <>
        {result.blocking.length
          ? <div className="note note-warn"><p><strong>À régler avant le dépôt ({result.blocking.length}) :</strong></p><ul>{result.blocking.map((x) => <li key={x}>{x}</li>)}</ul></div>
          : <p className="note note-info">Aucun point bloquant trouvé.</p>}
        <p><strong>À relire :</strong></p>
        <ul>{result.review.map((x) => <li key={x}>{x}</li>)}</ul>
        <p><strong>Bénéficiaires effectifs :</strong></p>
        <ul>{holdings(d).map((h) => <li key={h.name}>{h.name} : {h.legalRepresentative ? 'représentant légal' : `${h.capital.total.toLocaleString('fr-FR')} % du capital, ${h.vote.total.toLocaleString('fr-FR')} % des voix`}</li>)}</ul>
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>Pièce</th><th>Code INPI</th><th>État</th><th>Publication</th></tr></thead>
          <tbody>{files.map((f) => <tr key={f.key}><td>{f.label}</td><td>{f.type}{f.subType && ` · ${f.subType}`}</td><td className={f.source === 'manquante' ? 'field-error' : undefined}>{SOURCE[f.source]}</td><td>{f.confidential ? 'confidentielle' : 'normale'}</td></tr>)}</tbody>
        </table></div>
      </>}
    </div>
  );
}
