import '@/styles/profile-faces.css';
import { useId, useMemo } from 'react';

import type { ServedProfileDecor } from '@meeshy/shared/types/profile-decor';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { ProfileCircleView } from '@meeshy/shared/utils/profile-circle-view';

import { MeeshyChipRow } from '@/components/kit/meeshy-chip-row';
import { MeeshyLockedRow } from '@/components/kit/meeshy-locked-row';
import { RingedAvatar } from '@/components/peer-avatar';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { relationLevelIcon, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import { VITRINE_LEVELS, localVitrineView, vitrinePreviewOf, vitrineSteps, type VitrineRow } from '@/lib/profile/vitrine-preview';
import { initialsOf } from '@/lib/view/conversation';

/**
 * **MA VITRINE, TELLE QUE LA VOIT UN CERCLE** (#18878, chantier #18857) — l'aperçu « Voir comme ».
 *
 * L'écran ne décide d'AUCUN accès : `view` est le verdict de la loi d'accès partagée
 * (`lib/profile/vitrine-preview.ts`), et chaque rangée fermée dit le cercle qui l'ouvre
 * — jamais la valeur protégée, que la fiche par cercle ne porte pas.
 */

type Row = { readonly language: InterfaceLanguage; readonly row: VitrineRow };

const words = (language: InterfaceLanguage) => ({
  locked: translate(language, 'userProfile.vitrine.words.locked'),
  unlocked: translate(language, 'userProfile.vitrine.words.unlocked'),
  pending: translate(language, 'userProfile.vitrine.words.pending'),
});

function LockedRow({ language, row }: Row) {
  return (
    <MeeshyLockedRow
      title={translate(language, row.labelKey)}
      requirement={translate(language, 'userProfile.vitrine.opensAt', { level: relationLevelLabel(language, row.circle) })}
      words={words(language)}
    />
  );
}

/**
 * Les deux listes d'une vue — « ouvert à ce niveau » puis « masqué à ce niveau » — et rien quand
 * la vue ne porte aucune capacité (cible bloquée, passerelle plus ancienne) : aucune rangée inventée.
 */
export function VitrineCapabilities({
  language,
  view,
  lockedOnly = false,
  lockedTitleKey = 'userProfile.vitrine.locked.title',
  heading: Heading = 'h2',
}: {
  readonly language: InterfaceLanguage;
  readonly view: ProfileCircleView;
  readonly lockedOnly?: boolean;
  readonly lockedTitleKey?: 'userProfile.vitrine.locked.title' | 'userProfile.vitrine.visitor.locked';
  /** `h2` sur une page ; `h3` dans une feuille, dont le titre est déjà un `h2`. */
  readonly heading?: 'h2' | 'h3';
}) {
  const { opened, locked } = vitrinePreviewOf(view);
  const openedId = useId();
  const lockedId = useId();
  return (
    <>
      {lockedOnly || opened.length === 0 ? null : (
        <section data-vitrine-opened="" aria-labelledby={openedId} className="grid gap-2">
          <Heading id={openedId} className="text-caption font-bold uppercase tracking-wide" style={{ color: 'var(--color-ios-ink-secondary, inherit)' }}>
            {translate(language, 'userProfile.vitrine.opened.title')}
          </Heading>
          <ul className="flex flex-wrap gap-2">
            {opened.map((row) => (
              <li key={row.key} data-vitrine-capability={row.key} className="rounded-chip px-3 py-1.5 text-caption font-semibold" style={{ /* harmony-exempt: repli d'un jeton de charte défini (--color-ios-fill), jamais rendu */ backgroundColor: 'var(--color-ios-fill, rgba(127,127,127,.14))' }}>
                {translate(language, row.labelKey)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {locked.length === 0 ? null : (
        <section data-vitrine-locked="" aria-labelledby={lockedId} className="grid gap-2">
          <Heading id={lockedId} className="text-caption font-bold uppercase tracking-wide" style={{ color: 'var(--color-ios-ink-secondary, inherit)' }}>
            {translate(language, lockedTitleKey)}
          </Heading>
          <div className="grid gap-2">
            {locked.map((row) => (
              <div key={row.key} data-vitrine-locked-row={row.key}>
                <LockedRow language={language} row={row} />
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/**
 * **LA PAGE D'UN VISITEUR SANS COMPTE EST LE NIVEAU PUBLIC** — le même verdict que l'onglet « Public »
 * de « Voir comme », calculé par la même loi : la personne voit exactement ce que son propriétaire
 * a vu en s'aperçevant « comme un inconnu ». Il n'a que ce qui est fermé à lui à montrer, en
 * rangées verrouillées qui disent le cercle qui les ouvre — et aucune action : un visiteur n'a pas de lien.
 */
export function VisitorVitrine({ language, targetId }: { readonly language: InterfaceLanguage; readonly targetId: string }) {
  return (
    <div data-vitrine-visitor="" className="grid gap-4">
      <p className="text-caption font-semibold">{translate(language, 'userProfile.vitrine.visitor.badge')}</p>
      <VitrineCapabilities
        language={language}
        view={localVitrineView({ level: 'PUBLIC', targetId })}
        lockedOnly
        lockedTitleKey="userProfile.vitrine.visitor.locked"
      />
    </div>
  );
}

export type VitrinePreviewProfile = {
  readonly displayName: string | null;
  readonly username: string;
  readonly avatar: string | null;
  readonly bio: string | null;
};

/** Le nombre de personnes de chaque cercle ; Public n'en a pas, et une lecture non servie n'en invente aucun. */
export type VitrineCounts = Readonly<Partial<Record<RelationLevel, number>>>;

const NO_COUNTS: VitrineCounts = {};

const tabTitle = (language: InterfaceLanguage, level: RelationLevel, count: number | undefined): string =>
  count === undefined ? relationLevelLabel(language, level) : `${relationLevelLabel(language, level)} ${new Intl.NumberFormat(language).format(count)}`;

/**
 * **« CE QUE CHAQUE CERCLE AJOUTE »** (#19169) — l'échelle entière sous l'aperçu : chaque cran ne nomme que ce
 * qu'il ouvre DE PLUS que le précédent, avec le nombre de personnes qui s'y trouvent. Le cran regardé est marqué.
 */
function VitrineSteps({ language, level, counts }: { readonly language: InterfaceLanguage; readonly level: RelationLevel; readonly counts: VitrineCounts }) {
  const steps = useMemo(vitrineSteps, []);
  const titleId = useId();
  return (
    <section data-vitrine-steps="" aria-labelledby={titleId} className="grid gap-3">
      <h3 id={titleId} className="text-caption font-bold uppercase tracking-wide" style={{ color: 'var(--color-ios-ink-secondary)' }}>
        {translate(language, 'userProfile.vitrine.entry.hint')}
      </h3>
      <ol className="grid gap-3">
        {steps.map((step) => (
          <li key={step.level} data-vitrine-step={step.level} {...(step.level === level ? { 'aria-current': 'step' as const } : {})} className="flex items-start gap-3">
            <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full" style={{ backgroundColor: 'var(--color-ios-fill)', color: relationLevelTint(step.level) }}>
              {relationLevelIcon(step.level)}
            </span>
            <div className="grid min-w-0 gap-0.5">
              <p className="flex items-baseline gap-2">
                <strong className="text-body font-bold">{relationLevelLabel(language, step.level)}</strong>
                {counts[step.level] === undefined ? null : (
                  <span data-vitrine-count="" className="text-caption tabular-nums" style={{ color: 'var(--color-ios-ink-secondary)' }}>
                    {new Intl.NumberFormat(language).format(counts[step.level] ?? 0)}
                  </span>
                )}
              </p>
              <p className="text-caption" style={{ color: 'var(--color-ios-ink-secondary)' }}>
                {step.adds.length === 0 ? '—' : step.adds.map((row) => translate(language, row.labelKey)).join(', ')}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function VitrinePreview({
  language,
  profile,
  level,
  onLevel,
  view,
  accent = 'var(--color-ios-brand)',
  decor,
  counts = NO_COUNTS,
}: {
  readonly language: InterfaceLanguage;
  readonly profile: VitrinePreviewProfile;
  readonly level: RelationLevel;
  readonly onLevel: (next: RelationLevel) => void;
  readonly view: ProfileCircleView;
  readonly accent?: string;
  /** Le décor équipé du profil : son contour se rejoue sur l'avatar de l'aperçu. */
  readonly decor?: ServedProfileDecor;
  readonly counts?: VitrineCounts;
}) {
  const name = profile.displayName ?? profile.username;
  const seenById = useId();
  return (
    <div data-vitrine-preview={level} className="grid gap-5">
      <MeeshyChipRow
        label={translate(language, 'userProfile.vitrine.tabs.label')}
        semantics="tabs"
        mode="single"
        surface="theme"
        layout="scroll"
        chips={VITRINE_LEVELS.map((entry) => ({ id: entry, title: tabTitle(language, entry, counts[entry]) }))}
        selection={[level]}
        onChange={(next, tapped) => {
          if (next.includes(tapped)) onLevel(tapped as RelationLevel);
        }}
      />
      <div role="tabpanel" aria-labelledby={seenById} className="grid gap-5">
        <p id={seenById} className="text-caption font-semibold" aria-live="polite">
          {translate(language, 'userProfile.vitrine.seenBy', { level: relationLevelLabel(language, level) })}
        </p>
        <header className="flex items-center gap-4">
          <RingedAvatar initials={initialsOf(name)} color={accent} size={64} name={name} ringRef={decor?.avatarRing ?? null} {...(profile.avatar === null ? {} : { src: profile.avatar })} />
          <div className="min-w-0">
            <h3 className="truncate text-screen font-bold">{name}</h3>
            <p className="truncate text-caption">@{profile.username}</p>
          </div>
        </header>
        {profile.bio === null ? null : <p className="text-body">{profile.bio}</p>}
        <VitrineCapabilities language={language} view={view} heading="h3" />
      </div>
      <VitrineSteps language={language} level={level} counts={counts} />
    </div>
  );
}
