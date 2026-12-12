-- Alcance de cada tema de Agenda: local, provincial, nacional o internacional.
-- Solo lo local y lo provincial genera avisos. Correr una vez en Supabase (proyecto dru-editoral)
-- ANTES de publicar el código que lo usa.
alter table agenda_temas add column if not exists alcance text;
