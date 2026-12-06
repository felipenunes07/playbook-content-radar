-- Sala de Produção: o Victor edita o roteiro e a legenda na tela de revisão.
-- Pedido do Victor no Squad Sync de 04/12: reescrever com as palavras dele e
-- deixar pronto no Hub, sem pedir ajuste ao bot.
-- Depende das Fases 1, 2 e 3.
--
-- O que entra:
--   1) coluna edited_by: quem do time escreveu a versão atual (vazio = o bot);
--   2) edit_content_text: grava a edição como versão nova (a anterior vai para
--      content_item_versions com created_by = quem editou);
--   3) inbox_upsert_item de novo, com uma mudança: a versão que o Victor editou
--      nunca é sobrescrita no lugar. Se o bot reenviar, o texto do Victor vira
--      histórico e aparece em "O que mudou". Sem isso, um reenvio do bot apagava
--      a edição sem deixar rastro.
-- Pode rodar de novo sem efeito colateral. Rollback no fim, comentado.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Quem escreveu a versão atual
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.content_production_items
  add column if not exists edited_by text;

comment on column public.content_production_items.edited_by is
  'Quem do time editou o texto da versão atual na tela de revisão. Vazio = a versão é do bot';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) edit_content_text: o Victor troca o roteiro e a legenda.
--
-- Regras:
--   - p_version precisa ser a versão atual (PV409), como na decisão;
--   - só item de bot (42501) e só em 'Aguardando Victor', 'Ajustar' ou
--     'Aprovado' (55000): Agendado e Publicado já foram para o Zernio;
--   - texto vazio ou só espaço vira null (apaga o campo);
--   - nada mudou: não grava nada e devolve o item como está;
--   - mudou: guarda a versão atual em content_item_versions (created_by =
--     quem editou), faz version + 1, marca edited_by. O status não muda:
--     editar não é aprovar.
-- Erros: 22023 = dado inválido, P0002 = item não existe, 42501 = item não é de
-- bot, 55000 = status não aceita edição, PV409 = versão desatualizada.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.edit_content_text(
  p_item_id uuid,
  p_version int,
  p_script text,
  p_caption text,
  p_editor text
)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur public.content_production_items;
  v_new public.content_production_items;
  v_script text := nullif(btrim(p_script), '');
  v_caption text := nullif(btrim(p_caption), '');
  v_editor text := nullif(btrim(p_editor), '');
begin
  if p_item_id is null or p_version is null then
    raise exception 'item e versão são obrigatórios' using errcode = '22023';
  end if;
  if v_editor is null then
    raise exception 'quem editou é obrigatório' using errcode = '22023';
  end if;

  -- Mesma trava da decisão e do envio do bot: um de cada vez.
  select * into v_cur
    from public.content_production_items
   where id = p_item_id
   for update;

  if not found then
    raise exception 'item % não existe', p_item_id using errcode = 'P0002';
  end if;
  if v_cur.origin_bot is null then
    raise exception 'item % não veio de um bot; edite no Desenvolvimento', p_item_id
      using errcode = '42501';
  end if;
  if v_cur.version <> p_version then
    raise exception 'versão desatualizada: você editou a versão %, a atual é a %', p_version, v_cur.version
      using errcode = 'PV409';
  end if;
  if v_cur.status not in ('Aguardando Victor', 'Ajustar', 'Aprovado') then
    raise exception 'item está %; não aceita edição', v_cur.status using errcode = '55000';
  end if;

  if (v_script, v_caption) is not distinct from (v_cur.script, v_cur.caption) then
    return v_cur;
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
    v_editor
  );

  update public.content_production_items
     set script = v_script,
         caption = v_caption,
         version = v_cur.version + 1,
         edited_by = v_editor
   where id = v_cur.id
  returning * into v_new;

  return v_new;
end;
$$;

comment on function public.edit_content_text(uuid, int, text, text, text) is
  'Victor reescreve roteiro e legenda de um item de bot. Chamada só pela Edge Function production-room (service role)';

revoke execute on function public.edit_content_text(uuid, int, text, text, text) from public, anon, authenticated;
grant execute on function public.edit_content_text(uuid, int, text, text, text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) inbox_upsert_item: igual à Fase 2, mais a regra do edited_by
--    (procure "edited_by" abaixo; o resto não mudou).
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

  -- Versão ainda não revisada e não editada pelo Victor: atualiza no lugar,
  -- sem snapshot. Se o Victor editou o texto, a versão dele vira histórico.
  if v_cur.edited_by is null and not exists (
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
           edited_by = null,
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
         edited_by = null,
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
-- ROLLBACK (manual). Volte a inbox_upsert_item rodando a Fase 2 de novo antes
-- de tirar a coluna. As versões já gravadas ficam.
-- ─────────────────────────────────────────────────────────────────────────────
-- drop function if exists public.edit_content_text(uuid, int, text, text, text);
-- \i supabase/migrations/20261202130000_sala_producao_fase2.sql
-- alter table public.content_production_items drop column if exists edited_by;
