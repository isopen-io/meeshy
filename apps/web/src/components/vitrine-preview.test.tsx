import { beforeAll, describe, expect, test } from 'bun:test';

import type { ServedProfileDecor } from '@meeshy/shared/types/profile-decor';
import { RELATION_LEVELS, type RelationLevel } from '@meeshy/shared/types/relation';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { localVitrineView } from '@/lib/profile/vitrine-preview';
import { kitMount } from '@/test-support/kit-mount';

import { VisitorVitrine, VitrineCapabilities, VitrinePreview } from './vitrine-preview';

const { mount, render, act } = kitMount();

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});

const PROFILE = { displayName: 'Aïssa Ndiaye', username: 'aissa', avatar: null, bio: 'Designer sonore à Dakar.' } as const;
const viewAt = (level: RelationLevel) => localVitrineView({ level, targetId: 'owner-1' });
const lockedRows = (root: HTMLElement) => [...root.querySelectorAll('[data-kit-locked-row]')];
const text = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/gu, ' ').trim();

const preview = (level: RelationLevel, onLevel: (next: RelationLevel) => void = () => undefined, decor?: ServedProfileDecor) => (
  <VitrinePreview language="fr" profile={PROFILE} level={level} onLevel={onLevel} view={viewAt(level)} {...(decor === undefined ? {} : { decor })} />
);

const EQUIPPED: ServedProfileDecor = {
  avatarRing: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null },
  banner: null,
};
const UNRINGED: ServedProfileDecor = { avatarRing: null, banner: null };

describe('VitrinePreview — ma Vitrine telle que la voit un cercle', () => {
  test('six onglets, Public en tête et sélectionné, dans l’ordre de la loi', () => {
    const root = mount(preview('PUBLIC'));
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    expect(root.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Voir ma vitrine comme');
    expect(tabs.map((tab) => text(tab))).toEqual(['Public', 'Communauté', 'Connaissance', 'Ami', 'Proche', 'Sang']);
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false', 'false', 'false']);
  });

  test('toucher un cercle le demande à l’hôte, au clavier comme au doigt', () => {
    const asked: RelationLevel[] = [];
    const onLevel = (next: RelationLevel) => asked.push(next);
    const root = mount(preview('PUBLIC', onLevel));
    act(() => (root.querySelectorAll('[role="tab"]')[3] as HTMLButtonElement).click());
    expect(asked).toEqual(['FRIEND']);
  });

  test('l’identité montrée est celle de la fiche : nom, pseudo, bio', () => {
    const root = mount(preview('PUBLIC'));
    expect(root.textContent).toContain('Aïssa Ndiaye');
    expect(root.textContent).toContain('@aissa');
    expect(root.textContent).toContain('Designer sonore à Dakar.');
  });

  test('ce qui est fermé se montre en rangées verrouillées du kit, avec le cercle qui l’ouvre', () => {
    const root = mount(preview('PUBLIC'));
    const rows = lockedRows(root);
    expect(rows.length).toBeGreaterThan(0);
    const battery = rows.find((row) => text(row).includes('Batterie'));
    expect(battery).toBeDefined();
    expect(text(battery)).toContain('dès Proche');
    expect(battery?.getAttribute('aria-label')).toContain('verrouillé');
  });

  test('chaque cercle plus haut ferme autant ou moins de rangées, et au moins un cran en ferme moins', () => {
    const root = mount(preview('PUBLIC'));
    const counts = RELATION_LEVELS.map((level) => {
      render(preview(level));
      return lockedRows(root).length;
    });
    counts.forEach((count, rank) => expect(count <= (counts[rank - 1] ?? Infinity)).toBe(true));
    expect(counts[0]).toBeGreaterThan(counts[counts.length - 1] ?? 0);
  });

  test('aucune rangée fermée ne porte la valeur protégée : seul le nom de la chose et le cercle', () => {
    const root = mount(preview('PUBLIC'));
    for (const row of lockedRows(root)) expect(text(row)).toMatch(/^[^0-9]*(dès|Sang)/u);
  });

  test('ce qui est ouvert est dit à part : une liste « ouvert à ce niveau »', () => {
    const root = mount(preview('FRIEND'));
    const opened = root.querySelector('[data-vitrine-opened]');
    expect(opened).not.toBeNull();
    expect(text(opened)).toContain('Présence');
  });

  test('dans la feuille, rien ne passe au-dessus de son titre (h2) : ni h1, et le nom et les sections sont des h3', () => {
    const root = mount(preview('FRIEND'));
    expect(root.querySelector('h1, h2')).toBeNull();
    expect([...root.querySelectorAll('h3')].map((node) => text(node))).toEqual(['Aïssa Ndiaye', 'Ouvert à ce niveau', 'Masqué à ce niveau', 'Ma vitrine telle que la voit chaque cercle']);
  });

  test('ce que l’onglet montre est son panneau, nommé par le cercle choisi', () => {
    const root = mount(preview('CLOSE'));
    const panel = root.querySelector('[role="tabpanel"]');
    expect(panel).not.toBeNull();
    const label = root.querySelector(`#${CSS.escape(panel?.getAttribute('aria-labelledby') ?? 'absent')}`);
    expect(text(label)).toBe('Vu par : Proche');
    expect(panel?.querySelector('[data-kit-locked-row]')).not.toBeNull();
  });

  test('deux listes montées ensemble ne partagent aucun identifiant : chaque section est nommée par SON titre', () => {
    const root = mount(
      <>
        <VitrineCapabilities language="fr" view={viewAt('FRIEND')} />
        <VitrineCapabilities language="fr" view={viewAt('PUBLIC')} />
      </>,
    );
    const ids = [...root.querySelectorAll('[id]')].map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const section of root.querySelectorAll('section[aria-labelledby]')) {
      expect(section.querySelector(`#${CSS.escape(section.getAttribute('aria-labelledby') ?? '')}`)).not.toBeNull();
    }
  });

  test('sans verdict du tout (bloqué, ancien serveur) : aucune section inventée, pas de rangée', () => {
    const root = mount(<VitrineCapabilities language="fr" view={{ ...viewAt('PUBLIC'), capabilities: {} }} />);
    expect(lockedRows(root)).toHaveLength(0);
    expect(root.querySelector('[data-vitrine-opened]')).toBeNull();
  });
});

