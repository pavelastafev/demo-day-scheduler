import { validateProgram } from './project-file';
import type { Program } from './program-editor';

// Хранение программы: IndexedDB «demo-day-scheduler», запись «current» с номером ревизии.
// putIfRev пишет только поверх ожидаемой ревизии (проверка и запись в одной транзакции):
// так вторая вкладка не перезапишет молча чужие правки. Перенос — файл проекта (project-file.ts).

export interface StoredDraft {
  rev: number;
  draft: Program;
}

export type PutResult = { ok: true; rev: number } | { ok: false; current: StoredDraft | null };

export interface DraftStore {
  load(): Promise<StoredDraft | null>;
  putIfRev(draft: Program, expectedRev: number): Promise<PutResult>;
}

export class MemoryDraftStore implements DraftStore {
  private rec: StoredDraft | null = null;
  async load() {
    return this.rec ? structuredClone(this.rec) : null;
  }
  async putIfRev(draft: Program, expectedRev: number): Promise<PutResult> {
    const cur = this.rec?.rev ?? 0;
    if (cur !== expectedRev) return { ok: false, current: this.rec ? structuredClone(this.rec) : null };
    this.rec = { rev: cur + 1, draft: structuredClone(draft) };
    return { ok: true, rev: cur + 1 };
  }
}

const DB = 'demo-day-scheduler';
const STORE = 'drafts';
const KEY = 'current';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB недоступна'));
    req.onblocked = () => reject(new Error('IndexedDB заблокирована другой вкладкой'));
  });
}

export class IdbDraftStore implements DraftStore {
  private db: Promise<IDBDatabase> | null = null;
  private conn() {
    this.db ??= openDb().catch((e) => {
      this.db = null;
      throw e;
    });
    return this.db;
  }
  async load(): Promise<StoredDraft | null> {
    const db = await this.conn();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve((req.result as StoredDraft | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }
  async putIfRev(draft: Program, expectedRev: number): Promise<PutResult> {
    const db = await this.conn();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      let result: PutResult = { ok: false, current: null };
      const get = store.get(KEY);
      get.onsuccess = () => {
        const cur = (get.result as StoredDraft | undefined) ?? null;
        if ((cur?.rev ?? 0) !== expectedRev) {
          result = { ok: false, current: cur };
          return;
        }
        const rec: StoredDraft = { rev: expectedRev + 1, draft };
        store.put(rec, KEY);
        result = { ok: true, rev: rec.rev };
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? new Error('Не удалось сохранить черновик'));
      tx.onabort = () => reject(tx.error ?? new Error('Сохранение прервано'));
    });
  }
}

// ---------- синхронная резервная копия на закрытие вкладки ----------

export const BACKUP_KEY = 'dds.v1.unsaved';

export function writeBackup(storage: Storage | null, draft: Program, baseRev: number): void {
  try {
    storage?.setItem(BACKUP_KEY, JSON.stringify({ baseRev, draft }));
  } catch {
    /* переполнено или запрещено — остаётся только IndexedDB */
  }
}

export function readBackup(storage: Storage | null): { baseRev: number; draft: Program } | null {
  try {
    const raw = storage?.getItem(BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { baseRev?: unknown; draft?: unknown };
    // Копия на закрытие вкладки проходит ту же проверку связей, что и открытие файла.
    const n = validateProgram(parsed.draft);
    if (!n.ok || typeof parsed.baseRev !== 'number') return null;
    return { baseRev: parsed.baseRev, draft: n.program };
  } catch {
    return null;
  }
}

export function clearBackup(storage: Storage | null): void {
  try {
    storage?.removeItem(BACKUP_KEY);
  } catch {
    /* ignore */
  }
}
