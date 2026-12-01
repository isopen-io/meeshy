import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';

import { newClientMessageId } from '@/lib/api/client-message-id';
import type { ConversationsDeps } from '@/lib/api/conversations';
import {
  chooseGroupChallenge,
  groupChallengeWeekQueryKey,
  groupChallengeWeekQueryOptions,
  type GroupChallengeOffer,
  type GroupChallengeWeek,
} from '@/lib/api/game-group-challenge';
import { useGamePrefs } from '@/lib/game/preferences';
import {
  isGroupChallengeCatalogLoaded,
  loadGroupChallengeCatalog,
  translateGroupChallenge,
  type GroupChallengeCatalogKey,
} from '@/lib/i18n-group-challenge-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import {
  groupChallengeView,
  refusalKeyOf,
  templateNameKeyOf,
  withChosen,
  type GroupChallengeProgressView,
} from '@/lib/view/group-challenge';

/**
 * **LA SECTION « DÉFI DU GROUPE » DE LA FEUILLE DE DÉTAILS** (#21069, client de #21062, chantier #17380) — un
 * membre d'un groupe voit les trois défis de la semaine, en choisit un en un geste, puis voit celui que le groupe a
 * choisi. Ce qui s'affiche ne nomme personne : ni qui a choisi, ni quand.
 *
 * CHARGÉE À LA DEMANDE (`conversation-details-sheet.tsx`, `lazy()`), avec son catalogue, et seulement pour un
 * groupe, compte inscrit, jeu visible (`mayAskGroupChallenge`) : un tête-à-tête n'en paie aucun octet.
 *
 * CACHE D'ABORD : une semaine déjà lue se peint tout de suite et se revalide en fond ; rien ne paraît tant
 * qu'aucune semaine n'est lue — la section est secondaire, elle ne bloque pas la feuille.
 *
 * LE CHOIX EST OPTIMISTE : le défi touché paraît choisi avant la réponse ; un refus remet la semaine d'avant et dit
 * sa raison ; « déjà choisi » relit la semaine, pour montrer le défi que le groupe a retenu. Hors ligne, rien ne
 * part, et la section le dit plutôt que de laisser un bouton qui ne ferait rien.
 *
 * L'AVANCÉE (#21154) : sous le défi choisi, une barre commune (décorative, `aria-hidden`) et UNE phrase qui dit le
 * groupe et ma part — c'est elle que lit le lecteur d'écran. Fini, le défi se dit relevé ; le signe des aïeux ne
 * paraît qu'à qui a contribué. Personne n'est nommé : la passerelle ne sert la part de personne d'autre.
 */

const MUTED = 'var(--color-ios-ink-2)';

type Translate = (key: GroupChallengeCatalogKey, params?: Readonly<Record<string, string>>) => string;

const translateAny = translateGroupChallenge as (
  language: InterfaceLanguage,
  key: GroupChallengeCatalogKey,
  params?: Readonly<Record<string, string>>,
) => string;

