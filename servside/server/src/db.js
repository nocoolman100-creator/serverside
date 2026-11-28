import Database from 'better-sqlite3';

const db = new Database(process.env.DB_PATH || './servside.db');
db.pragma('journal_mode = WAL');

db.exec(`
  create table if not exists users (
    id text primary key, created integer, credits integer, plan text default 'free', concurrency integer default 1
  );
  create table if not exists keys (
    hash text primary key, user_id text, kind text, created integer, last_used integer
  );
  create table if not exists jobs (
    id text primary key, user_id text, place_id text, job_id text, script text,
    status text, created integer, started integer, ended integer, ms integer, source text, error text
  );
  create table if not exists logs (
    id integer primary key autoincrement, job_id text, text text, error integer, ts integer
  );
  create table if not exists agents (
    id text primary key, name text, places text, last_seen integer, busy integer default 0
  );
  create index if not exists jobs_user on jobs(user_id, created desc);
`);

export default db;