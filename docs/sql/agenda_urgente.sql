-- Marca de "urgente" en cada tema de Agenda (hecho de último momento que afecta ya a los vecinos).
-- La usa el aviso de "primera señal". Correr una vez en Supabase (proyecto dru-editoral)
-- ANTES de publicar el código que lo usa.
alter table agenda_temas add column if not exists urgente boolean not null default false;
