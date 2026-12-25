/**
 * How to open the numbers of each network, shown where a permission is
 * missing (Settings, Redes sociais), on the site and on the phone. The
 * permission goes into the owner's own developer app first; without it the
 * network refuses the whole sign-in. Menu names change: fix them here.
 */
import type { Platform } from './types';

export function metricGuide(p: Platform, missing: string[]): string[] {
  const names = missing.map((s) => s.split('/').pop()).join(' e ');
  const last = 'Volte aqui, toque em Liberar métricas e entre com a mesma conta, aceitando tudo. Depois copie o endereço da página que não carrega, cole aqui e toque em Concluir.';
  if (p === 'youtube') return ['No Google Cloud, no mesmo projeto do seu app, procure por “YouTube Analytics API” e toque em Ativar.', last];
  if (p === 'tiktok') return ['Abra o seu app no TikTok for Developers e vá até Scopes.', `Toque em Add scopes, marque ${names} e salve as mudanças.`, last];
  return [
    'Abra o seu app no Meta for Developers e vá em Casos de uso.',
    `No caso de uso ${p === 'instagram' ? 'do Instagram' : 'de gerenciar Páginas'}, toque em Personalizar. Em Permissões, adicione ${names}.`,
    last,
  ];
}
