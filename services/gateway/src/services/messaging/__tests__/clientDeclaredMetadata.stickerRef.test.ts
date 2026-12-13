/**
 * #23142 — ce que la base GARDE d'un sticker envoyé par sa référence : la
 * référence copiée champ par champ, et le glyphe que lit un ancien client.
 * Les trois transports (REST, `message:send`, `message:send-with-attachments`)
 * se rejoignent ici, par `MessageProcessor.saveMessage`.
 */
import { clientDeclaredMetadata } from '../clientDeclaredMetadata';

describe('clientDeclaredMetadata — un sticker par sa référence (#23142)', () => {
  it('range la référence et le glyphe projeté sous metadata.sticker', () => {
    expect(clientDeclaredMetadata({ sticker: { ref: { kind: 'emoji', key: '1f44b' } } }, { endToEnd: false })).toEqual({
      sticker: { emoji: '👋', ref: { kind: 'emoji', key: '1f44b' } },
    });
  });

  it('ne range rien d’un sticker dont la référence ment sur l’emoji hérité', () => {
    expect(clientDeclaredMetadata({ sticker: { emoji: '🔥', ref: { kind: 'emoji', key: '1f44b' } } }, { endToEnd: false })).toEqual({});
  });
});
