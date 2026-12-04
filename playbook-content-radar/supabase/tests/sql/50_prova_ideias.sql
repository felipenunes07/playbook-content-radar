-- Prova da migração de ideias dos bots (20261205120000_ideias_dos_bots.sql).
-- Cada bloco levanta exception se a regra quebrar.

-- Ideia antiga, feita por humano, com voto de status manual e agendamento.
insert into public.ideas (id, title, linkedin_url, summary, status, manual_status, scheduled_at, mock_likes, image_url)
values ('antiga-1', 'Antiga', 'https://www.linkedin.com/feed/update/urn:li:activity:7477261758093709312?updateEntityUrn=x',
        'resumo do Felipe', 'pendente', 'em_producao', '2026-12-10', 10, '');

do $$ begin
  assert has_function_privilege('service_role', 'public.inbox_upsert_idea(text,jsonb)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.inbox_upsert_idea(text,jsonb)', 'execute'), 'anon com execute';
  assert public.idea_url_key('https://www.linkedin.com/posts/fulano_tema-activity-7477261758093709312-AbCd?utm=1')
       = public.idea_url_key('https://linkedin.com/feed/update/urn:li:activity:7477261758093709312/'), 'mesma atividade, chaves diferentes';
  assert public.idea_url_key('https://www.Exemplo.com/a/b/?x=1#y') = 'exemplo.com/a/b', 'link sem id mal limpo';
end $$;

set role service_role;

-- 1) post novo: cria pendente, Post LinkedIn, com contagens e origem
do $$ declare r jsonb; i public.ideas; begin
  r := public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://www.linkedin.com/posts/x_y-activity-7499999999999999999-ab","title":"Nova","summary":"s","likes":120,"comments":8,"reposts":3,"image_url":"https://exemplo.com/p.png"}');
  assert r->>'result' = 'created', 'devia criar';
  select * into i from public.ideas where id = r->>'id';
  assert i.status = 'pendente' and i.content_type = 'Post LinkedIn' and i.origin_bot = 'Garimpo LinkedIn', 'campos de entrada errados';
  assert i.mock_likes = 120 and i.mock_comments_count = 8 and i.mock_reposts_count = 3, 'contagens erradas';
  assert i.manual_status is null, 'manual_status devia ficar vazio';
end $$;

-- 2) mesmo post por outro link: atualiza, não duplica
do $$ declare r jsonb; begin
  r := public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://www.linkedin.com/feed/update/urn:li:activity:7499999999999999999","title":"Nova 2","likes":150}');
  assert r->>'result' = 'updated', 'devia atualizar';
  assert (select count(*) from public.ideas where public.idea_url_key(linkedin_url) = 'li:7499999999999999999') = 1, 'duplicou';
  assert (select mock_likes from public.ideas where id = r->>'id') = 150, 'likes não atualizou';
  assert (select title from public.ideas where id = r->>'id') = 'Nova', 'título não devia mudar';
end $$;

-- 3) ideia antiga de humano: só contagens e campos vazios; status, agendamento e origem intactos
do $$ declare r jsonb; i public.ideas; begin
  r := public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://www.linkedin.com/posts/z-activity-7477261758093709312-q","title":"Outro","summary":"do bot","category":"IA","likes":99,"image_url":"https://exemplo.com/i.png"}');
  assert r->>'id' = 'antiga-1' and r->>'result' = 'updated', 'devia achar a antiga';
  select * into i from public.ideas where id = 'antiga-1';
  assert i.title = 'Antiga' and i.summary = 'resumo do Felipe', 'mexeu em campo preenchido';
  assert i.category = 'IA' and i.image_url = 'https://exemplo.com/i.png', 'não preencheu campo vazio';
  assert i.mock_likes = 99, 'likes não atualizou';
  assert i.manual_status = 'em_producao' and i.scheduled_at = '2026-12-10' and i.status = 'pendente', 'mexeu em status/agendamento';
  assert i.origin_bot is null, 'origem de ideia humana não devia mudar';
end $$;

-- 4) sem link ou sem título: recusa
do $$ begin
  begin
    perform public.inbox_upsert_idea('Garimpo LinkedIn', '{"title":"x"}');
    assert false, 'sem link devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://linkedin.com/posts/a-activity-7400000000000000001"}');
    assert false, 'sem título devia ser recusado';
  exception when sqlstate '22023' then null; end;
end $$;

reset role;

select 'PROVA OK' as resultado;
