import type { Interval } from './time';

// Модуль program-editor: модель программы демодня и операции над ней. Все функции чистые.

export interface Speaker {
  id: string;
  name: string;
}
export interface Hall {
  id: string;
  name: string;
  /** Интервалы работы зала, отсортированы и не пересекаются. */
  windows: Interval[];
}
export interface Break {
  id: string;
  title: string;
  start: number;
  end: number;
}
export interface Pin {
  hallId: string;
  start: number;
}
export interface Talk {
  id: string;
  title: string;
  speakerIds: string[];
  duration: number;
  /** Обязательный зал (оборудование, вместимость). null — любой. */
  hallId: string | null;
  /** Закреплённый слот: задан организатором вручную или обязательный по программе. */
  pin: Pin | null;
}
export interface Program {
  version: 1;
  title: string;
  date: string;
  /** Шаг сетки начала докладов, минут. */
  step: number;
  /** Минут на переход выступающего из зала в зал между его докладами (в том же зале не нужно). */
  speakerGap: number;
  speakers: Speaker[];
  halls: Hall[];
  breaks: Break[];
  /** Порядок массива — стабильный порядок размещения. */
  talks: Talk[];
  updatedAt: number;
}

export const MAX_TALKS = 300;
export const MAX_HALLS = 12;
export const MAX_BREAKS = 12;
export const MAX_SPEAKERS = 600;
export const STEPS = [5, 10, 15, 20, 30] as const;
export const GAPS = [0, 5, 10, 15, 20, 30] as const;
export const MIN_DURATION = 5;
export const MAX_DURATION = 240;

