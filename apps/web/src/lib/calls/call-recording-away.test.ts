import { describe, expect, test } from 'bun:test';

import { createCallRecordingStore } from './call-recording-store';
import {
  bindCallRecordingAway,
  CALL_RECORDING_ACCEPT_ACTION,
  CALL_RECORDING_ANSWER_MESSAGE,
  CALL_RECORDING_REFUSE_ACTION,
  callRecordingTag,
  type CallRecordingAwayNotice,
} from './call-recording-away';
import type { CallRecordingState } from './call-recording';

const asking = (recordingId: string, mustAnswer = true): CallRecordingState => ({
  view: { kind: 'pending', callId: 'call-1', recordingKind: 'audio', recordingId, requesterId: 'ada', mine: false, mustAnswer },
  notice: null,
});
const IDLE: CallRecordingState = { view: { kind: 'idle' }, notice: null };

const setup = (hidden = true) => {
  const store = createCallRecordingStore();
  const state = { visible: !hidden };
  const visibility = new Set<() => void>();
  const messages = new Set<(message: unknown) => void>();
  const shown: CallRecordingAwayNotice[] = [];
  const removed: string[] = [];
  const answers: boolean[] = [];
  const off = bindCallRecordingAway({
    store,
    visible: () => state.visible,
    onVisibilityChange: (listener) => (visibility.add(listener), () => visibility.delete(listener)),
    onWorkerMessage: (listener) => (messages.add(listener), () => messages.delete(listener)),
    question: () => 'Ada veut enregistrer l’appel',
    labels: () => ({ accept: 'Accepter', refuse: 'Refuser' }),
    show: async (notice) => void shown.push(notice),
    remove: async (tag) => void removed.push(tag),
    answer: (accepted) => void answers.push(accepted),
  });
  return {
    store,
    shown,
    removed,
    answers,
    off,
    setVisible: (visible: boolean) => {
      state.visible = visible;
      visibility.forEach((listener) => listener());
    },
    fromWorker: (message: unknown) => messages.forEach((listener) => listener(message)),
  };
};

describe('la demande d’accord d’enregistrement, onglet masqué (#24264)', () => {
  test('une demande reçue onglet masqué pose une notification Refuser | Accepter', () => {
    const page = setup();
    page.store.setState(asking('rec-1'));
    expect(page.shown).toHaveLength(1);
    expect(page.shown[0]?.tag).toBe(callRecordingTag('rec-1'));
    expect(page.shown[0]?.title).toBe('Ada veut enregistrer l’appel');
    expect(page.shown[0]?.actions).toEqual([
      { action: CALL_RECORDING_REFUSE_ACTION, title: 'Refuser' },
      { action: CALL_RECORDING_ACCEPT_ACTION, title: 'Accepter' },
    ]);
  });

  test('onglet visible, la carte suffit : aucune notification', () => {
    const page = setup(false);
    page.store.setState(asking('rec-1'));
    expect(page.shown).toHaveLength(0);
  });

  test('une demande qui ne vise pas ce viewer ne lui pose rien', () => {
    const page = setup();
    page.store.setState(asking('rec-1', false));
    expect(page.shown).toHaveLength(0);
  });

  test('la réponse retire la notification, comme l’expiration', () => {
    const page = setup();
    page.store.setState(asking('rec-1'));
    page.store.setState(IDLE);
    expect(page.removed).toEqual([callRecordingTag('rec-1')]);
    page.store.setState(asking('rec-2'));
    page.store.setState({ ...asking('rec-2'), view: { ...(asking('rec-2').view as Extract<CallRecordingState['view'], { kind: 'pending' }>), mustAnswer: false } });
    expect(page.removed).toEqual([callRecordingTag('rec-1'), callRecordingTag('rec-2')]);
  });

  test('une nouvelle demande qui remplace la précédente retire sa notification : aucune question périmée ne reste', () => {
    const page = setup();
    page.store.setState(asking('rec-1'));
    page.store.setState(asking('rec-2'));
    expect(page.removed).toEqual([callRecordingTag('rec-1')]);
    expect(page.shown.map((notice) => notice.tag)).toEqual([callRecordingTag('rec-1'), callRecordingTag('rec-2')]);
  });

  test('l’onglet qui redevient visible retire la notification, la carte reprend la question', () => {
    const page = setup();
    page.store.setState(asking('rec-1'));
    page.setVisible(true);
    expect(page.removed).toEqual([callRecordingTag('rec-1')]);
  });

  test('la même demande ne pose pas de seconde question ; une nouvelle demande revient', () => {
    const page = setup();
    page.store.setState(asking('rec-1'));
    page.setVisible(true);
    page.setVisible(false);
    page.store.setState({ ...asking('rec-1') });
    expect(page.shown).toHaveLength(1);
    page.store.setState(asking('rec-2'));
    expect(page.shown.map((notice) => notice.tag)).toEqual([callRecordingTag('rec-1'), callRecordingTag('rec-2')]);
  });

  test('sans réponse du worker, la demande affichée ne répond rien : fermer la notification n’accorde rien', () => {
    const page = setup();
    page.store.setState(asking('rec-1'));
    page.setVisible(true);
    page.store.setState(IDLE);
    expect(page.answers).toEqual([]);
  });

  test('« Accepter » et « Refuser » du worker répondent à la demande courante', () => {
    const page = setup();
    page.store.setState(asking('rec-1'));
    page.fromWorker({ type: CALL_RECORDING_ANSWER_MESSAGE, recordingId: 'rec-1', accepted: true });
    page.fromWorker({ type: CALL_RECORDING_ANSWER_MESSAGE, recordingId: 'rec-1', accepted: false });
    expect(page.answers).toEqual([true, false]);
  });

  test('la réponse d’une notification périmée, ou mal formée, ne répond à rien', () => {
    const page = setup();
    page.store.setState(asking('rec-2'));
    page.fromWorker({ type: CALL_RECORDING_ANSWER_MESSAGE, recordingId: 'rec-1', accepted: true });
    page.fromWorker({ type: CALL_RECORDING_ANSWER_MESSAGE, recordingId: 'rec-2', accepted: 'oui' });
    page.fromWorker({ type: 'autre', recordingId: 'rec-2', accepted: true });
    page.fromWorker(null);
    page.store.setState(IDLE);
    page.fromWorker({ type: CALL_RECORDING_ANSWER_MESSAGE, recordingId: 'rec-2', accepted: true });
    expect(page.answers).toEqual([]);
  });

  test('le débranchement retire la notification affichée', () => {
    const page = setup();
    page.store.setState(asking('rec-1'));
    page.off();
    expect(page.removed).toEqual([callRecordingTag('rec-1')]);
  });
});
