import { useRef } from 'react';

import type { GameSeasonBlock, GameUpcomingSeasonBlock } from '@meeshy/shared/types/game';
import type { LeagueMoment } from '@meeshy/shared/utils/game/league';
import { SEASON_SEAL_EVERY, SEASON_STARS_PER_STEP, SEASON_STEPS, liveSeasonTense, seasonStepReward } from '@meeshy/shared/utils/game/season';

import { GLORY_POINTS } from '@meeshy/shared/utils/game/glory';
import { spendPreview } from '@meeshy/shared/utils/game/spend';
import { formatCount, gameText, meeshCount } from '@/lib/view/game-copy';
import { dayLabel, seasonThemeName } from '@/lib/view/game-copy-v2';
import { sealDetail, stepDetail } from '@/lib/view/game-detail';
import { localMoment } from '@/lib/game/local-moment';
import { translateGamePlural } from '@/lib/i18n-game-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { GAME_BRAND, GAME_ERROR, GAME_GOOD, GAME_INK, GAME_INK_2, GameCard } from './game-surface';
import { ConceptGauge } from './game-gauge';
import { useArrivalFocus, useGameRebound } from './game-pop';
import { MeeshyButton } from './kit/meeshy-button';
import { SealMark } from './game/seal-mark';
import { GameSpendLine, GameTouch, PRESS, touchProps } from './game-touch';

/**
 * LA SAISON (#9386, conception II.7) — huit semaines, un thème (une langue),
 * quarante étapes GRATUITES, une rangée Sceau cosmétique. Les étoiles viennent
 * des missions du jour et du duo ; quatre étoiles ouvrent une étape.
 *
 * RIEN N'Y RAPPORTE DE L'ARGENT (conformité C-1) : le Sceau se prend en Meeshes
 * (10) et reste décoratif ; il ne change rien au jeu. Chaque étape dit son état
 * par le TEXTE (réclamée, à réclamer, à venir), pas seulement par la couleur.
 * Toucher une étape à réclamer la réclame ; le bouton nomme la prochaine.
 *
 * Aucune saison ouverte (`season: null`) est une VALEUR, pas une panne : avant
 * la saison 1 (lundi 2026-12-21, #10014), le serveur sert `seasonUpcoming` et la
 * carte dit « La saison 1 ouvre le 21 décembre 2026 », son thème avec.
 */

export type GameSeasonProps = {
  readonly season: GameSeasonBlock | null;
  /** La saison à venir, servie tant qu'aucune n'est ouverte (#10014). */
  readonly upcoming?: GameUpcomingSeasonBlock | null | undefined;
  /** La prochaine saison, MISE EN PAUSE par l'administration (calendrier servi, #10232) : sans date, elle se dit. */
  readonly paused?: { readonly number: number; readonly themeKey: string } | null | undefined;
  /** L'instant qui juge la saison à venir (#10131) — l'horloge locale par défaut. */
  readonly moment?: LeagueMoment | undefined;
  readonly held: number;
  readonly online: boolean;
  readonly claimingStep: number | null;
  readonly buyingSeal: boolean;
  readonly errors: { readonly claim?: string | undefined; readonly seal?: string | undefined };
  readonly onClaim: (step: number) => void;
  readonly onBuySeal: () => void;
};

type StepState = 'claimed' | 'ready' | 'locked';

const REWARD_TOKEN = { points: '+100', fragment: '◆', freeze: '✦', 'season-cup': '★' } as const;

const stepState = (season: GameSeasonBlock, step: number): StepState =>
  season.claimedSteps.includes(step) ? 'claimed' : step <= season.steps ? 'ready' : 'locked';

const stateLabel = (state: StepState): string => gameText(`game.season.step.${state}`);

function rewardLabel(step: number, stepPoints?: number): string {
  const reward = seasonStepReward(step, stepPoints);
  if (reward === null) return '';
  return reward.kind === 'points' ? `+${formatCount(reward.amount)}` : gameText(`game.season.reward.${reward.kind}`);
}

