'use client';
import { useRef, useState } from 'react';

type Uploaded = { id: string; kind: string; label: string; file: string };

const KIND_LABEL: Record<string, string> = { sfx: 'Sound FX', overlay: 'Overlay / PNG', image: 'Gambar latar' };

export default function AssetUploadPanel() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [tags, setTags] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Uploaded[]>([]);
  const [skipped, setSkipped] = useState<Array<{ file: string; reason: string }>>([]);

  async function upload(files: File[]) {
    if (!files.length) return;
    setWorking(true);
    setError('');
    try {
      const body = new FormData();
      for (const file of files) body.append('files', file);
      body.append('tags', tags);
      const response = await fetch('/api/assets', { method: 'POST', body });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Upload gagal (${response.status})`);
      setDone((current) => [...(data.imported as Uploaded[]), ...current].slice(0, 50));
      setSkipped(data.skipped || []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setWorking(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div>
      <p className="muted mb-3 text-xs">
        Upload overlay, PNG/stiker, SVG, GIF, gambar latar, atau sound FX (wav, mp3, ogg, m4a, aac, flac). Aset masuk ke library bersama dan bisa dipakai AI lewat <code>list_raw_assets</code>.
      </p>
      <div className="rounded-lg border border-slate-700 bg-slate-950/50 p-3">
        <label className="mb-1 block text-xs text-slate-400">Kata kunci (opsional, pisahkan koma)</label>
        <input
          value={tags}
          onChange={(event) => setTags(event.target.value)}
          placeholder="contoh: api, promo, ramadan"
          className="mb-3 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm"
        />
        <input
          ref={inputRef}
          type="file"
          multiple
          disabled={working}
          accept=".png,.svg,.webp,.gif,.jpg,.jpeg,.avif,.wav,.mp3,.ogg,.m4a,.aac,.flac"
          onChange={(event) => void upload(Array.from(event.target.files || []))}
          className="w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-600 file:px-3 file:py-2 file:text-xs file:text-white"
        />
        {working && <p className="mt-2 text-xs text-blue-300">Mengunggah…</p>}
        {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
      </div>
      {skipped.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-amber-300">
          {skipped.map((entry) => <li key={entry.file}>{entry.file}: {entry.reason}</li>)}
        </ul>
      )}
      {done.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-slate-300">
          {done.map((asset) => (
            <li key={asset.id} className="flex justify-between gap-2 rounded-md bg-slate-900 px-2 py-1">
              <span className="truncate">{asset.label}</span>
              <span className="shrink-0 text-slate-500">{KIND_LABEL[asset.kind] || asset.kind} · {asset.id}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
