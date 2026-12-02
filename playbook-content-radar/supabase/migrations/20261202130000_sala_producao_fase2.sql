-- Sala de Produção, Fase 2: entrada dos bots (Showrunner, Reels Editor, Reels
-- Avatar, Carrossel Twitter...) sem humano e sem service key no bot.
-- Plano: OpenBot/Shared/playbook-lab/plano-sala-de-producao.md, Fase 2.
-- Depende da Fase 1 (20261202120000_sala_producao_fase1.sql).
--
-- NÃO APLICADA. Aplicar só depois da revisão do Felipe, e depois da Fase 1.
--
-- O que entra:
--   1) bucket privado bot-deliveries (50 MB por arquivo, mp4/jpeg/png/webp);
--   2) função public.inbox_upsert_item(p_bot, p_item), chamada só pela Edge
--      Function production-inbox com a service key.
-- Pode rodar de novo sem efeito colateral. Rollback no fim, comentado.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Bucket privado. Sem políticas em storage.objects para anon/authenticated:
--    só a service role (a Edge Function) lê e cria links assinados.
--    O bot sobe o arquivo direto no link assinado de upload, que já vem
--    autorizado; não precisa de política.
-- ─────────────────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bot-deliveries', 'bot-deliveries', false, 52428800,
  array['video/mp4', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) inbox_upsert_item: cria ou atualiza o item de um bot numa transação só.
--
-- p_item (jsonb), chaves aceitas:
--   code, content_kind            obrigatórias (identificam o item)
--   title                         obrigatória para criar
--   platform                      padrão 'Instagram' ao criar
--   script, caption, publish_date, source_links, inspiration
--   attachments                   troca a lista inteira de mídias
--   append_attachments            acrescenta mídias (a mesma path/url não repete)
-- Chave ausente = campo não muda. Chave com null = apaga o campo (exceto title).
--
-- Regras:
--   - não existe: cria em 'Aguardando Victor', versão 1, origin_bot = p_bot;
--   - existe e é de outro bot (ou feito à mão): recusa (errcode 42501);
--   - existe, é do bot e algo mudou:
--       * a versão atual já tem review em content_reviews (o Victor já
--         decidiu sobre ela): guarda a versão atual em content_item_versions,
--         faz version + 1 e volta para 'Aguardando Victor';
--       * a versão atual ainda não tem review: atualiza a própria versão, sem
--         snapshot e sem mudar o número (o Victor ainda não viu, então não há
--         o que comparar). Assim um carrossel montado em várias chamadas, ou
--         um Reel criado e depois anexado, continua na versão 1;
--   - nada mudou: não grava nada (reenvio idêntico é seguro);
--   - item Agendado ou Published: recusa (errcode 55000), para um bot não
--     derrubar o que já foi para o ar;
--   - content_kind <> 'roteiro': liga parent_id ao roteiro de mesmo code;
--     ao criar um roteiro, liga os itens de mesmo code que estavam sem pai.
-- Erros: 22023 = dado inválido, P0002 = item não existe (append sem criar).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.inbox_upsert_item(p_bot text, p_item jsonb)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := nullif(btrim(p_item->>'code'), '');
  v_kind text := nullif(btrim(p_item->>'content_kind'), '');
  v_cur public.content_production_items;
  v_new public.content_production_items;
  v_append jsonb;
  v_att jsonb;
  v_parent uuid;
