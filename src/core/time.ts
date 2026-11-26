// Время дня в минутах от полуночи. Программа — на один день, переход через полночь не поддерживается.

export interface Interval {
  start: number;
  end: number;
}

export const DAY = 24 * 60;

export function fmt(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export const fmtRange = (i: Interval) => `${fmt(i.start)}–${fmt(i.end)}`;

/** «9:05», «09:05», «9.05», «905» не принимаем: только Ч:ММ или ЧЧ:ММ, 24:00 — конец дня. */
export function parseTime(raw: string): number | null {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(raw);
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (mm > 59 || h > 24 || (h === 24 && mm > 0)) return null;
  return h * 60 + mm;
}

/** «10:00–13:00, 14:00–18:00» → интервалы. Дефис, короткое или длинное тире. Пересечения сливаются. */
export function parseWindows(raw: string): { ok: true; windows: Interval[] } | { ok: false; error: string } {
  const parts = raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return { ok: false, error: 'Укажите часы работы, например 10:00–18:00' };
  const out: Interval[] = [];
  for (const p of parts) {
    const m = /^(.+?)\s*[-–—]\s*(.+)$/.exec(p);
    const a = m ? parseTime(m[1]!) : null;
    const b = m ? parseTime(m[2]!) : null;
    if (a === null || b === null) return { ok: false, error: `«${p}»: нужен интервал вида 10:00–18:00` };
    if (b <= a) return { ok: false, error: `«${p}»: конец должен быть позже начала` };
    out.push({ start: a, end: b });
  }
  return { ok: true, windows: mergeIntervals(out) };
}

export const formatWindows = (w: Interval[]) => w.map(fmtRange).join(', ');

export function mergeIntervals(list: Interval[]): Interval[] {
  const s = [...list].sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of s) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;
export const inside = (a: Interval, outer: Interval) => a.start >= outer.start && a.end <= outer.end;
export const ceilTo = (x: number, step: number) => Math.ceil(x / step) * step;
