import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { GameDuoBlock } from '@meeshy/shared/types/game';

import { gameBlockWithExtrasFixture } from '@/lib/api/game-fixture';
import { buttonNamed, createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { GameDuo, type GameDuoProps } from './game-duo';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression/ligue' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(unmountAll);

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const duo = (patch: Partial<GameDuoBlock> = {}): GameDuoBlock => {
  const block = gameBlockWithExtrasFixture().duo;
  if (block === undefined) throw new Error('la fixture porte le duo');
  return { ...block, unlocked: true, ...patch };
};
const NONE = { status: 'none', duoId: null, role: null, partner: null, mission: null, progress: null, reward: null } as const;
const friends = [{ id: 'friend-1', displayName: 'Amina' }, { id: 'friend-2', displayName: 'Léa' }];

const props = (patch: Partial<GameDuoProps> = {}): GameDuoProps => ({
  duo: duo(),
  levelRecord: 25,
  friends,
  online: true,
  busy: false,
  onInvite: () => undefined,
  onAccept: () => undefined,
  onAbandon: () => undefined,
  ...patch,
});

/**
 * LA MISSION EN DUO (#9385) — jamais ouverte, invitée, active, réussie. Aucune
 * pression : l’écran lit l’état, il n’envoie rien. La mission, la part du
 * partenaire et la récompense viennent du bloc servi.
 */
describe('un duo actif', () => {
  const html = renderToStaticMarkup(<GameDuo {...props()} />);

  test('la mission, ma part, celle du partenaire par son nom, et la barre commune', () => {
    const t = text(html);
    expect(t).toContain('Envoyer 40 messages');
    expect(t).toContain('Toi : 22 sur 40');
    expect(t).toContain('Amina : 31 sur 40');
    expect(t).toContain('À deux : 53 sur 80');
  });

  test('la récompense dit comment elle double', () => {
    expect(text(html)).toContain('Doublée si chacun réalise sa part.');
  });

  test('on peut le quitter à tout moment', () => {
    expect(html).toContain('data-game-duo-abandon');
  });

  test('une part qui dépasse sa cible ne déborde pas', () => {
    const over = duo({ progress: { mine: 90, partner: 31, common: 121, mineDone: true, partnerDone: false, bothDone: false } });
    expect(text(renderToStaticMarkup(<GameDuo {...props({ duo: over })} />))).toContain('Toi : 40 sur 40');
  });
});

describe('les autres états', () => {
  test('verrouillé : le niveau 20 des DEUX et le niveau record de la personne', () => {
    const t = text(renderToStaticMarkup(<GameDuo {...props({ duo: duo({ unlocked: false, ...NONE }), levelRecord: 12 })} />));
    expect(t).toContain('s’ouvre au niveau 20, pour vous deux');
    expect(t).toContain('Au plus haut 12');
    expect(t).toContain('Requis 20');
    expect(t).not.toContain('Il manque');
    expect(t).not.toContain('Tu es au niveau');
  });

  test('jamais ouvert : les amis acceptés se proposent par leur nom', () => {
    const html = renderToStaticMarkup(<GameDuo {...props({ duo: duo(NONE) })} />);
    expect(text(html)).toContain('Inviter Amina');
    expect(text(html)).toContain('Inviter Léa');
  });

  test('la liste n’est jamais tronquée : tous les amis acceptés se proposent, et la liste défile', async () => {
    const many = Array.from({ length: 40 }, (_, index) => ({ id: `f-${index}`, displayName: `Ami ${index}` }));
    const host = await mount(<GameDuo {...props({ duo: duo(NONE), friends: many })} />);
    expect(host.querySelectorAll('[data-game-duo-invite]').length).toBe(40);
    expect(host.querySelector('[data-game-duo-friends]')?.className).toContain('overflow-y-auto');
  });

  test('une courte liste ne porte pas de champ de recherche', async () => {
    const host = await mount(<GameDuo {...props({ duo: duo(NONE) })} />);
    expect(host.querySelector('input[type="search"]')).toBeNull();
  });

  test('la recherche filtre par nom, sans casse ni accent, et dit quand personne ne correspond', async () => {
    const many = [...Array.from({ length: 12 }, (_, index) => ({ id: `f-${index}`, displayName: `Ami ${index}` })), { id: 'lea', displayName: 'Léa' }];
    const picked: string[] = [];
    const host = await mount(<GameDuo {...props({ duo: duo(NONE), friends: many, onInvite: (friend) => picked.push(friend.id) })} />);
    const field = host.querySelector<HTMLInputElement>('input[type="search"]');
    typeInto(field, 'LEA');
    expect(host.querySelectorAll('[data-game-duo-invite]').length).toBe(1);
    await click(buttonNamed(host, 'Inviter Léa'));
    expect(picked).toEqual(['lea']);
    typeInto(field, 'zzz');
    expect(host.querySelectorAll('[data-game-duo-invite]').length).toBe(0);
    expect(host.textContent).toContain('Aucun ami ne correspond');
    typeInto(field, '');
    expect(host.querySelectorAll('[data-game-duo-invite]').length).toBe(13);
  });

  test('sans ami accepté : on le dit', () => {
    expect(text(renderToStaticMarkup(<GameDuo {...props({ duo: duo(NONE), friends: [] })} />))).toContain('Il te faut un ami accepté');
  });

  test('inviter : un geste, avec l’ami choisi', async () => {
    const picked: string[] = [];
    const host = await mount(<GameDuo {...props({ duo: duo(NONE), onInvite: (friend) => picked.push(friend.id) })} />);
    await click(buttonNamed(host, 'Inviter Léa'));
    expect(picked).toEqual(['friend-2']);
  });

  test('invitation envoyée : on attend, on peut annuler', () => {
    const html = renderToStaticMarkup(<GameDuo {...props({ duo: duo({ status: 'invited', role: 'inviter', mission: null, progress: null, reward: null }) })} />);
    expect(text(html)).toContain('Invitation envoyée à Amina');
    expect(text(html)).toContain('Annuler l’invitation');
    expect(html).not.toContain('data-game-duo-accept');
  });

  test('invitation reçue : accepter ou décliner', async () => {
    const accepted: string[] = [];
    const received = duo({ status: 'invited', role: 'invitee', mission: null, progress: null, reward: null });
    const host = await mount(<GameDuo {...props({ duo: received, onAccept: (id) => accepted.push(id) })} />);
    expect(host.textContent).toContain('Amina te propose une alliance');
    await click(buttonNamed(host, 'Accepter'));
    expect(accepted).toEqual(['duo-1']);
    expect(buttonNamed(host, 'Décliner')).not.toBeNull();
  });

  test('réussi : la récompense doublée se dit', () => {
    const done = duo({ status: 'completed', progress: { mine: 40, partner: 40, common: 80, mineDone: true, partnerDone: true, bothDone: true }, reward: { points: 600, doubled: true } });
    const t = text(renderToStaticMarkup(<GameDuo {...props({ duo: done })} />));
    expect(t).toContain('Récompense doublée : 600 étincelles');
    expect(t).toContain('Alliance réussie cette semaine.');
  });

  test('abandonné : pas de nouvelle invitation avant la semaine prochaine', () => {
    const html = renderToStaticMarkup(<GameDuo {...props({ duo: duo({ ...NONE, status: 'abandoned' }) })} />);
    expect(text(html)).toContain('Une nouvelle alliance s’ouvre la semaine prochaine');
    expect(html).not.toContain('data-game-duo-invite');
  });

  test('hors ligne : les gestes sont suspendus et l’écran le dit', async () => {
    const host = await mount(<GameDuo {...props({ duo: duo(NONE), online: false })} />);
    expect(host.querySelector('[data-game-duo-invite]')?.getAttribute('aria-disabled')).toBe('true');
    expect(host.querySelector('[data-game-duo-invite]')?.getAttribute('data-kind')).toBe('glass');
    expect(host.textContent).toContain('Hors ligne');
  });

  test('un refus de la passerelle se lit', () => {
    expect(text(renderToStaticMarkup(<GameDuo {...props({ error: 'L’alliance se fait entre amis acceptés.' })} />))).toContain('entre amis acceptés');
  });
});

const glidingGauges = (html: string): readonly { readonly glides: boolean; readonly jumps: boolean }[] => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return [...host.querySelectorAll('[role="progressbar"]')].map((bar) => ({
    glides: bar.querySelector('[data-game-gauge-fill]') !== null,
    jumps: /width:\s*\d/.test(bar.innerHTML),
  }));
};

describe('le Duo : chaque jauge glisse depuis sa valeur d’avant, jamais un saut de largeur (#25400)', () => {
  test('toutes les jauges sont la jauge du jeu, translatée', () => {
    const gauges = glidingGauges(renderToStaticMarkup(<GameDuo {...props()} />));
    expect(gauges.length).toBeGreaterThan(0);
    for (const gauge of gauges) expect(gauge).toEqual({ glides: true, jumps: false });
  });
});

describe('quitter le duo est le bouton texte destructif du kit (#25400)', () => {
  test('rouge, du kit, et en attente pendant l’envoi', async () => {
    const host = await mount(<GameDuo {...props({ busy: true })} />);
    const abandon = host.querySelector('[data-game-duo-abandon]');
    expect({ kit: abandon?.getAttribute('data-kit-button'), kind: abandon?.getAttribute('data-kind'), busy: abandon?.getAttribute('aria-busy') }).toEqual({ kit: '', kind: 'text', busy: 'true' });
    expect((abandon as HTMLElement | null)?.style.getPropertyValue('--kit-button-ink')).toBe('var(--color-error)');
  });
});
