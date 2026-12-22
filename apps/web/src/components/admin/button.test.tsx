import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { describe, expect, test } from 'bun:test';

import { setupAdminKitTests } from '@/test-support/admin-harness';

import { AdminButton } from './button';

const { mount } = setupAdminKitTests();

const buttonOf = (host: HTMLElement) => host.querySelector('button') as HTMLButtonElement;

describe('AdminButton — le bouton commun de l’administration', () => {
  test('l’action principale est un APLAT de la marque : aucun dégradé, 44 px', async () => {
    const host = await mount(<AdminButton tone="primary">Enregistrer</AdminButton>);
    const style = buttonOf(host).style;
    expect(style.backgroundColor).toBe('var(--color-ios-brand)');
    expect(style.backgroundImage).toBe('');
    expect(style.cssText).not.toContain('gradient');
    expect(style.minHeight).toBe('44px');
    expect(buttonOf(host).className).toContain('text-ios-on-brand');
  });

  test('le GROS bouton (`size="lg"`) : 52 px, pour les gestes d’une carte ou d’une feuille (#10562)', async () => {
    const host = await mount(<AdminButton size="lg">Régénérer le mot de passe</AdminButton>);
    expect(buttonOf(host).style.minHeight).toBe('52px');
    expect(buttonOf(host).className).toContain('rounded-card');
  });

  test('un bouton de ligne (md) ne replie jamais son libellé ; le gros bouton (lg) le peut (#10461)', async () => {
    const host = await mount(
      <>
        <AdminButton>Mettre hors ligne</AdminButton>
        <AdminButton size="lg">Régénérer le mot de passe</AdminButton>
      </>,
    );
    const [row, big] = [...host.querySelectorAll('button')];
    expect(row?.className).toContain('whitespace-nowrap');
    expect(big?.className).not.toContain('whitespace-nowrap');
  });

  test('un bouton qui se replie (`wrap`) tient dans une colonne de 195 px : borné à sa colonne, marge qui suit la largeur (#25402)', async () => {
    const host = await mount(<AdminButton tone="primary" wrap>Réessayer</AdminButton>);
    const style = buttonOf(host).style;
    expect(style.maxWidth).toBe('100%');
    expect(style.flexWrap).toBe('wrap');
    expect(style.paddingInline).toContain('vw');
  });

  test('secondaire et danger : une surface bordée, le danger porte le ton du danger', async () => {
    const host = await mount(
      <>
        <AdminButton>Annuler</AdminButton>
        <AdminButton tone="danger">Fermer le lien</AdminButton>
      </>,
    );
    const [secondary, danger] = [...host.querySelectorAll('button')];
    expect(secondary?.style.color).toBe('var(--color-ios-ink)');
    expect(danger?.style.color).toBe('var(--color-danger)');
    for (const button of [secondary, danger]) expect(button?.style.minHeight).toBe('44px');
  });

  test('le danger PLEIN (`filled`) : un aplat du danger, texte clair — la confirmation d’un geste irréversible (#25402)', async () => {
    const host = await mount(<AdminButton tone="danger" filled>Supprimer</AdminButton>);
    expect(buttonOf(host).style.backgroundColor).toBe('var(--color-danger)');
    expect(buttonOf(host).className).toContain('text-ios-on-brand');
  });

  test('désactivé ou occupé : le bouton ne part pas, et l’occupation se dit', async () => {
    let clicks = 0;
    const host = await mount(
      <>
        <AdminButton disabled onClick={() => (clicks += 1)}>A</AdminButton>
        <AdminButton busy onClick={() => (clicks += 1)}>B</AdminButton>
      </>,
    );
    const [disabled, busy] = [...host.querySelectorAll('button')];
    await act(async () => disabled?.click());
    await act(async () => busy?.click());
    expect(clicks).toBe(0);
    expect(busy?.getAttribute('aria-busy')).toBe('true');
    expect(disabled?.getAttribute('aria-busy')).toBe('false');
  });

  test('le clic est remonté, les ancres de recette et le nom accessible sont posés', async () => {
    let clicks = 0;
    const host = await mount(
      <AdminButton data={{ 'data-admin-create-open': '' }} label="Créer un compte" onClick={() => (clicks += 1)}>
        +
      </AdminButton>,
    );
    await act(async () => buttonOf(host).click());
    expect(clicks).toBe(1);
    expect(buttonOf(host).hasAttribute('data-admin-create-open')).toBe(true);
    expect(buttonOf(host).getAttribute('aria-label')).toBe('Créer un compte');
  });
});

describe('AdminButton répond à l’appui (#18412)', () => {
  test('actif ou inactif, le bouton porte la recette d’appui', async () => {
    const host = await mount(
      <>
        <AdminButton>Annuler</AdminButton>
        <AdminButton disabled>Fermer</AdminButton>
      </>,
    );
    for (const button of host.querySelectorAll('button')) expect(button.className.split(' ')).toContain('btn-press');
  });

  test('l’opacité de repos est une classe, jamais un style en ligne qui masquerait le voile', async () => {
    const host = await mount(
      <>
        <AdminButton>Annuler</AdminButton>
        <AdminButton busy>Fermer</AdminButton>
      </>,
    );
    const [idle, busy] = [...host.querySelectorAll('button')];
    expect(idle?.style.opacity).toBe('');
    expect(busy?.style.opacity).toBe('');
    expect(idle?.className.split(' ')).not.toContain('opacity-45');
    expect(busy?.className.split(' ')).not.toContain('opacity-45');
  });

  test('un geste EN COURS ne se lit pas comme un geste interdit : anneau, curseur de progression, pas de voile', async () => {
    const host = await mount(
      <>
        <AdminButton busy>Enregistrer</AdminButton>
        <AdminButton disabled>Fermer</AdminButton>
      </>,
    );
    const [busy, disabled] = [...host.querySelectorAll('button')];
    expect(busy?.className.split(' ')).toContain('cursor-progress');
    expect(busy?.querySelector('[data-admin-button-progress]')).not.toBeNull();
    expect(busy?.textContent).toContain('Enregistrer');
    expect(disabled?.className.split(' ')).toContain('opacity-45');
    expect(disabled?.querySelector('[data-admin-button-progress]')).toBeNull();
  });
});

describe('les gestes des fiches de membre passent par le bouton commun', () => {
  test('« primary » n’a plus de dégradé : le texte blanc tient son contraste, l’ancre de l’écran reste', async () => {
    const host = await mount(<AdminButton tone="primary" data={{ 'data-admin-create-open': '' }}>Créer un compte</AdminButton>);
    expect(buttonOf(host).style.backgroundColor).toBe('var(--color-ios-brand)');
    expect(buttonOf(host).style.cssText).not.toContain('gradient');
    expect(buttonOf(host).hasAttribute('data-admin-create-open')).toBe(true);
  });

  test('la fiche d’un membre ne garde aucune copie locale des briques du kit', () => {
    const parts = readFileSync(fileURLToPath(new URL('../../routes/admin-member-parts.tsx', import.meta.url)), 'utf8');
    expect(parts).not.toMatch(/export function (SectionButton|Texte|Choix|Bascule|BadgeVerifie|useFieldFocus)\b/);
  });
});
