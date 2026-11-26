import { describe, expect, it } from 'vitest';
import { agendaRows, exportCsv, exportHtml, fileBase } from './agenda-export';
import { addTalk, demoProgram, emptyProgram, nameKey, pinTalk, removeBreak, setTalkSpeakers, type Program, type Talk } from './program-editor';
import { exportProject, importProject } from './project-file';
import { auditSchedule, schedule } from './scheduler';
import { validateSlot } from './slot-validator';
import { fmtRange, parseTime, parseWindows } from './time';

const at = (p: Program, talkId: string, opts = {}) => {
  const pl = schedule(p, opts).placed.find((x) => x.talkId === talkId);
  return pl ? `${p.halls.find((h) => h.id === pl.hallId)!.name} ${fmtRange(pl)}` : null;
};
const talk = (p: Program, id: string) => p.talks.find((t) => t.id === id)!;

/** Небольшая программа для граничных случаев. */
function mini(halls: [string, string][], talks: [string, string, number][], breaks: [number, number][] = []): Program {
  let p: Program = {
    ...emptyProgram(),
    step: 10,
    halls: halls.map(([id, w]) => {
      const r = parseWindows(w);
      if (!r.ok) throw new Error(r.error);
      return { id, name: id, windows: r.windows };
    }),
    breaks: breaks.map(([start, end], i) => ({ id: `b${i}`, title: `Перерыв ${i + 1}`, start, end })),
  };
  for (const [title, who, d] of talks) p = addTalk(p, title, who, d).program;
  return p;
}

describe('демо из приёмки', () => {
  const p = demoProgram();
  const s = schedule(p);

  it('всё размещено, без пересечений по залам, выступающим, перерывам и часам', () => {
    expect(s.unplaced).toEqual([]);
    expect(s.placed).toHaveLength(p.talks.length);
    expect(auditSchedule(p, s)).toEqual([]);
  });

  it('доклады Веры Лебедевой разведены по времени: без учёта занятости второй встал бы одновременно с первым', () => {
    expect(at(p, 't-clinic')).toBe('Зал Б 10:00–10:30');
    expect(at(p, 't-contracts')).toBe('Зал Б 10:30–11:00');
    expect(at(p, 't-contracts', { ignoreSpeakers: true })).toBe('Зал А 10:20–10:50');
    // Без запаса на переход второй доклад стоял бы в другом зале встык: 10:30 в зале А.
    expect(at({ ...p, speakerGap: 0 }, 't-contracts')).toBe('Зал А 10:30–11:00');
  });

  it('общий перерыв соблюдается: без обеда доклад встал бы на 12:10 через перерыв', () => {
    expect(at(p, 't-legal')).toBe('Зал А 13:30–14:00');
    const noLunch = removeBreak(p, 'br-lunch');
    expect(at(noLunch, 't-legal')).toBe('Зал Б 12:10–12:40');
    expect(agendaRows(p, s).some((r) => r.kind === 'break' && r.title === 'Обед' && fmtRange(r) === '12:30–13:30')).toBe(true);
  });

  it('закреплённые открытие и награждение стоят на своих местах, обязательный зал соблюдён', () => {
    expect(at(p, 't-open')).toBe('Зал А 10:00–10:20');
    expect(at(p, 't-awards')).toBe('Зал А 16:00–16:30');
    expect(at(p, 't-farm')).toMatch(/^Зал Б /);
  });

  it('ручной перенос: конфликт с выступающим, за границу дня, в перерыв, не в тот зал', () => {
    const v = (id: string, hall: string, start: string) => validateSlot(p, s.placed, talk(p, id), hall, parseTime(start)!).map((c) => c.text);
    expect(v('t-contracts', 'h-a', '10:20')).toEqual([
      'В «Зал А» в это время «Склад без бумаги» 10:20–11:00',
      'Вера Лебедева выступает в это время: «Голосовой помощник для клиники», Зал Б, 10:00–10:30',
    ]);
    expect(validateSlot(p, s.placed, talk(p, 't-contracts'), 'h-a', 620).map((c) => c.talkId)).toEqual(['t-warehouse', 't-clinic']);
    expect(v('t-awards', 'h-a', '16:40')).toEqual(['«Зал А» работает 10:00–17:00, а доклад шёл бы 16:40–17:10']);
    expect(v('t-legal', 'h-b', '12:20')).toEqual(['Пересекается с перерывом «Обед» 12:30–13:30']);
    expect(v('t-farm', 'h-a', '15:00')).toEqual(['Доклад требует зал «Зал Б»']);
    expect(v('t-contracts', 'h-b', '15:00')).toEqual([]);
  });

  it('стабильность: новый доклад в конце не сдвигает уже размещённые', () => {
    const more = addTalk(p, 'Новый доклад', 'Новый Человек', 30).program;
    const before = new Map(s.placed.map((x) => [x.talkId, `${x.hallId}@${x.start}`]));
    for (const x of schedule(more).placed) if (before.has(x.talkId)) expect(`${x.hallId}@${x.start}`).toBe(before.get(x.talkId));
  });
});

