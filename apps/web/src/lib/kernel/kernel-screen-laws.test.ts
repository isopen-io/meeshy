import { describe, expect, test } from 'bun:test';

import { codeChecklist, codePasses, codeRejection, codeStrength, looksLikeADate } from './kernel-code-rules';
import { clockOf, isGrid, mayDestroy, pauseLength, remainingOf, waitLength } from './kernel-screen-laws';
import { canGoBack, folderOf, NEW_SETUP, setupReducer, type KernelSetup, type SetupEvent } from './kernel-setup-flow';

const NAMES = ['lea', 'Léa Martin'];
const CODE = 'riviere-42-nuit';
const play = (events: readonly SetupEvent[], from: KernelSetup = NEW_SETUP): KernelSetup => events.reduce(setupReducer, from);
const TO_CONFIRM: readonly SetupEvent[] = [{ type: 'begin' }, { type: 'continue' }, { type: 'code', code: CODE, names: NAMES }];
const TO_CATEGORIES: readonly SetupEvent[] = [...TO_CONFIRM, { type: 'confirm', code: CODE }, { type: 'consent', consented: true }, { type: 'continue' }];

describe('un code qui se devine est refusé', () => {
  test('court, répété, suite ou date', () => {
    const expected = { '12345': 'too-short', '111111': 'repeated', '123456': 'sequence', '987654': 'sequence', '140789': 'date', '14071989': 'date', '19890714': 'date', '482915': null, '310299': null } as const;
    for (const [code, rejection] of Object.entries(expected)) expect({ code, rejection: codeRejection(code) }).toEqual({ code, rejection });
  });

  test('une date qui n’existe pas n’en est pas une', () => {
    expect(looksLikeADate('30022001')).toBe(false);
    expect(looksLikeADate('29022000')).toBe(true);
  });

  test('le code principal suit les règles cochées à l’écran', () => {
    expect(codePasses(CODE, 'alphanumeric', NAMES)).toBe(true);
    for (const code of ['riviere', 'rivierenuit', 'azertyuiop1', 'martin-2041', 'aaaaaaaaaa']) expect({ code, passes: codePasses(code, 'alphanumeric', NAMES) }).toEqual({ code, passes: false });
    expect(codeChecklist('482915', 'digits', NAMES).map(({ rule }) => rule)).toEqual(['length', 'sequence', 'personal']);
    expect(codeChecklist('', 'alphanumeric', NAMES).some(({ met }) => met)).toBe(false);
  });

  test('six chiffres ne dépassent jamais « moyen »', () => {
    expect([codeStrength('', 'digits', []), codeStrength('482915', 'digits', []), codeStrength('riviere42', 'alphanumeric', []), codeStrength(CODE, 'alphanumeric', [])]).toEqual([0, 2, 3, 4]);
  });
});

