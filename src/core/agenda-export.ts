import { speakerNames, type Program } from './program-editor';
import type { Schedule } from './scheduler';
import { fmt, fmtRange } from './time';

// Модуль agenda-export: публичная программа из той же модели, что и календарь организатора.
// В программу попадают только размещённые доклады и перерывы. Неразмещённые видны лишь организатору.

export type AgendaRow =
  | { kind: 'talk'; start: number; end: number; hall: string; title: string; speakers: string; talkId: string }
  | { kind: 'break'; start: number; end: number; title: string };

/** Строки программы по времени, при равном времени — в порядке залов. */
export function agendaRows(p: Program, s: Schedule): AgendaRow[] {
  const hallOrder = new Map(p.halls.map((h, i) => [h.id, i]));
  const talks = new Map(p.talks.map((t) => [t.id, t]));
  const rows: (AgendaRow & { order: number })[] = [];
  for (const pl of s.placed) {
    const t = talks.get(pl.talkId);
    if (!t) continue;
    rows.push({
      kind: 'talk',
      start: pl.start,
      end: pl.end,
      hall: p.halls.find((h) => h.id === pl.hallId)?.name ?? '',
      title: t.title,
      speakers: speakerNames(p, t).join(', '),
      talkId: t.id,
      order: hallOrder.get(pl.hallId) ?? 99,
    });
  }
  for (const b of p.breaks) rows.push({ kind: 'break', start: b.start, end: b.end, title: b.title, order: -1 });
  return rows.sort((a, b) => a.start - b.start || a.order - b.order).map(({ order: _o, ...r }) => r as AgendaRow);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long', timeZone: 'UTC' }).format(d);
}

/** Самостоятельная HTML-страница программы: без скриптов и внешних ресурсов, печатается на A4. */
export function exportHtml(p: Program, s: Schedule): string {
  const rows = agendaRows(p, s)
    .map((r) =>
      r.kind === 'talk'
        ? `<tr><td class="t">${fmtRange(r)}</td><td>${esc(r.hall)}</td><td><strong>${esc(r.title)}</strong>${r.speakers ? `<br><span>${esc(r.speakers)}</span>` : ''}</td></tr>`
        : `<tr class="br"><td class="t">${fmtRange(r)}</td><td colspan="2">${esc(r.title)}</td></tr>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)} — программа</title>
<style>
body{font-family:system-ui,sans-serif;margin:2rem auto;max-width:48rem;padding:0 1rem;color:#16201c}
h1{margin:0 0 .25rem}p.d{margin:0 0 1.5rem;color:#4a5a54}
table{width:100%;border-collapse:collapse}td{padding:.5rem .6rem;border-bottom:1px solid #d6dfdb;vertical-align:top}
td.t{white-space:nowrap;font-variant-numeric:tabular-nums;width:7.5rem}tr.br td{background:#f1f4f2;color:#4a5a54;font-style:italic}
span{color:#4a5a54}@media print{body{margin:0}}
</style>
</head>
<body>
<h1>${esc(p.title)}</h1>
<p class="d">${esc(formatDate(p.date))}</p>
<table>
<thead><tr><th align="left">Время</th><th align="left">Зал</th><th align="left">Доклад</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>
`;
}

const cell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** CSV для Excel: BOM, «;», CRLF, защита от формул. */
export function exportCsv(p: Program, s: Schedule): string {
  const head = ['Начало', 'Конец', 'Зал', 'Доклад', 'Выступающие'];
  const lines = agendaRows(p, s).map((r) =>
    r.kind === 'talk' ? [fmt(r.start), fmt(r.end), r.hall, r.title, r.speakers] : [fmt(r.start), fmt(r.end), '', r.title, ''],
  );
  return '﻿' + [head, ...lines].map((l) => l.map(cell).join(';')).join('\r\n') + '\r\n';
}

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** Имя файла латиницей: кириллица в атрибуте download зависит от локали системы. */
export function fileBase(title: string): string {
  return (
    [...title.toLowerCase()]
      .map((c) => TRANSLIT[c] ?? c)
      .join('')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'demoden'
  );
}
