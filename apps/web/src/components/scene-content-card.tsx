import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useContext, useState, type CSSProperties, type ReactNode } from 'react';

import { SCENE_CONTENT_CARD, type SceneContentRef } from '@meeshy/shared/utils/scene-content-card';

import { contentPostQueryOptions, contentPostStateOf } from '@/lib/api/content-card';
import { apiDeps } from '@/lib/api/deps';
import { isMediaAbsent, noteMediaAbsent } from '@/lib/api/media-absent';
import { cardUnit, CONTENT_COVER, LINK_PALETTE } from '@/lib/canvas/link-face-style';
import { sceneContentFaceOf, type SceneContentFace } from '@/lib/feed/scene-content-face';
import { translate } from '@/lib/i18n-catalog';
import { translateFeedCardCount } from '@/lib/i18n-feed-card';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { contentRouteOf } from '@/lib/links/content-link';
import { mediaImageCrossOrigin } from '@/lib/net/api-runtime-cache';
import { compactCount } from '@/lib/view/compact-count';
import { openLinkProps, useImpressionRef } from '@/lib/view/reading-telemetry';
import { useMinute } from '@/lib/view/use-minute';
import { Link } from '@/routes/route-table';

import { contentHeadOf, contentViewsOf, TYPE_GLYPH, TYPE_LABEL } from './content-card-type';
import { GlyphSvg, type GlyphShape } from './glyph';
import { CONTENT_CARD_GLYPHS } from './glyphs-content-card';
import { SCENE_LINK_GLYPHS } from './glyphs-scene-link';
import { SceneContentBox } from './scene-content-box';
import { SCENE_OPENING_PRESS, sceneOpeningProps, SceneReachContext, SceneOpeningTarget } from './scene-opening';

/**
 * **LA CARTE D'UNE PUBLICATION POSÉE SUR UNE SCÈNE** (#26806, miroir
 * `SceneContentCardRenderer.swift`) — la scène ne porte que l'adresse ; chaque
 * lecteur lit la publication avec SES droits, par la fiche que le fil et la
 * conversation lisent déjà (`contentPostQueryOptions`).
 *
 * Une carte affichée dans un lecteur compte UNE impression de la publication
 * montrée, jamais une vue : voir la carte n'est pas la lire. Une tuile compte la
 * sienne sans rien ouvrir ; le composeur, une page voisine montée d'avance et
 * une carte qui n'a rien à montrer n'en comptent aucune (`SceneReach`).
 */
const { padding, descriptionFontSize: textFont, countFontSize: countFont } = SCENE_CONTENT_CARD;

export default function SceneContentCard({
  target,
  side,
  scale,
  preferredLanguages,
}: {
  readonly target: SceneContentRef;
  readonly side: string;
  readonly scale: number;
  readonly preferredLanguages: readonly string[];
}) {
  const reach = useContext(SceneReachContext);
  const language = currentInterfaceLanguage();
  const queryClient = useQueryClient();
  const query = useQuery(contentPostQueryOptions({ ...apiDeps, postId: target.postId, queryClient }));
  const minute = useMinute();
  const face = sceneContentFaceOf({ target, state: contentPostStateOf(query), now: new Date(minute * 60_000), preferredLanguages, language });
  const seen = useImpressionRef(reach !== 'none' && face.state === 'ready' ? target.postId : undefined, 'shared_link', 'citation');
  const card = (
    <SceneContentBox side={side} state={face.state} boxRef={seen}>
      <Cover face={face} language={language} />
      <Below face={face} language={language} />
    </SceneContentBox>
  );
  if (reach !== 'open' || face.state === 'unavailable') return card;
  return (
    <ContentOpening target={target} face={face} scale={scale} language={language}>
      {card}
    </ContentOpening>
  );
}

const SENTENCE_END = /[.!?…؟]$/;

/** Ce que la carte dit : ce qu'elle peint, compteurs compris — son nom remplace son contenu pour un lecteur d'écran. */
function spokenFaceOf(face: SceneContentFace, language: InterfaceLanguage): string {
  if (face.state !== 'ready') return contentHeadOf(face.kind, language, '');
  const { views, likes, comments } = face.counts;
  return [
    contentHeadOf(face.kind, language, face.author ?? ''),
    face.text?.trim() ?? '',
    contentViewsOf(views, language),
    `${translate(language, 'content.card.like')}, ${likes}`,
    translateFeedCardCount(language, 'feed.post.comments.count', comments),
  ]
    .filter((part) => part !== '')
    .map((part, index, parts) => (index === parts.length - 1 || SENTENCE_END.test(part) ? part : `${part}.`))
    .join(' ');
}

function ContentOpening({ target, face, scale, language, children }: { readonly target: SceneContentRef; readonly face: SceneContentFace; readonly scale: number; readonly language: InterfaceLanguage; readonly children: ReactNode }) {
  const open = openLinkProps(target.postId, 'link_preview');
  return (
    <Link
      {...sceneOpeningProps}
      className={SCENE_OPENING_PRESS}
      to={contentRouteOf(face.kind)}
      params={{ post: target.postId }}
      search={open.search}
      aria-label={spokenFaceOf(face, language)}
      onClick={(event) => {
        event.stopPropagation();
        open.onClick?.();
      }}
    >
      {children}
      <SceneOpeningTarget scale={scale} />
    </Link>
  );
}

