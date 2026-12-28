import { normalizePhoneWithCountry } from './normalize';

const international = (value: string): string | null => {
  const parsed = normalizePhoneWithCountry(value, 'FR');
  return parsed?.isValid ? parsed.phoneNumber : null;
};

/**
 * Les écritures ENTIÈRES sous lesquelles un numéro saisi peut être rangé : tel
 * quel, avec « + », en forme internationale. Jamais un morceau — une recherche
 * par `contains` laissait six chiffres désigner un compte.
 */
export function phoneLookupForms(raw: string): readonly string[] {
  const compact = raw.replace(/[^\d+]/g, '');
  const digits = compact.replace(/\D/g, '');
  if (digits.length < 8) return [];
  const forms = [compact, digits, `+${digits}`, international(compact), international(`+${digits}`)];
  return [...new Set(forms.filter((form): form is string => form !== null))];
}

/** Une clé de plafond qui ne change ni avec les espaces ni avec l'écriture du numéro. */
export function phoneRateLimitKey(raw: unknown): string {
  const forms = typeof raw === 'string' ? phoneLookupForms(raw) : [];
  const canonical = typeof raw === 'string' ? international(raw) ?? international(`+${raw.replace(/\D/g, '')}`) : null;
  return `phone:${canonical ?? forms[1] ?? 'none'}`;
}
