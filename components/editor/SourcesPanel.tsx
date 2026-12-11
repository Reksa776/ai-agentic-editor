'use client';
import { useRef, useState } from 'react';
import type { SourceFile } from './types';
import { formatBytes } from './types';

type Tab = 'file' | 'url' | 'folder' | 'directory';

type Props = {
  sources: SourceFile[];
  selectedSource: string | null;
  busy: boolean;
  ingestStatus: string;
  onSelectSource: (path: string) => void;
  onUploadFiles: (files: File[], paths: string[]) => Promise<void>;
  onImportUrl: (url: string) => Promise<void>;
  onImportPath: (path: string) => Promise<void>;
  onIngest: (path: string) => void;
  onRefresh: () => void;
};

const VIDEO_PATTERN = /\.(mp4|mov|mkv|webm|avi|m4v|mpg|mpeg|mts|ts|wav|mp3|m4a|aac|flac|ogg|opus)$/i;

async function collectFromDirectory(handle: any, prefix = ''): Promise<{ files: File[]; paths: string[] }> {
  const files: File[] = [];
  const paths: string[] = [];
  for await (const entry of handle.values()) {
    if (entry.kind === 'file') {
      const file: File = await entry.getFile();
      if (VIDEO_PATTERN.test(file.name)) {
        files.push(file);
        paths.push(`${prefix}${file.name}`);
      }
    } else if (entry.kind === 'directory') {
      const nested = await collectFromDirectory(entry, `${prefix}${entry.name}/`);
      files.push(...nested.files);
      paths.push(...nested.paths);
    }
  }
  return { files, paths };
}

