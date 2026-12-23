-- Nuova dashboard: storico eToro e impostazioni comuni a tutti i dispositivi.
-- Sostituire ID_UTENTE con l'id del proprietario (Authentication > Users).
create table public.etoro_operazioni (
  chiave text primary key, posizione bigint not null, strumento integer not null, simbolo text not null, nome text, azione boolean,
  acquisto boolean not null, aperta timestamptz not null, chiusa timestamptz not null, entrata numeric not null, uscita numeric not null, quantita numeric not null,
  investito numeric, risultato numeric not null, commissioni numeric, leva numeric, copia boolean not null default false,
  registrata timestamptz not null default now(), aggiornata timestamptz not null default now());
create index on public.etoro_operazioni (simbolo, chiusa);
-- Una posizione che non compare piu' nei giri successivi ("vista" ferma) e' stata chiusa.
create table public.etoro_aperte (
  posizione bigint primary key, strumento integer not null, simbolo text not null, nome text, azione boolean, acquisto boolean not null, aperta timestamptz, entrata numeric not null,
  quantita numeric not null, investito numeric, risultato numeric, leva numeric, copia boolean not null default false, registrata timestamptz not null default now(), vista timestamptz not null);
create table public.etoro_saldi (
  giorno date primary key, valuta text, liquidita numeric, investito numeric, guadagno numeric, totale numeric not null, aggiornato timestamptz not null default now());
create table public.etoro_registro_giri (id bigint generated always as identity primary key, quando timestamptz not null default now(), ok boolean not null, esito jsonb not null);
create table public.dash_archivio (archivio text not null, voce text not null, valore jsonb, aggiornato timestamptz not null default now(), primary key (archivio, voce));

-- Accesso: solo il proprietario, solo con 2FA. Lo storico dal sito si legge e basta.
do $$
declare t text; io constant uuid := 'ID_UTENTE';
begin
  if not exists (select 1 from auth.users where id = io and not coalesce(raw_app_meta_data, '{}') ? 'pages') then raise exception 'utente non valido'; end if;
  foreach t in array array['etoro_operazioni','etoro_aperte','etoro_saldi','etoro_registro_giri','dash_archivio'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select, insert, update on public.%I to service_role', t);
    execute format('create policy "solo_2fa" on public.%I as restrictive for all to authenticated using ((select auth.jwt() ->> ''aal'') = ''aal2'') with check ((select auth.jwt() ->> ''aal'') = ''aal2'')', t);
    execute format('create policy "solo_utenti_completi" on public.%I as restrictive for all to authenticated using ((select auth.jwt() -> ''app_metadata'' -> ''pages'') is null) with check ((select auth.jwt() -> ''app_metadata'' -> ''pages'') is null)', t);
    execute format('create policy "solo_io" on public.%I for %s to authenticated using ((select auth.uid()) = %L)%s', t,
      case when t = 'dash_archivio' then 'all' else 'select' end, io, case when t = 'dash_archivio' then format(' with check ((select auth.uid()) = %L)', io) else '' end);
  end loop;
end $$;
grant insert, update, delete on public.dash_archivio to authenticated;
grant usage on all sequences in schema public to service_role;

-- Codice casuale con cui il pianificatore si presenta alla funzione: resta nel Vault, nessuno deve conoscerlo.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'registro_codice');
create function public.registro_codice_valido(codice text) returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from vault.decrypted_secrets where name = 'registro_codice' and decrypted_secret = codice) $$;
revoke all on function public.registro_codice_valido(text) from public, anon, authenticated;
grant execute on function public.registro_codice_valido(text) to service_role;

-- Ogni giorno alle 22:30 UTC, dopo la chiusura di Wall Street.
select cron.schedule('etoro-registro', '30 22 * * *', $$
  select net.http_post(url := 'https://wgyjsnvygmxfheiubfjo.supabase.co/functions/v1/etoro-registro', body := '{}'::jsonb, timeout_milliseconds := 120000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-registro', (select decrypted_secret from vault.decrypted_secrets where name = 'registro_codice'))) $$);