begin
  if nullif(btrim(p_bot), '') is null then
    raise exception 'bot não informado' using errcode = '22023';
  end if;
  if p_item is null or jsonb_typeof(p_item) <> 'object' then
    raise exception 'item precisa ser um objeto JSON' using errcode = '22023';
  end if;
  if v_code is null or v_kind is null then
    raise exception 'code e content_kind são obrigatórios' using errcode = '22023';
  end if;
  if v_kind not in ('roteiro', 'reels_editado', 'reels_avatar', 'carrossel', 'post_tweet', 'video_longo') then
    raise exception 'content_kind inválido: %', v_kind using errcode = '22023';
  end if;
  foreach v_att in array array[p_item->'source_links', p_item->'inspiration', p_item->'attachments', p_item->'append_attachments'] loop
    if v_att is not null and jsonb_typeof(v_att) not in ('array', 'null') then
      raise exception 'source_links, inspiration e attachments precisam ser listas' using errcode = '22023';
    end if;
  end loop;

  if v_kind <> 'roteiro' then
    select id into v_parent
      from public.content_production_items
     where code = v_code and content_kind = 'roteiro';
  end if;

  -- Trava a linha: dois envios ao mesmo tempo viram duas versões em fila,
  -- nunca uma versão perdida.
  select * into v_cur
    from public.content_production_items
   where code = v_code and content_kind = v_kind
   for update;

  if not found then
    if nullif(btrim(p_item->>'title'), '') is null then
      if p_item ? 'append_attachments' then
        raise exception 'item % (%) não existe; crie com upsert_item primeiro', v_code, v_kind
          using errcode = 'P0002';
      end if;
      raise exception 'title é obrigatório para criar o item' using errcode = '22023';
    end if;

    insert into public.content_production_items (
      title, platform, template_key, template_name, status, source, assignee,
      code, content_kind, origin_bot, version, script, caption, publish_date,
      source_links, inspiration, attachments, parent_id
    ) values (
      btrim(p_item->>'title'),
      coalesce(nullif(btrim(p_item->>'platform'), ''), 'Instagram'),
      'bot_' || v_kind,
      case v_kind
        when 'roteiro' then 'Roteiro'
        when 'reels_editado' then 'Reels editado'
        when 'reels_avatar' then 'Reels com avatar'
        when 'carrossel' then 'Carrossel'
        when 'post_tweet' then 'Post tweet'
        when 'video_longo' then 'Vídeo longo'
      end,
      'Aguardando Victor', 'bot', 'Victor',
      v_code, v_kind, p_bot, 1,
      p_item->>'script',
      p_item->>'caption',
      (p_item->>'publish_date')::date,
      coalesce(nullif(p_item->'source_links', 'null'::jsonb), '[]'::jsonb),
      coalesce(nullif(p_item->'inspiration', 'null'::jsonb), '[]'::jsonb),
      coalesce(nullif(p_item->'attachments', 'null'::jsonb), '[]'::jsonb)
        || coalesce(nullif(p_item->'append_attachments', 'null'::jsonb), '[]'::jsonb),
      v_parent
    )
    -- Outro envio criou o mesmo item entre o select e o insert.
    on conflict (code, content_kind) where code is not null do nothing
    returning * into v_new;

    if v_new.id is not null then
      if v_kind = 'roteiro' then
        update public.content_production_items
           set parent_id = v_new.id
         where code = v_code and content_kind <> 'roteiro' and parent_id is null;
      end if;
      return v_new;
    end if;

    select * into v_cur
      from public.content_production_items
     where code = v_code and content_kind = v_kind
     for update;
  end if;

  if v_cur.origin_bot is distinct from p_bot then
    raise exception 'item % (%) pertence a %, não a %', v_code, v_kind,
      coalesce(v_cur.origin_bot, 'um humano'), p_bot
      using errcode = '42501';
  end if;

  v_new := v_cur;
  if p_item ? 'title' then
    if nullif(btrim(p_item->>'title'), '') is null then
      raise exception 'title não pode ficar vazio' using errcode = '22023';
    end if;
    v_new.title := btrim(p_item->>'title');
  end if;
  if p_item ? 'platform' then
    v_new.platform := coalesce(nullif(btrim(p_item->>'platform'), ''), v_cur.platform);
  end if;
  if p_item ? 'script' then v_new.script := p_item->>'script'; end if;
  if p_item ? 'caption' then v_new.caption := p_item->>'caption'; end if;
  if p_item ? 'publish_date' then v_new.publish_date := (p_item->>'publish_date')::date; end if;
  if p_item ? 'source_links' then
    v_new.source_links := coalesce(nullif(p_item->'source_links', 'null'::jsonb), '[]'::jsonb);
  end if;
  if p_item ? 'inspiration' then
    v_new.inspiration := coalesce(nullif(p_item->'inspiration', 'null'::jsonb), '[]'::jsonb);
  end if;
  if p_item ? 'attachments' then
    v_new.attachments := coalesce(nullif(p_item->'attachments', 'null'::jsonb), '[]'::jsonb);
  end if;
  v_append := coalesce(nullif(p_item->'append_attachments', 'null'::jsonb), '[]'::jsonb);
  for v_att in select value from jsonb_array_elements(v_append) loop
    -- Reenvio do mesmo arquivo (mesma path ou url) não duplica.
    if not exists (
      select 1 from jsonb_array_elements(v_new.attachments) a
       where (v_att ? 'path' and a.value->>'path' = v_att->>'path')
          or (v_att ? 'url' and a.value->>'url' = v_att->>'url')
    ) then
      v_new.attachments := v_new.attachments || jsonb_build_array(v_att);
    end if;
  end loop;

  -- Liga ao roteiro se ainda não estava ligado.
  if v_new.parent_id is null and v_parent is not null then
    update public.content_production_items set parent_id = v_parent where id = v_cur.id;
    v_cur.parent_id := v_parent;
    v_new.parent_id := v_parent;
  end if;

  if (v_new.title, v_new.platform, v_new.script, v_new.caption, v_new.publish_date,
      v_new.source_links, v_new.inspiration, v_new.attachments)
     is not distinct from
     (v_cur.title, v_cur.platform, v_cur.script, v_cur.caption, v_cur.publish_date,
      v_cur.source_links, v_cur.inspiration, v_cur.attachments) then
    return v_cur;
  end if;

  if v_cur.status in ('Agendado', 'Published') then
    raise exception 'item % (%) já está %; não aceita nova versão', v_code, v_kind, v_cur.status
      using errcode = '55000';
  end if;

  -- Versão ainda não revisada: atualiza no lugar, sem snapshot.
  if not exists (
    select 1 from public.content_reviews
     where item_id = v_cur.id and version = v_cur.version
  ) then
    update public.content_production_items
       set title = v_new.title,
           platform = v_new.platform,
           script = v_new.script,
           caption = v_new.caption,
           publish_date = v_new.publish_date,
           source_links = v_new.source_links,
           inspiration = v_new.inspiration,
           attachments = v_new.attachments,
           status = 'Aguardando Victor'
     where id = v_cur.id
    returning * into v_new;
    return v_new;
  end if;

  insert into public.content_item_versions (item_id, version, snapshot, created_by)
  values (
    v_cur.id,
    v_cur.version,
    jsonb_build_object(
      'title', v_cur.title,
      'platform', v_cur.platform,
      'status', v_cur.status,
      'script', v_cur.script,
      'caption', v_cur.caption,
      'publish_date', v_cur.publish_date,
      'source_links', v_cur.source_links,
      'inspiration', v_cur.inspiration,
      'attachments', v_cur.attachments
    ),
    p_bot
  );

  update public.content_production_items
     set title = v_new.title,
         platform = v_new.platform,
         script = v_new.script,
         caption = v_new.caption,
         publish_date = v_new.publish_date,
         source_links = v_new.source_links,
         inspiration = v_new.inspiration,
         attachments = v_new.attachments,
         version = v_cur.version + 1,
         status = 'Aguardando Victor'
   where id = v_cur.id
  returning * into v_new;

  return v_new;
end;
$$;

comment on function public.inbox_upsert_item(text, jsonb) is
  'Entrada dos bots na Sala de Produção. Chamada só pela Edge Function production-inbox (service role)';

revoke execute on function public.inbox_upsert_item(text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_upsert_item(text, jsonb) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual). O bucket só sai vazio: apague os arquivos antes pelo painel.
-- ─────────────────────────────────────────────────────────────────────────────
-- drop function if exists public.inbox_upsert_item(text, jsonb);
-- delete from storage.buckets where id = 'bot-deliveries';