function Step({ season, step, online, busy, onClaim }: { readonly season: GameSeasonBlock; readonly step: number; readonly online: boolean; readonly busy: boolean; readonly onClaim: (step: number) => void }) {
  const state = stepState(season, step);
  const reward = seasonStepReward(step, season.stepPoints);
  const special = reward !== null && reward.kind !== 'points';
  const tint = state === 'claimed' ? GAME_GOOD : state === 'ready' ? GAME_BRAND : GAME_INK_2;
  const button = useRef<HTMLButtonElement | null>(null);
  useGameRebound(button, state === 'claimed');
  return (
    <li className="contents">
      <button
        ref={button}
        type="button"
        data-game-season-step={step}
        data-game-season-state={state}
        /* Prête, l'étape se RÉCLAME (le geste d'avant) ; réclamée ou à venir, elle se touche et dit ses précisions (#9563). */
        disabled={state === 'ready' && (!online || busy)}
        aria-busy={busy}
        {...(state === 'ready' ? { onClick: () => onClaim(step) } : touchProps(stepDetail(season, step)))}
        aria-label={`${gameText('game.season.step', { step: formatCount(step) })}, ${stateLabel(state)}, ${rewardLabel(step, season.stepPoints)}`}
        className={`${PRESS} flex flex-col items-center justify-center rounded-chip`}
        style={{
          minHeight: 44,
          minWidth: 44,
          color: tint,
          backgroundColor: state === 'locked' ? 'transparent' : `color-mix(in srgb, ${tint} ${state === 'ready' ? 20 : 12}%, transparent)`,
          border: `1px solid color-mix(in srgb, ${tint} ${state === 'locked' ? 24 : 40}%, transparent)`,
        }}
      >
        <span aria-hidden="true" className="text-body font-bold tabular-nums">
          {step}
        </span>
        <span aria-hidden="true" className="text-check">
          {state === 'claimed' ? '✓' : special && reward !== null ? REWARD_TOKEN[reward.kind] : ' '}
        </span>
      </button>
    </li>
  );
}

/** La saison à venir (#10014) — et toute saison FUTURE qu'un lien ouvre (#10018) : son numéro, sa date d'ouverture, son thème. */
/**
 * Une saison OUVERTE dont le bloc gardé ne porte pas encore le parcours (#10131) : hors ligne, le jour de son
 * ouverture. Son numéro, son état, son thème et ses dates ; le parcours se lit au retour du réseau.
 */
export function GameSeasonOpened({ season }: { readonly season: GameUpcomingSeasonBlock }) {
  const language = currentInterfaceLanguage();
  const theme = seasonThemeName(season.themeKey, language);
  return (
    <GameCard id="game-season-opened" labelledBy="game-season-opened-title" tint={GAME_BRAND}>
      <h2 id="game-season-opened-title" data-game-season-opened={season.startDay} className="text-body font-bold" style={{ color: GAME_INK }}>
        {gameText('game.archive.season.current_title', { number: formatCount(season.number) })}
      </h2>
      {theme === null ? null : (
        <p className="text-body font-semibold" style={{ color: GAME_BRAND }}>
          {gameText('game.season.theme', { theme })}
        </p>
      )}
      <p className="text-caption" style={{ color: GAME_INK_2 }}>
        {gameText('game.archive.season.dates', { start: dayLabel(season.startDay, language), end: dayLabel(season.endDay, language) })}
      </p>
      <p className="text-caption" style={{ color: GAME_INK_2 }}>
        {gameText('game.archive.season.opened_note')}
      </p>
    </GameCard>
  );
}

/**
 * La saison À VENIR (#10014). Son état se calcule à l'horloge locale (#10131) : le jour de son ouverture, la carte
 * gardée hors ligne devient celle d'une saison ouverte, sans attendre le réseau.
 */
export function GameSeasonUpcoming({ upcoming, moment }: { readonly upcoming: GameUpcomingSeasonBlock; readonly moment?: LeagueMoment | undefined }) {
  const tense = liveSeasonTense({ served: 'upcoming', startDay: upcoming.startDay, endDay: upcoming.endDay }, moment ?? localMoment());
  if (tense !== 'upcoming') return <GameSeasonOpened season={upcoming} />;
  return <GameSeasonUpcomingCard upcoming={upcoming} />;
}

/**
 * Une saison MISE EN PAUSE par l'administration (#10232) : son numéro, son état et son thème — aucune date, puisque
 * l'ouverture sera annoncée à la reprise. Jamais un état vide ni une date inventée.
 */