describe('граничные случаи', () => {
  it('закреплённый конфликт: второй закреплённый на занятое место не ставится, причина названа', () => {
    let p = mini([['A', '10:00–12:00']], [['Первый', 'Анна', 30], ['Второй', 'Борис', 30]]);
    p = pinTalk(p, p.talks[0]!.id, { hallId: 'A', start: 600 });
    p = pinTalk(p, p.talks[1]!.id, { hallId: 'A', start: 610 });
    const s = schedule(p);
    expect(s.placed.map((x) => x.talkId)).toEqual([p.talks[0]!.id]);
    expect(s.unplaced[0]!.reason).toBe('Закреплённый слот недоступен: В «A» в это время «Первый» 10:00–10:30');
    expect(s.unplaced[0]!.conflictIds).toEqual([p.talks[0]!.id]);
  });

  it('закреплённый слот одного выступающего в двух залах одновременно', () => {
    let p = mini([['A', '10:00–12:00'], ['B', '10:00–12:00']], [['Раз', 'Вера', 30], ['Два', 'вера ', 30]]);
    expect(p.speakers).toHaveLength(1); // имена сравниваются без регистра и пробелов
    p = pinTalk(p, p.talks[0]!.id, { hallId: 'A', start: 600 });
    p = pinTalk(p, p.talks[1]!.id, { hallId: 'B', start: 600 });
    expect(schedule(p).unplaced[0]!.reason).toBe('Закреплённый слот недоступен: Вера выступает в это время: «Раз», A, 10:00–10:30');
  });

  it('недостаток места: третий доклад не помещается, остальные стоят', () => {
    const p = mini([['A', '10:00–11:00']], [['1', 'a', 30], ['2', 'b', 30], ['3', 'c', 30]]);
    const s = schedule(p);
    expect(s.placed).toHaveLength(2);
    expect(s.unplaced).toEqual([{ talkId: p.talks[2]!.id, reason: 'Не хватает места: в часы работы залов нет свободных 30 мин', conflictIds: [] }]);
  });

  it('доклад длиннее любого интервала с учётом перерыва', () => {
    const p = mini([['A', '10:00–12:00']], [['Длинный', 'a', 90]], [[660, 690]]);
    expect(schedule(p).unplaced[0]!.reason).toBe('90 мин не помещаются в часы работы залов с учётом перерывов');
  });

  it('выступающий занят во всех свободных интервалах', () => {
    let p = mini([['A', '10:00–11:00'], ['B', '10:00–11:00']], [['Первый', 'Вера', 60], ['Второй', 'Вера, Глеб', 60]]);
    p = pinTalk(p, p.talks[0]!.id, { hallId: 'A', start: 600 });
    expect(schedule(p).unplaced[0]!.reason).toBe('Вера: занят(а) во все свободные интервалы залов');
  });

  it('переход между залами: в том же зале встык можно, в другом нужен запас', () => {
    let p = mini([['A', '10:00–12:00'], ['B', '10:00–12:00']], [['Раз', 'Вера', 30], ['Два', 'Вера', 30]]);
    p = { ...pinTalk(p, p.talks[0]!.id, { hallId: 'A', start: 600 }), speakerGap: 10 };
    expect(at(p, p.talks[1]!.id)).toBe('A 10:30–11:00');
    const inB = { ...p, talks: p.talks.map((t, i) => (i === 1 ? { ...t, hallId: 'B' } : t)) };
    expect(at(inB, p.talks[1]!.id)).toBe('B 10:40–11:10');
    const s = schedule(p);
    expect(validateSlot(p, s.placed, p.talks[1]!, 'B', 630).map((c) => c.text)).toEqual(['Вера не успеет перейти: «Раз», A, 10:00–10:30, на переход нужно 10 мин']);
    expect(validateSlot(p, s.placed, p.talks[1]!, 'A', 630)).toEqual([]);
  });

  it('несколько интервалов работы зала: доклад встаёт во второй', () => {
    const p = mini([['A', '10:00–10:20, 14:00–15:00']], [['Доклад', 'a', 30]]);
    expect(at(p, p.talks[0]!.id)).toBe('A 14:00–14:30');
  });

  it('начало по сетке шага: зал открывается в 10:05, шаг 10 → 10:10', () => {
    const p = mini([['A', '10:05–12:00']], [['Доклад', 'a', 30]]);
    expect(at(p, p.talks[0]!.id)).toBe('A 10:10–10:40');
  });
});

