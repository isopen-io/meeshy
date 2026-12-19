import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, test } from 'bun:test';

import type { ActiveCall } from '@/lib/calls/call-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { CallPreviewConsentToggles } from './call-preview-consent';

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});

const call = (over: Partial<ActiveCall>): ActiveCall => ({ isGroup: false, media: 'video', title: 'Amina', ...over }) as ActiveCall;

describe('les boutons de l’aperçu consenti', () => {
  test('premier appel vidéo : micro non pressé, caméra pressée, libellés « avant le décroché »', () => {
    const html = renderToStaticMarkup(<CallPreviewConsentToggles call={call({})} language="fr" />);
    expect(html).toContain('Micro avant le décroché');
    expect(html).toContain('Caméra avant le décroché');
    expect(html).toMatch(/aria-pressed="false"[^>]*data-call-preview-mic/);
    expect(html).toMatch(/aria-pressed="true"[^>]*data-call-preview-camera/);
  });

  test('chaque bouton dit à qui il s’applique, comme l’indice d’iOS', () => {
    const html = renderToStaticMarkup(<CallPreviewConsentToggles call={call({})} language="fr" />);
    expect(html).toContain('Décide si Amina vous entend avant de décrocher');
    expect(html).toContain('Décide si Amina vous voit avant de décrocher');
    expect(html).toMatch(/aria-describedby="[^"]+"[^>]*data-call-preview-mic/);
    expect(html).toMatch(/aria-describedby="[^"]+"[^>]*data-call-preview-camera/);
  });

  test('un appel vocal ne propose pas la caméra, un groupe rien', () => {
    expect(renderToStaticMarkup(<CallPreviewConsentToggles call={call({ media: 'audio' })} language="fr" />)).not.toContain('data-call-preview-camera');
    expect(renderToStaticMarkup(<CallPreviewConsentToggles call={call({ isGroup: true })} language="fr" />)).toBe('');
  });
});
