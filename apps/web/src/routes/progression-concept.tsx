import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

import type { ProgressionConcept } from '@meeshy/shared/utils/progression-layout';

import { HeritageHead, SparksHead } from '@/components/game-fiche-heads';
import { BadgeGuideDoor } from '@/components/game-badge-guide-door';
import { GameFlamePanel } from '@/components/game-flame-panel';
import { GameHero } from '@/components/game-hero';
import { GameHiddenCard } from '@/components/game-hidden-card';
import { GameLeagueSummary } from '@/components/game-league-summary';
import { GameMintPreview } from '@/components/game-mint-preview';
import { GameMissions, type MissionPhotoRef } from '@/components/game-missions';
import { RulesDoor } from '@/components/game-rules-door';
import { GamePhotoFlow } from '@/components/game-photo-flow';
import { GamePhotoOffer } from '@/components/game-photo-offer';
import { GAME_BRAND, GAME_CARD, GAME_INK, GAME_INK_2, GAME_WARM } from '@/components/game-surface';
import { GameTouch } from '@/components/game-touch';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { RollOn } from '@/components/toggle-pop';
import { InfoNoted } from '@/components/info-hint';
import { ConceptEmblem, ConceptFacts, ConceptGauge, factAttributes, ProgressionRow, RowEmblem } from '@/components/progression-concept';
import { shownLevelOf, sparksReading } from '@/lib/game/ladder';
import type { EngagementWithGame } from '@/lib/api/engagement';
import { appPhotoEnv } from '@/lib/game-photo/app-env';
import { deferLater } from '@/lib/game-photo/alerts';
import { missionMoment, photoMomentConcept, type PhotoMoment } from '@/lib/game-photo/moments';
import { usePersonalOutsideWindowAt } from '@/lib/game/personal-outside-window-store';
import { useGamePrefs } from '@/lib/game/preferences';
import { useAtmosphereGate } from '@/lib/game/use-atmosphere-gate';
import { suspendForGameCatalog } from '@/lib/i18n-game-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { FICHE_SECTION_PARAM, ficheSection, ROW_GLYPH } from '@/lib/game/progression-nav';
import { useOptionalRoute, useParams } from '@/lib/router';
import { gameText } from '@/lib/view/game-copy';
import { detailOfRef } from '@/lib/view/game-detail';
import { flameGoalSignSeen } from '@/lib/view/flame-goal-copy';
import { conceptView, ficheView, isProgressionConcept, shownConcepts, shownProgress, type ConceptView } from '@/lib/view/progression-concepts';
import { useMinute } from '@/lib/view/use-minute';
import { useGameActions, type GameActions } from '@/routes/progression-game-actions';
import { BadgeShelf } from '@/routes/progression-badges';
import { ElansHero, LastAchievementHero, LevelHero, MeeshDetail } from '@/routes/progression-heroes';
import { usePhotoMoments } from '@/routes/progression-photo';
import { ProgressionPage } from '@/routes/progression-page';

/**
 * LA FICHE D'UN CONCEPT (#9563) — le niveau 2 de « Progression ». UN gabarit
 * pour les quinze concepts, dans cet ordre :
 *
 *   1. le héros        — l'emblème en grand, la valeur, une ligne, la jauge vers
 *                         la suite ; OU la pièce de jeu du concept, qui le
 *                         REMPLACE (Niveau, Ligue, Élans — amendement n° 4,
 *                         règle 3) ; OU la tête des Étincelles (ta lumière) et
 *                         de l'Héritage (le contenant, puis le cadre de la
 *                         frappe) — #11178, épopée § 5 ;
 *   2. « Où j'en suis » — ce que la tête ne dit pas déjà, et rien d'autre : un
 *                         fait ne paraît qu'une fois par écran (`ficheView`,
 *                         #11178) ; la section disparaît quand elle n'a rien à
 *                         ajouter ;
 *   3. les gestes — ouvrir le coffre, changer une mission, protéger la Flamme :
 *                         ils vivent ICI, plus sur la première page (la frappe
 *                         est dans la pièce des Meeshes, son seul site) ;
 *   4. « C'est quoi ? » — ce que c'est, puis à quoi ça sert et comment ça marche :
 *                         la MÊME phrase que sur la carte de la première page,
 *                         jamais une seconde ; son lien « Comment ça marche »
 *                         ouvre le carnet des règles à l'entrée du concept ;
 *   5. « Comment en gagner » — deux gestes simples ;
 *      « Comment m'en servir » — l'usage du concept, en clair (#10540) ;
 *   6. « Aller plus loin » — la sous-page du concept, et elle seule (carte de
 *                         navigation, `lib/game/progression-nav.ts`).
 *
 * L'INSTANT D'ABORD (#18422, #18423) : ce qui est vrai maintenant (1 à 3) passe
 * avant ce qui s'explique (4 et 5), et l'explication mène à sa section du carnet.
 *
 * Les pièces du jeu et les héros d'avant ne sont pas réécrits : ils sont RANGÉS
 * dans la fiche de leur concept. Les gestes gardent leur retour instantané, leur
 * restauration sur échec et leur clé d'idempotence (`useGameActions`).
 */