describe('время, выступающие, экспорт, файл', () => {
  it('разбор часов работы', () => {
    expect(parseWindows('10:00–13:00, 14:00-18:00')).toEqual({ ok: true, windows: [{ start: 600, end: 780 }, { start: 840, end: 1080 }] });
    expect(parseWindows('9:00 — 12:00; 11:00–13:00')).toEqual({ ok: true, windows: [{ start: 540, end: 780 }] });
    expect(parseWindows('18:00–10:00')).toEqual({ ok: false, error: '«18:00–10:00»: конец должен быть позже начала' });
    expect(parseWindows('с утра')).toEqual({ ok: false, error: '«с утра»: нужен интервал вида 10:00–18:00' });
    expect(parseTime('24:00')).toBe(1440);
    expect(parseTime('24:30')).toBeNull();
    expect(parseTime('9:60')).toBeNull();
  });

  it('выступающие: одно лицо при разном написании, осиротевшие удаляются', () => {
    let p = addTalk(emptyProgram(), 'X', 'Пётр Ёлкин, Анна', 30).program;
    p = addTalk(p, 'Y', '  петр  елкин ', 30).program;
    expect(nameKey('Пётр  Ёлкин')).toBe('петр елкин');
    expect(p.speakers.map((s) => s.name)).toEqual(['Пётр Ёлкин', 'Анна']);
    p = setTalkSpeakers(p, p.talks[0]!.id, 'Пётр Ёлкин');
    expect(p.speakers.map((s) => s.name)).toEqual(['Пётр Ёлкин']);
  });

  it('экспорт: только размещённые доклады и перерывы, HTML экранирован, CSV безопасен', () => {
    let p = mini([['A', '10:00–11:00']], [['<script>alert(1)</script>', 'a', 30], ['=HYPERLINK("x")', 'b', 30], ['Не влез', 'c', 30]], [[700, 720]]);
    p = { ...p, title: 'Демодень <весна>' };
    const s = schedule(p);
    expect(s.unplaced).toHaveLength(1);
    const html = exportHtml(p, s);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('<title>Демодень &lt;весна&gt; — программа</title>');
    expect(html).not.toContain('Не влез');
    const csv = exportCsv(p, s);
    expect(csv.startsWith('﻿Начало;Конец;Зал;Доклад;Выступающие\r\n')).toBe(true);
    expect(csv).toContain(`10:30;11:00;A;"'=HYPERLINK(""x"")";b\r\n`);
    expect(csv).toContain('11:40;12:00;;Перерыв 1;\r\n');
    expect(csv).not.toContain('Не влез');
    expect(fileBase('Демодень весеннего потока')).toBe('demoden-vesennego-potoka');
  });

  it('файл проекта: туда и обратно, битые ссылки и чужая версия отклоняются', () => {
    const p = demoProgram();
    const r = importProject(exportProject(p));
    expect(r.ok && schedule(r.program).placed.length).toBe(p.talks.length);
    const j = JSON.parse(exportProject(p));
    j.program.talks[1].speakerIds = ['s-ghost'];
    j.program.talks[2].pin = { hallId: 'h-x', start: 600 };
    expect(importProject(JSON.stringify(j))).toEqual({
      ok: false,
      errors: ['Доклад «Голосовой помощник для клиники»: выступающий s-ghost не найден', 'Доклад «Проверка договоров с ИИ»: неверный закреплённый слот'],
    });
    expect(importProject(JSON.stringify({ ...JSON.parse(exportProject(p)), version: 2 }))).toEqual({ ok: false, errors: ['Версия формата 2 не поддерживается, нужна 1'] });
    expect(importProject('{')).toEqual({ ok: false, errors: ['Файл повреждён или это не JSON'] });
  });
});

describe('производительность ядра', () => {
  it('300 докладов, 10 залов, 600 выступающих — меньше 200 мс', () => {
    let p: Program = { ...emptyProgram(), step: 5, halls: Array.from({ length: 10 }, (_, i) => ({ id: `h${i}`, name: `Зал ${i}`, windows: [{ start: 540, end: 1260 }] })) };
    const talks: Talk[] = [];
    for (let i = 0; i < 300; i++) talks.push({ id: `t${i}`, title: `Доклад ${i}`, speakerIds: [`s${i % 200}`, `s${200 + (i % 37)}`], duration: 15 + (i % 4) * 10, hallId: null, pin: null });
    p = { ...p, talks, speakers: Array.from({ length: 237 }, (_, i) => ({ id: `s${i}`, name: `Человек ${i}` })), breaks: [{ id: 'b', title: 'Обед', start: 780, end: 840 }] };
    const t0 = performance.now();
    const s = schedule(p);
    const ms = performance.now() - t0;
    expect(auditSchedule(p, s)).toEqual([]);
    expect(ms).toBeLessThan(200);
  });
});
