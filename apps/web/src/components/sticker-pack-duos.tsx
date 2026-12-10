import { STICKER_PACK_LIMITS } from '@meeshy/shared/types/sticker-pack';

import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { InfoAlone } from '@/components/info-hint';
import { Field, PACK_EDITOR_INPUT, PACK_EDITOR_INPUT_STYLE, PACK_EDITOR_TINT, ProblemList } from '@/components/sticker-pack-editor-kit';
import { translateStickerPacks } from '@/lib/i18n-sticker-packs-catalog';
import type { PlainStickerPacksKey } from '@/lib/i18n-sticker-packs-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { freshCombinationId } from '@/lib/sticker-packs/draft';
import type { DraftCombination, DraftItem, StickerPackProblemKey } from '@/lib/sticker-packs/draft';

/**
 * **LES STICKERS À DEUX D'UN PACK** (#22861) — le créateur dit quels stickers de son pack se complètent, et
 * lequel est leur résultat : quand quelqu'un répond à une moitié par l'autre, les deux se réunissent et montrent
 * ce troisième sticker. Trois choix parmi SES stickers, rien à nommer ; ce que la passerelle refuserait se lit
 * sur la combinaison en cause. La section n'existe qu'à partir de deux stickers.
 */

const ROLES = [
  { role: 'a', label: 'stickerPacks.submit.duos.a' },
  { role: 'b', label: 'stickerPacks.submit.duos.b' },
  { role: 'fusion', label: 'stickerPacks.submit.duos.fusion' },
] as const satisfies readonly { readonly role: keyof Omit<DraftCombination, 'id'>; readonly label: PlainStickerPacksKey }[];

const SIGNS = { a: '+', b: '=', fusion: '' } as const;

export function DraftCombinations({
  items,
  combinations,
  urls,
  language,
  problemsOf,
  onChange,
}: {
  readonly items: readonly DraftItem[];
  readonly combinations: readonly DraftCombination[];
  /** L'adresse locale de l'image de chaque sticker, par son identifiant de brouillon. */
  readonly urls: ReadonlyMap<string, string>;
  readonly language: InterfaceLanguage;
  readonly problemsOf: (index: number) => readonly StickerPackProblemKey[];
  readonly onChange: (combinations: readonly DraftCombination[]) => void;
}) {
  if (items.length < 2 && combinations.length === 0) return null;
  const imageOf = (key: string): string | undefined => {
    const item = items.find((candidate) => candidate.key === key);
    return item === undefined ? undefined : urls.get(item.id);
  };
  const patch = (id: string, update: Partial<Omit<DraftCombination, 'id'>>) =>
    onChange(combinations.map((combination) => (combination.id === id ? { ...combination, ...update } : combination)));
  return (
    <section data-duos className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h4 className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
          {translateStickerPacks(language, 'stickerPacks.submit.duos.title')}
        </h4>
        <InfoAlone
          hint={{
            label: translateStickerPacks(language, 'stickerPacks.submit.duos.hint.question'),
            text: translateStickerPacks(language, 'stickerPacks.submit.duos.hint'),
            glyph: SETTINGS_GLYPHS.info,
          }}
        />
      </div>
      <ul className="flex flex-col gap-3">
        {combinations.map((combination, index) => (
          <li key={combination.id} data-duo={combination.id} className="flex flex-col gap-2 rounded-2xl p-3" style={{ backgroundColor: 'var(--color-ios-card)' }}>
            <div aria-hidden className="flex items-center gap-2 text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
              {ROLES.map(({ role }) => (
                <span key={role} className="flex items-center gap-2">
                  <DuoThumb src={imageOf(combination[role])} />
                  {SIGNS[role]}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {ROLES.map(({ role, label }) => (
                <Field key={role} label={translateStickerPacks(language, label)}>
                  <select
                    data-duo-role={role}
                    value={items.some((item) => item.key === combination[role]) ? combination[role] : ''}
                    onChange={(event) => patch(combination.id, { [role]: event.currentTarget.value })}
                    className={`${PACK_EDITOR_INPUT} w-full min-w-0`}
                    style={PACK_EDITOR_INPUT_STYLE}
                  >
                    <option value="">{translateStickerPacks(language, 'stickerPacks.submit.duos.choose')}</option>
                    {items.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.title.trim() === '' ? item.key : item.title}
                      </option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <button
              type="button"
              data-duo-remove
              className="min-h-11 self-start rounded-full px-3 text-caption active:opacity-80"
              style={{ color: 'var(--ios-error)' }}
              onClick={() => onChange(combinations.filter((candidate) => candidate.id !== combination.id))}
            >
              {translateStickerPacks(language, 'stickerPacks.submit.duos.remove')}
            </button>
            <ProblemList keys={problemsOf(index)} language={language} />
          </li>
        ))}
      </ul>
      {combinations.length < STICKER_PACK_LIMITS.maxCombinations ? (
        <button
          type="button"
          data-duo-add
          className="min-h-11 self-start rounded-full px-4 text-body active:opacity-80"
          style={PACK_EDITOR_TINT}
          onClick={() => onChange([...combinations, { id: freshCombinationId(combinations), a: '', b: '', fusion: '' }])}
        >
          {translateStickerPacks(language, 'stickerPacks.submit.duos.add')}
        </button>
      ) : null}
    </section>
  );
}

function DuoThumb({ src }: { readonly src: string | undefined }) {
  return (
    <span className="block h-12 w-12 shrink-0 overflow-hidden rounded-xl" style={{ backgroundColor: 'var(--color-ios-fill)' }}>
      {src === undefined ? null : <img src={src} alt="" className="h-full w-full object-contain" />}
    </span>
  );
}
