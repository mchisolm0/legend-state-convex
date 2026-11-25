import { DatabaseSync } from 'node:sqlite'
import type { SQLiteStorage } from 'expo-sqlite/kv-store'

/**
 * The synchronous key-value API Legend's expo-sqlite plugin expects, backed by a
 * real SQLite file, so a killed test client finds its data on the next launch the
 * way `expo-sqlite/kv-store` does on a phone.
 */
export function sqliteKvStorage(path: string) {
  const db = new DatabaseSync(path)
  db.exec('create table if not exists storage (key text primary key, value text not null)')
  const get = db.prepare('select value from storage where key = ?')
  const set = db.prepare('insert into storage (key, value) values (?, ?) on conflict(key) do update set value = excluded.value')
  const remove = db.prepare('delete from storage where key = ?')
  const kv: Pick<SQLiteStorage, 'getItemSync' | 'setItemSync' | 'removeItemSync'> = {
    getItemSync: (key: string) => (get.get(key) as { value: string } | undefined)?.value ?? null,
    setItemSync: (key: string, value: string) => void set.run(key, value),
    removeItemSync: (key: string) => remove.run(key).changes > 0,
  }
  // Legend's plugin only calls these three methods, though its type asks for the whole class.
  return kv as SQLiteStorage
}
