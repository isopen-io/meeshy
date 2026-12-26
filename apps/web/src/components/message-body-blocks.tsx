import { Suspense, lazy, useRef, useState, type ReactNode } from 'react';

import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { emojiGlyphFromStickerKey } from '@meeshy/shared/types/sticker-ref';
import { stickerDisplaySide } from '@meeshy/shared/utils/sticker-size';

import type { Attachment } from '@/lib/api/types';
import { attachmentSrc } from '@/lib/api/media-url';
import { isMediaAbsent, noteMediaAbsent } from '@/lib/api/media-absent';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { isMeeTemplate } from '@/lib/mee/template';
import { catalogueAssetOfTemplate } from '@/lib/stickers/catalogue';
import { useReaderLanguages } from '@/lib/view/use-reader';
import type { StickerFusionView } from '@/lib/stickers/sticker-duos';
import { coqueCourante } from '@/lib/native-shell';
import {
  STICKER_EMOJI_GLYPH_SIZE,
  emojiOnlyOf,
  mapsUrlOf,
  type MoodCitation,
  type SharedPlace,
  type StoryCitation,
} from '@/lib/view/message-body';
import { shortRelativeTime } from '@/lib/relative-time';
import { useImpressionRef } from '@/lib/view/reading-telemetry';
import { useViewportWidth } from '@/lib/view/use-viewport-width';
import { META_TEXT_OPACITY, QUOTED_CARD_WIDTH } from '@/lib/reading-mode/metrics';
import '@/styles/sticker-float.css';

import { GlyphSvg } from './glyph';
import { THREAD_STATES_GLYPHS } from './glyphs-thread-states';
import { MediaUnavailable } from './media-unavailable';
import { QuoteRail } from './message-blocks';

/**
 * LE CORPS D'UN MESSAGE — sticker, emoji seul, lieu, story citée (#5936).
 * SITE UNIQUE, partagé par les DEUX peaux — comme `attachment-blocks.tsx`
 * l'est pour l'image et le vocal.
 */

/**
 * `BubbleSticker.swift:5-14` : « Ni fond, ni coin, ni bordure : le sticker
 * EST le message, comme un emoji libre. »
 *
 * PRIORITÉ DE RENDU (`RenderSource.resolve`, `BubbleSticker.swift:60-75`,
 * revue-correction #5936, défaut majeur 6a) — gabarit vectoriel (hors
 * tranche, aucun moteur de gabarit côté web, donc jamais résolu ici) →
 * **glyphe emoji NATIF** quand le sticker n'a PAS de gabarit et PORTE un
 * emoji (« net à toute échelle … le PNG n'est que le repli des clients qui
 * ne dessinent pas ») → PNG joint → emoji de repli. Un sticker à la fois
 * SANS gabarit ET avec un emoji ET une pièce jointe rend donc le GLYPHE,
 * jamais l'`<img>` — l'inverse (mesuré en revue) rendait le PNG même quand
 * l'emoji natif était disponible.
 */
/** Le catalogue de Mee et Meo n'est chargé qu'au premier sticker qui le demande (#9034). */
const MeeBubbleSticker = lazy(() => import('./mee-sticker-bubble'));

const StickerFusion = lazy(() => import('./sticker-fusion'));

/** Le dessin par référence (#23218) n'est chargé qu'au premier sticker qui en porte une. */
const StickerRefView = lazy(() => import('./sticker-ref-view').then((m) => ({ default: m.StickerRefView })));

const StickerSheet = lazy(() => import('./sticker-sheet').then((m) => ({ default: m.StickerSheet })));

/** Un appui plus long que ceci est l'appui long du MENU du message, pas un toucher. */
const TAP_MAX_MS = 450;

/**
 * LE STICKER SE TOUCHE (#10630) — un toucher ouvre sa FICHE (aperçu, « Ajouter
 * à mes stickers », « Voir le pack »), jamais la visionneuse : ce n'est pas un
 * média de la conversation. L'appui long reste celui du message (le menu).
 * `interactive={false}` : l'aperçu de la fiche elle-même.
 */
