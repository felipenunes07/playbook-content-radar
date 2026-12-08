-- Os bots também entregam GIF (kind image) e PDF (kind document, como o
-- material do lead magnet) pela production-inbox. A função já aceita os dois
-- (MIME_EXT em supabase/functions/_shared/productionInbox.ts); aqui o bucket
-- passa a aceitar também. O resto da lista e o limite de 50 MB não mudam.
-- Prova: supabase/tests/entregasPdfGif.migration.test.js
update storage.buckets
   set allowed_mime_types = array(
     select distinct m
       from unnest(coalesce(allowed_mime_types, '{}'::text[]) || array['image/gif', 'application/pdf']) as m
      order by m
   )
 where id = 'bot-deliveries'
   and not (array['image/gif', 'application/pdf'] <@ coalesce(allowed_mime_types, '{}'::text[]));

-- ROLLBACK (manual):
-- update storage.buckets
--    set allowed_mime_types = array_remove(array_remove(allowed_mime_types, 'image/gif'), 'application/pdf')
--  where id = 'bot-deliveries';
