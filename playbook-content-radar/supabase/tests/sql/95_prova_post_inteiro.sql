-- Prova da migração do post inteiro (20261208131922_ideias_post_inteiro.sql).
-- Cada bloco levanta exception se a regra quebrar.

-- Ideia do bot já votada, em produção, agendada e com texto final + imagem do Estúdio.
insert into public.ideas (id, title, linkedin_url, summary, status, manual_status, scheduled_at,
                          final_post_text, image_url, origin_bot)
values ('com-final', 'Com final', 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000001',
        'resumo', 'pendente', 'em_producao', '2026-12-10', 'texto final do Victor',
        'https://exemplo.com/estudio.png', 'Garimpo LinkedIn');
-- Ideia do bot sem texto final, com a miniatura antiga.
insert into public.ideas (id, title, linkedin_url, summary, status, manual_status, image_url, origin_bot)
values ('sem-final', 'Sem final', 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000002',
        'resumo curto', 'pendente', 'aprovado', 'https://media.licdn.com/miniatura.jpg', 'Garimpo LinkedIn');

do $$ begin
  assert (select count(*) from public.ideas where media = '[]'::jsonb) = 2, 'media devia nascer []';
  assert has_function_privilege('service_role', 'public.inbox_upsert_idea(text,jsonb)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.inbox_upsert_idea(text,jsonb)', 'execute'), 'anon com execute';
  begin
    update public.ideas set media = '{"x":1}' where id = 'sem-final';
    assert false, 'media que não é lista devia ser recusada';
  exception when check_violation then null; end;
end $$;

set role service_role;

-- 1) post novo com texto completo e mídias
do $$ declare r jsonb; i public.ideas; begin
  r := public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000003","title":"Novo","full_text":"linha 1\nlinha 2","image_url":"https://x.co/capa.gif","media":[{"type":"gif","url":"https://x.co/a.mp4","order":0},{"type":"image","url":"https://x.co/b.png","order":1}]}');
  assert r->>'result' = 'created', 'devia criar';
  select * into i from public.ideas where id = r->>'id';
  assert i.full_text = E'linha 1\nlinha 2', 'full_text não gravou';
  assert jsonb_array_length(i.media) = 2 and i.media->0->>'type' = 'gif', 'media não gravou';
  assert i.image_url = 'https://x.co/capa.gif', 'capa não gravou';
end $$;

-- 2) reenvio sem texto final: troca texto, mídias e capa; voto e status ficam
do $$ declare r jsonb; i public.ideas; begin
  r := public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://www.linkedin.com/posts/a-activity-7400000000000000002-x","title":"Outro","summary":"outro resumo","full_text":"post inteiro","image_url":"https://x.co/inteira.png","media":[{"type":"image","url":"https://x.co/1.png","order":0}]}');
  assert r->>'id' = 'sem-final' and r->>'result' = 'updated', 'devia achar sem-final';
  assert r->'replaced' ?& array['full_text', 'media', 'image_url'], 'replaced incompleto: ' || (r->>'replaced');
  select * into i from public.ideas where id = 'sem-final';
  assert i.full_text = 'post inteiro' and i.media->0->>'url' = 'https://x.co/1.png', 'não trocou texto/mídias';
  assert i.image_url = 'https://x.co/inteira.png', 'não trocou a capa';
  assert i.title = 'Sem final' and i.summary = 'resumo curto', 'mexeu em título/resumo';
  assert i.manual_status = 'aprovado' and i.status = 'pendente', 'mexeu em status';
end $$;

-- 3) segundo reenvio troca de novo (não é só preencher vazio)
do $$ declare r jsonb; begin
  r := public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000002","title":"x","full_text":"post inteiro v2","media":[{"type":"gif","url":"https://x.co/g.mp4","order":0},{"type":"image","url":"https://x.co/2.png","order":1}]}');
  assert (select full_text from public.ideas where id = 'sem-final') = 'post inteiro v2', 'segundo reenvio não trocou o texto';
  assert (select jsonb_array_length(media) from public.ideas where id = 'sem-final') = 2, 'segundo reenvio não trocou mídias';
  -- sem media e sem full_text no reenvio: mantém o que já tinha
  r := public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000002","title":"x","likes":5,"media":[]}');
  assert (select full_text from public.ideas where id = 'sem-final') = 'post inteiro v2', 'reenvio vazio apagou texto';
  assert (select jsonb_array_length(media) from public.ideas where id = 'sem-final') = 2, 'reenvio vazio apagou mídias';
end $$;

-- 4) com texto final: troca texto completo e mídias, mas a capa do Estúdio e o texto final ficam
do $$ declare r jsonb; i public.ideas; begin
  r := public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000001","title":"x","full_text":"original","image_url":"https://x.co/nova.png","media":[{"type":"image","url":"https://x.co/n.png","order":0}]}');
  select * into i from public.ideas where id = 'com-final';
  assert i.image_url = 'https://exemplo.com/estudio.png', 'trocou a imagem do Estúdio';
  assert i.final_post_text = 'texto final do Victor', 'mexeu no texto final';
  assert i.full_text = 'original' and jsonb_array_length(i.media) = 1, 'não gravou texto/mídias';
  assert i.manual_status = 'em_producao' and i.scheduled_at = '2026-12-10', 'mexeu em status/agendamento';
end $$;

-- 5) media que não é lista: recusa
do $$ begin
  begin
    perform public.inbox_upsert_idea('Garimpo LinkedIn', '{"linkedin_url":"https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000009","title":"x","media":{"a":1}}');
    assert false, 'media objeto devia ser recusada';
  exception when sqlstate '22023' then null; end;
end $$;

reset role;

select 'PROVA OK' as resultado;
