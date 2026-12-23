-- Avvisi Telegram della dashboard: un giro al minuto della funzione dash-avvisi, anche a PC e browser spenti.
-- Per fermarli: update public.dash_archivio set valore = 'false' where archivio = 'avvisi' and voce = 'attivo';
insert into public.dash_archivio (archivio, voce, valore, aggiornato) values ('avvisi', 'attivo', 'true', now()), ('avvisi', 'blocco', '{}', now() - interval '1 minute')
  on conflict (archivio, voce) do update set valore = excluded.valore, aggiornato = excluded.aggiornato;
select cron.schedule('dash-avvisi', '* * * * *', $$
  select net.http_post(url := 'https://wgyjsnvygmxfheiubfjo.supabase.co/functions/v1/dash-avvisi', body := '{}'::jsonb, timeout_milliseconds := 55000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-registro', (select decrypted_secret from vault.decrypted_secrets where name = 'registro_codice'))) $$);
-- Il registro del pianificatore crescerebbe di 1440 righe al giorno.
select cron.schedule('pulizia-registro-cron', '15 3 * * *', $$ delete from cron.job_run_details where end_time < now() - interval '7 days' $$);
