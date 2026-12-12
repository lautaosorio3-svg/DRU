-- Registro del filtro de avisos al celular: cada candidato (alerta, tema caliente o primera señal)
-- se evalúa una sola vez y queda acá, enviado o no, con su puntaje y motivo.
-- Correr una vez en Supabase (proyecto dru-editoral) ANTES de publicar el código que la usa.
create table if not exists avisos (
  id bigint generated always as identity primary key,
  clave text not null unique,
  tipo text not null,
  titulo text,
  fuente text,
  puntaje integer,
  enviado boolean not null default false,
  motivo text,
  creado timestamptz not null default now()
);
create index if not exists avisos_creado_idx on avisos (creado desc);
-- Igual que el resto de las tablas: RLS activo y sin políticas,
-- solo las funciones de Netlify (service key) leen y escriben.
alter table avisos enable row level security;
