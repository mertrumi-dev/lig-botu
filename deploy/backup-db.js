// Çalışan botu durdurmadan tutarlı SQLite yedeği alır (WAL dahil). Kullanım: node deploy/backup-db.js <kaynak.sqlite> <hedef.sqlite>
// Node'un yerleşik node:sqlite backup API'si; ek paket yok.
import { DatabaseSync, backup } from "node:sqlite";

const [source, destination] = process.argv.slice(2);
if (!source || !destination) {
  console.error("Kullanım: node deploy/backup-db.js <kaynak.sqlite> <hedef.sqlite>");
  process.exit(2);
}

const db = new DatabaseSync(source, { readOnly: true });
try {
  const pages = await backup(db, destination);
  console.log(`yedek tamam: ${pages} sayfa -> ${destination}`);
} catch (err) {
  console.error(`yedek başarısız: ${err.message}`);
  process.exit(1);
} finally {
  db.close();
}