export default function SourcesPanel({
  sources, selectedSource, busy, ingestStatus, onSelectSource, onUploadFiles, onImportUrl, onImportPath, onIngest, onRefresh,
}: Props) {
  const [tab, setTab] = useState<Tab>('file');
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const [directoryPath, setDirectoryPath] = useState('');
  const [working, setWorking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  async function guard(action: () => Promise<void>) {
    setWorking(true);
    setError('');
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setWorking(false);
    }
  }

  async function pickDirectory() {
    try {
      const picker = (window as unknown as { showDirectoryPicker?: () => Promise<any> }).showDirectoryPicker;
      if (!picker) {
        setError('Browser ini tidak mendukung showDirectoryPicker(). Gunakan input path direktori manual di bawah.');
        return;
      }
      const handle = await picker();
      await guard(async () => {
        const { files, paths } = await collectFromDirectory(handle);
        if (!files.length) throw new Error('Tidak ada file video/audio di folder tersebut.');
        await onUploadFiles(files, paths);
      });
    } catch (caught) {
      if ((caught as DOMException)?.name !== 'AbortError') setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  const disabled = busy || working;

  return (
    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] uppercase tracking-[0.25em] text-violet-400">Langkah 2</p>
          <h2 className="font-semibold">Upload Mentahan Video</h2>
          <p className="muted text-xs">Tambahkan file, link URL, folder, atau direktori server. Pilih satu footage lalu proses ke timeline.</p>
        </div>
        <button type="button" onClick={onRefresh} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800">Refresh daftar</button>
      </div>

      <div className="mb-3 flex flex-wrap gap-1 rounded-lg bg-slate-950 p-1">
        {([
          ['file', 'Upload File'],
          ['url', 'Link URL'],
          ['folder', 'Upload Folder'],
          ['directory', 'Open Folder Directory'],
        ] as Array<[Tab, string]>).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={`rounded-md px-3 py-1.5 text-xs ${tab === value ? 'bg-violet-600 font-medium' : 'text-slate-400 hover:bg-slate-800'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-slate-700 bg-slate-950/50 p-3">
        {tab === 'file' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              multiple
              accept="video/*,audio/*"
              className="hidden"
              onChange={(event) => {
                const files = Array.from(event.target.files || []);
                event.target.value = '';
                if (files.length) guard(() => onUploadFiles(files, files.map((file) => file.name)));
              }}
            />
            <button type="button" onClick={() => fileRef.current?.click()} disabled={disabled} className="rounded-lg bg-slate-700 px-3 py-2 text-xs hover:bg-slate-600 disabled:opacity-50">Pilih file video</button>
            <span className="muted text-[11px]">Bisa pilih beberapa file sekaligus (MP4, MOV, MKV, WEBM, audio).</span>
          </div>
        )}

        {tab === 'url' && (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!url.trim()) return;
              guard(async () => {
                await onImportUrl(url.trim());
                setUrl('');
              });
            }}
          >
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://contoh.com/video-mentahan.mp4"
              className="min-w-[240px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs"
            />
            <button type="submit" disabled={disabled || !url.trim()} className="rounded-lg bg-violet-600 px-3 py-2 text-xs disabled:opacity-50">Ambil URL</button>
          </form>
        )}

        {tab === 'folder' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={folderRef}
              type="file"
              multiple
              webkitdirectory=""
              className="hidden"
              onChange={(event) => {
                const files = Array.from(event.target.files || []);
                event.target.value = '';
                const paths = files.map((file) => (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name);
                if (files.length) guard(() => onUploadFiles(files, paths));
              }}
            />
            <button type="button" onClick={() => folderRef.current?.click()} disabled={disabled} className="rounded-lg bg-slate-700 px-3 py-2 text-xs hover:bg-slate-600 disabled:opacity-50">Pilih folder lokal</button>
            <span className="muted text-[11px]">Struktur subfolder dipertahankan saat diunggah.</span>
          </div>
        )}

        {tab === 'directory' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={pickDirectory} disabled={disabled} className="rounded-lg bg-slate-700 px-3 py-2 text-xs hover:bg-slate-600 disabled:opacity-50">Open Folder Directory</button>
              <span className="muted text-[11px]">Memakai showDirectoryPicker() di browser Chromium.</span>
            </div>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!directoryPath.trim()) return;
                guard(async () => {
                  await onImportPath(directoryPath.trim());
                  setDirectoryPath('');
                });
              }}
            >
              <input
                value={directoryPath}
                onChange={(event) => setDirectoryPath(event.target.value)}
                placeholder="/mnt/footage/mentahan-kamera (path di server)"
                className="min-w-[240px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs"
              />
              <button type="submit" disabled={disabled || !directoryPath.trim()} className="rounded-lg bg-violet-600 px-3 py-2 text-xs disabled:opacity-50">Import path manual</button>
            </form>
          </div>
        )}

        {(working || busy) && <p className="mt-2 text-[11px] text-violet-300">Memproses upload… jangan tutup halaman.</p>}
        {error && <p className="mt-2 rounded border border-red-900 bg-red-950/40 p-2 text-[11px] text-red-300">{error}</p>}
      </div>

      <div className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Footage terdeteksi · {sources.length}</h3>
          <button
            type="button"
            onClick={() => selectedSource && onIngest(selectedSource)}
            disabled={!selectedSource || disabled}
            className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-medium hover:bg-emerald-600 disabled:opacity-50"
          >
            Proses footage terpilih
          </button>
        </div>
        {sources.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-700 p-4 text-center text-xs text-slate-500">Belum ada footage. Upload file, folder, URL, atau path direktori.</p>
        ) : (
          <ul className="max-h-52 space-y-1 overflow-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2">
            {sources.map((source) => (
              <li key={source.path}>
                <label className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-slate-800 ${selectedSource === source.path ? 'bg-violet-950/40 ring-1 ring-violet-700' : ''}`}>
                  <input
                    type="radio"
                    name="source"
                    checked={selectedSource === source.path}
                    onChange={() => onSelectSource(source.path)}
                    className="accent-violet-500"
                  />
                  <span className="flex-1 truncate" title={source.path}>{source.path}</span>
                  {source.ingested && <span className="rounded bg-emerald-900/70 px-1.5 py-0.5 text-[9px] uppercase text-emerald-300">on timeline</span>}
                  <span className="muted text-[10px]">{formatBytes(source.size)}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {ingestStatus && <p className="mt-2 rounded border border-slate-700 bg-slate-900 p-2 text-[11px] text-slate-300">{ingestStatus}</p>}
      </div>
    </section>
  );
}
