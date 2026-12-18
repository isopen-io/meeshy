import { useState, type MouseEvent } from 'react';

import type { ContentKind } from '@meeshy/shared/utils/content-link';

import type { ContentCardModel } from '@/lib/feed/content-card';
import type { PostToggleKind } from '@/lib/feed/interactions';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { compactCount } from '@/lib/view/compact-count';
import { Link } from '@/routes/route-table';

import { GlyphSvg, type GlyphShape } from './glyph';
import { GLYPHS } from './glyphs';
import { CONTENT_CARD_GLYPHS } from './glyphs-content-card';
import { PeerAvatar } from './peer-avatar';

/**
 * **LA SURIMPRESSION DE LA FACE** (#21165) — sur le voile du haut, l'auteur
 * (avatar et nom, qui ouvrent son profil), l'heure et la pastille du type ; sur le voile du bas, les
 * trois compteurs : 👁 vues, ♥ j'aime, 🔖 favori — et « Envoyer » juste avant
 * le favori (#21307), seul geste de partage de la carte. Planche validée :
 * `docs/product/planche-carte-publication-en-conversation.html` § 1, § 3, § 7.
 *
 * Mon état (vue, j'aime, favori déjà faits) se lit au LISERÉ à l'accent de la
 * conversation autour du glyphe blanc (`data-on`, peint par `content-card.css`
 * en `--card-ring`) : il change la FORME du glyphe, pas seulement sa couleur,
 * et le chiffre ne prend aucune couleur. Le j'aime et le favori sont des
 * commandes de 44 × 44 ; les vues n'en sont une que sur MA publication (la
 * liste des spectateurs), sinon le toucher tombe sur le lien de la carte.
 * Un clic sur une commande ne remonte jamais jusqu'aux gestes de la bulle.
 */

/** Mêmes mots que le reste de l'application pour les quatre types. */
export const TYPE_LABEL = {
  POST: 'post.detail.title',
  REEL: 'feed.post.reel.chip',
  STORY: 'feed.post.repost.embed.story',
  STATUS: 'message.mood.label',
} as const satisfies Record<ContentKind, string>;

/** Mêmes icônes : celles de la feuille d'envoi, et la face des humeurs. */
export const TYPE_GLYPH: Readonly<Record<ContentKind, GlyphShape>> = {
  POST: CONTENT_CARD_GLYPHS.article,
  REEL: CONTENT_CARD_GLYPHS.filmStrip,
  STORY: CONTENT_CARD_GLYPHS.circleDashed,
  STATUS: GLYPHS.smiley,
};

const AVATAR_SIDE = 20;
const STAT_GLYPH_SIDE = 14;

const contained = (event: MouseEvent) => event.stopPropagation();

export type FaceOverlayActions = {
  readonly onToggle: (kind: PostToggleKind) => void;
  /** Présent seulement sur MA publication : le compteur de vues ouvre la liste des spectateurs. */
  readonly onViewers?: () => void;
  /** « Envoyer » (#21307) : la vue d'envoi de Meeshy, juste avant le favori. Absent pour un visiteur. */
  readonly onSend?: () => void;
};

export function ContentCardAuthorBand({ model, language }: { readonly model: ContentCardModel; readonly language: InterfaceLanguage }) {
  const { author } = model;
  const identity = (
    <>
      <PeerAvatar
        presenceKey={author.id}
        ringRef={author.ring}
        initials={author.initials}
        color={author.accentColor}
        size={AVATAR_SIDE}
        name={author.name}
        {...(author.avatarSrc === undefined ? {} : { src: author.avatarSrc })}
      />
      <span className="content-card-author-name">{author.name}</span>
    </>
  );
  return (
    <div data-band="author" data-content-card-author className="content-card-band">
      {author.username === undefined ? (
        <span className="content-card-author">{identity}</span>
      ) : (
        <Link to="userProfile" params={{ username: author.username }} onClick={contained} draggable={false} data-content-card-profile="" className="content-card-author transition-transform active:scale-95 motion-reduce:transition-none">
          {identity}
        </Link>
      )}
      {model.relativeTime === '' ? null : (
        <span className="content-card-when" aria-hidden="true">
          · {model.relativeTime}
        </span>
      )}
      <span className="content-card-spacer" />
      <span data-content-card-type className="content-card-pill" aria-hidden="true">
        <GlyphSvg glyph={TYPE_GLYPH[model.type]} size={12} />
        {translate(language, TYPE_LABEL[model.type])}
      </span>
    </div>
  );
}

