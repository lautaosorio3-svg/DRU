-- Dispositivos que activaron las notificaciones del panel.
-- Correr una vez en el SQL Editor de Supabase (proyecto dru-editoral).
create table if not exists push_suscripciones (
  id bigint generated always as identity primary key,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  autor text default '',
  agente text default '',
  creado timestamptz not null default now()
);
-- Igual que el resto de las tablas: RLS activo y sin políticas,
-- solo las funciones de Netlify (service key) leen y escriben.
alter table push_suscripciones enable row level security;
