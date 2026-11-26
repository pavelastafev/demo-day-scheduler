import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { agendaRows, exportCsv, exportHtml, fileBase, formatDate } from './core/agenda-export';
import {
  addBreak,
  addHall,
  addTalk,
  demoProgram,
  emptyProgram,
  MAX_DURATION,
  MAX_HALLS,
  MAX_TALKS,
  MIN_DURATION,
  patchBreak,
  patchHall,
  patchTalk,
  pinTalk,
  removeBreak,
  removeHall,
  removeTalk,
  reorderTalk,
  setTalkSpeakers,
  speakerNames,
  STEPS,
  GAPS,
  type Hall,
  type Program,
  type Talk,
} from './core/program-editor';
import { exportProject, importProject } from './core/project-file';
import { schedule, type Schedule } from './core/scheduler';
import { validateSlot, type Placement } from './core/slot-validator';
import { fmt, fmtRange, formatWindows, parseTime, parseWindows } from './core/time';
import { usePersistentDraft, type SaveState } from './ui/usePersistentDraft';

const SAVE: Record<SaveState, string> = {
  loading: 'Загрузка…',
  saved: 'Сохранено в этом браузере',
  saving: 'Сохранение…',
  error: 'Не удалось сохранить. Сохраните проект в файл.',
  memory: 'Хранилище браузера недоступно: сохраните проект в файл',
};

