import { useEffect, useRef, useState } from 'react';
import { Button } from './components.tsx';

/** Image de signature : PNG transparent, recadré, 600 × 200 px au plus (≈ 20 à 60 Ko). */
export function trimToPng(src: HTMLCanvasElement | HTMLImageElement, maxW = 600, maxH = 200): string | null {
  const w = src instanceof HTMLCanvasElement ? src.width : src.naturalWidth;
  const h = src instanceof HTMLCanvasElement ? src.height : src.naturalHeight;
  if (!w || !h) return null;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(src, 0, 0);
  const { data } = ctx.getImageData(0, 0, w, h);
  // pixels « encrés » : opaques et assez sombres (un fond blanc importé est ignoré)
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (data[i + 3]! > 40 && data[i]! + data[i + 1]! + data[i + 2]! < 600) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0 || x1 - x0 < 8) return null;
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const scale = Math.min(1, maxW / cw, maxH / ch);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(cw * scale)); out.height = Math.max(1, Math.round(ch * scale));
  const o = out.getContext('2d')!;
  o.drawImage(c, x0, y0, cw, ch, 0, 0, out.width, out.height);
  // fond blanc d'une image importée rendu transparent
  const img = o.getImageData(0, 0, out.width, out.height);
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i]! + img.data[i + 1]! + img.data[i + 2]! >= 690) img.data[i + 3] = 0;
  o.putImageData(img, 0, 0);
  return out.toDataURL('image/png');
}

/** Zone de signature au doigt, au stylet ou à la souris. `onChange(null)` quand la zone est vide. */
export function SignaturePad({ onChange, label = 'Signez dans le cadre' }: { onChange: (png: string | null) => void; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ratio = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const rect = c.getBoundingClientRect();
    c.width = Math.round(rect.width * ratio); c.height = Math.round(rect.height * ratio);
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 2.4; ctx.strokeStyle = '#12235a';
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const finish = () => {
    if (!drawing.current) return;
    drawing.current = false; last.current = null;
    onChange(ref.current ? trimToPng(ref.current) : null);
  };
  function clear() {
    const c = ref.current;
    if (!c) return;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    setEmpty(true);
    onChange(null);
  }

  return (
    <div className="sign-pad">
      <canvas ref={ref} aria-label={label} role="img"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; last.current = point(e); }}
        onPointerMove={(e) => {
          if (!drawing.current || !last.current) return;
          const p = point(e);
          const ctx = e.currentTarget.getContext('2d')!;
          ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y); ctx.lineTo(p.x, p.y); ctx.stroke();
          last.current = p;
          if (empty) setEmpty(false);
        }}
        onPointerUp={finish} onPointerCancel={finish} onPointerLeave={finish} />
      <div className="sign-pad-foot">
        <span className="muted small">{empty ? label : 'Signature saisie'}</span>
        <Button size="sm" variant="ghost" onClick={clear} disabled={empty}>Effacer</Button>
      </div>
    </div>
  );
}

/** Lecture d'une image importée (PNG ou JPEG) en signature PNG recadrée. */
export function imageFileToSignature(file: File): Promise<string | null> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { reject(new Error('Choisissez une image PNG ou JPEG.')); return; }
    if (file.size > 5 * 1024 * 1024) { reject(new Error('Image trop volumineuse (5 Mo au plus).')); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { try { resolve(trimToPng(img)); } finally { URL.revokeObjectURL(url); } };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible.')); };
    img.src = url;
  });
}
