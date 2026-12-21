import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DATA_DIR, OWNER as OWNER_NAME, NAME_RE } from './config.js';

// Jarvis's memory database, data/memory.db (Node's built-in SQLite). The Framework's memory tier
// (C:\Bots\Framework\src\agent\memory_db.py, memory_stores.py) ported to Node:
//   sessions            one per start of the bot
//   episodic_memory     every line: Travis's (user), Jarvis's (assistant), the room's (room), notes (system);
//                       each with an importance score the consolidator sets
//   episodic_fts        the same text, for instant word search
//   profile_facts       facts about people, one profile each (person: Travis, or whoever else the assistant knows); confidence
//                       reinforced when used, decayed when not (protected ones never). Until 2026-12-16 there was one
//                       profile, Travis's, and the room's stories went into it (ultrahal's prison years became Travis's).
//   semantic_embeddings each line's meaning as a vector (bge-m3), for search by meaning
//   working_memory      the active task and other state, kept through restarts
//   memory_audit        every change to facts, and every consolidator pass

export const DB_FILE = () => path.join(DATA_DIR, 'memory.db');
let db = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, title TEXT,
  started_at TEXT NOT NULL, last_activity_at TEXT NOT NULL, ended_at TEXT
);
CREATE TABLE IF NOT EXISTS episodic_memory (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','room','system','tool')),
  who TEXT,
  content TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'unknown',
  importance REAL NOT NULL DEFAULT 0.5,
  scored_at TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_episodic_session ON episodic_memory(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_episodic_recent ON episodic_memory(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_episodic_importance ON episodic_memory(importance DESC);
CREATE VIRTUAL TABLE IF NOT EXISTS episodic_fts USING fts5(content, content='episodic_memory', content_rowid='rowid');
CREATE TRIGGER IF NOT EXISTS episodic_ai AFTER INSERT ON episodic_memory BEGIN
  INSERT INTO episodic_fts(rowid, content) VALUES (new.rowid, new.content);
END;
CREATE TABLE IF NOT EXISTS profile_facts (
  id TEXT PRIMARY KEY, key TEXT NOT NULL, value TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  confidence REAL NOT NULL DEFAULT 1.0,
  source TEXT NOT NULL DEFAULT 'extracted',
  version INTEGER NOT NULL DEFAULT 1,
  protected INTEGER NOT NULL DEFAULT 0,
  last_referenced_at TEXT,
  decayed_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_profile_key ON profile_facts(key);
CREATE TABLE IF NOT EXISTS semantic_embeddings (
  id TEXT PRIMARY KEY, source_table TEXT NOT NULL, source_id TEXT NOT NULL,
  vector BLOB NOT NULL, dimensions INTEGER NOT NULL, model TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_embeddings_source ON semantic_embeddings(source_table, source_id);
CREATE TABLE IF NOT EXISTS working_memory (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memory_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, target_table TEXT, target_id TEXT,
  details TEXT, created_at TEXT NOT NULL
);
`;

export const now = () => new Date().toISOString();
export function open() {
  if (db) return db;
  db = new DatabaseSync(DB_FILE());
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;');
  db.exec(SCHEMA);
  // Profiles per person (2026-12-16): every fact from before was filed under Travis.
  if (!db.prepare('PRAGMA table_info(profile_facts)').all().some((c) => c.name === 'person')) {
    db.exec(`ALTER TABLE profile_facts ADD COLUMN person TEXT NOT NULL DEFAULT '${OWNER_NAME.replace(/'/g, "''")}'`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_profile_person ON profile_facts(person)');
  return db;
}

// The person a line's speaker is: "Chris in #General" and "Lyra (bot) in #bots" are Chris and Lyra. The assistant
// and the notes that go into the room under that name (reports, project updates, the coder's notes) are nobody: null.
export function personOf(who) {
  const name = String(who ?? '').replace(/\s+in\s+#.*$/, '').replace(/\s*\((bot|guest[^)]*)\)\s*$/i, '').replace(/\s+/g, ' ').trim();
  if (!name || new RegExp(`^(${NAME_RE}|you|the coder|note|someone)\\b`, 'i').test(name)) return null;
  return name;
}
// Closed by the live check before it deletes its throwaway folder (an open database can't be deleted on Windows).
export function close() { db?.close(); db = null; }
const q = (sql) => open().prepare(sql);
const parse = (s) => { try { return JSON.parse(s ?? '{}'); } catch { return {}; } };
export function audit(action, table, id, details) {
  q('INSERT INTO memory_audit (action, target_table, target_id, details, created_at) VALUES (?, ?, ?, ?, ?)').run(action, table ?? null, id ?? null, details == null ? null : JSON.stringify(details).slice(0, 2000), now());
}

// ---- Sessions ----
export const sessions = {
  create(source, title) {
    const id = randomUUID();
    q('INSERT INTO sessions (id, source, title, started_at, last_activity_at) VALUES (?, ?, ?, ?, ?)').run(id, source, title ?? null, now(), now());
    return id;
  },
  touch(id) { q('UPDATE sessions SET last_activity_at = ? WHERE id = ?').run(now(), id); },
  end(id) { q('UPDATE sessions SET ended_at = ? WHERE id = ?').run(now(), id); },
};

// ---- Episodic memory ----
const row = (r) => r && { ...r, metadata: parse(r.metadata) };
export const episodic = {
  insert({ session, role, who = null, content, source = 'unknown', metadata = {}, importance = 0.5, at = now(), scored = false }) {
    const id = randomUUID();
    q('INSERT INTO episodic_memory (id, session_id, role, who, content, source, importance, scored_at, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, session, role, who, String(content), source, importance, scored ? now() : null, JSON.stringify(metadata), at);
    return id;
  },
  get(ids) {
    if (!ids.length) return [];
    return q(`SELECT * FROM episodic_memory WHERE id IN (${ids.map(() => '?').join(',')}) AND deleted_at IS NULL`).all(...ids).map(row);
  },
  // The last `limit` lines of the given roles, oldest first.
  recent(limit, roles = ['user', 'assistant', 'room', 'system']) {
    return q(`SELECT * FROM (SELECT rowid AS rid, * FROM episodic_memory WHERE deleted_at IS NULL AND role IN (${roles.map(() => '?').join(',')}) ORDER BY created_at DESC, rowid DESC LIMIT ?) ORDER BY created_at ASC, rid ASC`).all(...roles, limit).map(row);
  },
  topInSession(session, limit, excludeIds = [], minImportance = 0.6) {
    const ex = excludeIds.length ? `AND id NOT IN (${excludeIds.map(() => '?').join(',')})` : '';
    return q(`SELECT * FROM (SELECT * FROM episodic_memory WHERE session_id = ? AND deleted_at IS NULL AND scored_at IS NOT NULL AND importance >= ? ${ex} ORDER BY importance DESC LIMIT ?) ORDER BY created_at ASC`).all(session, minImportance, ...excludeIds, limit).map(row);
  },
  acrossSessions(limit, days, excludeSession, excludeIds = []) {
    const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
    const ex = excludeIds.length ? `AND id NOT IN (${excludeIds.map(() => '?').join(',')})` : '';
    return q(`SELECT * FROM (SELECT * FROM episodic_memory WHERE deleted_at IS NULL AND session_id != ? AND created_at >= ? AND role IN ('user','assistant','room') ${ex} ORDER BY importance DESC, created_at DESC LIMIT ?) ORDER BY created_at ASC`).all(excludeSession, cutoff, ...excludeIds, limit).map(row);
  },
  // Instant word search over everything ever said: FTS5's best matches, any time.
  words(terms, limit, excludeIds = [], sinceDays = 0, { speaker, before } = {}) {
    if (!terms.length) return [];
    const match = terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
    const ex = excludeIds.length ? `AND e.id NOT IN (${excludeIds.map(() => '?').join(',')})` : '';
    const since = sinceDays > 0 ? `AND e.created_at >= '${new Date(Date.now() - sinceDays * 86400_000).toISOString()}'` : '';
    const spoken = speaker == null ? '' : "AND e.role IN ('user','room') AND (e.who = ? COLLATE NOCASE OR substr(e.who, 1, length(?) + 4) = (? || ' in ') COLLATE NOCASE)";
    const older = before == null ? '' : 'AND e.created_at < ?';
    const filters = [...(speaker == null ? [] : [speaker, speaker, speaker]), ...(before == null ? [] : [before])];
    return q(`SELECT e.*, bm25(episodic_fts) AS rank FROM episodic_fts JOIN episodic_memory e ON e.rowid = episodic_fts.rowid WHERE episodic_fts MATCH ? AND e.deleted_at IS NULL ${ex} ${since} ${spoken} ${older} ORDER BY rank + (1 - e.importance) LIMIT ?`).all(match, ...excludeIds, ...filters, limit).map(row);
  },
  unscored(limit, olderThanMinutes) {
    const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
    return q("SELECT * FROM episodic_memory WHERE scored_at IS NULL AND deleted_at IS NULL AND created_at <= ? AND role != 'system' ORDER BY created_at ASC LIMIT ?").all(cutoff, limit).map(row);
  },
  setImportance(scores) {
    const st = q('UPDATE episodic_memory SET importance = ?, scored_at = ? WHERE id = ?');
    const t = now();
    for (const [id, s] of Object.entries(scores)) st.run(Math.max(0, Math.min(1, s)), t, id);
  },
  markScored(ids) { const st = q('UPDATE episodic_memory SET scored_at = ? WHERE id = ?'); const t = now(); for (const id of ids) st.run(t, id); },
  // Lines of a role whose text has `like` in it (SQL LIKE), oldest first.
  containing(role, like) { return q('SELECT * FROM episodic_memory WHERE role = ? AND content LIKE ? ORDER BY created_at ASC').all(role, like).map(row); },
  // A line's text and metadata rewritten, with the word index kept in step (it's an external-content FTS5 table
  // with an insert trigger only, so the old text is taken out of it first).
  rewrite(id, content, metadata) {
    const r = q('SELECT rowid AS rid, content FROM episodic_memory WHERE id = ?').get(id);
    if (!r) return false;
    q("INSERT INTO episodic_fts(episodic_fts, rowid, content) VALUES('delete', ?, ?)").run(r.rid, r.content);
    q('UPDATE episodic_memory SET content = ?, metadata = ? WHERE id = ?').run(String(content), JSON.stringify(metadata), id);
    q('INSERT INTO episodic_fts(rowid, content) VALUES (?, ?)').run(r.rid, String(content));
    return true;
  },
  // Sessions whose lines are all older than `until` and newer than the watermark: ready to have facts drawn out.
  settledSessions(since, until, minLines) {
    return q("SELECT session_id, COUNT(*) AS n, MAX(created_at) AS last FROM episodic_memory WHERE deleted_at IS NULL AND role IN ('user','assistant','room') GROUP BY session_id HAVING MAX(created_at) > ? AND MAX(created_at) <= ? AND n >= ? ORDER BY last ASC").all(since, until, minLines);
  },
  bySession(session, limit) {
    return q("SELECT * FROM episodic_memory WHERE session_id = ? AND deleted_at IS NULL AND role IN ('user','assistant','room') ORDER BY created_at ASC LIMIT ?").all(session, limit).map(row);
  },
  unembedded(limit) {
    return q("SELECT e.id, e.content FROM episodic_memory e LEFT JOIN semantic_embeddings s ON s.source_table = 'episodic_memory' AND s.source_id = e.id WHERE s.id IS NULL AND e.deleted_at IS NULL AND e.role IN ('user','assistant','room','system') ORDER BY e.created_at DESC LIMIT ?").all(limit);
  },
  count() { return q('SELECT COUNT(*) AS n FROM episodic_memory WHERE deleted_at IS NULL').get().n; },
};

// ---- Profile facts (the Framework's numbers: +0.08 a use, 30-day half-life, pruned below 0.25) ----
export const PROFILE = { reinforce: 0.08, halfLifeDays: 30, floor: 0.25, categories: ['background', 'work', 'preferences', 'personal', 'other'] };
// A fact's key carries its person (Travis's keys stay as they were before profiles), so the same words about two people
// are two facts.
export const OWNER = OWNER_NAME; // config.js: OWNER_NAME in .env
const isOwner = (person) => !person || String(person).toLowerCase() === OWNER.toLowerCase();
export const factKey = (category, fact, person = OWNER) => `${isOwner(person) ? '' : `${String(person).toLowerCase()}::`}${category}::${String(fact).toLowerCase().split(/\s+/).join(' ').slice(0, 120)}`;
// The name a profile is kept under: the spelling it already has, if there is one (people are matched case-blind).
export const canonical = (person) => {
  if (isOwner(person)) return OWNER;
  const r = q('SELECT person FROM profile_facts WHERE lower(person) = lower(?) AND deleted_at IS NULL LIMIT 1').get(String(person).trim());
  return r ? r.person : String(person).trim();
};
export const profile = {
  set(key, value, { category = 'other', source = 'extracted', protect, confidence = source === 'user' ? 1 : 0.7, person = OWNER } = {}) {
    const cat = PROFILE.categories.includes(category) ? category : 'other';
    const isProtected = protect ?? source === 'user';
    const who = canonical(person);
    const existing = q('SELECT * FROM profile_facts WHERE key = ? AND deleted_at IS NULL').get(key);
    const t = now();
    if (existing) q('UPDATE profile_facts SET deleted_at = ? WHERE id = ?').run(t, existing.id); // old version kept, soft-deleted
    const id = randomUUID();
    q('INSERT INTO profile_facts (id, key, value, category, confidence, source, version, protected, last_referenced_at, created_at, updated_at, person) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, key, value, cat, Math.max(0, Math.min(1, confidence)), source, existing ? existing.version + 1 : 1, isProtected ? 1 : 0, t, t, t, who);
    audit('fact_set', 'profile_facts', id, { person: who, key, value, source, version: existing ? existing.version + 1 : 1 });
    return { id, updated: Boolean(existing), person: who };
  },
  get(key) { return q('SELECT * FROM profile_facts WHERE key = ? AND deleted_at IS NULL').get(key); },
  // One person's facts; every fact of everyone when person is null.
  all(person = OWNER) {
    return person == null
      ? q('SELECT * FROM profile_facts WHERE deleted_at IS NULL ORDER BY person, category, confidence DESC').all()
      : q('SELECT * FROM profile_facts WHERE deleted_at IS NULL AND lower(person) = lower(?) ORDER BY category, confidence DESC').all(String(person));
  },
  top(limit, person = OWNER) { return q('SELECT * FROM profile_facts WHERE deleted_at IS NULL AND lower(person) = lower(?) ORDER BY protected DESC, confidence DESC, updated_at DESC LIMIT ?').all(String(person), limit); },
  // Facts with this text in them: one person's, or everyone's when person is null.
  find(text, person = null) {
    const like = `%${String(text).toLowerCase()}%`;
    return person == null
      ? q('SELECT * FROM profile_facts WHERE deleted_at IS NULL AND lower(value) LIKE ?').all(like)
      : q('SELECT * FROM profile_facts WHERE deleted_at IS NULL AND lower(value) LIKE ? AND lower(person) = lower(?)').all(like, String(person));
  },
  // Everyone with a profile and how many facts each has, Travis first.
  people() { return q(`SELECT person, COUNT(*) AS n FROM profile_facts WHERE deleted_at IS NULL GROUP BY person ORDER BY lower(person) = lower('${OWNER}') DESC, n DESC`).all(); },
  // A fact moved to the person it is about (version kept, the move audited).
  move(id, person) {
    const f = q('SELECT * FROM profile_facts WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!f) return null;
    const who = canonical(person);
    q('UPDATE profile_facts SET person = ?, key = ?, updated_at = ? WHERE id = ?').run(who, factKey(f.category, f.value, who), now(), id);
    audit('fact_move', 'profile_facts', id, { from: f.person, to: who, value: f.value });
    return { ...f, person: who };
  },
  reinforce(keys) {
    const t = now();
    const st = q('UPDATE profile_facts SET confidence = MIN(1.0, confidence + ?), last_referenced_at = ? WHERE key = ? AND deleted_at IS NULL');
    for (const k of keys) st.run(PROFILE.reinforce, t, k);
  },
  delete(key) {
    const r = q('UPDATE profile_facts SET deleted_at = ? WHERE key = ? AND deleted_at IS NULL').run(now(), key);
    if (r.changes) audit('fact_delete', 'profile_facts', key, null);
    return r.changes > 0;
  },
  // The Framework's decay (new = old * e^(-ln2/30 * days), none within a day of being used, removed under 0.25), with
  // `days` counted from the later of the last use and the last pass. The Framework counts from the last use on every
  // pass, so with passes every 8-18 minutes the same days would be taken off again and again.
  decay() {
    const lam = Math.LN2 / PROFILE.halfLifeDays;
    const rows = q("SELECT * FROM profile_facts WHERE deleted_at IS NULL AND protected = 0 AND source != 'user'").all();
    let decayed = 0, pruned = 0;
    const t = Date.now();
    for (const r of rows) {
      const ref = Date.parse(r.last_referenced_at ?? r.updated_at);
      if (t - ref < 86400_000) continue; // used in the last day: left alone
      const since = Math.max(ref, r.decayed_at ? Date.parse(r.decayed_at) : 0);
      const days = Math.max(0, (t - since) / 86400_000);
      const conf = r.confidence * Math.exp(-lam * days);
      if (conf < PROFILE.floor) { q('UPDATE profile_facts SET deleted_at = ? WHERE id = ?').run(now(), r.id); pruned++; audit('fact_decay_remove', 'profile_facts', r.id, { key: r.key, confidence: conf }); }
      else { q('UPDATE profile_facts SET confidence = ?, decayed_at = ? WHERE id = ?').run(conf, now(), r.id); decayed++; }
    }
    audit('decay_pass', null, null, { decayed, pruned });
    return { decayed, pruned };
  },
};

// ---- For the window: counts, the change log, a fact by id ----
export const stats = () => ({
  lines: q('SELECT COUNT(*) AS n FROM episodic_memory WHERE deleted_at IS NULL').get().n,
  scored: q('SELECT COUNT(*) AS n FROM episodic_memory WHERE deleted_at IS NULL AND scored_at IS NOT NULL').get().n,
  sessions: q('SELECT COUNT(*) AS n FROM sessions').get().n,
  facts: q('SELECT COUNT(*) AS n FROM profile_facts WHERE deleted_at IS NULL').get().n,
  embedded: q("SELECT COUNT(*) AS n FROM semantic_embeddings WHERE source_table = 'episodic_memory'").get().n,
  first: q('SELECT MIN(created_at) AS t FROM episodic_memory WHERE deleted_at IS NULL').get().t,
});
// Everything they hold, for the brain map (Mind / Brain): the newest `limit` lines, cut short, and every fact.
export const mapLines = (limit) => q(`SELECT id, role, who, substr(content, 1, 180) AS snippet, length(content) AS size, source, importance, scored_at, metadata, created_at
  FROM episodic_memory WHERE deleted_at IS NULL AND role IN ('user','assistant','room','system') ORDER BY created_at DESC LIMIT ?`).all(limit);
export const mapFacts = () => q('SELECT id, person, category, value, confidence, protected, source, created_at, updated_at FROM profile_facts WHERE deleted_at IS NULL').all();
export const auditRows = (limit = 80) => q('SELECT * FROM memory_audit ORDER BY id DESC LIMIT ?').all(limit).map((r) => ({ ...r, details: parse(r.details) }));
export const factById = (id) => q('SELECT * FROM profile_facts WHERE id = ? AND deleted_at IS NULL').get(id);

// ---- Working state ----
export const working = {
  get(key) { const r = q('SELECT value FROM working_memory WHERE key = ?').get(key); return r ? parse(r.value) : undefined; },
  set(key, value) { q('INSERT INTO working_memory (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, JSON.stringify(value), now()); },
  delete(key) { return q('DELETE FROM working_memory WHERE key = ?').run(key).changes > 0; },
  all() { return Object.fromEntries(q('SELECT key, value FROM working_memory ORDER BY key').all().map((r) => [r.key, parse(r.value)])); },
};

// ---- Embeddings: kept in memory too, so a search compares against all of them at once ----
let vectors = null; // [{ id, sourceId, vec: Float32Array }]
function loadVectors() {
  if (vectors) return vectors;
  vectors = q("SELECT id, source_id, vector FROM semantic_embeddings WHERE source_table = 'episodic_memory'").all()
    .map((r) => ({ id: r.id, sourceId: r.source_id, vec: new Float32Array(new Uint8Array(r.vector).buffer) }));
  return vectors;
}
const normalize = (v) => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return Float32Array.from(v, (x) => x / n); };
export const embeddings = {
  add(sourceId, vector, model) {
    const vec = normalize(vector);
    const id = randomUUID();
    q('INSERT INTO semantic_embeddings (id, source_table, source_id, vector, dimensions, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, 'episodic_memory', sourceId, new Uint8Array(vec.buffer), vec.length, model, now());
    loadVectors().push({ id, sourceId, vec });
  },
  // The closest lines by meaning: [{ sourceId, score }] (cosine similarity, 0-1).
  search(vector, limit, excludeIds = new Set()) {
    const qv = normalize(vector);
    const out = [];
    for (const v of loadVectors()) {
      if (excludeIds.has(v.sourceId) || v.vec.length !== qv.length) continue;
      let s = 0;
      for (let i = 0; i < qv.length; i++) s += qv[i] * v.vec[i];
      out.push({ sourceId: v.sourceId, score: s });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  },
  count() { return loadVectors().length; },
};
