-- Prova da migração 20261208160000_ideias_bright_data.sql.
insert into public.ideas (id, title, linkedin_url, summary, status, image_url, origin_bot, created_at)
values
  ('resumo', 'Resumo', 'https://www.linkedin.com/posts/x-share-7534330360654995456-lOR3', 'resumo', 'pendente',
   'https://x.supabase.co/storage/v1/object/public/content-production/ideas/a.jpg', 'Garimpo LinkedIn', now()),
  ('inteira', 'Inteira', 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000009', 'r', 'pendente',
   'https://media.licdn.com/boa.jpg', 'Garimpo LinkedIn', now() - interval '1 day'),
  ('arquivada', 'Arq', 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000010', 'r', 'pendente',
   null, 'Garimpo LinkedIn', now()),
  ('insta', 'Insta', 'https://www.instagram.com/p/abc/', 'r', 'pendente', null, 'Garimpo LinkedIn', now()),
  ('completa-do-bot', 'Completa', 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000011', 'r', 'pendente',
   'https://x.supabase.co/storage/v1/object/public/content-production/ideas/grande.jpg', 'Garimpo LinkedIn', now());
update public.ideas set full_text = 'texto inteiro', media = '[{"type":"image","url":"https://x.supabase.co/storage/v1/object/public/content-production/ideas/grande.jpg","order":0}]'
  where id = 'completa-do-bot';
update public.ideas set full_text = 'texto inteiro do bot' where id = 'inteira';
update public.ideas set manual_status = 'arquivada' where id = 'arquivada';

do $$ begin
  assert has_function_privilege('service_role', 'public.ideas_to_enrich(int)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.ideas_to_enrich(int)', 'execute'), 'anon com execute';
  assert not has_function_privilege('authenticated', 'public.idea_enrich_save(text,boolean,jsonb)', 'execute'), 'authenticated com execute';
end $$;

set role service_role;

do $$ begin
  assert (select array_agg(id order by id) from public.ideas_to_enrich(10)) = array['resumo'],
    'só a de LinkedIn com resumo/miniatura, fora arquivada, Instagram, a que já tem texto e capa boa e a que o bot mandou inteira';
end $$;

-- não achou: conta a tentativa e não mexe; na terceira, sai da fila
do $$ begin
  perform public.idea_enrich_save('resumo', false, null);
  perform public.idea_enrich_save('resumo', false, null);
  assert (select public_post_attempts from public.ideas where id = 'resumo') = 2, 'devia contar 2';
  assert (select image_url from public.ideas where id = 'resumo') like '%/content-production/ideas/%', 'não devia mexer';
  assert (select count(*) from public.ideas_to_enrich(10)) = 1, 'com 2 tentativas ainda tenta';
end $$;

-- achou: grava só o que veio e sai da fila
do $$ declare i public.ideas; begin
  perform public.idea_enrich_save('resumo', true,
    '{"full_text":"post inteiro","media":[{"type":"image","url":"https://media.licdn.com/1.jpg","order":0}],"image_url":"https://media.licdn.com/1.jpg"}');
  select * into i from public.ideas where id = 'resumo';
  assert i.full_text = 'post inteiro', 'full_text';
  assert jsonb_array_length(i.media) = 1, 'media';
  assert i.image_url = 'https://media.licdn.com/1.jpg', 'image_url';
  assert i.author_avatar is null, 'author_avatar não veio, fica';
  assert i.summary = 'resumo', 'summary não muda';
  assert i.public_post_checked_at is not null, 'conferida';
  assert (select count(*) from public.ideas_to_enrich(10)) = 0, 'conferida sai da fila';
  begin
    perform public.idea_enrich_save('inteira', true, '{"media":{"x":1}}');
    assert false, 'media que não é lista devia ser recusada';
  exception when sqlstate '22023' then null; end;
end $$;

reset role;
select 'PROVA OK' as resultado;
