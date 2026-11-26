import { GAPS, MAX_BREAKS, MAX_DURATION, MAX_HALLS, MAX_SPEAKERS, MAX_TALKS, MIN_DURATION, STEPS, type Break, type Hall, type Program, type Speaker, type Talk } from './program-editor';
import { DAY, mergeIntervals, type Interval } from './time';

// Файл проекта (JSON): сохранение и открытие. Перед заменой проверяется всё: формат, версия,
// уникальность id, ссылки доклад → выступающие и залы, интервалы. Ошибка не трогает текущую программу.

export const FORMAT = 'demo-day-scheduler';
export const VERSION = 1;

export function exportProject(p: Program): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), program: p }, null, 2) + '\n';
}

export type ImportResult = { ok: true; program: Program } | { ok: false; errors: string[] };

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null);
const minute = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= DAY;

export function importProject(text: string): ImportResult {
  let raw: { format?: unknown; version?: unknown; program?: unknown };
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, errors: ['Файл повреждён или это не JSON'] };
  }
  if (!raw || typeof raw !== 'object' || raw.format !== FORMAT) return { ok: false, errors: ['Это не файл программы демодня'] };
  if (raw.version !== VERSION) return { ok: false, errors: [`Версия формата ${String(raw.version)} не поддерживается, нужна ${VERSION}`] };
  return validateProgram(raw.program);
}

export function validateProgram(input: unknown): ImportResult {
  const p = input as Partial<Program> | undefined;
  if (!p || typeof p !== 'object' || !Array.isArray(p.halls) || !Array.isArray(p.talks) || !Array.isArray(p.speakers) || !Array.isArray(p.breaks))
    return { ok: false, errors: ['В файле нет залов, докладов, выступающих или перерывов'] };
  if (p.halls.length > MAX_HALLS || p.talks.length > MAX_TALKS || p.speakers.length > MAX_SPEAKERS || p.breaks.length > MAX_BREAKS)
    return { ok: false, errors: ['Слишком большая программа'] };
  const errors: string[] = [];
  const ids = new Set<string>();
  const id = (v: unknown, what: string) => {
    const s = str(v, 80);
    if (!s) errors.push(`${what}: нет идентификатора`);
    else if (ids.has(s)) errors.push(`${what}: идентификатор ${s} повторяется`);
    else ids.add(s);
    return s ?? '';
  };
  const speakers: Speaker[] = p.speakers.map((x, i) => ({ id: id(x?.id, `Выступающий ${i + 1}`), name: str(x?.name, 80) ?? '' }));
  const halls: Hall[] = p.halls.map((x, i) => {
    const name = str(x?.name, 60) ?? `Зал ${i + 1}`;
    const w = Array.isArray(x?.windows) ? (x.windows as Interval[]) : [];
    const ok = w.every((i2) => minute(i2?.start) && minute(i2?.end) && i2.end > i2.start);
    if (!ok) errors.push(`Зал «${name}»: неверные часы работы`);
    return { id: id(x?.id, `Зал «${name}»`), name, windows: ok ? mergeIntervals(w.map((i2) => ({ start: i2.start, end: i2.end }))) : [] };
  });
  const breaks: Break[] = p.breaks.map((x, i) => {
    const title = str(x?.title, 60) ?? `Перерыв ${i + 1}`;
    if (!minute(x?.start) || !minute(x?.end) || !(x.end > x.start)) errors.push(`Перерыв «${title}»: неверное время`);
    return { id: id(x?.id, `Перерыв «${title}»`), title, start: x?.start ?? 0, end: x?.end ?? 0 };
  });
  const speakerIds = new Set(speakers.map((s) => s.id));
  const hallIds = new Set(halls.map((h) => h.id));
  const talks: Talk[] = p.talks.map((x, i) => {
    const title = str(x?.title, 160) ?? `Доклад ${i + 1}`;
    const tid = id(x?.id, `Доклад «${title}»`);
    const sp = Array.isArray(x?.speakerIds) ? x.speakerIds.filter((s): s is string => typeof s === 'string') : [];
    for (const s of sp) if (!speakerIds.has(s)) errors.push(`Доклад «${title}»: выступающий ${s} не найден`);
    const d = x?.duration;
    if (typeof d !== 'number' || !Number.isInteger(d) || d < MIN_DURATION || d > MAX_DURATION)
      errors.push(`Доклад «${title}»: длительность от ${MIN_DURATION} до ${MAX_DURATION} мин`);
    const hallId = x?.hallId ?? null;
    if (hallId !== null && !hallIds.has(hallId)) errors.push(`Доклад «${title}»: зал ${hallId} не найден`);
    const pin = x?.pin ?? null;
    if (pin !== null && (!hallIds.has(pin?.hallId) || !minute(pin?.start))) errors.push(`Доклад «${title}»: неверный закреплённый слот`);
    return { id: tid, title, speakerIds: sp, duration: d as number, hallId, pin: pin ? { hallId: pin.hallId, start: pin.start } : null };
  });
  const step = STEPS.includes(p.step as (typeof STEPS)[number]) ? (p.step as number) : 10;
  const speakerGap = GAPS.includes(p.speakerGap as (typeof GAPS)[number]) ? (p.speakerGap as number) : 10;
  const date = typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : '2026-12-10';
  if (errors.length) return { ok: false, errors };
  return { ok: true, program: { version: 1, title: str(p.title, 120) || 'Демодень', date, step, speakerGap, speakers, halls, breaks: breaks.sort((a, b) => a.start - b.start), talks, updatedAt: Date.now() } };
}
