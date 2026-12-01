import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type Stroke = { color: string; width: number; points: [number, number][] };
const COLORS = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#ffffff', '#000000'];

export interface AttachPreviewProps {
  /** A device file picked in the composer… */
  file?: File;
  /** …or media already resolved (e.g. a quick reply): name + mime + a ready URL. */
  media?: { name: string; mime: string; previewUrl: string };
  /** Prefill the caption (quick replies carry their text as the caption). */
  initialCaption?: string;
  sending: boolean;
  onCancel: () => void;
  /** caption is empty for audio (v1: audio goes out as a voice note, no caption).
   *  `edited` is set when the user drew on an image: send it instead of `file`. */
  onSend: (caption: string, edited?: File) => void;
}

/** v1-style full-screen attachment preview with a caption input. */
export default function AttachPreview({ file, media, initialCaption, sending, onCancel, onSend }: AttachPreviewProps) {
  const [caption, setCaption] = useState(initialCaption ?? '');
  const name = file?.name ?? media?.name ?? 'file';
  const mime = file?.type ?? media?.mime ?? '';
  // A device file needs an object URL (revoked on unmount); resolved media
  // already has a usable URL (data: or remote) owned by the caller.
  const url = useMemo(() => (file ? URL.createObjectURL(file) : (media?.previewUrl ?? '')), [file, media]);
  useEffect(() => () => { if (file) URL.revokeObjectURL(url); }, [url, file]);

  const kind = mime.startsWith('image/')
    ? 'image'
    : mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
        ? 'audio'
        : 'file';

  // ── Drawing (device images only: remote URLs would taint the canvas) ──
  const canDraw = kind === 'image' && !!file && mime !== 'image/gif';
  const [drawing, setDrawing] = useState(false);
  const [color, setColor] = useState(COLORS[0]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const active = useRef<Stroke | null>(null);

  useEffect(() => {
    if (!canDraw) return;
    const i = new Image();
    i.onload = () => setImg(i);
    i.src = url;
  }, [canDraw, url]);

  const redraw = useCallback(() => {
    const c = canvasRef.current;
    if (!c || !img) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of active.current ? [...strokes, active.current] : strokes) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      s.points.forEach(([x, y], n) => (n ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (s.points.length === 1) ctx.lineTo(s.points[0][0] + 0.01, s.points[0][1]);
      ctx.stroke();
    }
  }, [img, strokes]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !img) return;
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    redraw();
  }, [img]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(redraw, [redraw]);

  function toCanvas(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number; scale: number } {
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    const scale = c.width / r.width;
    return { x: (e.clientX - r.left) * scale, y: (e.clientY - r.top) * scale, scale };
  }
  function onDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y, scale } = toCanvas(e);
    active.current = { color, width: 5 * scale, points: [[x, y]] };
    redraw();
  }
  function onMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!active.current) return;
    const { x, y } = toCanvas(e);
    active.current.points.push([x, y]);
    redraw();
  }
  function onUp() {
    const s = active.current;
    active.current = null;
    if (s) setStrokes((prev) => [...prev, s]);
  }

  async function submit() {
    if (kind === 'audio') return onSend('');
    const text = caption.trim();
    const c = canvasRef.current;
    if (!canDraw || !c || !strokes.length || !file) return onSend(text);
    const outType = mime === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, outType, 0.92));
    if (!blob) return onSend(text);
    const base = file.name.replace(/\.[^.]+$/, '') || 'image';
    onSend(text, new File([blob], `${base}.${outType === 'image/png' ? 'png' : 'jpg'}`, { type: outType }));
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Attachment preview"
      className="fixed inset-0 z-50 flex flex-col bg-[#0f0f0f]/95 pt-[env(safe-area-inset-top)]"
    >
      <div className="flex items-center gap-3 px-4 py-3 text-white">
        <button
          onClick={onCancel}
          aria-label="Cancel attachment"
          className="rounded px-2 py-1 text-xl text-white/70 hover:bg-white/10"
        >
          ✕
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{name}</div>
          <div className="text-xs text-white/50">
            {mime || 'file'}
            {file ? ` · ${(file.size / 1024).toFixed(0)} KB` : ''}
          </div>
        </div>
        {canDraw && drawing && (
          <>
            <button
              onClick={() => setStrokes((p) => p.slice(0, -1))}
              disabled={!strokes.length}
              aria-label="Undo"
              title="Undo"
              className="rounded px-2 py-1 text-xl text-white/80 hover:bg-white/10 disabled:opacity-30"
            >
              ↶
            </button>
            <div className="flex items-center gap-1.5">
              {COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  aria-label={`Color ${c}`}
                  className={`h-6 w-6 rounded-full border-2 ${color === c ? 'scale-110 border-white' : 'border-white/30'}`}
                  style={{ background: c }}
                />
              ))}
            </div>
          </>
        )}
        {canDraw && (
          <button
            onClick={() => setDrawing((d) => !d)}
            aria-label="Draw"
            aria-pressed={drawing}
            title="Draw"
            className={`rounded-full px-2.5 py-1.5 text-lg ${drawing ? 'bg-white text-black' : 'text-white/80 hover:bg-white/10'}`}
          >
            ✎
          </button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        {canDraw && (
          <canvas
            ref={canvasRef}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            className={`max-h-full max-w-full object-contain ${drawing ? 'cursor-crosshair touch-none' : ''}`}
          />
        )}
        {kind === 'image' && !canDraw && <img src={url} alt="" className="max-h-full max-w-full object-contain" />}
        {kind === 'video' && <video src={url} controls className="max-h-full max-w-full" />}
        {kind === 'audio' && (
          <div className="flex flex-col items-center gap-4 text-white">
            <span className="text-5xl">🎵</span>
            <audio src={url} controls />
            <span className="text-xs text-white/50">Sends as a WhatsApp voice message</span>
          </div>
        )}
        {kind === 'file' && (
          <div className="flex flex-col items-center gap-3 text-white">
            <span className="text-6xl">📄</span>
            <span className="max-w-xs truncate text-sm">{name}</span>
          </div>
        )}
      </div>

      <form
        className="flex items-center gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {kind !== 'audio' && (
          <input
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Add a caption…"
            dir="auto"
            autoFocus
            className="min-w-0 flex-1 rounded-full bg-[#2e2e2e] px-4 py-2.5 text-sm text-white placeholder-gray-400 outline-none"
          />
        )}
        <button
          type="submit"
          disabled={sending}
          className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-wa text-lg text-white hover:bg-wa-dark disabled:opacity-50"
          title="Send"
        >
          {sending ? '…' : '➤'}
        </button>
      </form>
    </div>
  );
}
