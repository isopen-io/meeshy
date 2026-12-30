/**
 * Le SMS de reprise d'un numéro (#26845) dit que le numéro change de compte et de
 * garder le code pour soi, dans la langue du titulaire, en un seul SMS.
 *
 * @jest-environment node
 */
import { phoneTransferSms, phoneTransferSmsLanguage } from '../../../../services/auth/phone-transfer-sms';

/** Les caractères de l'alphabet GSM 03.38 à un septet ; un seul autre fait passer le SMS entier à 70 caractères. */
const GSM_7 = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà]*$/;
const ONE_SMS = 160;

const SAYS: Readonly<Record<string, readonly [string, string]>> = {
  fr: ['un autre compte', 'à personne'],
  en: ['another account', 'anyone'],
  es: ['otra cuenta', 'a nadie'],
  pt: ['outra conta', 'a ninguém'],
  it: ['un altro account', 'a nessuno'],
  de: ['anderes Konto', 'niemandem'],
};

describe('le SMS de reprise d’un numéro', () => {
  it.each(Object.entries(SAYS))('en %s : le numéro change de compte, le code se garde pour soi, en un seul SMS', (language, [movesAccount, keepSecret]) => {
    const text = phoneTransferSms('482913', language);

    expect(text).toContain('Meeshy');
    expect(text).toContain('482913');
    expect(text).toContain('10 min');
    expect(text).toContain(movesAccount);
    expect(text).toContain(keepSecret);
    expect(text).toMatch(GSM_7);
    expect(text.length).toBeLessThanOrEqual(ONE_SMS);
  });

  it('une langue sans texte reçoit le français', () => {
    expect(phoneTransferSms('482913', 'ja')).toBe(phoneTransferSms('482913', 'fr'));
  });

  it('sa langue est la première qui a un texte, le français sinon', () => {
    expect(phoneTransferSmsLanguage(['ja', 'de', 'en'])).toBe('de');
    expect(phoneTransferSmsLanguage(['ja', 'constructor'])).toBe('fr');
  });
});