describe('la création guidée', () => {
  test('type, code, confirmation, accord, catégories, création', () => {
    expect(play(TO_CATEGORIES).step).toBe('categories');
    const creating = play([...TO_CATEGORIES, { type: 'continue' }]);
    expect([creating.step, creating.code]).toEqual(['creating', CODE]);
  });

  test('une confirmation différente le dit et ne passe pas', () => {
    const wrong = play([...TO_CONFIRM, { type: 'confirm', code: 'autre-code-9' }]);
    expect([wrong.step, wrong.mismatch]).toEqual(['confirm', true]);
    expect(play([{ type: 'restart' }], wrong)).toMatchObject({ step: 'code', code: '', mismatch: false });
  });

  test('sans la case cochée, on n’avance pas', () => {
    expect(play([...TO_CONFIRM, { type: 'confirm', code: CODE }, { type: 'continue' }]).step).toBe('consent');
  });

  test('chaque dossier choisi demande son code, dans l’ordre des dossiers', () => {
    const first = play([...TO_CATEGORIES, { type: 'folder', category: 'AUDIO' }, { type: 'folder', category: 'IMAGE' }, { type: 'continue' }]);
    expect([first.step, folderOf(first)]).toEqual(['folder-code', 'IMAGE']);
    expect(play([{ type: 'folder-code', code: '123456' }], first)).toMatchObject({ step: 'folder-code', rejection: 'sequence' });
    const second = play([{ type: 'folder-code', code: '482915' }, { type: 'folder-confirm', code: '482915' }], first);
    expect([second.step, folderOf(second)]).toEqual(['folder-code', 'AUDIO']);
    expect(play([{ type: 'folder-code', code: '482916' }, { type: 'folder-confirm', code: '000000' }], second)).toMatchObject({ step: 'folder-code', mismatch: true });
    expect(play([{ type: 'folder-code', code: '582916' }, { type: 'folder-confirm', code: '582916' }], second).step).toBe('creating');
  });

  test('quitter la page oublie les codes, sauf quand la création est partie', () => {
    expect(play([...TO_CATEGORIES, { type: 'left' }])).toEqual(NEW_SETUP);
    expect(play([...TO_CATEGORIES, { type: 'skip-categories' }, { type: 'left' }]).step).toBe('creating');
  });

  test('créé, le code principal n’est plus tenu ; les codes de dossier refusés restent à reprendre', () => {
    const creating = play([...TO_CATEGORIES, { type: 'skip-categories' }]);
    expect(play([{ type: 'created', remaining: new Map() }], creating)).toEqual({ ...NEW_SETUP, step: 'ready' });
    expect(play([{ type: 'created', remaining: new Map([['VIDEO', '482915']]) }], creating)).toMatchObject({ step: 'pending', code: '' });
  });

  test('des codes de dossier oubliés se nomment, jamais en silence, et rien ne les tient plus', () => {
    const chosen = play([...TO_CATEGORIES, { type: 'folder', category: 'VIDEO' }, { type: 'continue' }, { type: 'folder-code', code: '482915' }, { type: 'folder-confirm', code: '482915' }]);
    const unposed = { ...NEW_SETUP, step: 'unposed' as const, unposed: ['VIDEO' as const] };
    expect(play([{ type: 'created-but-locked' }], chosen)).toEqual(unposed);
    const pending = play([{ type: 'created', remaining: new Map([['VIDEO', '482915']]) }], chosen);
    expect(play([{ type: 'left' }], pending)).toEqual(unposed);
    expect(play([{ type: 'left' }, { type: 'done' }], unposed)).toEqual(NEW_SETUP);
    expect(play([{ type: 'created-but-locked' }], play([...TO_CATEGORIES, { type: 'skip-categories' }]))).toEqual(NEW_SETUP);
  });

  test('le retour ramène à l’étape d’avant, le code gardé en saisie', () => {
    const confirming = play(TO_CONFIRM);
    expect(play([{ type: 'back' }], confirming)).toMatchObject({ step: 'code', draft: CODE });
    expect(canGoBack({ ...confirming, step: 'creating' })).toBe(false);
  });
});

describe('ce que l’écran dit', () => {
  const info = { failures: 4, attemptsBeforeNextConsequence: 1, nextConsequenceIsDestroy: false, nextPauseMs: 43_200_000, nextFailureDestroys: false };
  test('les essais restants, une fois un code raté', () => {
    expect(remainingOf({ ...info, failures: 0 })).toBe(null);
    expect(remainingOf(info)).toEqual({ kind: 'pause', attempts: 1, pauseMs: 43_200_000 });
    expect(remainingOf({ ...info, nextConsequenceIsDestroy: true })).toEqual({ kind: 'destroy', attempts: 1 });
  });
  test('durées, grilles et mot de destruction', () => {
    expect([clockOf(12_000), clockOf(3_723_000)]).toEqual(['0:12', '1:02:03']);
    expect([pauseLength(43_200_000, 'fr'), pauseLength(60_000, 'fr')].map((text) => text.replace(/\s/g, ' '))).toEqual(['12 heures', '1 minute']);
    expect([isGrid('RECENTS'), isGrid('DOCUMENT')]).toEqual([true, false]);
    expect([mayDestroy('SUPPRIMER', 'SUPPRIMER', 'x'), mayDestroy('SUPPRIMER', 'SUPPRIMER', ''), mayDestroy('supprimer', 'SUPPRIMER', 'x')]).toEqual([true, false, false]);
  });
});

test('une attente s’arrondit vers le haut, comme sur l’iPhone : jamais annoncée trop courte', () => {
  const said = { 1: '1 minute', 60_000: '1 minute', 60_001: '2 minutes', 3_600_000: '1 heure', 3_600_001: '2 heures' } as const;
  for (const [ms, words] of Object.entries(said)) expect(waitLength(Number(ms), 'fr').replaceAll('\u00a0', ' ')).toBe(words);
});
