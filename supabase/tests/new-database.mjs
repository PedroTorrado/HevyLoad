// A new database, made the way a new Supabase project makes one: every migration, in order. It runs inside Node and never connects to Supabase.
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";

const folder = new URL("../migrations/", import.meta.url);

/** The parts of Supabase that the migrations build on. New tables are not opened to anyone by themselves. */
const SUPABASE = `create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema extensions; create schema storage;
    create extension pgcrypto schema extensions;
    grant usage on schema public, auth, extensions, storage to anon, authenticated, service_role;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb, created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;`;

/** With `until`, the database as it was just before that migration. */
export async function newDatabase(until) {
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(SUPABASE);
    for (const name of readdirSync(folder).filter((file) => file.endsWith(".sql") && !(file >= until)).sort()) {
        const sql = readFileSync(new URL(name, folder), "utf8").replace(/\r/g, "");
        await db.exec(sql).catch((error) => { throw new Error(`${name}: ${error.message}`); });
    }
    return db;
}
