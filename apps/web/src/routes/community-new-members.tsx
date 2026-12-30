import { useRef, useState, type CSSProperties } from 'react';

import { framedReserve } from '@/components/avatar-ring';
import { Glyph } from '@/components/glyph';
import { PeerAvatar } from '@/components/peer-avatar';
import type { CommunityActionDeps } from '@/lib/api/community-actions';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { usePeopleCandidates } from '@/lib/communities/use-people-candidates';
import { communityAccent } from '@/lib/communities/view';
import { translateMembership as t } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { ExitPresence, useExitMotion } from '@/lib/view/exit-presence';
import { INFORM_FADE, layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';

/**
 * **AJOUTER DES MEMBRES DÈS LA CRÉATION** (#6376) — miroir
 * `CommunityCreateScreen.memberSearchSection` (`packages/MeeshySDK/Sources/MeeshyUI/Community/`) :
 * un champ de recherche, les personnes choisies en pastilles qu'on retire
 * d'un geste, puis les résultats que l'on coche. Rien n'est proposé avant la
 * première lettre (comme iOS) ; dès elle, les AMIS du cache persisté répondent
 * aussitôt, et la recherche de la passerelle s'y ajoute à deux lettres — la
 * même source que la feuille « Inviter » (`usePeopleCandidates`).
 *
 * Le choix reste LOCAL : rien ne part avant « Créer la communauté », qui crée
 * puis invite par le port de l'invitation (`performCreateCommunityWithMembers`).
 *
 * Rien n'y saute (#18318) : une pastille entre par un léger rebond et, retirée,
 * se replie à sa place (`ExitPresence` + `useExitMotion`) ; la rangée vidée et
 * la liste des candidats entrent et sortent en fondu (`useLayerPresence`), la
 * liste gardant pendant sa sortie les personnes qu'elle montrait. Sous
 * « Réduire les animations », tout part tout de suite.
 */

const ROW_MIN_HEIGHT = 56;
const CHIP_POP = { '--layer-scale': '0.85', '--layer-shift': '0 0' } as CSSProperties;
const nameOf = (person: PersonSummary) => person.displayName ?? person.username;

function ChosenChip({ language, person, onToggle }: { readonly language: InterfaceLanguage; readonly person: PersonSummary; readonly onToggle: (person: PersonSummary) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  useExitMotion(ref);
  return (
    <li ref={ref} data-community-new-members-chip={person.id} {...layerMotion(false, CHIP_POP)}>
      <button
        type="button"
        onClick={() => onToggle(person)}
        aria-label={t(language, 'community.create.members.remove', { name: nameOf(person) })}
        data-community-new-members-chosen={person.id}
        className={`${PRESS_FEEDBACK} flex items-center gap-1 rounded-full px-3 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ minHeight: 44, color: 'var(--color-ios-on-brand)', backgroundColor: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <span className="max-w-40 truncate">{nameOf(person)}</span>
        <Glyph name="x" size={12} />
      </button>
    </li>
  );
}

export function ChosenPeopleChips({
  language,
  chosen,
  onToggle,
}: {
  readonly language: InterfaceLanguage;
  readonly chosen: ReadonlyMap<string, PersonSummary>;
  readonly onToggle: (person: PersonSummary) => void;
}) {
  const row = useLayerPresence(chosen.size === 0 ? null : true);
  if (row.value === null) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-live="polite" data-community-new-members-chips {...layerMotion(row.leaving, INFORM_FADE)}>
      <ExitPresence scope="community-new-members">
        {[...chosen.values()].map((person) => (
          <ChosenChip key={person.id} language={language} person={person} onToggle={onToggle} />
        ))}
      </ExitPresence>
    </ul>
  );
}

export function CommunityNewMembers({
  deps,
  language,
  chosen,
  onToggle,
}: {
  readonly deps: CommunityActionDeps;
  readonly language: InterfaceLanguage;
  readonly chosen: ReadonlyMap<string, PersonSummary>;
  readonly onToggle: (person: PersonSummary) => void;
}) {
  const [query, setQuery] = useState('');
  const view = usePeopleCandidates({ deps, query });
  const typed = query.trim() !== '';
  /* La liste rogne à 12 px des visages : dès qu'un cadre s'y montre, toutes les rangées gardent la place de ses badges (#20532). */
  const lead = framedReserve(40, [...view.friends, ...view.others].some((person) => person.ring != null), 12);
  const results = useLayerPresence(typed ? { people: [...view.friends, ...view.others], fetching: view.fetching } : null);

  return (
    <section aria-labelledby="community-new-members-title" className="grid gap-3" data-community-new-members>
      <h2 id="community-new-members-title" className="text-body font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
        {t(language, 'community.create.members.title')}
      </h2>
      <label
        className="flex items-center gap-2 rounded-chip px-3 focus-within:outline-2 focus-within:outline-offset-2"
        style={{ minHeight: 44, backgroundColor: 'var(--color-ios-fill)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Glyph name="magnifyingGlass" size={18} style={{ color: 'var(--color-ios-ink-3)' }} />
        <span className="sr-only">{t(language, 'community.create.members.search')}</span>
        <input
          type="search"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={query}
          placeholder={t(language, 'community.create.members.search')}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onChange={() => undefined}
          data-community-new-members-search
          className="w-0 min-w-0 flex-1 bg-transparent text-body outline-none"
          style={{ minHeight: 44, color: 'var(--color-ios-ink)' }}
        />
      </label>
      <ChosenPeopleChips language={language} chosen={chosen} onToggle={onToggle} />
      {results.value === null ? null : (
        <ul
          data-community-new-members-results
          className="overflow-hidden rounded-card"
          {...layerMotion(results.leaving, { ...INFORM_FADE, backgroundColor: 'var(--color-ios-fill)' })}
        >
          {results.value.people.map((person) => {
            const selected = chosen.has(person.id);
            return (
              <li key={person.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={selected}
                  onClick={() => onToggle(person)}
                  data-community-new-members-candidate={person.id}
                  className={`${PRESS_FEEDBACK} flex w-full items-center gap-3 px-3 py-2 text-start focus-visible:outline-2 focus-visible:-outline-offset-2`}
                  style={{ minHeight: ROW_MIN_HEIGHT, outlineColor: 'var(--color-ios-brand)', ...(lead === 0 ? {} : { paddingInlineStart: 12 + lead }) }}
                >
                  <PeerAvatar presenceKey={person.id} ringRef={person.ring ?? null} initials={initialsOf(nameOf(person))} color={communityAccent(nameOf(person))} size={40} {...(person.avatar === null ? {} : { src: person.avatar })} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body font-medium" style={{ color: 'var(--color-ios-ink)' }}>
                      {nameOf(person)}
                    </span>
                    <span className="truncate text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
                      @{person.username}
                    </span>
                  </span>
                  {selected ? <Glyph name="check" size={20} style={{ color: 'var(--color-ios-brand)' }} /> : null}
                </button>
              </li>
            );
          })}
          {results.value.people.length > 0 ? null : (
            <li role="status" className="px-3 py-4 text-center text-body" style={{ color: 'var(--color-ios-ink-2)' }} data-community-new-members-empty>
              {t(language, results.value.fetching ? 'community.invite.searching' : 'community.invite.empty')}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
