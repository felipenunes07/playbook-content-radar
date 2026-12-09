import { describe, expect, it } from 'vitest';
import { botAvatar } from './botAvatars.js';

describe('botAvatar', () => {
  it('Social Media e Instagram Magnet têm foto; o Lead Magnet não pega a do Instagram Magnet', () => {
    expect(botAvatar('Social Media')).toMatch(/social-media/);
    expect(botAvatar('Social Media | Instagram')).toMatch(/social-media/);
    expect(botAvatar('Instagram Magnet')).toMatch(/instagram-magnet|svg/);
    expect(botAvatar('Lead Magnet')).toBeNull();
    expect(botAvatar('Showrunner')).toMatch(/showrunner/);
  });
});
