import { KERNEL_DESTROY_AT, kernelAttemptPolicy, kernelOffersDestroy } from '@meeshy/shared/utils/kernel-attempt-policy';
import { alertPositionText, readAlertPosition } from '../../kernel/kernel-alert-position';
import { composeKernelAlertEmail, type KernelAlertEmailData } from '../kernel-alert-email';
import { KERNEL_ALERT_COPY, KERNEL_EMAIL_LANGUAGES } from '../kernel-email-copy';

const shell = { styles: '', footerHtml: '<i>pied</i>', footerText: 'pied' };
const base: KernelAlertEmailData = {
  to: 'x@example.com', name: 'Awa <script>', language: 'fr', kind: 'first-alert', consecutiveFailures: 3, destroyAt: 10,
  when: '4 décembre 2026 à 11:00 (Europe/Paris)', lockedUntil: '4 décembre 2026 à 12:00 (Europe/Paris)',
  location: 'Lyon, France', device: 'iPhone15,2 · iOS 18.2 · Meeshy 3.4', ip: '203.0.113.7', destroyUrl: null,
};

describe('composeKernelAlertEmail', () => {
  it('E1 : heure, lieu, appareil, IP et pause, sans bouton de destruction', () => {
    const { subject, html, text } = composeKernelAlertEmail(base, shell);
    expect(subject).toContain('Kernel');
    for (const v of ['Lyon, France', 'iPhone15,2', '203.0.113.7', '12:00']) expect(text).toContain(v);
    expect(html).not.toContain('Tout supprimer maintenant');
    expect(html).not.toContain('<script>');
  });

  it('la position GPS paraît quand elle est donnée, et sa ligne disparaît sinon (#22777)', () => {
    const position = alertPositionText({ latitude: 48.8566, longitude: 2.3522, accuracy: 12.4 });
    expect(composeKernelAlertEmail({ ...base, position }, shell).text).toContain("Position déclarée par l'appareil (non vérifiée) : 48.85660, 2.35220 (± 12 m)");
    expect(composeKernelAlertEmail(base, shell).html).not.toContain('Position déclarée');
  });

  it.each([null, {}, { latitude: 91, longitude: 0 }, { latitude: '48', longitude: 2 }, { latitude: NaN, longitude: 2 }])(
    'une position illisible se lit comme une absence : %p', (value) => expect(readAlertPosition(value)).toBeNull());

  it('E2 : propose de tout supprimer avec le lien, qui ne détruit rien à lui seul', () => {
    const { html, text } = composeKernelAlertEmail({ ...base, kind: 'offer-destroy', consecutiveFailures: 5, destroyUrl: 'https://meeshy.me/kernel/destroy?token=abc' }, shell);
    expect(html).toContain('href="https://meeshy.me/kernel/destroy?token=abc"');
    expect(text).toContain('Tout supprimer maintenant');
    expect(text).toContain('connecter');
    expect(text).toContain('mot de passe de ton compte : à lui seul, il ne supprime rien');
    const english = composeKernelAlertEmail({ ...base, language: 'en', kind: 'offer-destroy', destroyUrl: 'https://x/y' }, shell).text;
    expect(english).toContain('enter your account password');
  });

  it('le bouton paraît exactement aux échecs où la loi partagée propose d’effacer (#26091)', () => {
    for (let failures = 1; failures < KERNEL_DESTROY_AT; failures++) {
      const kind = kernelAttemptPolicy(failures).email;
      if (!kind) continue;
      const { html, text } = composeKernelAlertEmail({ ...base, kind, consecutiveFailures: failures, destroyUrl: 'https://x/y' }, shell);
      expect([failures, html.includes('Tout supprimer maintenant')]).toEqual([failures, kernelOffersDestroy(failures)]);
      expect([failures, text.includes('https://x/y')]).toEqual([failures, kernelOffersDestroy(failures)]);
    }
  });

  it('E4 : annonce que le prochain échec détruit le coffre', () => {
    const { text } = composeKernelAlertEmail({ ...base, kind: 'final-warning', consecutiveFailures: 9, destroyUrl: 'https://x/y' }, shell);
    expect(text).toContain('Le prochain échec détruira définitivement');
  });

  it('E5 en anglais : destruction après 10 échecs', () => {
    const { subject, text } = composeKernelAlertEmail({ ...base, language: 'en', kind: 'destroyed', consecutiveFailures: 10, lockedUntil: null }, shell);
    expect(subject).toContain('destroyed');
    expect(text).toContain('after 10 consecutive failures');
  });

  it('un effacement ne se dit demandé que s’il l’a été', () => {
    const told = (byOwner?: boolean) => composeKernelAlertEmail({ ...base, kind: 'destroyed', consecutiveFailures: 0, lockedUntil: null, byOwner }, shell).text;
    expect(told(true)).toContain('à ta demande');
    expect(told(false)).toContain('Ton Kernel a été détruit. ');
    expect(told()).not.toContain('demande');
  });

  it.each(KERNEL_EMAIL_LANGUAGES)('%s : chaque courriel se lit dans sa langue, avec les faits et le lien (#26091)', (language) => {
    for (const kind of ['first-alert', 'offer-destroy', 'final-warning', 'destroyed'] as const) {
      const { subject, html, text } = composeKernelAlertEmail({ ...base, language, kind, consecutiveFailures: 5, destroyUrl: 'https://x/y' }, shell);
      const copy = KERNEL_ALERT_COPY[language];
      expect(subject).toBe(copy.subject[kind]);
      expect(html).toContain(`<html lang="${language}" dir="${language === 'ar' ? 'rtl' : 'ltr'}">`);
      for (const fact of ['Lyon, France', 'iPhone15,2', '5']) expect(text).toContain(fact);
      if (kind === 'destroyed') continue;
      expect(text).toContain('4 décembre 2026 à 12:00');
      expect([kind, text.includes(copy.button) && text.includes(copy.notYou)]).toEqual([kind, kind !== 'first-alert']);
    }
  });

  it('aucune langue ne reprend le texte d’une autre ; une langue sans texte se lit en anglais', () => {
    const offered = (language: string) => composeKernelAlertEmail({ ...base, language, kind: 'offer-destroy', destroyUrl: 'https://x/y' }, shell).text;
    expect(new Set(KERNEL_EMAIL_LANGUAGES.map(offered)).size).toBe(7);
    expect(offered('ja')).toBe(offered('en'));
    expect(offered('es-MX')).toBe(offered('es'));
  });
});
