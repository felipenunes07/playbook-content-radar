-- ─────────────────────────────────────────────────────────────────────────────
-- Vídeo aprovado com material não muda sem o Victor.
--
-- No R19 (09/12) o Social Media achou a legenda aprovada fora de uma regra
-- nova, pediu outra ao Showrunner, e o Reels Editor mandou a v2. O vídeo
-- saiu de Aprovado e voltou para "Aguardando Victor" sem ninguém do time
-- pedir. A partir daqui, depois que o vídeo editado é aprovado e tem material,
-- bot nenhum manda versão nova. O bot sugere no set_progress e o Victor decide:
-- edita o texto no hub (a edição dele mantém Aprovado) ou usa "Voltar para
-- Edição" (que tira o vídeo de Aprovado e libera a versão nova).
--
-- Como reconhece a versão nova de bot: inbox_upsert_item é o único caminho
-- que sobe a versão E volta o status para 'Aguardando Victor'. A edição do
-- Victor sobe a versão mas mantém o status, e reopen_edit muda o status sem
-- subir a versão.
-- Erro 55000, que a production-inbox devolve como 409 com a mensagem.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.guard_approved_material_version()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.status = 'Aprovado'
     and new.status = 'Aguardando Victor'
     and new.version > old.version
     and exists (select 1 from public.content_materials where item_id = old.id) then
    raise exception 'o % já foi aprovado pelo Victor e tem material; não aceita versão nova de bot. Mande a sugestão em set_progress e o Victor decide', old.code
      using errcode = '55000';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_approved_material_version on public.content_production_items;
create trigger guard_approved_material_version
  before update of version, status on public.content_production_items
  for each row
  when (old.status = 'Aprovado' and new.status = 'Aguardando Victor')
  execute function public.guard_approved_material_version();

comment on function public.guard_approved_material_version() is
  'Vídeo aprovado com material não recebe versão nova de bot; o Victor reabre pelo hub (Voltar para Edição)';
