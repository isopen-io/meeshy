import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { INK_2 } from './user-profile-style';

const FUTURE_TOLERANCE_MS = 86_400_000;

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
  const date = new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' }).format(new Date(at));
  return (
    <p data-profile-membership className={`${className} text-caption font-medium`} style={{ color: INK_2 }}>
      {translate(language, 'profile.membership', { date })}
    </p>
  );
}
