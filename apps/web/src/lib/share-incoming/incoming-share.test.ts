import { describe, expect, test } from 'bun:test';

import { arrivingFile } from '@/lib/send/arriving-file';

import { payloadOfIncomingShare, requestOfIncomingShare, type IncomingShare } from './incoming-share';

/**
 * CE QUE LA FEUILLE D'ENVOI REÇOIT D'UN PARTAGE VENU D'UNE AUTRE APP (#8884).
 *
 * Le système remet trois morceaux — des fichiers, un texte, une adresse — et
 * chaque application les range à sa façon : Chrome pose l'adresse dans le
 * texte, Android répète le titre dans le sujet. La feuille, elle, attend UN
 * contenu : des fichiers, ou un texte avec son adresse.
 */
const file = (name: string, type: string): File => new File(['x'], name, { type });

const share = (parts: Partial<IncomingShare> = {}): IncomingShare => ({ files: [], text: '', title: '', url: '', ...parts });

describe('payloadOfIncomingShare — des fichiers, sinon un texte, sinon rien', () => {
  test('des fichiers partent tels quels, dans l’ordre reçu', () => {
    const photo = file('a.jpg', 'image/jpeg');
    const clip = file('b.mp4', 'video/mp4');
    expect(payloadOfIncomingShare(share({ files: [photo, clip], text: 'légende' }))).toEqual({ kind: 'files', files: [photo, clip] });
  });

  test('un son et tout autre fichier passent aussi (D9) ; un fichier vide, non', () => {
    const voice = file('a.m4a', 'audio/mp4');
    const pdf = file('b.pdf', 'application/pdf');
    expect(payloadOfIncomingShare(share({ files: [voice, pdf] }))).toEqual({ kind: 'files', files: [voice, pdf] });
    expect(payloadOfIncomingShare(share({ files: [new File([], 'vide.txt', { type: 'text/plain' })], text: 'Salut' }))).toEqual({ kind: 'text', text: 'Salut' });
  });

  test('un texte simple reste un texte, sans adresse', () => {
    expect(payloadOfIncomingShare(share({ text: 'Rendez-vous à 18 h' }))).toEqual({ kind: 'text', text: 'Rendez-vous à 18 h' });
  });

  test('l’adresse fournie à part voyage avec le texte', () => {
    expect(payloadOfIncomingShare(share({ text: 'À lire', url: 'https://exemple.org/a' }))).toEqual({
      kind: 'text',
      text: 'À lire',
      url: 'https://exemple.org/a',
    });
  });

  test('une adresse noyée dans le texte en sort : elle ne part pas deux fois', () => {
    expect(payloadOfIncomingShare(share({ text: 'À lire https://exemple.org/a' }))).toEqual({
      kind: 'text',
      text: 'À lire',
      url: 'https://exemple.org/a',
    });
  });

  test('une adresse fournie à part et répétée dans le texte n’est gardée qu’une fois', () => {
    expect(payloadOfIncomingShare(share({ text: 'À lire https://exemple.org/a', url: 'https://exemple.org/a' }))).toEqual({
      kind: 'text',
      text: 'À lire',
      url: 'https://exemple.org/a',
    });
  });

  test('une adresse seule donne un texte vide et l’adresse', () => {
    expect(payloadOfIncomingShare(share({ text: 'https://exemple.org/a' }))).toEqual({
      kind: 'text',
      text: '',
      url: 'https://exemple.org/a',
    });
  });

  test('le titre remplace un texte absent, jamais un texte présent', () => {
    expect(payloadOfIncomingShare(share({ title: 'Mon titre' }))).toEqual({ kind: 'text', text: 'Mon titre' });
    expect(payloadOfIncomingShare(share({ title: 'Mon titre', text: 'Mon corps' }))).toEqual({ kind: 'text', text: 'Mon corps' });
  });

  test('un blanc pur n’est rien : pas de feuille pour un partage vide', () => {
    expect(payloadOfIncomingShare(share({ text: '  \n ', title: ' ', url: '' }))).toBeNull();
    expect(payloadOfIncomingShare(share())).toBeNull();
  });

  test('seule une adresse http(s) compte comme lien ; tout autre schéma reste du texte', () => {
    expect(payloadOfIncomingShare(share({ text: 'javascript:alert(1)' }))).toEqual({ kind: 'text', text: 'javascript:alert(1)' });
    expect(payloadOfIncomingShare(share({ text: 'x', url: 'javascript:alert(1)' }))).toEqual({ kind: 'text', text: 'x javascript:alert(1)' });
  });
});

describe('requestOfIncomingShare — la demande faite à la feuille', () => {
  test('toujours en « partager » ; « plus d’options » seulement quand il y a une adresse', () => {
    expect(requestOfIncomingShare(share({ text: 'Bonjour' }))).toEqual({ intent: 'share', payload: { kind: 'text', text: 'Bonjour' } });
    expect(requestOfIncomingShare(share({ text: 'À lire https://exemple.org/a' }))).toEqual({
      intent: 'share',
      payload: { kind: 'text', text: 'À lire', url: 'https://exemple.org/a' },
      moreOptions: { url: 'https://exemple.org/a' },
    });
  });

  test('des fichiers n’ont pas d’adresse à offrir', () => {
    const photo = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    expect(requestOfIncomingShare(share({ files: [photo] }))).toEqual({ intent: 'share', payload: { kind: 'files', files: [photo] } });
  });

  test('le texte joint à des fichiers devient leur légende (D9), adresse comprise', () => {
    const photo = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    expect(requestOfIncomingShare(share({ files: [photo], text: 'Vue depuis Fourvière', url: 'https://x.org' }))).toEqual({
      intent: 'share',
      payload: { kind: 'files', files: [photo] },
      caption: 'Vue depuis Fourvière\nhttps://x.org',
    });
    expect(requestOfIncomingShare(share({ files: [photo], title: 'Titre seul' }))?.caption).toBe('Titre seul');
  });

  test('un partage vide ne demande rien', () => {
    expect(requestOfIncomingShare(share())).toBeNull();
  });

  test('un fichier vide écarté se nomme, avec ceux que l’entrée a perdus (#26812)', () => {
    const photo = file('a.jpg', 'image/jpeg');
    const empty = new File([], 'vide.txt', { type: 'text/plain' });
    expect(requestOfIncomingShare(share({ files: [photo, empty], lost: ['film.mov'] }))).toEqual({
      intent: 'share',
      payload: { kind: 'files', files: [photo] },
      lost: ['film.mov', 'vide.txt'],
    });
    expect(requestOfIncomingShare(share({ text: 'Salut', lost: ['film.mov'] }))).toEqual({ intent: 'share', payload: { kind: 'text', text: 'Salut' }, lost: ['film.mov'] });
  });

  test('tout perdu et rien d’autre : la feuille s’ouvre pour le dire', () => {
    expect(requestOfIncomingShare(share({ lost: ['film.mov'] }))).toEqual({ intent: 'share', payload: { kind: 'files', files: [] }, lost: ['film.mov'] });
  });

  test('un fichier annoncé garde sa place, même quand la coque ne connaît pas son poids', () => {
    const { entry } = arrivingFile({ name: 'a.jpg', type: 'image/jpeg', size: 0 });
    expect(requestOfIncomingShare(share({ files: [entry] }))).toEqual({ intent: 'share', payload: { kind: 'files', files: [entry] } });
  });
});
