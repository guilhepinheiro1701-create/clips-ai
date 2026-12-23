import { describe, expect, it } from 'vitest';
import { errorResponse } from '@/lib/api';
import { errors } from '@/lib/errors';
import { inPortuguese } from '@/lib/errors-pt';

describe('errors in Portuguese', () => {
  it('answers the site and the app in Portuguese, and keeps the code', async () => {
    const res = errorResponse(errors.notFound('Clip'));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toMatchObject({ code: 'not_found', message: 'Clipe não encontrado.' });
    expect((await errorResponse(errors.unauthorized()).json()).error).toMatchObject({ message: 'Entre na sua conta para fazer isso.', action: 'Entre e tente de novo.' });
  });

  it('keeps the part that varies', () => {
    expect(inPortuguese('Too many requests. Try again in 12s.')).toBe('Pedidos demais. Tente de novo em 12 s.');
    expect(inPortuguese('TikTok could not publish the video: spam_risk_too_many_pending_share.')).toMatch(/rascunhos demais/);
    expect(inPortuguese('email: Enter a valid email address.')).toBe('Digite um e-mail válido.');
  });

  it('leaves what it does not know, and what is Portuguese already, alone', () => {
    for (const s of ['Escolha pelo menos uma rede.', 'graph.facebook.com: Bad thing', 'constructor']) expect(inPortuguese(s)).toBe(s);
    expect(inPortuguese(null)).toBeNull();
  });
});