function download(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * Ключ раскладки: всё, от чего зависят места и тексты причин. Названия докладов на места не влияют,
 * поэтому правка названия не пересчитывает расписание (в причинах упоминаются только закреплённые).
 */
function layoutKey(p: Program): string {
  return JSON.stringify([
    p.step,
    p.speakerGap,
    p.halls.map((h) => [h.id, h.name, h.windows]),
    p.breaks.map((b) => [b.id, b.title, b.start, b.end]),
    p.speakers.map((x) => [x.id, x.name]),
    p.talks.map((t) => [t.id, t.speakerIds, t.duration, t.hallId, t.pin, t.pin ? t.title : '']),
  ]);
}

/** Сколько докладов сменили место между двумя расписаниями (кроме except). */
function shifted(a: Schedule, b: Schedule, except: string): number {
  const before = new Map(a.placed.map((x) => [x.talkId, `${x.hallId}@${x.start}`]));
  let n = 0;
  for (const x of b.placed) if (x.talkId !== except && before.has(x.talkId) && before.get(x.talkId) !== `${x.hallId}@${x.start}`) n++;
  for (const id of before.keys()) if (id !== except && !b.placed.some((x) => x.talkId === id)) n++;
  return n;
}

export function App() {
  const d = usePersistentDraft(() => emptyProgram(), 'demo-day-scheduler');
  const { draft: program, update, latestRef } = d;
  const loading = d.save === 'loading';
  const key = useMemo(() => layoutKey(program), [program]);
  // Места, которые не изменились, остаются теми же объектами: memo-строки и блоки сетки не перерисовываются.
  const prevPlaced = useRef(new Map<string, Placement>());
  const sched = useMemo(() => {
    const s = schedule(program);
    const prev = prevPlaced.current;
    const placed = s.placed.map((x) => {
      const o = prev.get(x.talkId);
      return o && o.hallId === x.hallId && o.start === x.start && o.end === x.end && o.pinned === x.pinned ? o : x;
    });
    prevPlaced.current = new Map(placed.map((x) => [x.talkId, x]));
    return { ...s, placed };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ text: string; prev: Program } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const focusRef = useRef<string | null>(null);
  const [, tick] = useState(0);
  const goto = useCallback((sel: string) => {
    focusRef.current = sel;
    tick((n) => n + 1);
  }, []);
  const openMove = useCallback((id: string) => (setMoving(id), goto('#mv-hall')), [goto]);

  useEffect(() => {
    if (d.external) setNotice('Программа обновлена из другой вкладки');
  }, [d.external]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 7000);
    return () => window.clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    if (!focusRef.current) return;
    const sel = focusRef.current;
    focusRef.current = null;
    const go = () => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el || document.activeElement === el) return;
      el.focus();
      el.scrollIntoView({ block: 'nearest' });
    };
    go();
    // Перенос по Enter удаляет поле, в котором нажата клавиша. В проверке из чистой распаковки примерно
    // в одном прогоне из десяти фокус после этого оказывался не на блоке: повторяем на следующем кадре.
    requestAnimationFrame(go);
  });
  useEffect(() => {
    if (moving && !program.talks.some((t) => t.id === moving)) setMoving(null);
  }, [moving, program.talks]);

  const replace = (next: Program, text: string) => {
    const prev = latestRef.current;
    if (prev.talks.length || prev.halls.length) setUndo({ text, prev });
    setMoving(null);
    update(() => next);
  };

  const doImport = async (f: File | undefined) => {
    if (!f) return;
    const r = importProject(await f.text());
    if (!r.ok) {
      setErrors([`«${f.name}» не открыт, текущая программа не изменена:`, ...r.errors]);
      return;
    }
    setErrors([]);
    replace(r.program, `Открыт «${f.name}»`);
    setNotice(`Открыт проект: докладов ${r.program.talks.length}, залов ${r.program.halls.length}`);
  };

  const exportAgenda = (kind: 'html' | 'csv') => {
    const base = fileBase(program.title);
    if (kind === 'html') download(`${base}-programma.html`, exportHtml(program, sched), 'text/html');
    else download(`${base}-programma.csv`, exportCsv(program, sched), 'text/csv');
    setNotice(sched.unplaced.length ? `Программа скачана. Не вошли неразмещённые доклады: ${sched.unplaced.length}` : 'Программа скачана');
  };

  const applyMove = (talk: Talk, hallId: string, start: number) => {
    const prev = latestRef.current;
    const next = pinTalk(prev, talk.id, { hallId, start });
    const n = shifted(schedule(prev), schedule(next), talk.id);
    setUndo({ text: `«${talk.title}» перенесён`, prev });
    update(() => next);
    setMoving(null);
    const hall = prev.halls.find((h) => h.id === hallId)?.name ?? '';
    setNotice(`«${talk.title}» закреплён: ${hall}, ${fmt(start)}.${n ? ` Сдвинулись другие доклады: ${n}` : ''}`);
    goto(`[data-slot="${talk.id}"]`);
  };

  const talksById = useMemo(() => new Map(program.talks.map((t) => [t.id, t])), [program.talks]);
  const namesKey = program.speakers.map((x) => x.name).join('\u0001') + '\u0002' + program.talks.map((t) => t.speakerIds.join(',')).join(';');
  const namesById = useMemo(
    () => new Map(program.talks.map((t) => [t.id, speakerNames(program, t).join(', ')])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [namesKey],
  );
  const movingTalk = moving ? talksById.get(moving) ?? null : null;
  const placed = sched.placed.length;
  const total = program.talks.length;

  return (
    <div className="app">
      <header className="app__header">
        <div>
          <h1>Конструктор расписания демодня</h1>
          <p className="muted">Доклады, залы и перерывы → черновик программы с проверкой залов и выступающих → программа для участников.</p>
        </div>
        <div className="toolbar">
          <button type="button" className="btn" disabled={loading} onClick={() => replace(demoProgram(), 'Загружено демо')}>
            Загрузить демо
          </button>
          <button type="button" className="btn" disabled={loading} onClick={() => replace(emptyProgram(), 'Начата новая программа')}>
            Новая программа
          </button>
          <button type="button" className="btn" onClick={() => download(`${fileBase(program.title)}.demoday.json`, exportProject(program), 'application/json')}>
            Сохранить проект
          </button>
          <button type="button" className="btn" disabled={loading} onClick={() => fileRef.current?.click()}>
            Открыть проект
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden data-testid="import-input" onChange={(e) => (void doImport(e.target.files?.[0]), (e.target.value = ''))} />
          <button type="button" className="btn btn--primary" disabled={!placed} onClick={() => exportAgenda('html')}>
            Программа HTML
          </button>
          <button type="button" className="btn" disabled={!placed} onClick={() => exportAgenda('csv')}>
            Программа CSV
          </button>
        </div>
      </header>

      <div className="statusbar">
        <span className={`save save--${d.save}`} role="status" data-testid="save-state">
          {SAVE[d.save]}
        </span>
        {notice ? (
          <span className="notice" role="status" data-testid="notice">
            {notice}
          </span>
        ) : null}
      </div>
      {errors.length ? (
        <ul className="errors" role="alert" data-testid="import-errors">
          {errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      ) : null}
      {d.conflict ? (
        <div className="banner" role="alert" data-testid="conflict">
          <p>Программу изменили в другой вкладке.</p>
          <button type="button" className="btn" onClick={d.takeTheirs}>
            Взять версию из другой вкладки
          </button>
          <button type="button" className="btn btn--primary" onClick={d.keepMine}>
            Оставить мою
          </button>
        </div>
      ) : null}
      {d.recover ? (
        <div className="banner" role="alert" data-testid="recover">
          <p>Найдены несохранённые правки из закрытой вкладки, но программа с тех пор менялась.</p>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              const r = d.recover!;
              d.setRecover(null);
              replace(r, 'Восстановлены несохранённые правки');
            }}
          >
            Восстановить мои правки
          </button>
          <button type="button" className="btn" onClick={d.dismissRecover}>
            Отбросить
          </button>
        </div>
      ) : null}
      {undo ? (
        <div className="toast" role="status">
          <span>{undo.text}</span>
          <button type="button" className="btn" data-testid="undo" onClick={() => (update(() => undo.prev), setUndo(null), setMoving(null))}>
            Вернуть
          </button>
          <button type="button" className="btn btn--ghost" aria-label="Закрыть" onClick={() => setUndo(null)}>
            ✕
          </button>
        </div>
      ) : null}

      <section className="panel quick narrow-only" aria-label="Краткий итог" data-testid="quick">
        <p>
          Размещено {placed} из {total}.{' '}
          {sched.unplaced.length ? <strong className="bad">Не размещено: {sched.unplaced.length}.</strong> : total ? 'Конфликтов нет.' : null}
        </p>
        <a href="#schedule" onClick={(e) => (e.preventDefault(), goto('#schedule'))}>
          К расписанию
        </a>
      </section>

      <main className="layout layout--plan">
        <fieldset className="editor" disabled={loading} aria-busy={loading}>
          <legend className="visually-hidden">Данные программы</legend>
          <DayPanel program={program} update={update} />
          <HallsPanel halls={program.halls} update={update} setUndo={setUndo} latestRef={latestRef} />
          <BreaksPanel program={program} update={update} />
          <TalksPanel program={program} sched={sched} update={update} onMove={openMove} />
        </fieldset>

        <section className="panel schedule" id="schedule" tabIndex={-1} aria-labelledby="sch-h">
          <h2 id="sch-h">Расписание</h2>
          {movingTalk ? (
            <MovePanel key={movingTalk.id} program={program} sched={sched} talk={movingTalk} onApply={applyMove} onCancel={() => (setMoving(null), goto(`[data-slot="${movingTalk.id}"]`))} />
          ) : null}
          <Check program={program} sched={sched} onMove={openMove} />
          <Grid halls={program.halls} breaks={program.breaks} placed={sched.placed} talks={talksById} names={namesById} onPick={openMove} movingId={moving} />
          <Agenda program={program} sched={sched} />
        </section>
      </main>
    </div>
  );
}

