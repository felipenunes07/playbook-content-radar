#!/usr/bin/env bash
# Prova das Fases 1 a 4, das capas e dos pedidos num Postgres do Supabase em Docker (nada remoto).
# Uso, na pasta playbook-content-radar/:  bash supabase/tests/sql/prova-docker.sh
# Sobe supabase/postgres:17.6.1.054, aplica as migrações como o usuário postgres
# (o mesmo do remoto), roda as asserções e remove o container no fim.
set -euo pipefail

IMAGE=supabase/postgres:17.6.1.054
NAME=pcr-prova-sala-producao
DIR=supabase/tests/sql
MIG=supabase/migrations

docker rm -f "$NAME" >/dev/null 2>&1 || true
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=postgres "$IMAGE" >/dev/null

# A imagem reinicia o Postgres durante o init; espera os papéis do Supabase.
for _ in $(seq 1 90); do
  if docker exec "$NAME" psql -U postgres -h localhost -tAc "select 1 from pg_roles where rolname = 'service_role'" 2>/dev/null | grep -q 1; then
    break
  fi
  sleep 2
done
sleep 3

run() { # usuário, arquivo
  echo "== $2 (como $1)"
  local out status=0
  out=$(docker exec -i "$NAME" psql -U "$1" -h localhost -d postgres -v ON_ERROR_STOP=1 -q < "$2" 2>&1) || status=$?
  printf '%s\n' "$out" | grep -v '^NOTICE' || true
  return "$status"
}

run supabase_admin "$DIR/00_storage_stub.sql"
run postgres "$DIR/00_schema_atual.sql"
run postgres "$MIG/20261202120000_sala_producao_fase1.sql"
run postgres "$MIG/20261202130000_sala_producao_fase2.sql"
# Rodar a Fase 2 de novo não pode quebrar (idempotente).
run postgres "$MIG/20261202130000_sala_producao_fase2.sql"
run postgres "$MIG/20261202140000_sala_producao_fase3.sql"
# Rodar a Fase 3 de novo não pode quebrar (idempotente).
run postgres "$MIG/20261202140000_sala_producao_fase3.sql"
run postgres "$DIR/10_prova_inbox_upsert_item.sql"
run postgres "$DIR/20_prova_review_content_item.sql"
# Fase 4 (depende das Fases 1 e 2), de novo para provar que é idempotente.
run postgres "$MIG/20261202150000_sala_producao_fase4.sql"
run postgres "$MIG/20261202150000_sala_producao_fase4.sql"
run postgres "$DIR/20_prova_fase4.sql"
# Capas (depende das Fases 1 a 4), duas vezes para provar que é idempotente.
run postgres "$MIG/20261203120000_sala_producao_capas.sql"
run postgres "$MIG/20261203120000_sala_producao_capas.sql"
run postgres "$DIR/30_prova_capas.sql"
# Pedidos a partir do roteiro (depende das capas), duas vezes para provar que é idempotente.
run postgres "$MIG/20261204120000_sala_producao_pedidos.sql"
run postgres "$MIG/20261204120000_sala_producao_pedidos.sql"
run postgres "$DIR/40_prova_pedidos.sql"
# Gravação do Victor vira pedido de Reels editado (depende dos pedidos), duas vezes.
run postgres "$MIG/20261207130000_gravacao_do_victor.sql"
run postgres "$MIG/20261207130000_gravacao_do_victor.sql"
run postgres "$DIR/90_prova_gravacao.sql"