let seq = 0;
export const newId = (p: string) => `${p}-${Date.now().toString(36)}-${(++seq).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function emptyProgram(): Program {
  return { version: 1, title: 'Демодень', date: '2026-12-10', step: 10, speakerGap: 10, speakers: [], halls: [], breaks: [], talks: [], updatedAt: Date.now() };
}

/** Сравнение имён: регистр, ё/е и лишние пробелы не важны. */
export const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase().replace(/ё/g, 'е');

export const speakerNames = (p: Program, t: Talk) => t.speakerIds.map((id) => p.speakers.find((s) => s.id === id)?.name ?? '?');

/** Выступающие доклада из строки «Вера Лебедева, Глеб Носов». Новые имена добавляются, осиротевшие удаляются. */
export function setTalkSpeakers(p: Program, talkId: string, raw: string): Program {
  const speakers = [...p.speakers];
  const ids: string[] = [];
  for (const name of raw.split(/[,;]/).map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean)) {
    let s = speakers.find((x) => nameKey(x.name) === nameKey(name));
    if (!s) {
      s = { id: newId('s'), name: name.slice(0, 80) };
      speakers.push(s);
    }
    if (!ids.includes(s.id)) ids.push(s.id);
  }
  const talks = p.talks.map((t) => (t.id === talkId ? { ...t, speakerIds: ids } : t));
  return pruneSpeakers({ ...p, speakers, talks });
}

export function pruneSpeakers(p: Program): Program {
  const used = new Set(p.talks.flatMap((t) => t.speakerIds));
  const speakers = p.speakers.filter((s) => used.has(s.id));
  return speakers.length === p.speakers.length ? p : { ...p, speakers };
}

export function addTalk(p: Program, title: string, speakers: string, duration: number, hallId: string | null = null): { program: Program; talk: Talk } {
  const talk: Talk = { id: newId('t'), title: title.trim().slice(0, 160), speakerIds: [], duration: clampDuration(duration), hallId, pin: null };
  const next = setTalkSpeakers({ ...p, talks: [...p.talks, talk] }, talk.id, speakers);
  return { program: next, talk: next.talks.find((t) => t.id === talk.id)! };
}

export const clampDuration = (d: number) => Math.min(MAX_DURATION, Math.max(MIN_DURATION, Math.round(Number.isFinite(d) ? d : 30)));

export function patchTalk(p: Program, id: string, patch: Partial<Pick<Talk, 'title' | 'duration' | 'hallId'>>): Program {
  return {
    ...p,
    talks: p.talks.map((t) => {
      if (t.id !== id) return t;
      const next = { ...t, ...patch };
      if (patch.duration !== undefined) next.duration = clampDuration(patch.duration);
      // Закреплённый слот в другом зале противоречит обязательному залу: закрепление снимается.
      if (patch.hallId && next.pin && next.pin.hallId !== patch.hallId) next.pin = null;
      return next;
    }),
  };
}

export function removeTalk(p: Program, id: string): Program {
  return pruneSpeakers({ ...p, talks: p.talks.filter((t) => t.id !== id) });
}

/** Сдвиг доклада в порядке размещения (−1 выше, +1 ниже). */
export function reorderTalk(p: Program, id: string, dir: -1 | 1): Program {
  const i = p.talks.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= p.talks.length) return p;
  const talks = [...p.talks];
  [talks[i], talks[j]] = [talks[j]!, talks[i]!];
  return { ...p, talks };
}

export function pinTalk(p: Program, id: string, pin: Pin | null): Program {
  return { ...p, talks: p.talks.map((t) => (t.id === id ? { ...t, pin } : t)) };
}

export function addHall(p: Program, name: string, windows: Interval[]): Program {
  return { ...p, halls: [...p.halls, { id: newId('h'), name: name.trim().slice(0, 60), windows }] };
}

export function patchHall(p: Program, id: string, patch: Partial<Pick<Hall, 'name' | 'windows'>>): Program {
  return { ...p, halls: p.halls.map((h) => (h.id === id ? { ...h, ...patch } : h)) };
}

/** Удаление зала снимает закрепления в нём и требование этого зала у докладов. */
export function removeHall(p: Program, id: string): Program {
  return {
    ...p,
    halls: p.halls.filter((h) => h.id !== id),
    talks: p.talks.map((t) => (t.hallId === id || t.pin?.hallId === id ? { ...t, hallId: t.hallId === id ? null : t.hallId, pin: t.pin?.hallId === id ? null : t.pin } : t)),
  };
}

export function addBreak(p: Program, title: string, start: number, end: number): Program {
  return { ...p, breaks: [...p.breaks, { id: newId('br'), title: title.trim().slice(0, 60), start, end }].sort((a, b) => a.start - b.start) };
}

export function patchBreak(p: Program, id: string, patch: Partial<Pick<Break, 'title' | 'start' | 'end'>>): Program {
  return { ...p, breaks: p.breaks.map((b) => (b.id === id ? { ...b, ...patch } : b)) };
}

export function removeBreak(p: Program, id: string): Program {
  return { ...p, breaks: p.breaks.filter((b) => b.id !== id) };
}

/**
 * Демо из приёмки ТЗ: два зала, общий обед, Вера Лебедева выступает дважды.
 * Открытие и награждение закреплены. Без учёта занятости второй доклад Веры встал бы в зал А на 10:20,
 * одновременно с её первым докладом в зале Б. На переход между залами — 10 минут.
 */
export function demoProgram(): Program {
  const A = 'h-a';
  const B = 'h-b';
  const people = ['Анна Орлова', 'Вера Лебедева', 'Борис Ким', 'Глеб Носов', 'Дина Сафина', 'Егор Тихонов', 'Жанна Белова', 'Илья Зорин', 'Кира Мельник'];
  const speakers: Speaker[] = people.map((name, i) => ({ id: `s${i + 1}`, name }));
  const sp = (name: string) => speakers.find((s) => s.name === name)!.id;
  const t = (id: string, title: string, who: string[], duration: number, extra: Partial<Talk> = {}): Talk => ({
    id,
    title,
    speakerIds: who.map(sp),
    duration,
    hallId: null,
    pin: null,
    ...extra,
  });
  return {
    version: 1,
    title: 'Демодень весеннего потока',
    date: '2026-12-10',
    step: 10,
    speakerGap: 10,
    speakers,
    halls: [
      { id: A, name: 'Зал А', windows: [{ start: 600, end: 1020 }] },
      { id: B, name: 'Зал Б', windows: [{ start: 600, end: 960 }] },
    ],
    breaks: [{ id: 'br-lunch', title: 'Обед', start: 750, end: 810 }],
    talks: [
      t('t-open', 'Открытие демодня', ['Анна Орлова'], 20, { pin: { hallId: A, start: 600 } }),
      t('t-clinic', 'Голосовой помощник для клиники', ['Вера Лебедева'], 30),
      t('t-contracts', 'Проверка договоров с ИИ', ['Вера Лебедева'], 30),
      t('t-warehouse', 'Склад без бумаги', ['Борис Ким'], 40),
      t('t-couriers', 'Маршруты для курьеров', ['Глеб Носов'], 30),
      t('t-energy', 'Энергоаудит офиса', ['Дина Сафина'], 30),
      t('t-tutors', 'Платформа для репетиторов', ['Егор Тихонов', 'Жанна Белова'], 45),
      t('t-farm', 'Датчики для теплиц', ['Илья Зорин'], 40, { hallId: B }),
      t('t-legal', 'Юрист в кармане', ['Кира Мельник'], 30),
      t('t-cafe', 'Учёт смен в кафе', ['Жанна Белова'], 30),
      t('t-auto', 'Онлайн-запись в автосервис', ['Глеб Носов'], 30),
      t('t-tools', 'Аренда инструмента у дома', ['Борис Ким', 'Дина Сафина'], 40),
      t('t-awards', 'Итоги и награждение', ['Анна Орлова'], 30, { pin: { hallId: A, start: 960 } }),
    ],
    updatedAt: 0,
  };
}