type Update = (f: (p: Program) => Program) => void;

function DayPanel({ program, update }: { program: Program; update: Update }) {
  return (
    <section className="panel" aria-labelledby="day-h">
      <h2 id="day-h">Демодень</h2>
      <div className="row">
        <div className="field field--grow">
          <label htmlFor="title">Название</label>
          <input id="title" value={program.title} maxLength={120} onChange={(e) => update((p) => ({ ...p, title: e.target.value }))} />
        </div>
        <div className="field">
          <label htmlFor="date">Дата</label>
          <input id="date" type="date" value={program.date} onChange={(e) => e.target.value && update((p) => ({ ...p, date: e.target.value }))} />
        </div>
        <div className="field">
          <label htmlFor="step">Шаг начала</label>
          <select id="step" value={program.step} onChange={(e) => update((p) => ({ ...p, step: Number(e.target.value) }))}>
            {STEPS.map((s) => (
              <option key={s} value={s}>
                {s} мин
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="gap">Переход между залами</label>
          <select id="gap" value={program.speakerGap} onChange={(e) => update((p) => ({ ...p, speakerGap: Number(e.target.value) }))} aria-describedby="gap-hint">
            {GAPS.map((s) => (
              <option key={s} value={s}>
                {s ? `${s} мин` : 'не нужен'}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="muted small" id="gap-hint">
        Переход — запас времени выступающему между докладами в разных залах. В том же зале доклады могут идти встык.
      </p>
    </section>
  );
}

function HallRow({ hall, update, onRemove }: { hall: Hall; update: Update; onRemove: () => void }) {
  const formatted = formatWindows(hall.windows);
  const [text, setText] = useState(formatted);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(formatted);
  }, [formatted, focused]);
  const r = parseWindows(text);
  const errId = `hall-err-${hall.id}`;
  return (
    <li className="hall" data-testid="hall">
      <input aria-label="Название зала" value={hall.name} maxLength={60} onChange={(e) => update((p) => patchHall(p, hall.id, { name: e.target.value }))} />
      <div className="hall__hours">
        <input
          aria-label={`Часы работы: ${hall.name}`}
          value={text}
          aria-invalid={!r.ok || undefined}
          aria-describedby={!r.ok ? errId : undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            setText(e.target.value);
            const v = parseWindows(e.target.value);
            if (v.ok) update((p) => patchHall(p, hall.id, { windows: v.windows }));
          }}
        />
        {!r.ok ? (
          <span className="field-error" id={errId}>
            {r.error}. Расписание считается по последним верным часам.
          </span>
        ) : null}
      </div>
      <button type="button" className="btn btn--ghost" aria-label={`Удалить зал ${hall.name}`} onClick={onRemove}>
        ✕
      </button>
    </li>
  );
}

function HallsPanel({
  halls,
  update,
  setUndo,
  latestRef,
}: {
  halls: Hall[];
  update: Update;
  setUndo: (u: { text: string; prev: Program }) => void;
  latestRef: React.MutableRefObject<Program>;
}) {
  const [name, setName] = useState('');
  const [hours, setHours] = useState('10:00–18:00');
  const r = parseWindows(hours);
  return (
    <section className="panel" aria-labelledby="halls-h">
      <h2 id="halls-h">Залы</h2>
      <p className="muted small">Часы работы через запятую, если есть окна: «10:00–13:00, 14:00–18:00».</p>
      <ul className="list">
        {halls.map((h) => (
          <HallRow
            key={h.id}
            hall={h}
            update={update}
            onRemove={() => {
              setUndo({ text: `Зал «${h.name}» удалён`, prev: latestRef.current });
              update((p) => removeHall(p, h.id));
            }}
          />
        ))}
      </ul>
      {!halls.length ? <p className="empty">Добавьте хотя бы один зал или загрузите демо.</p> : null}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || !r.ok || halls.length >= MAX_HALLS) return;
          update((p) => addHall(p, name, r.windows));
          setName('');
        }}
      >
        <div className="field field--grow">
          <label htmlFor="hall-name">Новый зал</label>
          <input id="hall-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Например, Малый зал" />
        </div>
        <div className="field">
          <label htmlFor="hall-hours">Часы работы</label>
          <input id="hall-hours" value={hours} onChange={(e) => setHours(e.target.value)} aria-invalid={!r.ok || undefined} aria-describedby={!r.ok ? 'hall-hours-err' : undefined} />
        </div>
        <button type="submit" className="btn" disabled={!name.trim() || !r.ok}>
          Добавить зал
        </button>
      </form>
      {!r.ok ? (
        <p className="field-error" id="hall-hours-err">
          {r.error}
        </p>
      ) : null}
    </section>
  );
}

