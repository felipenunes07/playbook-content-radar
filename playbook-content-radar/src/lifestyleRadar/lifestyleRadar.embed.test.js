import { describe, expect, it } from 'vitest';
import { parseGuide, postEmbed } from './lifestyleRadar.js';

describe('postEmbed', () => {
  it('monta o player oficial de cada rede a partir do link do post', () => {
    expect(postEmbed({ platform: 'instagram', post_url: 'https://www.instagram.com/p/DgfuRVgAbt-/' }))
      .toEqual({ src: 'https://www.instagram.com/p/DgfuRVgAbt-/embed/', tall: true });
    expect(postEmbed({ platform: 'tiktok', post_url: 'https://www.tiktok.com/@x/video/7705661330006592798' }))
      .toEqual({ src: 'https://www.tiktok.com/embed/v2/7705661330006592798', tall: true });
    expect(postEmbed({ platform: 'linkedin', post_url: 'https://www.linkedin.com/posts/victor_larga-activity-7408123456789012345-abcd' }).src)
      .toBe('https://www.linkedin.com/embed/feed/update/urn:li:activity:7408123456789012345');
    expect(postEmbed({ platform: 'linkedin', post_url: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:7408123456789012345/' }).src)
      .toBe('https://www.linkedin.com/embed/feed/update/urn:li:ugcPost:7408123456789012345');
    expect(postEmbed({ platform: 'x', post_url: 'https://x.com/naval/status/1002103360646823936' }).src)
      .toBe('https://platform.twitter.com/embed/Tweet.html?id=1002103360646823936&dnt=true');
    expect(postEmbed({ platform: 'youtube', post_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }).src)
      .toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  });

  it('link que não é de post não vira player', () => {
    expect(postEmbed({ platform: 'linkedin', post_url: 'https://www.linkedin.com/in/alguem/' })).toBeNull();
    expect(postEmbed({ platform: 'x', post_url: 'javascript:alert(1)' })).toBeNull();
  });
});

describe('parseGuide', () => {
  it('separa a ideia das partes do roteiro', () => {
    expect(parseGuide('A cena do aluguel.\nFormato: câmera, 45 s\nAbre com: "Eu tinha: quase 30"\nVictor completa: o que ouviu')).toEqual({
      idea: 'A cena do aluguel.',
      steps: [
        { label: 'Formato', text: 'câmera, 45 s' },
        { label: 'Abre com', text: '"Eu tinha: quase 30"' },
        { label: 'Victor completa', text: 'o que ouviu' },
      ],
    });
  });

  it('texto corrido antigo continua aparecendo inteiro', () => {
    expect(parseGuide('Victor na mesa: fala do setup.')).toEqual({ idea: 'Victor na mesa: fala do setup.', steps: [] });
    expect(parseGuide(null)).toEqual({ idea: '', steps: [] });
  });
});