export function StickerArtwork({
  sticker,
  picture,
  side,
  interactive = true,
  senderName,
  fusion,
}: {
  readonly sticker: MessageSticker;
  readonly picture: Pick<Attachment, 'fileUrl'> | undefined;
  readonly side: number;
  readonly interactive?: boolean;
  /** L'expéditeur, nommé sur la fiche (#10703). */
  readonly senderName?: string | undefined;
  /** Le sticker complète une moitié : il montre leur FUSION (#22853). */
  readonly fusion?: StickerFusionView | undefined;
}) {
  const conversationWidth = useViewportWidth();
  const shownSide = (fused: boolean): number => stickerDisplaySide({ fused, conversationWidth, unit: side }) || side;
  const half = <StickerArt sticker={sticker} picture={picture} side={shownSide(false)} />;
  const art =
    fusion === undefined ? (
      half
    ) : (
      <Suspense fallback={half}>
        <StickerFusion view={fusion} side={shownSide(true)} fallback={half} />
      </Suspense>
    );
  const shown = fusion === undefined ? sticker : { templateId: fusion.templateId };
  return interactive ? (
    <StickerTouch sticker={shown} picture={picture} senderName={senderName}>
      {art}
    </StickerTouch>
  ) : (
    art
  );
}

/** L'`alt` d'une référence qui en porte un : celui que l'expéditeur a vu (#23218). */
const refAltOf = (sticker: MessageSticker): string | undefined => {
  const ref = sticker.ref;
  return ref === undefined || ref.kind === 'emoji' || ref.kind === 'provider' || ref.alt === '' ? undefined : ref.alt;
};

/** Le glyphe d'une référence emoji, lu depuis sa clé (#23218). */
const refGlyphOf = (sticker: MessageSticker): string | undefined =>
  sticker.ref?.kind === 'emoji' ? (emojiGlyphFromStickerKey(sticker.ref.key) ?? undefined) : undefined;

const stickerAltOf = (sticker: MessageSticker): string => {
  const named = sticker.emoji ?? refGlyphOf(sticker) ?? refAltOf(sticker);
  return named !== undefined ? `Sticker ${named}` : 'Sticker';
};

/** Le glyphe de repli : l'emoji projeté, sinon l'`alt` de la référence s'il n'est fait que d'emoji. */
const fallbackGlyphOf = (sticker: MessageSticker): string | undefined => {
  if (sticker.emoji !== undefined && sticker.emoji !== '' && !projectedWordsOf(sticker)) return sticker.emoji;
  const alt = refAltOf(sticker);
  return alt !== undefined && emojiOnlyOf({ content: alt, attachmentCount: 0, hasPlace: false }) !== null ? alt.trim() : undefined;
};