function TimeField({ id, label, value, onValid }: { id: string; label: string; value: number; onValid: (m: number) => void }) {
  return (
    <div className="field field--time">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="time"
        step={300}
        value={fmt(value)}
        onChange={(e) => {
          const m = parseTime(e.target.value);
          if (m !== null) onValid(m);
        }}
      />
    </div>
  );
}

function BreaksPanel({ program, update }: { program: Program; update: Update }) {
  const [title, setTitle] = useState('Перерыв');
  const [start, setStart] = useState(13 * 60);
  const [end, setEnd] = useState(14 * 60);
  return (
    <section className="panel" aria-labelledby="br-h">
      <h2 id="br-h">Общие перерывы</h2>
      <p className="muted small">Перерыв действует во всех залах: доклады его не пересекают.</p>
      <ul className="list">
        {program.breaks.map((b) => (
          <BreakRow key={b.id} brk={b} update={update} />
        ))}
      </ul>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim() || end <= start) return;
          update((p) => addBreak(p, title, start, end));
        }}
      >
        <div className="field field--grow">
          <label htmlFor="nbr-title">Новый перерыв</label>
          <input id="nbr-title" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <TimeField id="nbr-start" label="С" value={start} onValid={setStart} />
        <TimeField id="nbr-end" label="До" value={end} onValid={setEnd} />
        <button type="submit" className="btn" disabled={!title.trim() || end <= start}>
          Добавить перерыв
        </button>
      </form>
      {end <= start ? <p className="field-error">Конец перерыва должен быть позже начала</p> : null}
    </section>
  );
}

/**
 * Строка перерыва. Время правится через черновик: перенос перерыва на час позже требует сначала
 * сдвинуть конец, иначе начало окажется позже конца. В модель попадает только верная пара.
 */
