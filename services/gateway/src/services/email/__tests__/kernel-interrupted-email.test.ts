import { KERNEL_EMAIL_LANGUAGES, KERNEL_INTERRUPTED_COPY } from '../kernel-email-copy';
import { composeKernelInterruptedEmail } from '../kernel-interrupted-email';

const shell = { styles: '', footerHtml: '<i>pied</i>', footerText: 'pied' };
const base = { to: 'x@example.com', name: 'Awa <script>', language: 'fr', interruptions: 5, retryAt: '4 décembre 2026 à 12:00 (Europe/Paris)' };

describe('composeKernelInterruptedEmail', () => {
  it.each(KERNEL_EMAIL_LANGUAGES)('%s : parle d’ouvertures interrompues, jamais de code, d’échec ni d’effacement proposé', (language) => {
    const { subject, html, text } = composeKernelInterruptedEmail({ ...base, language }, shell);
    expect(subject).toBe(KERNEL_INTERRUPTED_COPY[language].subject);
    expect(new Set(KERNEL_EMAIL_LANGUAGES.map((each) => KERNEL_INTERRUPTED_COPY[each].subject)).size).toBe(7);
    for (const body of [subject, html, text]) expect(body).not.toMatch(/\bcodes?\b|\bc[óo]digos?\b|\bcodice\b|رمز|échec|raté|fail|falh|wrong|Tout supprimer|Erase everything|<a /i);
    expect(html).not.toContain('<script>');
    expect(text).toContain('12:00');
    expect(text).toContain('5');
  });

  it('sans pause en cours, n’annonce aucune heure', () => {
    expect(composeKernelInterruptedEmail({ ...base, retryAt: null }, shell).text).not.toContain('à partir du');
  });
});