export type FicheHost = {
  readonly actions: GameActions;
  readonly online: boolean;
  /** La fin de mission se photographie (#10816) : absent, la fiche ne le propose pas. */
  readonly onPhotoMission?: (mission: MissionPhotoRef) => void;
  /** Le dernier geste arrivé hors de la plage de « Pour toi » (#21268), ou `null`. */
  readonly personalOutsideAt?: number | null;
  /** Les propositions de photo en attente : la fiche montre celles de SON concept, sous le héros. */
  readonly photo?: {
    readonly offers: readonly PhotoMoment[];
    readonly onStart: (moment: PhotoMoment) => void;
    readonly onLater: (moment: PhotoMoment) => void;
  };
};

function FicheSection({ id, title, children }: { readonly id: string; readonly title: string; readonly children: ReactNode }) {
  const titleId = `fiche-${id}`;
  return (
    <section data-fiche-section={id} aria-labelledby={titleId} className="flex flex-col gap-2">
      <h2 id={titleId} className="px-1 text-check font-semibold uppercase tracking-wide" style={{ color: GAME_INK_2 }}>
        {title}
      </h2>
      <div data-fiche-card="" className="flex flex-col gap-2 rounded-card px-4 py-4" style={{ backgroundColor: GAME_CARD }}>
        {children}
      </div>
    </section>
  );
}

/**
 * LE HÉROS GÉNÉRIQUE : l'emblème en grand, la valeur en grand, la ligne de la
 * carte en petit, la jauge. L'emblème se touche : il ouvre les précisions de SON
 * élément. « Où j'en suis » ne redit ni la valeur ni la ligne (`ficheView`).
 */
function Hero({ concept, line, view }: { readonly concept: ConceptView; readonly line: ConceptView['line']; readonly view: EngagementWithGame }) {
  const primary = detailOfRef(concept.primary, concept.key, concept.name, concept.value, view);
  return (
    <section
      data-fiche-section="hero"
      data-fiche-hero="generic"
      aria-label={concept.name}
      className="flex flex-col items-center gap-3 rounded-card px-4 py-5 text-center"
      style={{ backgroundColor: GAME_CARD }}
    >
      <GameTouch detail={primary} named className="grid place-items-center rounded-card" style={{ minHeight: 88, minWidth: 88 }}>
        <span aria-hidden="true" className="grid place-items-center">
          <ConceptEmblem concept={concept.key} view={view} size={88} />
        </span>
      </GameTouch>
      <p data-fiche-head="" data-fact={concept.valueId} className="max-w-full break-words text-large-title font-bold" style={{ color: GAME_INK }}>
        <RollOn value={concept.value}>{concept.value}</RollOn>
      </p>
      {line === null ? null : (
        <p data-fiche-line="" {...factAttributes(line.facts)} className="text-caption font-semibold" style={{ color: GAME_INK_2 }}>
          {line.text}
        </p>
      )}
      {concept.gauge === null ? null : <ConceptGauge gaugeKey={`fiche:${concept.key}`} progress={concept.gauge} label={`${concept.name} — ${concept.value}`} />}
    </section>
  );
}