function BreakRow({ brk: b, update }: { brk: Program['breaks'][number]; update: Update }) {
  const [start, setStart] = useState(fmt(b.start));
  const [end, setEnd] = useState(fmt(b.end));
  useEffect(() => setStart(fmt(b.start)), [b.start]);
  useEffect(() => setEnd(fmt(b.end)), [b.end]);
  const s = parseTime(start);
  const e = parseTime(end);
  const bad = s === null || e === null || e <= s;
  const commit = (ns: string, ne: string) => {
    const a = parseTime(ns);
    const z = parseTime(ne);
    if (a !== null && z !== null && z > a) update((p) => patchBreak(p, b.id, { start: a, end: z }));
  };
  const errId = `br-err-${b.id}`;
  return (
    <li className="break-row" data-testid="break">
      <div className="row">
        <div className="field field--grow">
          <label htmlFor={`brt-${b.id}`}>Перерыв</label>
          <input id={`brt-${b.id}`} value={b.title} maxLength={60} onChange={(ev) => update((p) => patchBreak(p, b.id, { title: ev.target.value }))} />
        </div>
        <div className="field field--time">
          <label htmlFor={`brs-${b.id}`}>С</label>
          <input
            id={`brs-${b.id}`}
            type="time"
            step={300}
            value={start}
            aria-invalid={bad || undefined}
            aria-describedby={bad ? errId : undefined}
            onChange={(ev) => (setStart(ev.target.value), commit(ev.target.value, end))}
          />
        </div>
        <div className="field field--time">
          <label htmlFor={`bre-${b.id}`}>До</label>
          <input
            id={`bre-${b.id}`}
            type="time"
            step={300}
            value={end}
            aria-invalid={bad || undefined}
            aria-describedby={bad ? errId : undefined}
            onChange={(ev) => (setEnd(ev.target.value), commit(start, ev.target.value))}
          />
        </div>
        <button type="button" className="btn btn--ghost" aria-label={`Удалить перерыв ${b.title}`} onClick={() => update((p) => removeBreak(p, b.id))}>
          ✕
        </button>
      </div>
      {bad ? (
        <p className="field-error" id={errId}>
          Конец перерыва должен быть позже начала. Расписание считается по {fmtRange(b)}.
        </p>
      ) : null}
    </li>
  );
}

/**
 * Длительность через черновик: при наборе «45» поверх «30» промежуточное «4» меньше минимума,
 * и управляемое поле откатывалось к 30 — набрать число с клавиатуры было нельзя.
 */
function DurationInput({ talkId, value, update }: { talkId: string; value: number; update: Update }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  const v = Number(text);
  const ok = /^\d+$/.test(text) && v >= MIN_DURATION && v <= MAX_DURATION;
  const errId = `td-err-${talkId}`;
  return (
    <div className="field field--num">
      <label htmlFor={`td-${talkId}`}>Минут</label>
      <input
        id={`td-${talkId}`}
        type="number"
        min={MIN_DURATION}
        max={MAX_DURATION}
        step={5}
        value={text}
        aria-invalid={!ok || undefined}
        aria-describedby={!ok ? errId : undefined}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (/^\d+$/.test(e.target.value) && n >= MIN_DURATION && n <= MAX_DURATION && n !== value) update((p) => patchTalk(p, talkId, { duration: n }));
        }}
      />
      {!ok ? (
        <span className="field-error" id={errId}>
          {MIN_DURATION}–{MAX_DURATION} мин, в расписании {value}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Выступающие применяются сразу при вводе: раньше — только при уходе из поля, и имена,
 * набранные перед закрытием вкладки, терялись. Пока поле в фокусе, текст не переписывается.
 */
function SpeakersInput({ talkId, current, update }: { talkId: string; current: string; update: Update }) {
  const [text, setText] = useState(current);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(current);
  }, [current, focused]);
  const commit = (v: string) => update((p) => setTalkSpeakers(p, talkId, v));
  return (
    <div className="field field--grow">
      <label htmlFor={`sp-${talkId}`}>Выступающие</label>
      <input
        id={`sp-${talkId}`}
        value={text}
        maxLength={300}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => (setText(e.target.value), commit(e.target.value))}
      />
    </div>
  );
}

