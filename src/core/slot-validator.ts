import type { Program, Talk } from './program-editor';
import { fmtRange, inside, overlaps, type Interval } from './time';

// Модуль slot-validator: можно ли поставить доклад в зал на время. Один источник правды
// и для ручного переноса, и для закреплённых слотов в планировщике.

export interface Placement {
  talkId: string;
  hallId: string;
  start: number;
  end: number;
  pinned: boolean;
}

export type ConflictKind = 'hall-missing' | 'hall-required' | 'hours' | 'break' | 'hall-busy' | 'speaker';

export interface Conflict {
  kind: ConflictKind;
  text: string;
  /** Доклад, с которым конфликт (для подсветки в сетке). */
  talkId?: string;
}

export interface ValidateOptions {
  ignoreSpeakers?: boolean;
}

/** Все причины, по которым доклад нельзя поставить в зал hallId на время start. Пустой список — можно. */
export function validateSlot(p: Program, placed: readonly Placement[], talk: Talk, hallId: string, start: number, opts: ValidateOptions = {}): Conflict[] {
  const out: Conflict[] = [];
  const hall = p.halls.find((h) => h.id === hallId);
  if (!hall) return [{ kind: 'hall-missing', text: 'Зал не найден' }];
  if (talk.hallId && talk.hallId !== hallId) {
    const need = p.halls.find((h) => h.id === talk.hallId)?.name ?? 'другой зал';
    out.push({ kind: 'hall-required', text: `Доклад требует зал «${need}»` });
  }
  const slot: Interval = { start, end: start + talk.duration };
  if (!hall.windows.some((w) => inside(slot, w))) {
    const hours = hall.windows.length ? hall.windows.map(fmtRange).join(', ') : 'часы не заданы';
    out.push({ kind: 'hours', text: `«${hall.name}» работает ${hours}, а доклад шёл бы ${fmtRange(slot)}` });
  }
  for (const b of p.breaks) if (overlaps(slot, b)) out.push({ kind: 'break', text: `Пересекается с перерывом «${b.title}» ${fmtRange(b)}` });
  const talks = new Map(p.talks.map((t) => [t.id, t]));
  for (const q of placed) {
    if (q.talkId === talk.id || q.hallId !== hallId || !overlaps(slot, q)) continue;
    const other = talks.get(q.talkId);
    if (other) out.push({ kind: 'hall-busy', text: `В «${hall.name}» в это время «${other.title}» ${fmtRange(q)}`, talkId: q.talkId });
  }
  if (opts.ignoreSpeakers) return out;
  // Выступающий: в том же зале — без пересечения, в другом — ещё и с запасом на переход.
  const gap = p.speakerGap ?? 0;
  for (const q of placed) {
    if (q.talkId === talk.id) continue;
    const other = talks.get(q.talkId);
    if (!other) continue;
    const g = q.hallId === hallId ? 0 : gap;
    const clash = overlaps(slot, q);
    if (!clash && !overlaps(slot, { start: q.start - g, end: q.end + g })) continue;
    for (const sid of talk.speakerIds) {
      if (!other.speakerIds.includes(sid)) continue;
      const who = p.speakers.find((s) => s.id === sid)?.name ?? 'Выступающий';
      const where = p.halls.find((h) => h.id === q.hallId)?.name ?? '';
      out.push({
        kind: 'speaker',
        text: clash
          ? `${who} выступает в это время: «${other.title}», ${where}, ${fmtRange(q)}`
          : `${who} не успеет перейти: «${other.title}», ${where}, ${fmtRange(q)}, на переход нужно ${g} мин`,
        talkId: q.talkId,
      });
    }
  }
  return out;
}
