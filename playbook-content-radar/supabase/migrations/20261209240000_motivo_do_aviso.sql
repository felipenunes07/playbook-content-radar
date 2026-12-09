-- ─────────────────────────────────────────────────────────────────────────────
-- Histórico do material guarda por que o aviso ao bot não chegou
-- (ex.: "HTTP 409: rotina ocupada", "O bot não respondeu em 20 s").
-- Aditiva. Só a service_role (Edge Functions).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.content_material_events add column if not exists notify_error text
  constraint content_material_events_notify_error_check check (notify_error is null or length(notify_error) between 1 and 300);

-- Rollback:
-- alter table public.content_material_events drop column if exists notify_error;
