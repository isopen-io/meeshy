import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { INK_2 } from './user-profile-style';

const FUTURE_TOLERANCE_MS = 86_400_000;

/* Un formateur par langue (#25254) : l'en-tête qui porte cette ligne se repeint à chaque requête résolue. */
const monthYearFormats = new Map<InterfaceLanguage, Intl.DateTimeFormat>();

const monthYearFormat = (language: InterfaceLanguage): Intl.DateTimeFormat => {
  const known = monthYearFormats.get(language);
  if (known !== undefined) return known;
  const format = new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' });
  monthYearFormats.set(language, format);
  return format;
};

export function MembershipLine({
  language,
  createdAt,
  now,
  className = '-mt-3 text-center',
}: {
  readonly language: InterfaceLanguage;
  readonly createdAt: string | null;
  readonly now: Date;
  readonly className?: string;
}) {
  const at = createdAt === null ? Number.NaN : Date.parse(createdAt);
  if (Number.isNaN(at) || at > now.getTime() + FUTURE_TOLERANCE_MS) return null;
  const date = monthYearFormat(language).format(new Date(at));
  return (
    <p data-profile-membership className={`${className} text-caption font-medium`} style={{ color: INK_2 }}>
      {translate(language, 'profile.membership', { date })}
    </p>
  );
}
