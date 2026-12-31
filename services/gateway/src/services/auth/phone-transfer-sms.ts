/**
 * LE SMS DE REPRISE D'UN NUMÉRO (#26845) : il dit que le numéro change de compte
 * et de garder le code pour soi, dans la langue du titulaire, que ce texte protège.
 *
 * Un seul SMS par envoi : 160 caractères au plus, tous dans l'alphabet GSM. Une
 * seule lettre qui n'y est pas (`ê`, `ç`, `ó`, `ú`, `ã`, `’`) ramène le SMS à 70
 * caractères ; d'où « clave » plutôt que « código », et « telefone » plutôt que
 * « número ».
 *
 * @module services/auth/phone-transfer-sms
 */

/** Combien de temps vit le code, et ce que le SMS en dit. */
export const PHONE_TRANSFER_CODE_MINUTES = 10;

const TEXTS: Readonly<Record<string, string>> = {
  fr: 'Meeshy : {code} est le code pour passer ce numéro sur un autre compte. Ne le donnez à personne. Rien demandé ? Ignorez ce SMS. Valable {minutes} min.',
  en: 'Meeshy: {code} is the code to move this number to another account. Do not give it to anyone. Not you? Ignore this SMS. Valid for {minutes} min.',
  es: 'Meeshy: {code} es la clave para pasar este teléfono a otra cuenta. No la des a nadie. Si no la has pedido, ignora este SMS. Caduca en {minutes} min.',
  pt: 'Meeshy: {code} é o PIN para passar este telefone para outra conta. Nunca o envie a ninguém. Se nada pediu, ignore este SMS. Expira em {minutes} min.',
  it: 'Meeshy: {code} è il codice per passare questo numero a un altro account. Non darlo a nessuno. Non sei stato tu? Ignora questo SMS. Scade tra {minutes} min.',
  de: 'Meeshy: {code} ist der Code, um diese Nummer auf ein anderes Konto zu legen. Gib ihn niemandem. Nicht angefordert? SMS ignorieren. {minutes} min gültig.',
};

export const phoneTransferSms = (code: string, language: string): string =>
  (TEXTS[language] ?? TEXTS.fr!).replace('{code}', () => code).replace('{minutes}', String(PHONE_TRANSFER_CODE_MINUTES));

/** La première de ces langues qui a un texte : celles du titulaire dans son ordre, puis celle de qui demande. */
export const phoneTransferSmsLanguage = (languages: readonly string[]): string =>
  languages.find((language) => Object.hasOwn(TEXTS, language)) ?? 'fr';