/**
 * LA PIÈCE DE JEU QUI TIENT LIEU DE HÉROS (règle 3) — `null` quand le concept
 * garde le héros générique. `ficheView` dit la même chose côté données : les deux
 * lisent la même condition, et le témoin les confronte.
 */
function pieceOf(concept: ProgressionConcept, view: EngagementWithGame, host: FicheHost, now: Date): ReactNode {
  const game = view.game;
  const { actions, online } = host;
  switch (concept) {
    case 'level':
      return game === undefined ? <LevelHero progress={view} mintCost={view.meesh?.mintCost ?? null} /> : <GameHero game={game} guideLine={null} elan={view.elan} />;
    case 'points':
      return game === undefined ? null : <SparksHead level={game.level} />;
    case 'meesh':
      if (game !== undefined) {
        return (
          <>
            <HeritageHead
              balance={view.meesh?.balance ?? game.treasury.held}
              tier={game.treasury.tier}
              next={game.treasury.next}
              minted={view.meesh?.mintedLifetime ?? null}
            />
            <GameMintPreview
            mint={game.mint}
            held={sparksReading(game.level).pocket}
            online={online}
            minting={actions.pending.mint}
            error={actions.errors.mint}
            celebration={actions.celebration}
            strikeKey={actions.strikeKey}
            glory={game.glory}
            onMint={actions.mint}
            />
          </>
        );
      }
      return view.meesh === undefined ? null : (
        <section aria-label={gameText('game.concept.meesh.name')} className="rounded-card px-4 py-4" style={{ backgroundColor: GAME_CARD }}>
          <MeeshDetail meesh={view.meesh} onMint={actions.mint} isMinting={actions.pending.mint} mintError={actions.errors.mint} />
        </section>
      );
    case 'league':
      return game?.league?.access === 'open' && game.league.current !== null ? <GameLeagueSummary league={game.league} now={now} /> : null;
    case 'elans':
      return <ElansHero progress={view} />;
    default:
      return null;
  }
}

/** Les gestes du concept, sous ses données : les pièces existantes, rangées. `null` quand le concept n'en a pas. */
function gesturesOf(concept: ProgressionConcept, view: EngagementWithGame, host: FicheHost): ReactNode {
  const game = view.game;
  const { actions, online } = host;
  switch (concept) {
    case 'missions':
      return game === undefined ? null : (
        <GameMissions
          missions={game.missions}
          chest={game.chest}
          starFragments={game.starFragments?.collected}
          held={game.treasury.held}
          level={shownLevelOf(game.level).level}
          prismHour={game.boosts.prismHour}
          online={online}
          pendingRerollId={actions.pending.rerollId}
          chestOpening={actions.pending.chest}
          onReroll={actions.reroll}
          onClaim={actions.claimChest}
          errors={{ reroll: actions.errors.reroll, chest: actions.errors.chest }}
          onPhotoMission={host.onPhotoMission}
          personalOutsideAt={host.personalOutsideAt}
        />
      );
    case 'flame':
      return game === undefined ? null : (
        <GameFlamePanel
          flame={game.flame}
          held={game.treasury.held}
          online={online}
          buyingFreeze={actions.pending.freeze}
          relighting={actions.pending.relight}
          pausing={actions.pending.pause}
          today={game.missions.dayKey}
          onBuyFreeze={actions.buyFreeze}
          onRelight={actions.relight}
          onPause={actions.pause}
          choosingGoal={actions.pending.goal}
          goalSignSeen={flameGoalSignSeen(game.flame.goal, game.guideSeen)}
          onChooseGoal={actions.chooseGoal}
          onCloseGoalSign={actions.closeGoalSign}
          errors={{ freeze: actions.errors.freeze, relight: actions.errors.relight, pause: actions.errors.pause, goal: actions.errors.goal }}
        />
      );
    case 'succes':
      return <LastAchievementHero progress={view} />;
    case 'badges':
      return (
        <>
          <BadgeShelf axes={view.axes} earnedOnly />
          <BadgeGuideDoor />
        </>
      );
    default:
      return null;
  }
}

