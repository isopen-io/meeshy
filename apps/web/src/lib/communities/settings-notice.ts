import type { CommunitySettingsField, DeleteCommunityOutcome, UpdateSettingsOutcome } from '@/lib/api/community-settings';
import { translateCommunitySettings, type CommunitySettingsCatalogKey } from '@/lib/i18n-community-settings-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE L'ÉCRAN DES RÉGLAGES D'UNE COMMUNAUTÉ DIT** après « Enregistrer »
 * ou « Supprimer » (#6377). Le refus d'un geste plus gros que le plafond
 * (#20704, #22208) porte le plafond SERVI, formaté dans la langue du lecteur :
 * c'est le seul avis qui porte un nombre, et le seul qui ne propose pas de
 * réessayer, parce qu'aucune attente ne le lèvera.
 */

const TOO_MANY = 'community.settings.error.tooMany';

export type NoticeKey = Exclude<CommunitySettingsCatalogKey, 'community.settings.delete.confirm.title'>;
type PlainKey = Exclude<NoticeKey, typeof TOO_MANY>;

export type Notice =
  | { readonly key: PlainKey; readonly tone: 'status' | 'alert'; readonly field: CommunitySettingsField | null }
  | { readonly key: typeof TOO_MANY; readonly tone: 'alert'; readonly field: null; readonly limit: number };

const FIELD_ERRORS: Readonly<Record<CommunitySettingsField, PlainKey>> = {
  name: 'community.settings.error.name',
  description: 'community.settings.error.description',
};

const alert = (key: PlainKey): Notice => ({ key, tone: 'alert', field: null });

export function noticeOfSave(outcome: UpdateSettingsOutcome): Notice | null {
  switch (outcome.status) {
    case 'saved':
      return { key: 'community.settings.saved', tone: 'status', field: null };
    case 'unchanged':
      return null;
    case 'invalid':
      return { key: FIELD_ERRORS[outcome.field], tone: 'alert', field: outcome.field };
    case 'refused':
      return alert('community.settings.error.refused');
    case 'gone':
      return alert('community.settings.error.gone');
    case 'offline':
      return { key: 'community.settings.error.offline', tone: 'status', field: null };
    case 'tooMany':
      return { key: TOO_MANY, tone: 'alert', field: null, limit: outcome.limit };
    case 'throttled':
      return alert('community.settings.error.throttled');
    case 'error':
      return alert('community.settings.error.default');
  }
}

export function noticeOfDelete(outcome: Exclude<DeleteCommunityOutcome, { readonly status: 'deleted' }>): Notice {
  if (outcome.status === 'refused') return alert('community.settings.error.refused');
  if (outcome.status === 'offline') return { key: 'community.settings.error.offline', tone: 'status', field: null };
  return alert('community.settings.error.default');
}

export function noticeText(language: InterfaceLanguage, notice: Notice): string {
  if (notice.key === TOO_MANY) {
    return translateCommunitySettings(language, notice.key, { limit: new Intl.NumberFormat(language).format(notice.limit) });
  }
  return translateCommunitySettings(language, notice.key);
}
