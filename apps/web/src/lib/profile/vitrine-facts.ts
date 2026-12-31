import type { InterfaceLanguage } from '@/lib/interface-language';
import { languageFlag } from '@/lib/view/language-flag';
import { spokenLanguageName } from '@/lib/view/language-name';

/**
 * LES PUCES D'UNE VITRINE (#19342, #19337) — les langues par leur drapeau (`shown`, le nom restant dit), dans leur ordre servi, la ville, l'heure chez la
 * personne. La ville et le fuseau ne sont servis qu'à qui la présence les ouvre : absents, aucune puce.
 */
export type VitrineFactsInput = {
  readonly languages?: readonly (string | null | undefined)[] | undefined;
  readonly city?: string | undefined;
  readonly timezone?: string | undefined;
};

export type VitrineFact = { readonly key: string; readonly kind: 'language' | 'city' | 'time'; readonly text: string; readonly shown?: string };

const localTime = (timezone: string, language: InterfaceLanguage, now: Date): string | null => {
  try {
    return new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', timeZone: timezone, timeZoneName: 'shortOffset' }).format(now);
  } catch {
    return null;
  }
};

const capitalized = (text: string, language: InterfaceLanguage): string => text.charAt(0).toLocaleUpperCase(language) + text.slice(1);

export function vitrineFactsOf({ languages, city, timezone, language, now }: VitrineFactsInput & { readonly language: InterfaceLanguage; readonly now: Date }): readonly VitrineFact[] {
  const codes = [...new Set((languages ?? []).flatMap((code) => (code === null || code === undefined || code === '' ? [] : [code])))];
  const time = timezone === undefined ? null : localTime(timezone, language, now);
  return [
    ...codes.map((code): VitrineFact => ({ key: `language-${code}`, kind: 'language', text: capitalized(spokenLanguageName(code), language), shown: languageFlag(code).text })),
    ...(city === undefined ? [] : [{ key: 'city', kind: 'city', text: city } as const]),
    ...(time === null ? [] : [{ key: 'time', kind: 'time', text: time } as const]),
  ];
}
