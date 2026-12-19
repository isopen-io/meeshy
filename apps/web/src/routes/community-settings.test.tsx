import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { loadCommunitySettingsCatalog } from '@/lib/i18n-community-settings-catalog';

import { CommunityActionTiles } from './community-detail-parts';
import { SettingsCreatorOnly, SettingsDangerZone, SettingsImages, SettingsSaveButton } from './community-settings-parts';

/**
 * LES RÉGLAGES DESSINÉS (#6377) — « Enregistrer » inerte tant que rien ne
 * change, la zone dangereuse nommée, le refus d'un non-créateur dit dans la
 * langue du lecteur, et l'entrée « Réglages » du détail qui mène à l'écran.
 */

const noop = () => undefined;

describe('les réglages d’une communauté', () => {
  beforeAll(async () => {
    await Promise.all([loadInterfaceCatalog('fr'), loadCommunitySettingsCatalog('fr'), loadCommunitySettingsCatalog('ar'), loadCommunityMembershipCatalog('fr')]);
  });

  test('« Enregistrer » est un bouton d’envoi, inerte et dit inerte quand rien ne change', () => {
    const html = renderToStaticMarkup(<SettingsSaveButton language="fr" saving={false} disabled />);
    expect(html).toContain('type="submit"');
    expect(html).toContain('Enregistrer');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain(' disabled="');
  });

  test('« Enregistrer » est un bouton texte d’en-tête qui soumet le formulaire de loin : 44 px, encre de marque quand il agit, grise sinon', () => {
    const active = renderToStaticMarkup(<SettingsSaveButton language="fr" saving={false} disabled={false} />);
    expect(active).toContain('form="community-settings-form"');
    expect(active).toContain('min-height:44px');
    expect(active).toContain('min-width:44px');
    expect(active).toContain('color:var(--color-ios-brand)');
    expect(active).not.toContain('background-color');
    expect(active).not.toContain('w-full');
    const idle = renderToStaticMarkup(<SettingsSaveButton language="fr" saving={false} disabled />);
    expect(idle).toContain('color:var(--color-ios-ink-3)');
  });

  test('pendant l’envoi, le bouton le dit', () => {
    const html = renderToStaticMarkup(<SettingsSaveButton language="fr" saving disabled />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Enregistrement…');
    expect(html).toContain('data-kit-progress-ring');
    expect(renderToStaticMarkup(<SettingsSaveButton language="fr" saving={false} disabled={false} />)).not.toContain('data-kit-progress-ring');
  });

  test('pendant la suppression, « Supprimer » le dit : occupé, l’anneau à la place de la croix, à pleine encre', () => {
    const html = renderToStaticMarkup(<SettingsDangerZone language="fr" disabled deleting onDelete={noop} />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-kit-progress-ring');
    expect(html).toContain('opacity:1');
    const idle = renderToStaticMarkup(<SettingsDangerZone language="fr" disabled deleting={false} onDelete={noop} />);
    expect(idle).not.toContain('data-kit-progress-ring');
    expect(idle).toContain('opacity:0.55');
    expect(idle).toContain('transition:transform 100ms ease-out, opacity var(--motion-reduced-duration) var(--motion-reduced)');
  });

  test('la zone dangereuse est une section nommée, et « Supprimer » n’est pas un envoi', () => {
    const html = renderToStaticMarkup(<SettingsDangerZone language="fr" disabled={false} deleting={false} onDelete={noop} />);
    expect(html).toContain('aria-labelledby="community-settings-danger"');
    expect(html).toContain('Zone dangereuse');
    expect(html).toContain('type="button"');
    expect(html).toContain('Supprimer la communauté');
  });

  test('un lecteur qui ne l’a pas créée voit un refus annoncé, dans sa langue', () => {
    const html = renderToStaticMarkup(<SettingsCreatorOnly language="ar" />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('للمنشئ فقط');
  });

  test('l’entrée « Réglages » du détail mène à l’écran des réglages', () => {
    const html = renderToStaticMarkup(<CommunityActionTiles language="fr" communityId="m-club" canInvite={false} onAddConversation={null} canEditSettings />);
    expect(html).toContain('href="/communities/m-club/settings"');
    expect(html).toContain('Réglages');
  });

  test('la bannière et l’avatar se changent par deux boutons nommés, de 44 px au moins', () => {
    const html = renderToStaticMarkup(
      <SettingsImages language="fr" name="Club" shown={{ avatar: null, banner: null }} uploading={{}} disabled={false} onPick={noop} />,
    );
    expect(html).toContain('aria-label="Changer la bannière"');
    expect(html).toContain('aria-label="Changer l’avatar"');
    expect(html).toContain('Modifier');
    expect(html).toContain('min-width:44px');
    expect(html).toContain('width:44px;height:44px');
    expect(html).not.toContain('data-community-settings-uploading');
  });

  test('une image servie s’affiche par la route de flux ; une image en cours d’envoi, sous un voile annoncé', () => {
    const html = renderToStaticMarkup(
      <SettingsImages
        language="fr"
        name="Club"
        shown={{ avatar: 'blob:https://meeshy.me/aperçu', banner: '2026/11/65f0c0ffee/banner.webp' }}
        uploading={{ avatar: true }}
        disabled={false}
        onPick={noop}
      />,
    );
    expect(html).toContain('src="blob:https://meeshy.me/aperçu"');
    expect(html).toContain(encodeURIComponent('2026/11/65f0c0ffee/banner.webp'));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Envoi de l’image…');
    expect(html.match(/data-community-settings-uploading/g)?.length).toBe(1);
  });

  test('la capsule « Modifier » posée sur la bannière est le verre du kit', () => {
    const html = renderToStaticMarkup(
      <SettingsImages language="fr" name="Club" shown={{ avatar: null, banner: null }} uploading={{}} disabled={false} onPick={noop} />,
    );
    const pick = html.slice(html.indexOf('data-community-settings-pick="banner"'), html.indexOf('</button>', html.indexOf('data-community-settings-pick="banner"')));
    expect(pick).toContain('glass-tone');
    expect(pick).not.toContain('--color-scrim-strong');
  });

  test('pendant l’envoi d’une image, le voile montre l’anneau indéterminé du kit', () => {
    const html = renderToStaticMarkup(
      <SettingsImages language="fr" name="Club" shown={{ avatar: null, banner: null }} uploading={{ banner: true }} disabled={false} onPick={noop} />,
    );
    const veil = html.slice(html.indexOf('data-community-settings-uploading'));
    expect(veil).toContain('data-kit-progress-ring');
    expect(veil).toContain('data-form="indeterminate"');
    expect(html).toContain('Envoi de l’image…');
  });
});
