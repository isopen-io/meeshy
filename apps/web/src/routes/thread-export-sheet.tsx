import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { contentLinkTarget } from '@meeshy/shared/utils/content-link';

import { GlyphSvg } from '@/components/glyph';
import { EXPORT_CARD_GLYPHS } from '@/components/glyphs-export-card';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshyGlassScope } from '@/components/kit/meeshy-glass-tone';
import { Sheet } from '@/components/sheet';
import type { MessageCardDelivery, MessageCardIntent } from '@/lib/export/deliver-message-card';
import { BACKDROP_VISUAL, backgroundVisualOf, imagerCardOf, imagerFactsOf, imagerInputOf, LINK_AVATAR, LINK_VISUAL, touchOfPart, UNTOUCHED, type ImagerChoices } from '@/lib/export/imager-card';
import { FIRST_FACET, facetOfTouch, imagerSections, sectionOf, settledFacet, type ImagerFacet, type ImagerSection } from '@/lib/export/imager-facets';
import { UNKNOWN_CLIP_SECONDS } from '@/lib/export/imager-clip';
import { cardLinkOf } from '@/lib/export/imager-link';
import { pickVisual, togglePart } from '@/lib/export/imager-parts';
import { paintedMediaIndexes } from '@/lib/export/message-card-arrangement';
import {
  INITIAL_MESSAGE_CARD_FORMAT,
  readDefaultMessageCardFormat,
  sameMessageCardFormat,
  writeDefaultMessageCardFormat,
  type MessageCardFormat,
  type MessageCardToggle,
} from '@/lib/export/message-card-format';
import { CENTERED_FRAMING, zoomedFraming, type CardFraming } from '@/lib/export/message-card-framing';
import type { CardPart } from '@/lib/export/message-card-layout';
import { BUILT_IN_MODELS, DEFAULT_MODEL_ID, applyModel, modelById, offeredLinks, type CardModel } from '@/lib/export/message-card-models';
import { cardOutputsOf, extensionOfType, type CardOutput } from '@/lib/export/message-card-output';
import type { CardSource } from '@/lib/export/message-card-paint';
import { STANDARD_SCROLL_SPEED, scrollPlanOf, type ScrollSpeed } from '@/lib/export/message-card-scroll';
import { messageCardFileName, type MessageCardSubject } from '@/lib/export/message-card-subject';
import { CARD_LINKS, randomTemplateId, templateIdOf, templateOf, type CardLinkId, type CardPaletteId, type CardTypefaceId, type MessageCardTemplateId } from '@/lib/export/message-card-templates';
import { createThumbnailCache } from '@/lib/export/message-card-thumbnails';
import { readTemplateUsage, recordTemplateUse } from '@/lib/export/message-card-usage';
import { translateExportCard, type ExportCardCatalogKey } from '@/lib/i18n-export-card-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { safeLocalStorage, type SafeStorage } from '@/lib/storage';
import { INFORM_FADE, layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { impact } from '@/lib/view/haptics';

import { defaultBackdropLoader, useChosenBackdrop, type BackdropLoader } from './thread-export-backdrop';
import { defaultClipLoader, defaultClipPlayer, useClip, type ClipLoader, type ClipPlayer } from './thread-export-clip';
import { framingOfKey, nudgedFraming, stuckWays, useFramingGestures, type FramedVisual } from './thread-export-framing';
import { ExportGallery } from './thread-export-gallery';
import { KIND_LABEL } from './thread-export-labels';
import { ImagerMenu } from './thread-export-menu';
import { ImagerOptions, type FramingDesk } from './thread-export-options';
import { MediaFailure, defaultMotionRecorder, defaultSourcesLoader, temporalItemOf, useCardSources, useMotionCache, type MotionRecorder, type SourcesLoader } from './thread-export-output';
import { ImagerPreview } from './thread-export-preview';
import {
  defaultDeliverer,
  defaultLinkPreviewLoader,
  defaultLivePainter,
  defaultPainter,
  defaultScrollMeasurer,
  defaultThumbnailer,
  preloadDelivery,
  useCardScroll,
  useLinkPreview,
  useLiveCard,
  usePaintedCard,
  useSettledFramings,
  type CardJob,
  type Deliverer,
  type LinkPreviewLoader,
  type LivePainter,
  type Painter,
  type PaintedCard,
  type ScrollMeasurer,
  type Thumbnailer,
} from './thread-export-render';
import { SendBar } from './thread-export-send';
import type { ThumbSource } from './thread-export-thumb';
import { ImagerTray } from './thread-export-tray';

/**
 * **« IMAGINE » — L'ATELIER UNIQUE** (#8667, #8693, #25965) — un message, un
 * commentaire, une publication, un réel ou une story : la même feuille. Elle ne
 * crée aucun contenu, elle choisit comment MONTRER ce qui existe, et la carte
 * qu'on voit est celle qui part — en image, en GIF ou en vidéo.
 *
 * L'APERÇU EST LE CONTRÔLE, ET UN SEUL RÉGLAGE EST À L'ÉCRAN. Toucher une
 * partie ouvre la facette qui la règle ; glisser ou pincer un visuel le cadre.
 * Ce qui s'offre se déduit de la carte montrée (`lib/export/imager-facets.ts`) :
 * sans lien, aucune section « Lien » ; sans citation, aucune liaison. Le
 * contrat commun aux trois clients est `docs/product/imager-vue-finale.md`.
 *
 * DEUX SORTES DE CHOIX. Le FORMAT (maquette, couleurs, taille…) se garde comme
 * format par défaut. Ce qui tient à CE contenu — un élément masqué, un visuel
 * retiré, un cadrage — vaut pour cette ouverture seulement.
 *
 * L'« Export rapide » monte cette même feuille en mode `quick` : la carte part
 * dès qu'elle est prête, et la feuille n'est alors qu'un retour visuel.
 */

/** Les liaisons qu'offre la maquette choisie — toutes sans maquette. */
const linksOf = (id: string | null): readonly CardLinkId[] => {
  const model = modelById(id);
  return model === null ? CARD_LINKS : offeredLinks(model);
};

/** La largeur d'une vignette peinte : deux fois sa plus grande largeur affichée, pour un écran dense. */
const THUMB_WIDTH = 240;

/** Un export demandé avant l'aperçu du lien l'attend jusque-là, pas plus. */
const LINK_PATIENCE_MS = 2000;

const DELIVERY_ANNOUNCE = {
  gallery: 'export.announce.gallery',
  shared: 'export.announce.shared',
  cancelled: 'export.announce.cancelled',
  expired: 'export.announce.expired',
  unavailable: 'export.announce.unavailable',
} as const satisfies Readonly<Record<MessageCardDelivery, ExportCardCatalogKey>>;

/** Un GIF ou une vidéo n'est pas « une image » : ses deux issues heureuses le disent autrement. */
const MOTION_ANNOUNCE = { ...DELIVERY_ANNOUNCE, gallery: 'export.announce.galleryMotion', shared: 'export.announce.sharedMotion' } as const satisfies Readonly<
  Record<MessageCardDelivery, ExportCardCatalogKey>
>;

/** Un envoi demandé. `quick` : celui de l'export rapide, qui attend aussi les médias en échec. */
type Wanted = { readonly intent: MessageCardIntent; readonly quick: boolean };

export type MessageExportLanguages = {
  /** Les langues dans lesquelles la réponse existe — l'original d'abord. */
  readonly codes: readonly string[];
  readonly subjectIn: (language: string) => MessageCardSubject | null;
};

const NO_LANGUAGES: MessageExportLanguages = { codes: [], subjectIn: () => null };

export function MessageExportSheet({
  subject: asRead,
  exportLanguages = NO_LANGUAGES,
  handle,
  conversationTitle,
  quick = false,
  onClose,
  announce,
  storage = safeLocalStorage(),
  paint = defaultPainter,
  paintLive = defaultLivePainter,
  thumbnail = defaultThumbnailer,
  deliver = defaultDeliverer,
  createObjectURL = (blob) => URL.createObjectURL(blob),
  revokeObjectURL = (url) => URL.revokeObjectURL(url),
  random = Math.random,
  loadSources = defaultSourcesLoader,
  loadLinkPreview = defaultLinkPreviewLoader,
  recordMotion = defaultMotionRecorder,
  loadBackdrop = defaultBackdropLoader,
  measureScroll = defaultScrollMeasurer,
  loadClip = defaultClipLoader,
  playClip = defaultClipPlayer,
  sealed,
  content,
  preparing = false,
}: {
  /** La carte telle que le lecteur la lit. */
  readonly subject: MessageCardSubject;
  readonly exportLanguages?: MessageExportLanguages;
  /** Le pseudo de qui exporte — il signe le filigrane, anonymat ou pas. */
  readonly handle: string | null;
  /** Le titre de la conversation — `null` quand elle n'en a pas : l'option ne s'offre alors pas. */
  readonly conversationTitle: string | null;
  /** « Export rapide » : le format par défaut, enregistré dès que la carte est peinte. */
  readonly quick?: boolean;
  readonly onClose: () => void;
  readonly announce: (message: string) => void;
  readonly storage?: SafeStorage;
  readonly paint?: Painter;
  /** La carte en direct dans un canvas, pendant un cadrage. */
  readonly paintLive?: LivePainter;
  readonly thumbnail?: Thumbnailer;
  readonly deliver?: Deliverer;
  readonly createObjectURL?: (blob: Blob) => string;
  readonly revokeObjectURL?: (url: string) => void;
  readonly random?: () => number;
  /** Les pixels des médias de la carte (#8693). */
  readonly loadSources?: SourcesLoader;
  /** Le titre, le résumé et l'image du lien imagé (#25965). */
  readonly loadLinkPreview?: LinkPreviewLoader;
  /** Le GIF ou la vidéo de la carte : l'extrait, le défilement, le fond qui bouge (#8693, #18671, #26086). */
  readonly recordMotion?: MotionRecorder;
  /** Les pixels de la photo ou de la vidéo choisie en fond (#18672). */
  readonly loadBackdrop?: BackdropLoader;
  /** Les hauteurs d'une carte qui défile (#18671). */
  readonly measureScroll?: ScrollMeasurer;
  /** Le fichier du son ou de la vidéo que joue l'extrait (#26086). */
  readonly loadClip?: ClipLoader;
  /** L'extrait joué dans l'aperçu. */
  readonly playClip?: ClipPlayer;
  /** Le contenu vient d'un échange chiffré de bout en bout : l'adresse d'un site qu'il cite n'est jamais montrée au serveur. */
  readonly sealed: boolean;
  /** Les choix de composition d'un commentaire de post (#9687) — la facette « Composition ». */
  readonly content?: ReactNode;
  /** Un média de la carte se prépare encore — le rendu d'une œuvre composée (#16393) : rien ne part avant lui. */
  readonly preparing?: boolean;
}) {
  const language = currentInterfaceLanguage();
  const [savedDefault, setSavedDefault] = useState<MessageCardFormat | null>(() => readDefaultMessageCardFormat(storage));
  const [format, setFormat] = useState<MessageCardFormat>(() => savedDefault ?? INITIAL_MESSAGE_CARD_FORMAT);
  const [choices, setChoices] = useState<ImagerChoices>(UNTOUCHED);
  const [exportLanguage, setExportLanguage] = useState<string | null>(null);
  const [asked, setAsked] = useState<ImagerFacet>(FIRST_FACET);
  const [remembered, setRemembered] = useState<Partial<Record<ImagerSection, ImagerFacet>>>({});
  const [focus, setFocus] = useState<CardPart | null>(null);
  const [touched, setTouched] = useState(false);
  const [framedId, setFramedId] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [chosenOutput, setOutput] = useState<CardOutput>('image');
  const [speed, setSpeed] = useState<ScrollSpeed>(STANDARD_SCROLL_SPEED);
  const [sending, setSending] = useState<MessageCardIntent | null>(null);
  const [wanted, setWanted] = useState<Wanted | null>(() => (quick ? { intent: 'save', quick: true } : null));
  const [motionBusy, setMotionBusy] = useState<{ readonly output: Exclude<CardOutput, 'image'>; readonly percent: number } | null>(null);
  const recording = useRef<AbortController | null>(null);
  useEffect(() => () => recording.current?.abort(), []);
  const [usage] = useState(() => readTemplateUsage(storage));
  const motionCache = useMotionCache();
  useEffect(preloadDelivery, []);

  const subject = useMemo(
    () => (exportLanguage === null ? asRead : (exportLanguages.subjectIn(exportLanguage) ?? asRead)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [asRead, exportLanguage],
  );
  const title = conversationTitle !== null && conversationTitle.trim() !== '' ? conversationTitle.trim() : null;

  /* Les pixels suivent le contenu ENTIER : masquer ou remettre un visuel ne recharge rien. */
  const media = useCardSources(subject.media, loadSources);
  const chosen = useChosenBackdrop({ load: loadBackdrop, createObjectURL, revokeObjectURL });
  const backdropVideo = chosen.backdrop?.kind === 'video';
  const written = cardLinkOf(subject.reply.thread?.find((line) => line.isReply)?.text ?? subject.reply.text);
  const linkPreview = useLinkPreview(written === null || (sealed && contentLinkTarget(written.url) === null) ? null : written.url, loadLinkPreview);

  const sourceOf = (id: string): CardSource | null => {
    if (id === BACKDROP_VISUAL) return chosen.backdrop?.source ?? null;
    if (id === LINK_VISUAL) return linkPreview.preview?.image ?? null;
    if (id === LINK_AVATAR) return linkPreview.preview?.avatar ?? null;
    return media.sources[subject.media.findIndex((item) => item.id === id)] ?? null;
  };
  const pixelsKey = `${media.version}|${chosen.backdrop?.id ?? ''}|${linkPreview.preview === null ? '' : 'link'}`;

  const cardIn = (shown: MessageCardFormat) => imagerCardOf({ subject, choices, format: shown, linkImage: linkPreview.preview?.image != null, linkContent: linkPreview.preview?.content != null, linkAvatar: linkPreview.preview?.avatar != null, backdrop: chosen.backdrop !== null });
  const jobOf = (shown: MessageCardFormat, framings: Readonly<Record<string, CardFraming>>): CardJob => {
    const shownCard = cardIn(shown);
    const inputWith = (placed: Readonly<Record<string, CardFraming>>) =>
      imagerInputOf({
        card: shownCard,
        format: shown,
        framings: placed,
        preview: linkPreview.preview,
        backdrop: chosen.backdrop === null ? null : { video: backdropVideo, veil: chosen.veil },
        handle,
        conversationTitle: title,
        anonymousLabel: translateExportCard(language, 'export.card.anonymous'),
        kindLabel: (kind) => translateExportCard(language, KIND_LABEL[kind]),
        formatDate: (date) => new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(date),
        formatTime: (date) => new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(date),
      });
    const input = inputWith(framings);
    const pixels = `${shownCard.slots.join()}|${pixelsKey}`;
    return { key: `${JSON.stringify(input)}|${pixels}`, base: `${JSON.stringify(inputWith({}))}|${pixels}`, input, sources: shownCard.slots.map(sourceOf), slots: shownCard.slots };
  };

  const card = cardIn(format);
  const job = jobOf(format, choices.framings);
  const settledFramings = useSettledFramings(choices.framings);
  const { painted, failed } = usePaintedCard(settledFramings === choices.framings ? job : jobOf(format, settledFramings), { paint, createObjectURL, revokeObjectURL });
  const live = useRef<HTMLCanvasElement>(null);
  const liveShown = useLiveCard(live, job, painted !== null && painted.base === job.base && painted.key !== job.key, paintLive);
  /* Une carte à médias n'est PRÊTE qu'avec leurs pixels : « Imager rapide » ne part jamais avec des cadres vides. */
  const ready = painted !== null && painted.key === job.key && !media.loading && !preparing;

  /* Ce que la carte PEINT (#9236) — les sorties offertes et le média qu'un export animé décode le suivent. */
  const shownMedia = card.subject.media;
  const shownCards = shownMedia.map((item) => item.card);
  const featuredIndex = shownMedia.findIndex((item) => item.id === card.featured);
  const heroIndex = shownMedia.findIndex((item) => item.hero === true);
  const paintedMedia = paintedMediaIndexes(shownCards, { layout: format.mediaLayout, arrangement: format.mediaArrangement, featured: featuredIndex === -1 ? null : featuredIndex, hero: heroIndex === -1 ? null : heroIndex });
  const scroll = useCardScroll(job, measureScroll);
  const plan = scroll === null ? null : scrollPlanOf(scroll.contentHeight, scroll.viewportHeight, speed);
  const outputs = cardOutputsOf(
    paintedMedia.flatMap((index) => shownCards[index] ?? []),
    { scrolls: plan !== null, backdropVideo },
  );
  const output: CardOutput = outputs.includes(chosenOutput) ? chosenOutput : 'image';

  /* Ce que joue la sortie choisie : la première vidéo peinte, sinon le son — tout, ou l'extrait gardé. */
  const target = output === 'image' ? null : temporalItemOf(shownMedia, paintedMedia);
  const clip = useClip({ target, output: output === 'gif' ? 'gif' : 'video', load: loadClip, play: playClip, canvas: live, job });

  const facts = imagerFactsOf({ card, format, title, composes: content !== undefined, languages: exportLanguages.codes.length, moving: target !== null, scrolls: output === 'video' && plan !== null });
  const offers = imagerSections(facts);
  const facet = settledFacet(asked, facts);
  const section = sectionOf(facet);

  const openFacet = (next: ImagerFacet) => {
    setAsked(next);
    setRemembered((current) => ({ ...current, [sectionOf(next)]: next }));
  };
  const openSection = (next: ImagerSection) => {
    setFocus(null);
    const last = remembered[next];
    const offered = offers.find((offer) => offer.section === next)?.facets ?? [];
    openFacet(last !== undefined && offered.includes(last) ? last : (offered[0] ?? FIRST_FACET));
  };

  /* Ce qu'une sortie animée ajoute se règle au moment où on la demande : la vitesse d'une carte qui défile, sinon l'extrait. */
  const chooseOutput = (next: CardOutput) => {
    setOutput(next);
    if (next === 'video' && plan !== null) openFacet('scroll');
    else if (next !== 'image' && temporalItemOf(shownMedia, paintedMedia) !== null) openFacet('clip');
  };

  /** Le fichier à livrer : l'image peinte, ou le GIF / la vidéo fabriqués à la demande (et gardés pour un second geste). */
  const fileFor = async (shown: PaintedCard): Promise<{ readonly file: Blob | null; readonly cancelled: boolean }> => {
    if (output === 'image') return { file: shown.blob, cancelled: false };
    const passage = target === null ? null : { ...target, ...(await clip.settled()) };
    const cacheKey = `${shown.key}|${output}|${plan === null ? '' : speed}|${passage === null ? '' : `${passage.window.start}+${passage.window.duration}`}`;
    const cached = motionCache.get(cacheKey);
    if (cached !== undefined) return { file: cached, cancelled: false };
    const scrolling = output === 'video' ? plan : null;
    const behind = output === 'video' && backdropVideo ? chosen.backdrop : null;
    const seconds = Math.max(passage?.window.duration ?? 0, scrolling?.duration ?? 0);
    const durationMs = seconds > 0 ? seconds * 1000 : (behind?.durationMs ?? UNKNOWN_CLIP_SECONDS * 1000);
    const controller = new AbortController();
    recording.current = controller;
    setMotionBusy({ output, percent: 0 });
    announce(translateExportCard(language, output === 'gif' ? 'export.card.motion.gif' : 'export.card.motion.video'));
    const file = await recordMotion({
      input: job.input,
      sources: job.sources,
      output,
      clip: passage,
      plan: scrolling,
      backdropVideoUrl: behind?.url ?? null,
      durationMs,
      onProgress: (progress) => {
        const percent = Math.round(progress * 100);
        setMotionBusy((before) => (before === null || before.percent === percent ? before : { output, percent }));
      },
      signal: controller.signal,
    }).catch(() => null);
    recording.current = null;
    setMotionBusy(null);
    if (controller.signal.aborted) return { file: null, cancelled: true };
    if (file !== null) motionCache.set(cacheKey, file);
    return { file, cancelled: false };
  };

  const send = async (intent: MessageCardIntent) => {
    if (painted === null || sending !== null) return;
    setSending(intent);
    clip.stop();
    const { file, cancelled } = await fileFor(painted);
    if (file === null) {
      setSending(null);
      if (cancelled) return;
      announce(translateExportCard(language, 'export.announce.motionUnavailable'));
      return;
    }
    const outcome = await deliver(file, messageCardFileName(new Date(), extensionOfType(file.type)), intent).catch((): MessageCardDelivery => 'unavailable');
    setSending(null);
    announce(translateExportCard(language, (output === 'image' ? DELIVERY_ANNOUNCE : MOTION_ANNOUNCE)[outcome]));
    if (outcome !== 'gallery' && outcome !== 'shared') return;
    recordTemplateUse(storage, format.template);
    onClose();
  };

  /* Prête et son lien lu, la carte part DANS le geste : sur iOS, le partage exige son activation.
     Sinon le geste est retenu, et la carte part d'elle-même dès qu'elle est prête. */
  const [linkOverdue, setLinkOverdue] = useState(false);
  const pending = wanted !== null && (!wanted.quick || quick) ? wanted : null;
  const sendable = ready && !failed && (linkPreview.settled || linkOverdue);
  const ask = (intent: MessageCardIntent) => {
    if (sending !== null || failed) return;
    if (sendable) void send(intent);
    else setWanted({ intent, quick: false });
  };
  const waitsForLink = pending !== null && !linkPreview.settled;
  useEffect(() => {
    if (!waitsForLink) return undefined;
    const timer = setTimeout(() => setLinkOverdue(true), LINK_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [waitsForLink]);
  /* « Imager rapide » ne part jamais avec un média manquant : l'atelier le dit, et attend « Réessayer » ou un geste. */
  const due = pending !== null && sendable && (!pending.quick || media.failed.length === 0);
  useEffect(() => {
    if (!due || pending === null) return;
    setWanted(null);
    void send(pending.intent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due]);
  useEffect(() => {
    if (failed) setWanted(null);
  }, [failed]);

  /* Les vignettes : un cache par feuille, rendu à la fermeture. Leur clé est celle de la carte qu'elles peignent. */
  const [cache] = useState(() => createThumbnailCache({ createObjectURL, revokeObjectURL }));
  useEffect(() => () => cache.dispose(), [cache]);
  const latest = useRef({ jobOf, format, framings: settledFramings, thumbnail });
  latest.current = { jobOf, format, framings: settledFramings, thumbnail };
  const paintThumb = (shown: MessageCardFormat): Promise<Blob | null> => {
    const wantedJob = latest.current.jobOf(shown, latest.current.framings);
    return latest.current.thumbnail(wantedJob.input, THUMB_WIDTH, wantedJob.sources);
  };
  const thumbContext = jobOf({ ...format, template: INITIAL_MESSAGE_CARD_FORMAT.template }, settledFramings).key;
  const thumbs = useMemo<ThumbSource>(
    () => ({ cache, keyOf: (id) => `${id}|${thumbContext}`, render: (id) => paintThumb({ ...latest.current.format, template: id }) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cache, thumbContext],
  );
  /* Les maquettes (#18673) : chacune peinte sur ce contenu ; leur clé suit ce qu'elles laissent à l'utilisateur. */
  const neutralModel = modelById(DEFAULT_MODEL_ID);
  const modelContext = jobOf(neutralModel === null ? format : applyModel(neutralModel, format), settledFramings).key;
  const modelThumbs = useMemo(() => {
    const byModel = new Map(
      BUILT_IN_MODELS.map((model): [string, ThumbSource] => [model.id, { cache, keyOf: () => `model:${model.id}|${modelContext}`, render: () => paintThumb(applyModel(model, latest.current.format)) }]),
    );
    return (model: CardModel): ThumbSource => byModel.get(model.id) ?? thumbs;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cache, modelContext, thumbs]);

  /* Un template hors des liaisons de la maquette l'en fait sortir : la carte n'est plus « Bulles » avec un filet. */
  const pick = (template: MessageCardTemplateId) =>
    setFormat((current) => {
      const model = modelById(current.model);
      const inModel = model !== null && offeredLinks(model).includes(templateOf(template).link);
      return { ...current, template, model: inModel ? current.model : null };
    });
  const current = templateOf(format.template);
  const pickPart = (part: { readonly palette?: CardPaletteId; readonly typeface?: CardTypefaceId; readonly link?: CardLinkId }) =>
    pick(templateIdOf({ palette: part.palette ?? current.paletteId, typeface: part.typeface ?? current.typefaceId, link: part.link ?? current.link }));
  const shuffle = () => {
    const drawn = templateOf(randomTemplateId(random));
    pick(templateIdOf({ palette: drawn.paletteId, typeface: drawn.typefaceId, link: modelById(format.model)?.link ?? drawn.link }));
  };
  const toggle = (option: MessageCardToggle) => setFormat((before) => ({ ...before, [option]: !before[option] }));
  const useAsDefault = () => {
    writeDefaultMessageCardFormat(storage, format);
    setSavedDefault(format);
    announce(translateExportCard(language, 'export.announce.defaultSaved'));
  };

  /* LE CADRAGE. L'aperçu peint dit où est chaque visuel ; un visuel que la carte ne cadre pas (un sticker) n'y répond pas. */
  const framable = useMemo<readonly FramedVisual[]>(
    () =>
      (painted?.visuals ?? []).flatMap((visual) => {
        const id = painted?.slots[visual.index];
        return id === undefined || !card.framable.includes(id) ? [] : [{ id, box: visual.box, pixels: visual.pixels }];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [painted, card.framable.join()],
  );
  const selected = framedId !== null && card.framable.includes(framedId) ? framedId : (card.framable[0] ?? '');
  const selectedVisual = framable.find((visual) => visual.id === selected) ?? null;
  const framingOf = (id: string): CardFraming => choices.framings[id] ?? CENTERED_FRAMING;
  const frame = (id: string, framing: CardFraming) => setChoices((before) => ({ ...before, framings: { ...before.framings, [id]: framing } }));
  const settle = (id: string, move: { readonly framing: CardFraming; readonly hitEdge: boolean }) => {
    if (move.hitEdge) impact('light');
    frame(id, move.framing);
  };
  const openFraming = (id: string) => {
    setTouched(true);
    setFocus(null);
    setFramedId(id);
    openFacet('framing');
  };
  const stage = useRef<HTMLDivElement>(null);
  useFramingGestures(stage, {
    card: painted,
    visuals: framable,
    framingOf,
    onTouch: (id) => {
      if (id !== null) setFramedId(id);
    },
    onTake: openFraming,
    onFrame: frame,
    onEdge: () => impact('light'),
  });
  const desk: FramingDesk = {
    targets: card.framable,
    selected,
    framing: framingOf(selected),
    stuck: selectedVisual === null ? [] : stuckWays(framingOf(selected), selectedVisual),
    onSelect: setFramedId,
    onZoom: (zoom) => {
      if (selectedVisual === null) return;
      const from = framingOf(selected);
      frame(selected, zoomedFraming(from, { factor: zoom / from.zoom }, selectedVisual.pixels, selectedVisual.box).framing);
    },
    onNudge: (way) => {
      if (selectedVisual !== null) settle(selected, nudgedFraming(framingOf(selected), way, selectedVisual));
    },
    onRecenter: () => frame(selected, CENTERED_FRAMING),
  };
  const onStageKey = (event: KeyboardEvent<HTMLElement>) => {
    if (facet !== 'framing' || selectedVisual === null || event.metaKey || event.ctrlKey || event.altKey) return;
    const move = framingOfKey(event.key, framingOf(selected), selectedVisual);
    if (move === null) return;
    event.preventDefault();
    settle(selected, move);
  };

  const touchPart = (part: CardPart) => {
    setTouched(true);
    const next = facetOfTouch(touchOfPart(part), facts);
    setFocus(part);
    const behind = part === 'background' ? backgroundVisualOf(card, format) : null;
    if (next === 'framing' && behind !== null) setFramedId(behind);
    openFacet(next);
  };

  const gallery = useLayerPresence(galleryOpen ? true : null);
  const note = useFadingNote(
    motionBusy !== null ? (
      <MotionNote language={language} busy={motionBusy} onCancel={() => recording.current?.abort()} />
    ) : painted === null || (touched && !preparing) ? null : (
      <PreviewPill inert probe={{ 'data-export-hint': '' }}>{translateExportCard(language, media.loading || preparing ? 'export.card.media.loading' : 'export.card.hint')}</PreviewPill>
    ),
  );

  return (
    <Sheet
      title={translateExportCard(language, 'export.card.title')}
      presentation="fullscreen"
      bodyAs="div"
      onClose={onClose}
      accessory={
        <MeeshyGlassScope tone="theme" nested={false}>
          <div className="flex shrink-0 items-center gap-1">
            <MeeshyGlassButton label={translateExportCard(language, 'export.card.random')} glyph={<GlyphSvg glyph={EXPORT_CARD_GLYPHS.shuffle} size={20} />} onPress={shuffle} tone="theme" data={{ 'data-export-random': '' }} />
            <ImagerMenu language={language} isDefault={sameMessageCardFormat(format, savedDefault)} onGallery={() => setGalleryOpen(true)} onDefault={useAsDefault} />
          </div>
        </MeeshyGlassScope>
      }
    >
      <MeeshyGlassScope tone="theme" nested={false}>
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" aria-busy={!ready && !failed}>
          <div className="relative min-h-0 flex-1">
            <ImagerPreview
              language={language}
              painted={painted}
              failed={failed}
              ready={ready}
              template={format.template}
              stage={stage}
              live={live}
              liveShown={liveShown || clip.desk.playing}
              focus={focus}
              framed={facet === 'framing' ? (selectedVisual?.box ?? null) : null}
              onPart={touchPart}
              onKeyDown={onStageKey}
              note={note}
            />
          </div>

          {media.loading ? null : <MediaFailure language={language} count={media.failed.length} onRetry={media.retry} />}
          {ready && painted.truncated ? (
            <p className="relative px-6 pb-1 text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translateExportCard(language, 'export.card.truncated')}
            </p>
          ) : null}

          <div className="relative shrink-0">
            <ImagerTray language={language} offers={offers} section={section} facet={facet} onSection={openSection} onFacet={(next) => { setFocus(null); openFacet(next); }}>
              <ImagerOptions
                  language={language}
                  facet={facet}
                  format={format}
                  card={card}
                  hidden={choices.hidden}
                  title={title}
                  hasMediaAuthors={shownMedia.some((item) => item.card.kind !== 'audio' && item.author != null)}
                  connectors={linksOf(format.model)}
                  modelThumbs={modelThumbs}
                  sourceOf={sourceOf}
                  languages={exportLanguages.codes}
                  exportLanguage={exportLanguage}
                  compose={content}
                  backdrop={chosen}
                  framing={desk}
                  clip={{ desk: clip.desk, peaks: target?.item.card.kind === 'audio' ? target.item.card.peaks : [] }}
                  speed={speed}
                  durationS={plan?.duration ?? null}
                  onModel={(model) => setFormat((before) => applyModel(model, before))}
                  onCombinations={() => setGalleryOpen(true)}
                  onTemplate={pickPart}
                  onChoice={(choice) => setFormat((before) => ({ ...before, ...choice }))}
                  onToggle={toggle}
                  onElement={(part) => setChoices((before) => ({ ...before, hidden: togglePart(card.present, before.hidden, part) }))}
                  onVisual={(id) => setChoices((before) => ({ ...before, pick: pickVisual(card.visuals.map((visual) => visual.id), before.pick, { id, exclusive: card.exclusive }) }))}
                  onFrame={openFraming}
                  onLanguage={setExportLanguage}
                  onSpeed={setSpeed}
                />
            </ImagerTray>
            <SendBar
              language={language}
              outputs={outputs}
              output={output}
              busy={sending ?? pending?.intent ?? null}
              disabled={failed}
              onOutput={chooseOutput}
              onSend={ask}
            />
          </div>

          {gallery.value === null ? null : (
            <ExportGallery
              leaving={gallery.leaving}
              language={language}
              usage={usage}
              selected={format.template}
              thumbs={thumbs}
              onPick={(id) => {
                pick(id);
                setGalleryOpen(false);
              }}
              onClose={() => setGalleryOpen(false)}
            />
          )}
        </div>
      </MeeshyGlassScope>
    </Sheet>
  );
}

/** Le mot posé sur l'aperçu paraît et s'efface en fondu (#18324) ; sa couche ne prend aucun toucher, seule une pastille à geste le fait. */
function useFadingNote(note: ReactNode): ReactNode {
  const held = useLayerPresence(note);
  return held.value === null ? null : (
    <div {...layerMotion(held.leaving, INFORM_FADE)} className="pointer-events-none absolute inset-0">
      {held.value}
    </div>
  );
}

/** La pastille au bas de l'aperçu : un mot qui n'intercepte rien, ou un état et son geste. */
function PreviewPill({ probe, inert, children }: { readonly probe: Readonly<Record<`data-${string}`, string>>; readonly inert: boolean; readonly children: ReactNode }) {
  return (
    <div {...(inert ? { role: 'status' } : {})} {...probe} className={`glass absolute bottom-1 left-1/2 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full text-caption ${inert ? 'px-3 py-1' : 'pointer-events-auto pl-4'}`} style={{ color: 'var(--color-ios-ink)' }}>
      {children}
    </div>
  );
}

/** L'export animé en cours : où il en est, et de quoi l'arrêter. */
function MotionNote({ language, busy, onCancel }: { readonly language: InterfaceLanguage; readonly busy: { readonly output: Exclude<CardOutput, 'image'>; readonly percent: number }; readonly onCancel: () => void }) {
  const label = translateExportCard(language, busy.output === 'gif' ? 'export.card.motion.gif' : 'export.card.motion.video');
  return (
    <PreviewPill inert={false} probe={{ 'data-export-motion': busy.output }}>
      <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={busy.percent} className="tabular-nums" data-export-motion-progress="">
        {label} {new Intl.NumberFormat(language, { style: 'percent' }).format(busy.percent / 100)}
      </span>
      <button type="button" data-export-motion-cancel="" onClick={onCancel} className="min-h-11 rounded-full px-4 font-semibold transition-transform active:scale-95 motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2">
        {translateExportCard(language, 'export.card.motion.cancel')}
      </button>
    </PreviewPill>
  );
}