function StickerTouch({
  sticker,
  picture,
  senderName,
  children,
}: {
  readonly sticker: MessageSticker;
  readonly picture: Pick<Attachment, 'fileUrl'> | undefined;
  readonly senderName: string | undefined;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  /* Le bouton n'a pas de nom à lui : il prend celui de son dessin, qui seul
     connaît le titre du sticker dans la langue du lecteur (#26534). */
  /* La durée se tranche au RELÂCHER, jamais au clic : le double toucher
     (#10599) RETIENT le clic d'une tuile puis le rejoue, et le clavier n'a
     aucun appui — l'un ou l'autre, jugé à l'heure du clic, était refusé. */
  const pressedAt = useRef(0);
  const heldTooLong = useRef(false);
  return (
    <>
      <button
        type="button"
        data-sticker-open
        aria-haspopup="dialog"
        onPointerDown={() => {
          pressedAt.current = Date.now();
          heldTooLong.current = false;
        }}
        onPointerUp={() => {
          heldTooLong.current = pressedAt.current !== 0 && Date.now() - pressedAt.current > TAP_MAX_MS;
          pressedAt.current = 0;
        }}
        onClick={() => {
          const held = heldTooLong.current;
          heldTooLong.current = false;
          if (!held) setOpen(true);
        }}
      >
        {children}
      </button>
      {open ? (
        <Suspense fallback={null}>
          <StickerSheet sticker={sticker} picture={picture} senderName={senderName} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

function StickerArt({
  sticker,
  picture,
  side,
}: {
  readonly sticker: MessageSticker;
  readonly picture: Pick<Attachment, 'fileUrl'> | undefined;
  readonly side: number;
}) {
  const alt = stickerAltOf(sticker);
  const { languages: readerLanguages } = useReaderLanguages();
  const ref = sticker.ref;

  /* LA RÉFÉRENCE D'ABORD (#23218) — l'adresse de la chose ; le descripteur
     hérité et l'image jointe ne servent plus que de repli. */
  const refGlyph = refGlyphOf(sticker);
  if (refGlyph !== undefined) return <StickerEmojiGlyph text={refGlyph} alt={alt} />;
  if (ref !== undefined && ref.kind !== 'emoji') {
    /* L'ATTENTE N'EST PAS L'ÉCHEC (#26350) — l'emoji projeté et l'`alt` ne
       servent qu'une fois l'échec établi. Pendant la lecture (le morceau, le
       manifeste, le film, l'adresse signée), la place est tenue à la taille du
       sticker : par son dessin hérité s'il en porte un, sinon par un cadre vide. */
    const fallback = <LegacyStickerArt sticker={sticker} picture={picture} side={side} alt={alt} readerLanguages={readerLanguages} />;
    const pending = hasLegacyDrawing(sticker, picture) ? fallback : <StickerPending side={side} alt={alt} />;
    return (
      <Suspense fallback={pending}>
        <StickerRefView reference={ref} side={side} alt={alt} fallback={fallback} pending={pending} />
      </Suspense>
    );
  }
  return <LegacyStickerArt sticker={sticker} picture={picture} side={side} alt={alt} readerLanguages={readerLanguages} />;
}

/** Le sticker porte de quoi se dessiner sans sa référence : un gabarit, ou une image jointe. */
const hasLegacyDrawing = (sticker: MessageSticker, picture: Pick<Attachment, 'fileUrl'> | undefined): boolean =>
  (sticker.templateId !== undefined && sticker.templateId !== '') || (picture !== undefined && picture.fileUrl !== '');

/** La place d'un sticker qui se lit : son carré, vide, nommé pour un lecteur d'écran. */
function StickerPending({ side, alt }: { readonly side: number; readonly alt: string }) {
  return (
    <span
      data-sticker-pending
      role="img"
      aria-label={alt}
      style={{ display: 'inline-block', width: side, maxWidth: '100%', aspectRatio: '1 / 1', verticalAlign: 'top' }}
    />
  );
}

/**
 * L'emoji PROJETÉ d'une référence est son `alt` recopié par la passerelle pour
 * les anciens clients. Celui d'un sticker de bibliothèque peut être écrit en
 * mots (« mon chat ») : ce n'est alors pas un glyphe (#26350).
 */
const projectedWordsOf = (sticker: MessageSticker): boolean =>
  sticker.ref !== undefined &&
  sticker.emoji !== undefined &&
  sticker.emoji !== '' &&
  emojiOnlyOf({ content: sticker.emoji, attachmentCount: 0, hasPlace: false }) === null;

function LegacyStickerArt({
  sticker,
  picture,
  side,
  alt,
  readerLanguages,
}: {
  readonly sticker: MessageSticker;
  readonly picture: Pick<Attachment, 'fileUrl'> | undefined;
  readonly side: number;
  readonly alt: string;
  readonly readerLanguages: readonly string[];
}) {
  const hasTemplate = sticker.templateId !== undefined && sticker.templateId !== '';

  if (!hasTemplate && sticker.emoji !== undefined && sticker.emoji !== '' && !projectedWordsOf(sticker)) {
    return <StickerEmojiGlyph text={sticker.emoji} alt={alt} />;
  }
  /* MEE ET MEO (#9034) — un gabarit de ce catalogue est REDESSINÉ, animé ;
     l'image jointe le remplace le temps du chargement et pour un gabarit que
     ce binaire ne connaît pas encore. */
  if (isMeeTemplate(sticker.templateId)) {
    const fallback = <StickerPicture sticker={sticker} picture={picture} side={side} alt={alt} />;
    return (
      <Suspense fallback={fallback}>
        <MeeBubbleSticker sticker={sticker} side={side} fallback={fallback} />
      </Suspense>
    );
  }
  const catalogueAsset = catalogueAssetOfTemplate(sticker.templateId, readerLanguages);
  if (catalogueAsset !== null) {
    return <CatalogueBubbleSticker asset={catalogueAsset} sticker={sticker} picture={picture} side={side} alt={alt} />;
  }
  return <StickerPicture sticker={sticker} picture={picture} side={side} alt={alt} />;
}

/**
 * UN STICKER DU CATALOGUE (#22809) — servi par son SVG animé, à la taille de
 * la bulle et sans flou ; l'image jointe le remplace si le SVG manque (un
 * binaire plus ancien que le gabarit, un réseau coupé).
 */
function CatalogueBubbleSticker({
  asset,
  sticker,
  picture,
  side,
  alt,
}: {
  readonly asset: string;
  readonly sticker: MessageSticker;
  readonly picture: Pick<Attachment, 'fileUrl'> | undefined;
  readonly side: number;
  readonly alt: string;
}) {
  const [broken, setBroken] = useState(false);
  if (broken) return <StickerPicture sticker={sticker} picture={picture} side={side} alt={alt} />;
  return (
    <img
      data-catalogue-bubble
      alt={alt}
      width={side}
      height={side}
      decoding="async"
      style={{ objectFit: 'contain', maxWidth: '100%', height: 'auto' }}
      src={asset}
      onError={() => setBroken(true)}
    />
  );
}

function StickerPicture({
  sticker,
  picture,
  side,
  alt,
}: {
  readonly sticker: MessageSticker;
  readonly picture: Pick<Attachment, 'fileUrl'> | undefined;
  readonly side: number;
  readonly alt: string;
}) {
  if (picture !== undefined && picture.fileUrl !== '') {
    return (
      <img
        alt={alt}
        width={side}
        height={side}
        style={{ objectFit: 'contain', maxWidth: '100%', height: 'auto' }}
        src={attachmentSrc(picture.fileUrl)}
      />
    );
  }
  /* L'EMOJI DE REPLI — ni gabarit connu ni pièce jointe : le propre emoji du
     sticker s'il en porte un (cas d'un gabarit inconnu de ce binaire), sinon
     un repli générique (`StorySticker.imageFallbackEmoji` côté iOS ; le
     catalogue de replis PAR GABARIT est hors tranche web). */
  return <StickerEmojiGlyph text={fallbackGlyphOf(sticker) ?? '🔥'} alt={alt} />;
}

/** L'interligne d'un glyphe emoji isolé — partagé par le sticker et l'emoji seul. */
const EMOJI_GLYPH_LINE_HEIGHT = 1.1;

/**
 * LE GLYPHE — la POLICE est `STICKER_EMOJI_GLYPH_SIZE` (180, le 90 de
 * `BubbleSticker.emojiGlyphSize` doublé par #9319), CONSTANTE quel que soit
 * `side` (224 en rangée plate, 320 en bulle — la cote du cas PNG, pas de celui-ci ;
 * revue-correction #5936, défaut majeur 6b).
 *
 * AUCUNE BOÎTE FIXE (#7881). `STICKER_EMOJI_BOX` (60, `BubbleSticker.
 * emojiBox`) n'est PAS un cadre côté iOS : c'est l'assiette des décalages du
 * MOUVEMENT (`MessageStickerMotion(box:)`), et `MessageStickerArtwork.swift:
 * 138-141` pose le `Text` en `.fixedSize()` — il occupe la taille NATURELLE
 * du glyphe. Servie ici en `width`/`height` CSS, elle réservait 60 px à un
 * glyphe de ~100 px : le 🔥 débordait sur le nom de l'expéditeur suivant, sur
 * l'heure et sur le sticker du dessus, dans les trois modes. Le glyphe prend
 * donc la MÊME assiette que l'emoji seul (`EmojiOnly`, interligne 1.1) : sa
 * rangée réserve ce qu'il peint.
 */
function StickerEmojiGlyph({ text, alt }: { readonly text: string; readonly alt: string }) {
  return (
    <span
      data-sticker-emoji
      role="img"
      aria-label={alt}
      className="inline-block"
      style={{ fontSize: STICKER_EMOJI_GLYPH_SIZE, lineHeight: EMOJI_GLYPH_LINE_HEIGHT }}
    >
      {text}
    </span>
  );
}

/**
 * `FocalRow.emojiBlock` (`:651-656`) : texte ORIGINAL (`message.content`),
 * JAMAIS traduit — un emoji n'a pas de langue, `lang` reste donc ABSENT.
 */
export function EmojiOnly({ text, fontSize }: { readonly text: string; readonly fontSize: number }) {
  return (
    <p data-emoji-only="1" style={{ fontSize, lineHeight: EMOJI_GLYPH_LINE_HEIGHT }}>
      {text}
    </p>
  );
}

/**
 * `LocationMessageView.swift:51` — pas de tuile de carte ce lot (§ 9 Q6 de
 * la spécification #5936) : un glyphe teinté, le nom, l'adresse, et un lien
 * NOMMÉ qui ouvre Plans sur iOS (redirige vers Google Maps ailleurs). Rayon
 * `--ios-radius-md` (14, `packages/design-tokens/ios.css:68`), déjà dérivé.
 *
 * ## LA BARRE D'INFORMATION N'EXISTE QUE SI ELLE A QUELQUE CHOSE À DIRE
 *
 * `LocationMessageView.swift:55-57` ne monte `locationInfoBar` que si
 * `placeName != nil || address != nil`, et chaque ligne y est conditionnelle.
 * Ici le NOM ne peut pas manquer — il replie sur `message.location.shared`,
 * parce qu'un lien SANS libellé n'est pas atteignable ; l'ADRESSE, elle, reste
 * conditionnelle comme sur iOS. **C'est le cas NOMINAL du web** : sans
 * géocodeur inverse, la tuile « Position » n'envoie que des coordonnées
 * (`send/shared-place.ts`), donc `name`/`address` sont `null` sur tout lieu
 * envoyé depuis cette peau.
 *
 * ## LES TROIS LIBELLÉS VIENNENT DU CATALOGUE (#7328)
 *
 * Ils étaient en dur, en français, sur une surface servie en SEPT langues —
 * un francophone les lisait justes, les six autres lisaient du français.
 * Les valeurs sont celles du catalogue iOS (`location.shared`,
 * `location.fullscreen.openInMaps`, `location.a11y.label`), la référence
 * déclarée de cette bulle.
 */
export function LocationCard({
  place,
  accent,
  language,
}: {
  readonly place: SharedPlace;
  readonly accent: string;
  readonly language: InterfaceLanguage;
}) {
  const label = place.name ?? translate(language, 'message.location.shared');
  return (
    <a
      href={mapsUrlOf(place, { platform: coqueCourante()?.getPlatform?.() })}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={translate(language, 'message.location.a11y', { place: label })}
      data-location-card=""
      className="mb-1.5 flex w-full max-w-[260px] items-center gap-2 text-start"
      style={{
        borderRadius: 'var(--ios-radius-md)',
        border: '1px solid var(--color-edge)',
        padding: '8px 10px',
        backgroundColor: 'var(--color-ios-card)',
      }}
    >
      <GlyphSvg glyph={THREAD_STATES_GLYPHS.mapPin} size={20} style={{ color: accent, flexShrink: 0 }} />
      <span className="min-w-0 flex flex-col">
        <span className="truncate text-title font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
          {label}
        </span>
        {place.address !== null ? (
          <span className="truncate text-mini" style={{ color: 'var(--color-ios-ink-2)' }}>
            {place.address}
          </span>
        ) : null}
        {/* `--color-ios-ink`, JAMAIS `accent` (revue #5936, défaut majeur 5)
            — l'accent de CONVERSATION n'est pas un jeton de TEXTE : il varie
            par conversation, sans garantie de contraste sur le fond de la
            carte (mesuré 2,10:1). C'est la SEULE affordance qui dit que la
            carte s'ouvre, elle porte donc l'encre la plus lisible. */}
        <span className="text-mini font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
          {translate(language, 'message.location.open')}
        </span>
      </span>
    </a>
  );
}

/**
 * `BubbleStoryCitationCard.swift` — largeur 132, scène en 9:16 (« telle
 * qu'elle était », jamais recadrée), rayon `--ios-radius-lg` (16). La carte
 * SUBSISTE quand la story a expiré ou n'a pas de route (`onOpen ===
 * undefined`) ; le tap n'est armé QUE si l'hôte fournit `onOpen` ET que
 * `citation.id` n'est pas vide (loi 4 — `OpenGesture`, `:331-345`).
 *
 * TROIS ÉCARTS AVEC LA RÉFÉRENCE, CORRIGÉS (revue #5936, défaut majeur 7) —
 * `BubbleStoryCitationCard.swift:100-108/131-133/154/238` :
 * 1. le bandeau est ENFANT de la carte arrondie (`VStack{scene;strip}
 *    .clipShape(…)`), pas un frère SANS fond, à côté d'elle ;
 * 2. le texte de scène est CENTRÉ (`.multilineTextAlignment(.center)`) ;
 * 3. le fond de secours de la scène est une teinte PÂLE (`.story-scene-
 *    fallback`, `thread-system.css`), pas un mélange avec `black`.
 */
const STORY_SCENE_ASPECT_RATIO = 9 / 16;

/** « réponse à sa story[, <aperçu | indisponible>] » — le libellé UNIQUE de
 * la carte (revue #5936, défaut majeur 8, miroir `accessibilityLabel`,
 * `BubbleStoryCitationCard.swift:243-250`) : scène et bandeau sont
 * `aria-hidden`, ce libellé seul porte l'information au lecteur d'écran —
 * sans lui, VoiceOver récitait le texte de la scène, « réponse à sa
 * story » puis la date en TROIS arrêts séparés pour une seule chose à
 * comprendre. Ses mots viennent du CATALOGUE (#7881). */
function storyCitationLabel(citation: StoryCitation, language: InterfaceLanguage): string {
  const head = translate(language, 'message.story.reply');
  const detail = citation.unavailable ? translate(language, 'message.story.unavailable') : citation.previewText;
  return detail === '' ? head : `${head}, ${detail}`;
}

/**
 * LA SCÈNE N'EST JAMAIS MUETTE (#7881) — `MessageModels.swift:905` :
 * `previewText.isEmpty ? "📷 Story" : previewText`. Sans vignette NI aperçu,
 * la carte peignait un grand rectangle 9:16 vide, qu'aucun lecteur ne pouvait
 * reconnaître comme une story.
 */
function storySceneText(citation: StoryCitation, language: InterfaceLanguage): string {
  return citation.previewText !== '' ? citation.previewText : `📷 ${translate(language, 'message.story.label')}`;
}

export function StoryCitationCard({
  citation,
  accent,
  language,
  now,
  onOpen,
}: {
  readonly citation: StoryCitation;
  readonly accent: string;
  readonly language: InterfaceLanguage;
  readonly now: Date;
  readonly onOpen?: (messageId: string) => void;
}) {
  /**
   * Le compteur d'échecs REDEMANDE un rendu ; le verdict, lui, se lit au
   * registre à chaque passage (#7022). Un `errored: boolean` semé au montage
   * porterait le verdict de la citation PRÉCÉDENTE dès que le fil recycle la
   * carte.
   */
  const [, setÉchecs] = useState(0);
  /* LA STORY CITÉE EST VUE (#10483) — la carte à l'écran compte une impression
     de la story, venue d'un partage ; une story disparue ne compte rien. */
  const impressionRef = useImpressionRef(citation.unavailable ? undefined : citation.id, 'shared_link', 'citation');
  const vignetteSrc = citation.thumbnailUrl === null ? '' : attachmentSrc(citation.thumbnailUrl);
  const vignetteAbsente = vignetteSrc !== '' && isMediaAbsent(vignetteSrc);
  const montreVignette = vignetteSrc !== '' && !vignetteAbsente;

  const relativeDate = citation.createdAt === '' ? '' : shortRelativeTime(new Date(citation.createdAt), now);
  const label = storyCitationLabel(citation, language);
  /* LA STORY DISPARUE (#7881) — ni scène à montrer ni rien à ouvrir : la
     carte se COMPACTE au seul bandeau, qui DIT l'état au lieu d'un 9:16 vide. */
  const scene = citation.unavailable ? null : (
    <span
      data-story-scene
      className="story-scene-fallback block"
      style={{
        width: QUOTED_CARD_WIDTH,
        aspectRatio: `${QUOTED_CARD_WIDTH} / ${Math.round(QUOTED_CARD_WIDTH / STORY_SCENE_ASPECT_RATIO)}`,
        /* Le fond TEINTÉ est celui d'une carte SANS scène — une vignette
           morte en est une, au même titre qu'une citation qui n'en a jamais
           porté (#7022). */
        backgroundColor:
          montreVignette === false
            ? `color-mix(in srgb, ${accent} var(--story-scene-fallback-opacity), var(--ios-surface))`
            : undefined,
      }}
    >
      {montreVignette ? (
        /* `onError` (#7022) — LA VIGNETTE MORTE. Cette `<img>` n'avait aucun
           repli : une référence dont les octets ont disparu (8 sur 2912,
           mesurées le 2026-09-18 sur le volume de production) laissait
           l'icône de lien brisé du navigateur au milieu d'une carte de
           citation par ailleurs intacte — l'apparence d'un message corrompu,
           pour un fichier manquant. Le registre est au niveau MODULE : une
           rangée que le virtualiseur remonte ne redemande plus rien. */
        <img
          alt=""
          src={vignetteSrc}
          className="size-full object-cover"
          onError={() => {
            noteMediaAbsent(vignetteSrc);
            setÉchecs((compte) => compte + 1);
          }}
        />
      ) : vignetteAbsente && citation.previewText === '' ? (
        /* NI VIGNETTE NI APERÇU — l'état dessiné, en `compact` : la carte
           fait 132 px de large, le libellé y déborderait. L'ANNONCE reste,
           portée par la boîte (dimension 5). Une vignette morte dont la
           citation porte un texte d'aperçu rend le TEXTE : c'est du contenu
           réel, qui existe encore, et il vaut mieux que l'aveu qu'il manque
           une image. */
        <MediaUnavailable language={language} tone="on-card" compact />
      ) : (
        <span
          className="line-clamp-4 flex size-full items-center justify-center p-2.5 text-center text-title font-semibold"
          style={{ color: 'var(--color-ios-ink)' }}
        >
          {storySceneText(citation, language)}
        </span>
      )}
    </span>
  );
  const card = (
    <span
      ref={impressionRef}
      className="block overflow-hidden"
      style={{ width: QUOTED_CARD_WIDTH, borderRadius: 'var(--ios-radius-lg)' }}
      aria-hidden
    >
      {scene}
      <span
        className="flex items-center gap-1 text-mini"
        style={{
          width: QUOTED_CARD_WIDTH,
          color: 'var(--color-ios-ink-2)',
          opacity: META_TEXT_OPACITY,
          backgroundColor: `color-mix(in srgb, ${accent} var(--ios-bubble-other-opacity), transparent)`,
          padding: '6px 8px',
        }}
      >
        <GlyphSvg glyph={THREAD_STATES_GLYPHS.arrowBendUpLeft} size={11} />
        <span className="flex flex-col">
          <span>{translate(language, 'message.story.reply')}</span>
          {citation.unavailable ? (
            <span data-story-unavailable>{translate(language, 'message.story.unavailable')}</span>
          ) : relativeDate !== '' ? (
            <span style={{ opacity: 0.7 }}>{relativeDate}</span>
          ) : null}
        </span>
      </span>
    </span>
  );

  const canOpen = onOpen !== undefined && citation.id !== '' && !citation.unavailable;
  if (canOpen) {
    return (
      <button
        type="button"
        data-story-citation
        onClick={() => onOpen(citation.id)}
        aria-label={label}
        className="mb-1.5 flex flex-col text-start"
      >
        {card}
      </button>
    );
  }
  return (
    <div data-story-citation role="group" aria-label={label} className="mb-1.5 flex flex-col">
      {card}
    </div>
  );
}

/**
 * L'HUMEUR CITÉE (#7881) — `BubbleMoodReplyPreview` + la ligne de titre de
 * `BubbleQuotedReply` : l'auteur (ou « Humeur » sur un snapshot legacy) et la
 * date relative, puis l'emoji et le contenu. Même peau que `Quote` (fond de
 * citation, filet d'accent) — c'est une citation, pas une scène. INERTE : le
 * web n'a pas de route vers une humeur (loi 4, comme la carte de story).
 */
export function MoodQuote({
  citation,
  isMine,
  language,
  now,
}: {
  readonly citation: MoodCitation;
  readonly isMine: boolean;
  readonly language: InterfaceLanguage;
  readonly now: Date;
}) {
  const title = citation.authorName !== '' ? citation.authorName : translate(language, 'message.mood.label');
  const body = citation.text === '' ? citation.emoji : `${citation.emoji} ${citation.text}`;
  const relativeDate = citation.createdAt === '' ? '' : shortRelativeTime(new Date(citation.createdAt), now);
  const ink = isMine ? 'var(--color-meta-mine)' : 'var(--color-ios-ink-2)';
  const impressionRef = useImpressionRef(citation.id, 'shared_link', 'citation');
  return (
    <div
      ref={impressionRef}
      data-mood-citation
      role="group"
      aria-label={`${title}, ${body}`}
      className="mb-1.5 flex w-full rounded-quote text-start"
      style={{ backgroundColor: isMine ? 'var(--color-quote-mine)' : 'var(--color-quote)' }}
    >
      <QuoteRail isMine={isMine} />
      <span className="min-w-0 py-2 pe-2.5 ps-2 text-title" aria-hidden>
        <span className="flex items-baseline gap-1.5">
          <span className="truncate font-semibold" style={{ color: isMine ? 'var(--color-ios-on-brand)' : 'var(--accent)' }}>
            {title}
          </span>
          {relativeDate !== '' ? (
            <span className="shrink-0 text-check" style={{ color: ink, opacity: META_TEXT_OPACITY }}>
              {relativeDate}
            </span>
          ) : null}
        </span>
        <span className="line-clamp-2" style={{ color: ink }}>
          {body}
        </span>
      </span>
    </div>
  );
}