function useGroupChallengeCatalog(language: InterfaceLanguage): boolean {
  const [ready, setReady] = useState(() => isGroupChallengeCatalogLoaded(language));
  useEffect(() => {
    if (isGroupChallengeCatalogLoaded(language)) {
      setReady(true);
      return;
    }
    let live = true;
    setReady(false);
    void loadGroupChallengeCatalog(language).then(
      () => live && setReady(true),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [language]);
  return ready;
}

function OfferLines({ offer, t, language }: { readonly offer: GroupChallengeOffer; readonly t: Translate; readonly language: InterfaceLanguage }) {
  const number = new Intl.NumberFormat(language);
  return (
    <>
      <span className="block text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
        {t(templateNameKeyOf(offer.key))}
      </span>
      <span className="block text-caption" style={{ color: MUTED }}>
        {t('groupChallenge.targets', { part: number.format(offer.partTarget), common: number.format(offer.commonTarget) })}
      </span>
    </>
  );
}

function ProgressLines({
  progress,
  t,
  language,
}: {
  readonly progress: GroupChallengeProgressView;
  readonly t: Translate;
  readonly language: InterfaceLanguage;
}) {
  const number = new Intl.NumberFormat(language);
  return (
    <div className="pt-2">
      <div
        aria-hidden="true"
        data-group-challenge-bar
        className="h-1.5 overflow-hidden rounded-full"
        style={{ backgroundColor: 'var(--color-ios-fill)' }}
      >
        <span
          className="block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
          style={{ width: `${Math.round(progress.ratio * 100)}%`, backgroundColor: 'var(--accent)' }}
        />
      </div>
      <p className="pt-1 text-caption" style={{ color: MUTED }} data-group-challenge-progress>
        {t('groupChallenge.progress', {
          total: number.format(progress.total),
          common: number.format(progress.commonTarget),
          mine: number.format(progress.mine),
          part: number.format(progress.partTarget),
        })}
      </p>
      {progress.done ? (
        <p className="pt-1 text-caption font-semibold" style={{ color: 'var(--accent)' }} data-group-challenge-done>
          {t('groupChallenge.done')}
        </p>
      ) : null}
      {progress.sign ? (
        <p className="text-caption" style={{ color: 'var(--color-ios-ink)' }} data-group-challenge-sign>
          {t('groupChallenge.sign')}
        </p>
      ) : null}
    </div>
  );
}

export function ConversationGroupChallengeSection({
  conversationId,
  deps,
}: {
  readonly conversationId: string;
  readonly deps: ConversationsDeps;
}) {
  const language = currentInterfaceLanguage();
  const ready = useGroupChallengeCatalog(language);
  const headingId = useId();
  const online = useOnline();
  const { hidden } = useGamePrefs();
  const queryClient = useQueryClient();
  const queryKey = groupChallengeWeekQueryKey(conversationId);
  const query = useQuery({ ...groupChallengeWeekQueryOptions(deps, conversationId), enabled: !hidden });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<GroupChallengeCatalogKey | null>(null);

  const view = groupChallengeView(hidden ? undefined : query.data);
  if (!ready || view.kind === 'none') return null;

  const t: Translate = (key, params) => translateAny(language, key, params);

  const onChoose = async (templateKey: string) => {
    if (!online || busy) return;
    const before = queryClient.getQueryData<GroupChallengeWeek>(queryKey);
    if (before === undefined) return;
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<GroupChallengeWeek>(queryKey, withChosen(before, templateKey));
    setFeedback(null);
    setBusy(true);
    const result = await chooseGroupChallenge({ ...deps, conversationId, templateKey, requestId: newClientMessageId() });
    setBusy(false);
    if (result.ok) {
      queryClient.setQueryData<GroupChallengeWeek>(queryKey, result.data);
      return;
    }
    queryClient.setQueryData<GroupChallengeWeek>(queryKey, before);
    setFeedback(refusalKeyOf(result.code === 'GROUP_CHALLENGE_NOT_ALLOWED' ? result.reason : undefined));
    if (result.reason === 'already-chosen') void queryClient.invalidateQueries({ queryKey });
  };

  return (
    <section aria-labelledby={headingId} className="px-4 pb-6" data-group-challenge>
      <h4 id={headingId} className="pb-2 text-caption font-semibold uppercase" style={{ color: MUTED }}>
        {t('groupChallenge.section')}
      </h4>

      {view.kind === 'chosen' ? (
        <div
          className="rounded-card px-4 py-3"
          style={{ border: '1px solid var(--accent)' }}
          data-group-challenge-chosen={view.chosen.key}
        >
          <span className="block text-caption font-semibold" style={{ color: 'var(--accent)' }}>
            {t('groupChallenge.chosen')}
          </span>
          {view.progress === null ? (
            <OfferLines offer={view.chosen} t={t} language={language} />
          ) : (
            <>
              <span className="block text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
                {t(templateNameKeyOf(view.chosen.key))}
              </span>
              <ProgressLines progress={view.progress} t={t} language={language} />
            </>
          )}
        </div>
      ) : (
        <>
          <p className="pb-2 text-caption" style={{ color: MUTED }}>
            {t('groupChallenge.intro')}
          </p>
          <ul className="flex flex-col gap-2">
            {view.proposals.map((offer) => (
              <li key={offer.key}>
                <button
                  type="button"
                  disabled={!online || busy}
                  aria-label={t('groupChallenge.choose', { name: t(templateNameKeyOf(offer.key)) })}
                  onClick={() => void onChoose(offer.key)}
                  data-group-challenge-offer={offer.key}
                  className="w-full rounded-card px-4 py-3 text-start transition-transform active:scale-[0.98] motion-reduce:transition-none disabled:opacity-50"
                  style={{ minHeight: 44, backgroundColor: 'var(--color-ios-fill)' }}
                >
                  <OfferLines offer={offer} t={t} language={language} />
                </button>
              </li>
            ))}
          </ul>
          {online ? null : (
            <p className="pt-2 text-caption" style={{ color: MUTED }} data-group-challenge-offline>
              {t('groupChallenge.offline')}
            </p>
          )}
        </>
      )}

      <p role="status" aria-live="polite" className="pt-2 text-caption" style={{ color: MUTED }} data-group-challenge-feedback>
        {feedback === null ? '' : t(feedback)}
      </p>
    </section>
  );
}
