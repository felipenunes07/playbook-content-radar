// Configuração de perfis/curadores do radar.

// Curadores editoriais cujos votos decidem a aprovação de uma pauta.
export const CURATORS = ['Victor'];

// Membros do time exibidos em listas de responsáveis, workspace e afins.
export const TEAM_MEMBERS = ['Felipe', 'Victor', 'Junior'];

// Quem pode aprovar, pedir ajuste ou reprovar o conteúdo dos bots na Sala de
// Produção. Sem PIN e sem login (decisão do Felipe, 02/12/2026): a decisão grava
// o perfil logado no app. A Edge Function production-room tem uma cópia desta
// lista (REVIEWERS em supabase/functions/_shared/productionRoom.ts); um teste
// garante que as duas são iguais.
export const BOT_REVIEWERS = ['Victor', 'Felipe'];
