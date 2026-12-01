// How an exercise is shown: the stick figure (default), your own 1–4 photos played one after another like
// a short clip, or your own video. The choice is per exercise and kept in the phone. Photos are shrunk
// when saved so many exercises take little space; videos are kept as recorded.
import { Camera, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { deleteImage, saveImage, uid, useImages, useVideos, type ExerciseImage } from '../../core/db';
import { Figure } from './Figure';
import type { Kind } from './kit';

export type View = 'figure' | 'images' | 'video';
const KEY = (id: string) => `pelare.view:${id}`;
const listeners = new Set<() => void>();
const read = (id: string): View => { try { return (localStorage.getItem(KEY(id)) as View) || 'figure'; } catch { return 'figure'; } };
export const setView = (id: string, v: View) => { try { localStorage.setItem(KEY(id), v); } catch { /* ignore */ } listeners.forEach((f) => f()); };
export const useView = (id: string) => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => read(id), () => 'figure' as View);

export const MAX_IMAGES = 4;
const FRAME_MS = 900;

/** Shrink a photo to at most 900 px on the long side as JPEG – about 60–150 kB instead of several MB. */
export async function shrink(file: Blob, max = 900): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? file), 'image/jpeg', 0.8));
  } catch { return file; }
}

type Props = { exercise: string; anim?: string; kind: Kind; label: string; size?: 'lg' | 'sm'; onPillar?: boolean };

/** Shows whatever is chosen for the exercise – falls back to the figure when there is nothing to show. */
export function ExerciseVisual(p: Props) {
  const view = useView(p.exercise);
  const images = useImages(p.exercise);
  const videos = useVideos(p.exercise);
  const box = `w-full overflow-hidden rounded-3xl ${p.size === 'sm' ? 'aspect-square' : 'aspect-[4/3]'}`;
  if (view === 'images' && images?.length) return <Slideshow images={images} label={p.label} className={box} />;
  if (view === 'video' && videos?.length) return <Loop blob={videos[0].blob} label={p.label} className={box} />;
  return <Figure anim={p.anim} kind={p.kind} label={p.label} size={p.size} onPillar={p.onPillar} />;
}

function useUrl(blob: Blob) {
  const [url, setUrl] = useState('');
  useEffect(() => { const u = URL.createObjectURL(blob); setUrl(u); return () => URL.revokeObjectURL(u); }, [blob]);
  return url;
}

/** 1–4 photos shown one after another, like a short clip. Tap to pause. */
function Slideshow({ images, label, className }: { images: ExerciseImage[]; label: string; className: string }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || images.length < 2) return;
    const t = window.setInterval(() => setI((x) => (x + 1) % images.length), FRAME_MS);
    return () => window.clearInterval(t);
  }, [paused, images.length]);
  return (
    <button onClick={() => setPaused(!paused)} className={`relative block bg-black ${className}`} aria-label={`${label}: ${images.length} bilder${paused ? ', pausad' : ''}`}>
      {images.map((im, k) => <Frame key={im.id} blob={im.blob} on={k === i % images.length} />)}
      {images.length > 1 && (
        <span className="absolute inset-x-0 bottom-2 flex justify-center gap-1.5" aria-hidden="true">
          {images.map((im, k) => <span key={im.id} className="h-1.5 w-1.5 rounded-full" style={{ background: k === i % images.length ? '#fff' : 'rgba(255,255,255,0.4)' }} />)}
        </span>
      )}
    </button>
  );
}
function Frame({ blob, on }: { blob: Blob; on: boolean }) {
  const url = useUrl(blob);
  return url ? <img src={url} alt="" className="absolute inset-0 h-full w-full object-contain transition-opacity duration-200" style={{ opacity: on ? 1 : 0 }} /> : null;
}

function Loop({ blob, label, className }: { blob: Blob; label: string; className: string }) {
  const url = useUrl(blob);
  return url ? <video src={url} autoPlay muted loop playsInline className={`bg-black object-contain ${className}`} aria-label={`Din video av ${label}`} /> : null;
}

/** Choose how the exercise is shown, and add or remove your photos. */
export function ViewPicker({ exercise, name, onPillar }: { exercise: string; name: string; onPillar?: boolean }) {
  const view = useView(exercise);
  const images = useImages(exercise) ?? [];
  const videos = useVideos(exercise) ?? [];
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const border = onPillar ? '1.5px solid rgb(var(--onpillar) / 0.45)' : '1px solid rgb(var(--rule))';
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const room = MAX_IMAGES - images.length;
    const base = Date.now();
    for (const [k, f] of [...files].slice(0, room).entries()) {
      const blob = await shrink(f);
      await saveImage({ id: uid(), exercise, date: new Date(base + k).toISOString(), blob, size: blob.size });
    }
    setBusy(false);
    setView(exercise, 'images');
  };
  const opts: { v: View; label: string; n?: number }[] = [{ v: 'figure', label: 'Gubbe' }, { v: 'images', label: 'Bilder', n: images.length }, { v: 'video', label: 'Video', n: videos.length }];
  return (
    <section className="mt-5">
      <div className="text-[13px] font-medium opacity-80">Visa övningen som</div>
      <div role="radiogroup" aria-label="Visa övningen som" className="mt-2 grid grid-cols-3 gap-2">
        {opts.map((o) => {
          const empty = o.n === 0;
          return (
            <button key={o.v} role="radio" aria-checked={view === o.v} onClick={() => (o.v === 'images' && empty ? input.current?.click() : setView(exercise, o.v))}
              className={`h-11 rounded-full text-[14px] font-semibold ${view === o.v ? 'bg-ink text-paper' : ''}`} style={view === o.v ? undefined : { border }}>
              {o.label}{o.n ? ` (${o.n})` : ''}
            </button>
          );
        })}
      </div>
      {view === 'video' && !videos.length && <p className="mt-2 text-[13px] opacity-70">Spela in en video nedan – tills dess visas gubben.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {images.map((im) => <Thumb key={im.id} im={im} name={name} />)}
        {images.length < MAX_IMAGES && (
          <button onClick={() => input.current?.click()} disabled={busy} className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium" style={{ border }} aria-label={`Lägg till bild av ${name}`}>
            <Camera size={18} aria-hidden="true" />{busy ? 'Sparar' : 'Bild'}
          </button>
        )}
      </div>
      <p className="mt-2 text-[12px] opacity-70">1–4 bilder i ordning – till exempel start, mitten och slutläge – visas efter varandra som en kort film. De krymps när de sparas och tar lite plats.</p>
      <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} aria-label={`Välj bilder av ${name}`} />
    </section>
  );
}

function Thumb({ im, name }: { im: ExerciseImage; name: string }) {
  const url = useUrl(im.blob);
  const [confirm, setConfirm] = useState(false);
  return (
    <span className="relative h-16 w-16 overflow-hidden rounded-xl bg-black">
      {url && <img src={url} alt={`Din bild av ${name}`} className="h-full w-full object-cover" />}
      <button onClick={() => (confirm ? deleteImage(im.id) : setConfirm(true))} onBlur={() => setConfirm(false)}
        className={`absolute right-0.5 top-0.5 flex h-7 items-center justify-center rounded-full text-[11px] font-semibold text-white ${confirm ? 'bg-red-600 px-2' : 'w-7 bg-black/60'}`} aria-label={confirm ? 'Bekräfta borttagning' : 'Ta bort bilden'}>
        {confirm ? 'Ta bort' : <Trash2 size={13} aria-hidden="true" />}
      </button>
    </span>
  );
}
