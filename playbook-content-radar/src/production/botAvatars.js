// Foto de cada bot, a mesma do OpenBot, para a tela mostrar quem fez cada
// conteúdo e para quem vai cada pedido. O nome vem de `origin_bot` /
// `target_bot` ("Carrossel Twitter", "Reels Avatar"...); casa por palavra-chave
// para aceitar variações como "Reels | Avatar Victor".
import showrunner from '../assets/bots/showrunner.webp';
import carrosselTwitter from '../assets/bots/carrossel-twitter.webp';
import reelsAvatar from '../assets/bots/reels-avatar.webp';
import reelsEditor from '../assets/bots/reels-editor.webp';
import socialMedia from '../assets/bots/social-media.webp';
import instagramMagnet from '../assets/bots/instagram-magnet.svg';

const AVATARS = [
  [/instagram\s*magnet/i, instagramMagnet],
  [/social/i, socialMedia],
  [/showrunner/i, showrunner],
  [/carrossel|twitter|tweet/i, carrosselTwitter],
  [/avatar/i, reelsAvatar],
  [/editor/i, reelsEditor],
];

export function botAvatar(name) {
  if (!name) return null;
  const hit = AVATARS.find(([re]) => re.test(String(name)));
  return hit ? hit[1] : null;
}