describe('le contour équipé se rejoue dans l’aperçu (#19169)', () => {
  test('avec un décor équipé, l’avatar porte le ring du décor', () => {
    const root = mount(preview('PUBLIC', () => undefined, EQUIPPED));
    expect(root.querySelector('[data-avatar-ring="filet"]')).not.toBeNull();
  });

  test('sans décor transmis, aucun ring : l’aperçu local ne l’invente pas', () => {
    const root = mount(preview('PUBLIC'));
    expect(root.querySelector('[data-avatar-ring]')).toBeNull();
  });

  test('décor transmis sans contour équipé : aucun ring non plus', () => {
    const root = mount(preview('PUBLIC', () => undefined, UNRINGED));
    expect(root.querySelector('[data-avatar-ring]')).toBeNull();
  });
});

describe('VisitorVitrine — la page publique est exactement le niveau Public', () => {
  test('dit que le profil est public, puis ne montre QUE ce qui est réservé aux cercles', () => {
    const root = mount(<VisitorVitrine language="fr" targetId="owner-1" />);
    expect(text(root.querySelector('[data-vitrine-visitor]'))).toContain('Profil public');
    expect(root.querySelector('[data-vitrine-opened]')).toBeNull();
    expect(text(root.querySelector('[data-vitrine-locked] h2'))).toBe('Réservé à ses cercles');
  });

  test('les rangées sont celles de la vue Public de « Voir comme », rangée pour rangée', () => {
    const visitor = lockedRows(mount(<VisitorVitrine language="fr" targetId="owner-1" />)).map((row) => text(row));
    const owner = lockedRows(mount(preview('PUBLIC'))).map((row) => text(row));
    expect(visitor).toEqual(owner);
    expect(visitor.length).toBeGreaterThan(0);
  });

  test('aucune action d’écriture pour un visiteur : ni geste, ni lien, ni bouton dans les rangées fermées', () => {
    const root = mount(<VisitorVitrine language="fr" targetId="owner-1" />);
    expect(root.querySelectorAll('[data-vitrine-locked] button, [data-vitrine-locked] a')).toHaveLength(0);
  });
});
