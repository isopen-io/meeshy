import { FlameEyeGlyph } from './flame-eye-glyph';
import { Glyph } from './glyph';
import { EPHEMERAL_DURATIONS } from '@/lib/send/compose-protection';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

const armedStyle = (color: string, fill = 15, ring = 30) => ({
  backgroundColor: `color-mix(in srgb, ${color} ${fill}%, transparent)`,
  boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} ${ring}%, transparent)`,
  color: 'var(--color-ios-ink)',
});

/**
 * LE RAIL DE DURÉE ÉPHÉMÈRE (#6175) — la barre d'options de l'éphémère, posée au-dessus de la ligne tant que le
 * menu de la baguette est ouvert et l'éphémère armé (#24424, § E3, `showsOptionsBar`).
 *
 * 8 px avec le bord haut du verre et sur les côtés (`mt-2 mx-2`, miroir
 * `railTopInset` + `.padding(.horizontal, 8)`, #7966).
 */
export function ComposerEphemeralRail({
  ephemeralSeconds,
  onSelectEphemeral,
}: {
  /** `undefined` = désactivé. */
  readonly ephemeralSeconds?: number;
  /** Choix d'une capsule du sélecteur — `undefined` = « Désactivé ». */
  readonly onSelectEphemeral: (seconds: number | undefined) => void;
}) {
  const language = currentInterfaceLanguage();
  return (
    <div
      data-composer-ephemeral-picker
      role="group"
      aria-label={translate(language, 'composer.ephemeral.rail')}
      className="mx-2 mt-2 flex gap-2 overflow-x-auto rounded-[16px] px-3 py-1"
      style={{ backgroundColor: 'color-mix(in srgb, var(--color-error) 8%, var(--color-ios-surface))' }}
    >
      {/* CIBLES ≥ 44 (dimension 5, revue-correction #6175) — `min-h-11`
          sur chaque capsule : la première forme mesurait 32 px de haut au
          navigateur, sous la barre, alors que la rangée voisine venait de
          la tenir. */}
      <button
        type="button"
        onClick={() => onSelectEphemeral(undefined)}
        aria-pressed={ephemeralSeconds === undefined}
        className="min-h-11 shrink-0 rounded-full px-3.5 text-title font-semibold"
        style={
          ephemeralSeconds === undefined
            ? { backgroundColor: 'var(--accent)', color: 'var(--accent-ink)' }
            : { color: 'var(--color-ios-ink-2)' }
        }
      >
        {translate(language, 'composer.ephemeral.off')}
      </button>
      {EPHEMERAL_DURATIONS.map((d) => {
        const active = ephemeralSeconds === d.seconds;
        return (
          <button
            key={d.seconds}
            type="button"
            onClick={() => onSelectEphemeral(d.seconds)}
            aria-pressed={active}
            aria-label={translate(language, d.displayKey)}
            {...(d.afterRead ? { 'data-ephemeral-after-read': '' } : {})}
            className="flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3.5 text-title font-semibold"
            style={
              active
                ? armedStyle('var(--color-error)', 32, 100)
                : {
                    backgroundColor: 'color-mix(in srgb, var(--color-error) 10%, transparent)',
                    color: 'var(--color-ios-ink)',
                  }
            }
          >
            {d.afterRead ? <FlameEyeGlyph size={16} /> : <Glyph name="flameFill" size={12} />}
            {d.label === '' ? null : d.label}
          </button>
        );
      })}
    </div>
  );
}
