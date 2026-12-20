import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface CacheEntry {
  body: string;
  fetchedAt: number;
}

/** Stores raw API responses in SQLite, keyed by URL. */
export class HttpCache {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS http_cache (
        url        TEXT PRIMARY KEY,
        body       TEXT NOT NULL,
        fetched_at INTEGER NOT NULL
      )
    `);
  }

  get(url: string): CacheEntry | undefined {
    const row = this.db
      .prepare("SELECT body, fetched_at FROM http_cache WHERE url = ?")
      .get(url) as { body: string; fetched_at: number } | undefined;
    return row ? { body: row.body, fetchedAt: row.fetched_at } : undefined;
  }

  set(url: string, body: string, fetchedAt: number): void {
    this.db
      .prepare(
        `INSERT INTO http_cache (url, body, fetched_at) VALUES (?, ?, ?)
         ON CONFLICT(url) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at`,
      )
      .run(url, body, fetchedAt);
  }

  close(): void {
    this.db.close();
  }
}