export function GameSeasonPaused({ season }: { readonly season: { readonly number: number; readonly themeKey: string } }) {
  const language = currentInterfaceLanguage();
  const theme = seasonThemeName(season.themeKey, language);
  return (
    <GameCard id="game-season-paused" labelledBy="game-season-paused-title" tint={GAME_BRAND}>
      <h2 id="game-season-paused-title" data-game-season-paused={season.number} className="text-body font-bold" style={{ color: GAME_INK }}>
        {gameText('game.archive.season.paused_title', { number: formatCount(season.number) })}
      </h2>
      {theme === null ? null : (
        <p className="text-body font-semibold" style={{ color: GAME_BRAND }}>
          {gameText('game.season.theme', { theme })}
        </p>
      )}
      <p className="text-caption" style={{ color: GAME_INK_2 }}>
        {gameText('game.season.paused')}
      </p>
    </GameCard>
  );
}

function GameSeasonUpcomingCard({ upcoming }: { readonly upcoming: GameUpcomingSeasonBlock }) {
  const language = currentInterfaceLanguage();
  const upcomingTheme = seasonThemeName(upcoming.themeKey, language);
  return (
    <GameCard id="game-season-upcoming" labelledBy="game-season-upcoming-title" tint={GAME_BRAND}>
      <h2 id="game-season-upcoming-title" className="text-body font-bold" style={{ color: GAME_INK }}>
        {gameText('game.season.title')}
      </h2>
      <p data-game-season-upcoming={upcoming.startDay} className="text-body font-semibold" style={{ color: GAME_INK }}>
        {gameText('game.season.upcoming', { number: formatCount(upcoming.number), date: dayLabel(upcoming.startDay, language) })}
      </p>
      {upcomingTheme === null ? null : (
        <p className="text-body font-semibold" style={{ color: GAME_BRAND }}>
          {gameText('game.season.theme', { theme: upcomingTheme })}
        </p>
      )}
    </GameCard>
  );
}