function TalksPanel({ program, sched, update, onMove }: { program: Program; sched: Schedule; update: Update; onMove: (id: string) => void }) {
  const [title, setTitle] = useState('');
  const [who, setWho] = useState('');
  const [dur, setDur] = useState('30');
  const [hall, setHall] = useState('');
  const where = useMemo(() => new Map(sched.placed.map((x) => [x.talkId, x])), [sched.placed]);
  const unplaced = useMemo(() => new Set(sched.unplaced.map((x) => x.talkId)), [sched.unplaced]);
  const names = useMemo(() => new Map(program.talks.map((t) => [t.id, speakerNames(program, t).join(', ')])), [program]);
  const d = Number(dur);
  const durOk = Number.isInteger(d) && d >= MIN_DURATION && d <= MAX_DURATION;
  return (
    <section className="panel" aria-labelledby="talks-h">
      <h2 id="talks-h">Доклады</h2>
      <p className="muted small">Порядок списка — порядок размещения: выше в списке — раньше получает место.</p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim() || !durOk || program.talks.length >= MAX_TALKS) return;
          update((p) => addTalk(p, title, who, d, hall || null).program);
          setTitle('');
          setWho('');
          (document.getElementById('nt-title') as HTMLInputElement | null)?.focus();
        }}
      >
        <div className="field field--grow">
          <label htmlFor="nt-title">Новый доклад</label>
          <input id="nt-title" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field field--grow">
          <label htmlFor="nt-who">Выступающие через запятую</label>
          <input id="nt-who" value={who} maxLength={300} onChange={(e) => setWho(e.target.value)} />
        </div>
        <div className="field field--num">
          <label htmlFor="nt-dur">Минут</label>
          <input
            id="nt-dur"
            inputMode="numeric"
            value={dur}
            maxLength={3}
            onChange={(e) => setDur(e.target.value)}
            aria-invalid={!durOk || undefined}
            aria-describedby={!durOk ? 'nt-dur-err' : undefined}
          />
        </div>
        <div className="field">
          <label htmlFor="nt-hall">Зал</label>
          <select id="nt-hall" value={hall} onChange={(e) => setHall(e.target.value)}>
            <option value="">любой</option>
            {program.halls.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn btn--primary" disabled={!title.trim() || !durOk} data-testid="add-talk">
          Добавить доклад
        </button>
      </form>
      {!durOk ? (
        <p className="field-error" id="nt-dur-err">
          Длительность — целое число минут от {MIN_DURATION} до {MAX_DURATION}
        </p>
      ) : null}
      <ol className="list talks">
        {program.talks.map((t, i) => (
          <TalkRow
            key={t.id}
            talk={t}
            index={i}
            last={i === program.talks.length - 1}
            halls={program.halls}
            names={names.get(t.id) ?? ''}
            update={update}
            placement={where.get(t.id)}
            isUnplaced={unplaced.has(t.id)}
            onMove={onMove}
          />
        ))}
      </ol>
    </section>
  );
}