function Icon({ glyph, points, color }: { readonly glyph: GlyphShape; readonly points: number; readonly color?: string }) {
  return <GlyphSvg glyph={glyph} style={{ width: cardUnit(points), height: cardUnit(points), flexShrink: 0, ...(color === undefined ? {} : { color }) }} />;
}

function Cover({ face, language }: { readonly face: SceneContentFace; readonly language: InterfaceLanguage }) {
  const author = face.state === 'ready' ? face.author : undefined;
  return (
    <span className="relative block w-full shrink-0 overflow-hidden" style={{ height: cardUnit(SCENE_CONTENT_CARD.coverHeight), background: CONTENT_COVER.ground, color: CONTENT_COVER.ink }}>
      <CoverImage face={face} />
      <span
        className="absolute inline-flex items-center rounded-full"
        style={{
          insetInlineStart: cardUnit(padding),
          top: cardUnit(padding),
          gap: cardUnit(10),
          padding: `${cardUnit(10)} ${cardUnit(26)}`,
          backgroundColor: CONTENT_COVER.pill,
          fontSize: cardUnit(countFont),
          fontWeight: 700,
          lineHeight: 1.2,
        }}
      >
        <Icon glyph={TYPE_GLYPH[face.kind]} points={countFont} />
        {translate(language, TYPE_LABEL[face.kind])}
      </span>
      {author === undefined ? null : (
        <span
          className="absolute inset-x-0 bottom-0 block truncate"
          style={{ background: CONTENT_COVER.scrim, padding: `${cardUnit(48)} ${cardUnit(padding)} ${cardUnit(padding)}`, fontSize: cardUnit(textFont), fontWeight: 700, lineHeight: 1.2 }}
        >
          <bdi>{author}</bdi>
        </span>
      )}
    </span>
  );
}

/** L'image de la publication, son image de garde, ou l'icône de sa sorte sur le dégradé de la marque. */
function CoverImage({ face }: { readonly face: SceneContentFace }) {
  const [, setFailures] = useState(0);
  const cover = face.state === 'ready' ? face.cover : undefined;
  const src = cover?.src !== undefined && !isMediaAbsent(cover.src) ? cover.src : undefined;
  const glyph = face.state === 'unavailable' ? SCENE_LINK_GLYPHS.eyeSlashFill : TYPE_GLYPH[face.kind];
  const placeholder: CSSProperties | undefined = cover?.placeholder === undefined ? undefined : { backgroundImage: `url("${cover.placeholder}")`, backgroundSize: 'cover' };
  if (src === undefined && placeholder === undefined) {
    return (
      <span className="absolute inset-0 grid place-items-center">
        <Icon glyph={glyph} points={SCENE_CONTENT_CARD.coverHeight * 0.3} color={CONTENT_COVER.glyph} />
      </span>
    );
  }
  return (
    <span className="absolute inset-0 block" style={placeholder}>
      {src === undefined ? null : (
        <img
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          crossOrigin={mediaImageCrossOrigin(src)}
          onError={() => {
            noteMediaAbsent(src);
            setFailures((count) => count + 1);
          }}
          className="absolute inset-0 size-full object-cover"
        />
      )}
    </span>
  );
}

function Below({ face, language }: { readonly face: SceneContentFace; readonly language: InterfaceLanguage }) {
  const text = face.state === 'ready' ? face.text : face.state === 'unavailable' ? translate(language, 'content.card.unavailable') : 'meeshy.me';
  const textLanguage = face.state === 'ready' ? face.textLanguage : undefined;
  return (
    <span className="flex min-h-0 grow flex-col justify-between" style={{ padding: cardUnit(padding), color: LINK_PALETTE.label }}>
      <span
        dir="auto"
        {...(textLanguage === undefined ? {} : { lang: textLanguage })}
        className="line-clamp-2 break-words"
        style={{ whiteSpace: 'normal', fontSize: cardUnit(textFont), fontWeight: 500, lineHeight: cardUnit(SCENE_CONTENT_CARD.descriptionLineHeight) }}
      >
        {text}
      </span>
      {face.state !== 'ready' ? null : (
        <span className="flex items-center" style={{ gap: cardUnit(32), color: LINK_PALETTE.count, fontSize: cardUnit(countFont), fontWeight: 600, lineHeight: cardUnit(SCENE_CONTENT_CARD.countLineHeight) }}>
          <Count probe="views" glyph={CONTENT_CARD_GLYPHS.eyeFill} value={face.counts.views} language={language} />
          <Count probe="likes" glyph={CONTENT_CARD_GLYPHS.heartFill} value={face.counts.likes} language={language} />
          <Count probe="comments" glyph={SCENE_LINK_GLYPHS.chatCircleFill} value={face.counts.comments} language={language} />
        </span>
      )}
    </span>
  );
}

function Count({ probe, glyph, value, language }: { readonly probe: 'views' | 'likes' | 'comments'; readonly glyph: GlyphShape; readonly value: number; readonly language: InterfaceLanguage }) {
  return (
    <span {...{ [`data-scene-content-${probe}`]: '' }} className="inline-flex items-center tabular-nums" style={{ gap: cardUnit(10) }}>
      <Icon glyph={glyph} points={countFont} />
      {compactCount(value, language)}
    </span>
  );
}