export function GameSeason(props: GameSeasonProps) {
  const { season, held, online, claimingStep, buyingSeal, errors, onClaim, onBuySeal } = props;
  const language = currentInterfaceLanguage();
  const sealRow = useRef<HTMLDivElement | null>(null);
  const sealOwnedLine = useRef<HTMLParagraphElement | null>(null);
  useGameRebound(sealRow, season?.sealOwned === true);
  useArrivalFocus(sealOwnedLine, season?.sealOwned === true);

  if (season === null && props.upcoming) return <GameSeasonUpcoming upcoming={props.upcoming} moment={props.moment} />;
  if (season === null && props.paused) return <GameSeasonPaused season={props.paused} />;

  if (season === null) {
    return (
      <GameCard id="game-season-none" labelledBy="game-season-none-title">
        <h2 id="game-season-none-title" className="text-body font-bold" style={{ color: GAME_INK }}>
          {gameText('game.season.title')}
        </h2>
        <p className="text-caption" style={{ color: GAME_INK_2 }}>
          {gameText('game.season.none')}
        </p>
      </GameCard>
    );
  }

  const theme = seasonThemeName(season.themeKey, language);
  const next = season.nextReward;
  const sealSteps = Array.from({ length: SEASON_STEPS / SEASON_SEAL_EVERY }, (_, i) => (i + 1) * SEASON_SEAL_EVERY);
  const seal = spendPreview({ held, cost: season.sealPrice });

  return (
    <>
      <GameCard id="game-season" labelledBy="game-season-title" tint={GAME_BRAND}>
        <h2 id="game-season-title" className="text-title font-bold" style={{ color: GAME_INK }}>
          {gameText('game.season.heading', { number: formatCount(season.number), week: formatCount(season.week), total: formatCount(8) })}
        </h2>
        {theme === null ? null : (
          <p className="text-body font-semibold" style={{ color: GAME_BRAND }}>
            {gameText('game.season.theme', { theme })}
          </p>
        )}
        <p className="text-body font-semibold" style={{ color: GAME_INK }}>
          {translateGamePlural(language, 'game.season.stars', season.stars)} · {gameText('game.season.steps_line', { steps: formatCount(season.steps), total: formatCount(season.stepsTotal) })}
        </p>
        <ConceptGauge
          gaugeKey={`season-${season.number}`}
          progress={season.steps / Math.max(1, season.stepsTotal)}
          label={gameText('game.season.steps_line', { steps: formatCount(season.steps), total: formatCount(season.stepsTotal) })}
          tint={GAME_BRAND}
        />
        {season.completed ? (
          <p className="text-caption font-semibold" style={{ color: GAME_GOOD }}>
            {gameText('game.season.completed', { glory: formatCount(GLORY_POINTS.season) })}
          </p>
        ) : (
          <p className="text-caption" style={{ color: GAME_INK_2 }}>
            {gameText('game.season.to_next', { stars: translateGamePlural(language, 'game.season.stars', season.starsToNext) })}
          </p>
        )}
        <p className="text-caption" style={{ color: GAME_INK_2 }}>
          {gameText('game.season.how', { per: formatCount(SEASON_STARS_PER_STEP) })}
        </p>
      </GameCard>

      <GameCard id="game-season-path" labelledBy="game-season-path-title">
        <h2 id="game-season-path-title" className="text-body font-bold" style={{ color: GAME_INK }}>
          {gameText('game.season.path')}
        </h2>
        {next === null ? null : (
          <MeeshyButton
            kind="glass"
            width="fill"
            tint={GAME_BRAND}
            title={`${gameText('game.season.claim', { step: formatCount(next.step) })} · ${rewardLabel(next.step, season.stepPoints)}`}
            isPending={claimingStep === next.step}
            pendingLabel={gameText('game.season.claim', { step: formatCount(next.step) })}
            disabled={!online || claimingStep !== null}
            onPress={() => onClaim(next.step)}
            data={{ 'data-game-season-claim': '' }}
          />
        )}
        {errors.claim === undefined ? null : (
          <p role="alert" className="text-caption" style={{ color: GAME_ERROR }}>
            {errors.claim}
          </p>
        )}
        <ol className="grid grid-cols-5 gap-1.5" data-game-season-path="">
          {Array.from({ length: SEASON_STEPS }, (_, i) => i + 1).map((step) => (
            <Step key={step} season={season} step={step} online={online} busy={claimingStep === step} onClaim={onClaim} />
          ))}
        </ol>
        {online ? null : (
          <p className="text-caption" style={{ color: GAME_INK_2 }}>
            {gameText('game.offline.action')}
          </p>
        )}
      </GameCard>

      <GameCard id="game-season-seal" labelledBy="game-season-seal-title">
        <h2 id="game-season-seal-title" className="text-body font-bold" style={{ color: GAME_INK }}>
          {gameText('game.season.seal.title')}
        </h2>
        <p className="text-caption" style={{ color: GAME_INK_2 }}>
          {gameText('game.season.seal.body', { every: formatCount(SEASON_SEAL_EVERY) })}
        </p>
        <div ref={sealRow} data-game-seal-row="">
          <GameTouch detail={sealDetail(season)} named className="w-full rounded-chip">
            <ul aria-hidden="true" className="grid grid-cols-5 gap-x-1.5 gap-y-2">
              {sealSteps.map((step) => (
                <li key={step} className="flex flex-col items-center justify-center gap-0.5" style={{ minHeight: 44 }}>
                  <SealMark owned={season.sealOwned} reached={step <= season.steps} size={36} />
                  <span className="text-check tabular-nums" style={{ color: GAME_INK_2 }}>
                    {step}
                  </span>
                </li>
              ))}
            </ul>
          </GameTouch>
        </div>
        {season.sealOwned ? (
          <p ref={sealOwnedLine} data-game-seal-owned="" tabIndex={-1} className="text-caption font-semibold outline-none" style={{ color: GAME_GOOD }}>
            {gameText('game.season.seal.owned')}
          </p>
        ) : (
          <>
            <GameSpendLine concept="season" held={held} cost={season.sealPrice} format={meeshCount} />
            <MeeshyButton
              kind="glass"
              width="fill"
              tint="var(--color-warn)"
              title={gameText('game.season.seal.buy')}
              isPending={buyingSeal}
              pendingLabel={gameText('game.season.seal.buy')}
              disabled={!online || !seal.affordable}
              onPress={onBuySeal}
              data={{ 'data-game-seal-buy': '' }}
            />
          </>
        )}
        {errors.seal === undefined ? null : (
          <p role="alert" className="text-caption" style={{ color: GAME_ERROR }}>
            {errors.seal}
          </p>
        )}
      </GameCard>
    </>
  );
}
