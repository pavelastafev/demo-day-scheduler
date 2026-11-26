import type { Program, Talk } from './program-editor';
import { validateSlot, type Placement, type ValidateOptions } from './slot-validator';
import { ceilTo, type Interval } from './time';

// Модуль scheduler: черновик программы.
// 1) Закреплённые доклады в порядке ввода: слот проверяется валидатором, при конфликте доклад не ставится.
// 2) Остальные в том же стабильном порядке: самое раннее начало (по сетке шага) в подходящих залах,
//    при равенстве — зал, стоящий в списке раньше. Учитываются часы залов, общие перерывы, занятость зала
//    и всех выступающих доклада в любом зале с запасом speakerGap на переход из другого зала.
// Результат: размещённые доклады и неразмещённые с причиной. Календарь и экспорт читают только его.

export interface Unplaced {
  talkId: string;
  reason: string;
  conflictIds: string[];
}

export interface Schedule {
  placed: Placement[];
  unplaced: Unplaced[];
}

interface Busy {
  hall: Map<string, Interval[]>;
  speaker: Map<string, Placement[]>;
}

function earliest(p: Program, talk: Talk, hallIds: string[], blocks: (hallId: string) => Interval[]): { hallId: string; start: number } | null {
  let best: { hallId: string; start: number } | null = null;
  for (const hallId of hallIds) {
    const hall = p.halls.find((h) => h.id === hallId);
    if (!hall) continue;
    const busy = blocks(hallId);
    for (const w of hall.windows) {
      let t = ceilTo(w.start, p.step);
      let found: number | null = null;
      while (t + talk.duration <= w.end) {
        if (best && t >= best.start) break;
        const end = t + talk.duration;
        let pushTo = -1;
        for (const b of busy) if (b.start < end && t < b.end && b.end > pushTo) pushTo = b.end;
        if (pushTo < 0) {
          found = t;
          break;
        }
        t = ceilTo(pushTo, p.step);
      }
      if (found !== null && (!best || found < best.start)) best = { hallId, start: found };
      if (found !== null) break; // окна зала отсортированы: в следующих начало только позже
    }
  }
  return best;
}

export function schedule(p: Program, opts: ValidateOptions = {}): Schedule {
  const placed: Placement[] = [];
  const unplaced: Unplaced[] = [];
  const busy: Busy = { hall: new Map(), speaker: new Map() };
  const push = <T,>(m: Map<string, T[]>, k: string, i: T) => {
    const l = m.get(k);
    if (l) l.push(i);
    else m.set(k, [i]);
  };
  const place = (talk: Talk, hallId: string, start: number, pinned: boolean) => {
    const pl: Placement = { talkId: talk.id, hallId, start, end: start + talk.duration, pinned };
    placed.push(pl);
    push(busy.hall, hallId, pl);
    for (const s of talk.speakerIds) push(busy.speaker, s, pl);
  };

  for (const talk of p.talks) {
    if (!talk.pin) continue;
    const c = validateSlot(p, placed, talk, talk.pin.hallId, talk.pin.start, opts);
    if (!c.length) place(talk, talk.pin.hallId, talk.pin.start, true);
    else
      unplaced.push({
        talkId: talk.id,
        reason: `Закреплённый слот недоступен: ${c[0]!.text}${c.length > 1 ? ` (и ещё ${c.length - 1})` : ''}`,
        conflictIds: [...new Set(c.map((x) => x.talkId).filter((x): x is string => !!x))],
      });
  }

  for (const talk of p.talks) {
    if (talk.pin) continue;
    const hallIds = talk.hallId ? [talk.hallId] : p.halls.map((h) => h.id);
    if (talk.hallId && !p.halls.some((h) => h.id === talk.hallId)) {
      unplaced.push({ talkId: talk.id, reason: 'Обязательный зал удалён', conflictIds: [] });
      continue;
    }
    const speakers = opts.ignoreSpeakers ? [] : talk.speakerIds;
    const gap = p.speakerGap ?? 0;
    // Доклады выступающего в другом зале занимают ещё и время на переход до и после.
    const blocks = (hallId: string, withHall = true, sp: readonly string[] = speakers): Interval[] => [
      ...p.breaks,
      ...(withHall ? busy.hall.get(hallId) ?? [] : []),
      ...sp.flatMap((s) => (busy.speaker.get(s) ?? []).map((q) => (q.hallId === hallId || !gap ? q : { start: q.start - gap, end: q.end + gap }))),
    ];
    const slot = earliest(p, talk, hallIds, (h) => blocks(h));
    if (slot) {
      place(talk, slot.hallId, slot.start, false);
      continue;
    }
    unplaced.push({ talkId: talk.id, reason: whyNot(p, talk, hallIds, blocks), conflictIds: [] });
  }
  return { placed, unplaced };
}

function whyNot(p: Program, talk: Talk, hallIds: string[], blocks: (h: string, withHall?: boolean, sp?: readonly string[]) => Interval[]): string {
  const where = talk.hallId ? `зала «${p.halls.find((h) => h.id === talk.hallId)?.name}»` : 'залов';
  if (!earliest(p, talk, hallIds, (h) => blocks(h, false, [])))
    return `${talk.duration} мин не помещаются в часы работы ${where} с учётом перерывов`;
  if (!earliest(p, talk, hallIds, (h) => blocks(h, true, []))) return `Не хватает места: в часы работы ${where} нет свободных ${talk.duration} мин`;
  const blocking = talk.speakerIds.filter((s) => !earliest(p, talk, hallIds, (h) => blocks(h, true, [s])));
  const names = (blocking.length ? blocking : talk.speakerIds).map((s) => p.speakers.find((x) => x.id === s)?.name ?? '?');
  return `${names.join(', ')}: ${names.length > 1 ? 'заняты' : 'занят(а)'} во все свободные интервалы ${where}`;
}

/** Проверка уже готового расписания: ни одной пары пересечений по залу и выступающим, всё в часах и вне перерывов. */
export function auditSchedule(p: Program, s: Schedule): string[] {
  const problems: string[] = [];
  const talks = new Map(p.talks.map((t) => [t.id, t]));
  for (const pl of s.placed) {
    const t = talks.get(pl.talkId);
    if (!t) continue;
    for (const c of validateSlot(p, s.placed, t, pl.hallId, pl.start)) problems.push(`«${t.title}»: ${c.text}`);
  }
  return problems;
}