/**
 * LA SECTION QU'UNE ENTRÉE VISE (`?section=gestures`, carte de navigation) — la
 * notification de la mission du jour ouvre la fiche des missions défilée
 * jusqu'à la liste et au coffre. La demande est CONSOMMÉE : l'adresse la perd
 * aussitôt (sans nouvelle entrée), pour qu'un retour sur cette fiche retrouve
 * la position laissée plutôt que de redéfiler.
 */
function useFicheFocus(article: RefObject<HTMLElement | null>): void {
  const asked = ficheSection(useOptionalRoute()?.search.get(FICHE_SECTION_PARAM) ?? null);
  useLayoutEffect(() => {
    if (asked === undefined) return;
    article.current?.querySelector(`[data-fiche-section="${asked}"]`)?.scrollIntoView({ block: 'start' });
    const url = new URL(window.location.href);
    url.searchParams.delete(FICHE_SECTION_PARAM);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [asked, article]);
}

export function ConceptFiche({
  concept,
  progress,
  host,
  now,
}: {
  readonly concept: ProgressionConcept;
  readonly progress: EngagementWithGame;
  readonly host: FicheHost;
  /** L'horloge des durées ; absente : la minute courante. */
  readonly now?: Date;
}) {
  const minute = useMinute();
  const clock = now ?? new Date(minute * 60_000);
  const prefs = useGamePrefs();
  const hidden = progress.game !== undefined && prefs.hidden;
  const view = shownProgress(progress, hidden);
  const article = useRef<HTMLElement>(null);
  useFicheFocus(article);

  if (hidden) return <GameHiddenCard />;
  if (!shownConcepts(progress, hidden).includes(concept)) {
    return (
      <p data-fiche-unknown="" className="rounded-card px-4 py-4 text-caption" style={{ backgroundColor: GAME_CARD, color: GAME_INK_2 }}>
        {gameText('game.fiche.unknown')}
      </p>
    );
  }

  const shown = conceptView(concept, view, clock);
  const where = ficheView(concept, view, clock);
  const piece = pieceOf(concept, view, host, clock);
  const gestures = gesturesOf(concept, view, host);
  const offers = prefs.celebrations ? (host.photo?.offers ?? []).filter((offer) => photoMomentConcept(offer.emblem) === concept) : [];
  return (
    <article ref={article} data-concept-fiche={concept} className="flex flex-col gap-4">
      {piece === null ? (
        <Hero concept={shown} line={where.heroLine} view={view} />
      ) : (
        <div data-fiche-section="hero" data-fiche-hero="piece" className="flex flex-col gap-4">
          {piece}
        </div>
      )}
      {offers.map((offer) => (
        <GamePhotoOffer key={offer.id} moment={offer} onStart={host.photo?.onStart ?? (() => undefined)} onLater={host.photo?.onLater ?? (() => undefined)} />
      ))}
      {where.state === null && where.facts.length === 0 ? null : (
        <FicheSection id="where" title={gameText('game.fiche.where')}>
          {where.state === null ? null : (
            <p data-fiche-state="" {...factAttributes(where.state.facts)} className="text-body font-semibold" style={{ color: GAME_INK }}>
              {where.state.text}
            </p>
          )}
          <ConceptFacts facts={where.facts} open={(fact) => detailOfRef(fact.ref, concept, fact.label, fact.value, view)} />
        </FicheSection>
      )}
      {gestures === null ? null : (
        <section data-fiche-section="gestures" aria-labelledby="fiche-gestures" className="flex scroll-mt-20 flex-col gap-4">
          <h2 id="fiche-gestures" className="px-1 text-check font-semibold uppercase tracking-wide" style={{ color: GAME_INK_2 }}>
            {gameText('game.concept.section.act')}
          </h2>
          {gestures}
        </section>
      )}
      <FicheSection id="what" title={gameText('game.fiche.what')}>
        <p data-fiche-what="" className="text-body" style={{ color: GAME_INK }}>
          {shown.what}
        </p>
        <InfoNoted note={{ label: gameText('game.concept.how_label'), text: shown.how, glyph: SETTINGS_GLYPHS.info }}>
          <p data-fiche-why="" className="text-body font-bold" style={{ color: GAME_INK }}>
            {shown.why}
          </p>
        </InfoNoted>
        <RulesDoor target={{ kind: 'concept', key: concept }} />
      </FicheSection>
      <FicheSection id="earn" title={gameText('game.fiche.earn')}>
        <ul className="flex list-disc flex-col gap-1 ps-5 text-body" style={{ color: GAME_INK }}>
          {shown.tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      </FicheSection>
      <FicheSection id="use" title={gameText('game.fiche.use')}>
        <p className="text-body" style={{ color: GAME_INK }}>
          {shown.use}
        </p>
        {concept === 'points' && view.game !== undefined ? (
          <ProgressionRow
            target={{ to: 'progressionConcept', concept: 'meesh' }}
            marker="heritage"
            emblem={<RowEmblem tint={GAME_WARM} />}
            name={gameText('game.fiche.light.to_heritage')}
          />
        ) : null}
      </FicheSection>
      {shown.more.length === 0 ? null : (
        <nav data-fiche-section="more" aria-labelledby="fiche-more" className="flex flex-col gap-2">
          <h2 id="fiche-more" className="px-1 text-check font-semibold uppercase tracking-wide" style={{ color: GAME_INK_2 }}>
            {gameText('game.fiche.more')}
          </h2>
          {shown.more.map((page) => (
            <ProgressionRow key={page.to} target={{ to: page.to }} marker={page.to} emblem={<RowEmblem glyph={ROW_GLYPH[page.to]} />} name={page.label} />
          ))}
        </nav>
      )}
    </article>
  );
}

function FicheScreenBody({ concept, progress }: { readonly concept: ProgressionConcept; readonly progress: EngagementWithGame }) {
  const online = useOnline();
  const actions = useGameActions();
  /* Le moment est construit UNE fois au toucher : le déroulé de la photo en dépend, il ne se relance pas à chaque rendu. */
  const [taking, setTaking] = useState<PhotoMoment | null>(null);
  const atmosphere = useAtmosphereGate(progress.game);
  const personalOutsideAt = usePersonalOutsideWindowAt();
  const prefs = useGamePrefs();
  const photo = usePhotoMoments({ view: undefined });
  const offers = prefs.celebrations && !prefs.hidden ? photo.offers.filter((offer) => photoMomentConcept(offer.emblem) === concept) : [];
  const painted = offers.length > 0;
  const shown = photo.shown;
  useEffect(() => {
    if (painted) shown();
  }, [painted, shown]);
  const later = (moment: PhotoMoment): void => {
    photo.dismiss(moment.id);
    void deferLater(appPhotoEnv().notebook, moment);
  };
  const flow = taking ?? photo.active;
  const close = (): void => {
    setTaking(null);
    photo.close();
  };
  return (
    <>
      <ConceptFiche
        concept={concept}
        progress={progress}
        host={{ actions, online, personalOutsideAt, onPhotoMission: (mission) => setTaking(missionMoment(mission)), photo: { offers, onStart: photo.start, onLater: later } }}
      />
      {flow === null ? null : <GamePhotoFlow moment={flow} env={appPhotoEnv()} flameDays={progress.game?.flame.days ?? null} atmosphere={atmosphere} onClose={close} />}
    </>
  );
}

export default function ProgressionConceptScreen() {
  suspendForGameCatalog(currentInterfaceLanguage(), 'progression');
  const { concept: asked } = useParams<'/me/progression/concept/$concept'>();
  const concept = isProgressionConcept(asked) ? asked : null;
  return (
    <ProgressionPage
      titre={concept === null ? gameText('game.progression.title') : gameText(`game.concept.${concept}.name`)}
      teinte={GAME_BRAND}
      compte={() => null}
      {...(concept === null ? {} : { fiche: concept })}
    >
      {(progress) =>
        concept === null ? (
          <p data-fiche-unknown="" className="rounded-card px-4 py-4 text-caption" style={{ backgroundColor: GAME_CARD, color: GAME_INK_2 }}>
            {gameText('game.fiche.unknown')}
          </p>
        ) : (
          <FicheScreenBody concept={concept} progress={progress} />
        )
      }
    </ProgressionPage>
  );
}