const TalkRow = memo(function TalkRow(props: {
  talk: Talk;
  index: number;
  last: boolean;
  halls: Hall[];
  names: string;
  update: Update;
  placement: Placement | undefined;
  isUnplaced: boolean;
  onMove: (id: string) => void;
}) {
  const { talk: t, update, placement: pl } = props;
  const hallName = (id: string) => props.halls.find((h) => h.id === id)?.name ?? '?';
  return (
    <li className={`talk ${props.isUnplaced ? 'talk--bad' : ''}`} data-testid="talk" data-talk-id={t.id}>
      <div className="row">
        <span className="talk__n" aria-hidden="true">
          {props.index + 1}
        </span>
        <div className="field field--grow">
          <label htmlFor={`tt-${t.id}`}>Доклад</label>
          <input id={`tt-${t.id}`} value={t.title} maxLength={160} onChange={(e) => update((p) => patchTalk(p, t.id, { title: e.target.value }))} />
        </div>
        <SpeakersInput talkId={t.id} current={props.names} update={update} />
        <DurationInput talkId={t.id} value={t.duration} update={update} />
        <div className="field">
          <label htmlFor={`th-${t.id}`}>Зал</label>
          <select id={`th-${t.id}`} value={t.hallId ?? ''} onChange={(e) => update((p) => patchTalk(p, t.id, { hallId: e.target.value || null }))}>
            <option value="">любой</option>
            {props.halls.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="row talk__foot">
        <span className={`talk__where ${props.isUnplaced ? 'bad' : ''}`} data-testid="talk-where">
          {pl ? `${hallName(pl.hallId)}, ${fmtRange(pl)}` : 'не размещён'}
          {t.pin ? ' · закреплён' : ''}
        </span>
        <button type="button" className="btn" onClick={() => props.onMove(t.id)} aria-label={`Перенести «${t.title}»`}>
          Перенести…
        </button>
        {t.pin ? (
          <button type="button" className="btn" onClick={() => update((p) => pinTalk(p, t.id, null))} aria-label={`Открепить «${t.title}»`}>
            Открепить
          </button>
        ) : null}
        <button type="button" className="btn btn--ghost" disabled={props.index === 0} aria-label={`Выше: «${t.title}»`} onClick={() => update((p) => reorderTalk(p, t.id, -1))}>
          ↑
        </button>
        <button type="button" className="btn btn--ghost" disabled={props.last} aria-label={`Ниже: «${t.title}»`} onClick={() => update((p) => reorderTalk(p, t.id, 1))}>
          ↓
        </button>
        <button type="button" className="btn btn--ghost" aria-label={`Удалить «${t.title}»`} onClick={() => update((p) => removeTalk(p, t.id))}>
          ✕
        </button>
      </div>
    </li>
  );
});

function MovePanel({ program, sched, talk, onApply, onCancel }: { program: Program; sched: Schedule; talk: Talk; onApply: (t: Talk, hallId: string, start: number) => void; onCancel: () => void }) {
  const cur = sched.placed.find((x) => x.talkId === talk.id);
  const firstHall = talk.hallId ?? program.halls[0]?.id ?? '';
  const [hallId, setHallId] = useState(cur?.hallId ?? firstHall);
  const hall = program.halls.find((h) => h.id === hallId);
  const [time, setTime] = useState(fmt(cur?.start ?? hall?.windows[0]?.start ?? 600));
  const start = parseTime(time);
  const conflicts = start === null ? [] : validateSlot(program, sched.placed, talk, hallId, start);
  const ok = start !== null && hallId && !conflicts.length;
  return (
    <form
      className="mover"
      data-testid="move-panel"
      aria-labelledby="mv-h"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onApply(talk, hallId, start!);
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <h3 id="mv-h">Перенос «{talk.title}»</h3>
      <p className="muted small">
        Сейчас: {cur ? `${program.halls.find((h) => h.id === cur.hallId)?.name}, ${fmtRange(cur)}` : 'не размещён'}. После переноса доклад закрепляется, остальные
        перестраиваются вокруг него.
      </p>
      <div className="row">
        <div className="field">
          <label htmlFor="mv-hall">Зал</label>
          <select id="mv-hall" value={hallId} onChange={(e) => setHallId(e.target.value)}>
            {program.halls.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} ({formatWindows(h.windows)})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="mv-time">Начало</label>
          <input id="mv-time" type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} aria-describedby="mv-check" />
        </div>
        <button type="submit" className="btn btn--primary" disabled={!ok} data-testid="move-ok">
          Перенести и закрепить
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Отмена
        </button>
      </div>
      <div id="mv-check" aria-live="polite" data-testid="move-check">
        {start === null ? (
          <p className="field-error">Укажите время начала</p>
        ) : conflicts.length ? (
          <ul className="conflicts" data-testid="move-conflicts">
            {conflicts.map((c, i) => (
              <li key={i}>{c.text}</li>
            ))}
          </ul>
        ) : (
          <p className="ok">
            Свободно: {hall?.name}, {fmtRange({ start, end: start + talk.duration })}
          </p>
        )}
      </div>
      <ConflictHighlight ids={conflicts.map((c) => c.talkId).filter((x): x is string => !!x)} />
    </form>
  );
}

/** Подсветка конфликтующих докладов в сетке: атрибут на блоках, без перерисовки сетки. */
function ConflictHighlight({ ids }: { ids: string[] }) {
  const key = ids.join(',');
  useEffect(() => {
    const els = key ? key.split(',').map((id) => document.querySelector(`[data-slot="${id}"]`)).filter(Boolean) : [];
    for (const el of els) el!.setAttribute('data-conflict', 'true');
    return () => {
      for (const el of els) el!.removeAttribute('data-conflict');
    };
  }, [key]);
  return null;
}