function StatFigure({ glyph, value, language, pulse }: { readonly glyph: GlyphShape; readonly value: number; readonly language: InterfaceLanguage; readonly pulse: number }) {
  return (
    <>
      <span key={pulse} className="content-card-glyph" {...(pulse > 0 ? { 'data-pulse': '' } : {})}>
        <GlyphSvg glyph={glyph} size={STAT_GLYPH_SIDE} />
      </span>
      <span data-content-card-count>{compactCount(value, language)}</span>
    </>
  );
}

function ToggleStat({
  name,
  glyph,
  label,
  value,
  on,
  language,
  onPress,
}: {
  readonly name: 'likes' | 'favorites';
  readonly glyph: GlyphShape;
  readonly label: string;
  readonly value: number;
  readonly on: boolean;
  readonly language: InterfaceLanguage;
  readonly onPress: () => void;
}) {
  const [pulse, setPulse] = useState(0);
  return (
    <button
      type="button"
      data-stat={name}
      data-content-card-stat={name}
      {...(on ? { 'data-on': '' } : {})}
      aria-pressed={on}
      aria-label={`${label}, ${value}`}
      className="content-card-stat transition-transform active:scale-95 motion-reduce:transition-none"
      onClick={(event) => {
        event.stopPropagation();
        setPulse((count) => count + 1);
        onPress();
      }}
    >
      <StatFigure glyph={glyph} value={value} language={language} pulse={pulse} />
    </button>
  );
}

function ViewsStat({ model, language, onViewers }: { readonly model: ContentCardModel; readonly language: InterfaceLanguage; readonly onViewers?: () => void }) {
  const figure = <StatFigure glyph={CONTENT_CARD_GLYPHS.eyeFill} value={model.stats.views} language={language} pulse={0} />;
  const shared = { 'data-stat': 'views', 'data-content-card-stat': 'views', className: 'content-card-stat', ...(model.viewed === true ? { 'data-on': '' } : {}) };
  if (onViewers === undefined) {
    return (
      <span {...shared} aria-hidden="true">
        {figure}
      </span>
    );
  }
  return (
    <button
      type="button"
      {...shared}
      className={`${shared.className} transition-transform active:scale-95 motion-reduce:transition-none`}
      aria-label={`${translate(language, 'content.card.viewers')}, ${model.stats.views}`}
      onClick={(event) => {
        event.stopPropagation();
        onViewers();
      }}
    >
      {figure}
    </button>
  );
}

/** « ENVOYER » (#21307) — une commande de 44 × 44, glyphe blanc et plein comme ses voisins, sans chiffre : elle ouvre la vue d'envoi. */
function SendStat({ label, onSend }: { readonly label: string; readonly onSend: () => void }) {
  return (
    <button
      type="button"
      data-stat="send"
      data-content-card-send=""
      aria-label={label}
      className="content-card-stat transition-transform active:scale-95 motion-reduce:transition-none"
      onClick={(event) => {
        event.stopPropagation();
        onSend();
      }}
    >
      <span className="content-card-glyph">
        <GlyphSvg glyph={CONTENT_CARD_GLYPHS.paperPlaneTiltFill} size={STAT_GLYPH_SIDE} />
      </span>
    </button>
  );
}

export function ContentCardStatsBand({ model, language, actions }: { readonly model: ContentCardModel; readonly language: InterfaceLanguage; readonly actions: FaceOverlayActions }) {
  return (
    <div data-band="stats" className="content-card-band">
      <ViewsStat model={model} language={language} {...(actions.onViewers === undefined ? {} : { onViewers: actions.onViewers })} />
      <ToggleStat
        name="likes"
        glyph={CONTENT_CARD_GLYPHS.heartFill}
        label={translate(language, 'content.card.like')}
        value={model.stats.likes}
        on={model.liked}
        language={language}
        onPress={() => actions.onToggle('like')}
      />
      <span className="content-card-spacer" />
      {actions.onSend === undefined ? null : <SendStat label={translate(language, 'content.card.send')} onSend={actions.onSend} />}
      <ToggleStat
        name="favorites"
        glyph={CONTENT_CARD_GLYPHS.bookmarkFill}
        label={translate(language, 'content.card.favorite')}
        value={model.stats.favorites}
        on={model.bookmarked}
        language={language}
        onPress={() => actions.onToggle('bookmark')}
      />
    </div>
  );
}