function Check({ program, sched, onMove }: { program: Program; sched: Schedule; onMove: (id: string) => void }) {
  if (!program.talks.length) return <p className="empty">Добавьте доклады или загрузите демо.</p>;
  if (!sched.unplaced.length)
    return (
      <p className="ok" data-testid="check">
        Программа собрана без конфликтов: размещено {sched.placed.length} из {program.talks.length}.
      </p>
    );
  return (
    <div className="unplaced" data-testid="check">
      <p>
        <strong>
          Не размещено: {sched.unplaced.length} из {program.talks.length}.
        </strong>{' '}
        В программу для участников они не попадут.
      </p>
      <ul>
        {sched.unplaced.map((u) => {
          const t = program.talks.find((x) => x.id === u.talkId)!;
          return (
            <li key={u.talkId} data-testid="unplaced">
              <strong>«{t.title}»</strong> — {u.reason}{' '}
              <button type="button" className="btn" onClick={() => onMove(t.id)}>
                Поставить вручную…
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SCALE = 2; // px на минуту: 30-минутный доклад вмещает время, название и выступающих

const SlotButton = memo(function SlotButton({ p, top, hall, title, who, moving, onPick }: { p: Placement; top: number; hall: string; title: string; who: string; moving: boolean; onPick: (id: string) => void }) {
  return (
    <button
      type="button"
      className={`slot ${p.pinned ? 'slot--pinned' : ''} ${moving ? 'slot--moving' : ''}`}
      style={{ top, height: Math.max(18, (p.end - p.start) * SCALE - 2) }}
      data-slot={p.talkId}
      data-testid="slot"
      aria-label={`${fmtRange(p)}, ${hall}: «${title}»${p.pinned ? ', закреплён' : ''}. Перенести`}
      onClick={() => onPick(p.talkId)}
    >
      <span className="slot__time">
        {fmtRange(p)}
        {p.pinned ? ' · закреплён' : ''}
      </span>
      <span className="slot__title">{title}</span>
      <span className="slot__who">{who}</span>
    </button>
  );
});

const Grid = memo(function Grid({
  halls,
  breaks,
  placed,
  talks,
  names,
  onPick,
  movingId,
}: {
  halls: Hall[];
  breaks: Program['breaks'];
  placed: Placement[];
  talks: Map<string, Talk>;
  names: Map<string, string>;
  onPick: (id: string) => void;
  movingId: string | null;
}) {
  const bounds = useMemo(() => {
    const xs = [...halls.flatMap((h) => h.windows), ...breaks];
    if (!xs.length) return null;
    const lo = Math.floor(Math.min(...xs.map((x) => x.start)) / 60) * 60;
    const hi = Math.ceil(Math.max(...xs.map((x) => x.end)) / 60) * 60;
    return { lo, hi };
  }, [halls, breaks]);
  if (!halls.length || !bounds) return null;
  const { lo, hi } = bounds;
  const y = (m: number) => (m - lo) * SCALE;
  const hours: number[] = [];
  for (let h = lo; h <= hi; h += 60) hours.push(h);
  return (
    <div className="grid-wrap" role="region" aria-label="Сетка расписания" tabIndex={0}>
      <div className="grid" style={{ gridTemplateColumns: `3.2rem repeat(${halls.length}, minmax(9rem, 1fr))` }}>
        <div className="grid__corner" />
        {halls.map((h) => (
          <div key={h.id} className="grid__hall">
            {h.name}
          </div>
        ))}
        <div className="grid__axis" style={{ height: y(hi) }}>
          {hours.map((h) => (
            <span key={h} style={{ top: y(h) }}>
              {fmt(h)}
            </span>
          ))}
        </div>
        {halls.map((h) => (
          <div key={h.id} className="grid__col" style={{ height: y(hi) }} data-hall={h.name}>
            {/* закрытое время зала */}
            {closed(h, lo, hi).map((c, i) => (
              <div key={i} className="grid__closed" style={{ top: y(c.start), height: (c.end - c.start) * SCALE }} />
            ))}
            {breaks.map((b) => (
              <div key={b.id} className="grid__break" style={{ top: y(b.start), height: (b.end - b.start) * SCALE }}>
                {b.title}
              </div>
            ))}
            {placed
              .filter((p) => p.hallId === h.id)
              .map((p) => (
                <SlotButton
                  key={p.talkId}
                  p={p}
                  top={y(p.start)}
                  hall={h.name}
                  title={talks.get(p.talkId)!.title}
                  who={names.get(p.talkId) ?? ''}
                  moving={movingId === p.talkId}
                  onPick={onPick}
                />
              ))}
          </div>
        ))}
      </div>
    </div>
  );
});

function closed(h: Hall, lo: number, hi: number) {
  const out: { start: number; end: number }[] = [];
  let t = lo;
  for (const w of h.windows) {
    if (w.start > t) out.push({ start: t, end: w.start });
    t = Math.max(t, w.end);
  }
  if (t < hi) out.push({ start: t, end: hi });
  return out;
}

function Agenda({ program, sched }: { program: Program; sched: Schedule }) {
  // Список строится только у открытого блока: 300 строк на каждое нажатие клавиши не нужны.
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => (open ? agendaRows(program, sched) : []), [open, program, sched]);
  if (!sched.placed.length) return null;
  return (
    <details className="agenda" data-testid="agenda" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Программа для участников ({formatDate(program.date)})</summary>
      <ol>
        {rows.map((r, i) =>
          r.kind === 'talk' ? (
            <li key={i}>
              <span className="agenda__time">{fmtRange(r)}</span> · {r.hall} · <strong>{r.title}</strong>
              {r.speakers ? <span className="muted"> — {r.speakers}</span> : null}
            </li>
          ) : (
            <li key={i} className="agenda__break">
              <span className="agenda__time">{fmtRange(r)}</span> · {r.title}
            </li>
          ),
        )}
      </ol>
    </details>
  );
}
