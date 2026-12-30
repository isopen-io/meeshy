import { Suspense, lazy, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { maskedAttachment as servedMasked } from '@meeshy/shared/utils/attachment-protection';
import { isContactCardAttachment } from '@meeshy/shared/utils/vcard';


import type { Attachment, Message } from '@/lib/api/types';
import { attachmentSrc } from '@/lib/api/media-url';
import { resolveAudioTrack } from '@/lib/api/prism';
import { reportAttachmentStatus } from '@/lib/api/attachments';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import { localAwarePreload } from '@/lib/media/local-media';
import { useLoudnessLevel } from '@/lib/media/loudness-level';
import { spectrumRestLevel } from '@/lib/talkie/talkie-spectrum';
import { useSpectrumReading } from '@/lib/talkie/use-spectrum-reading';
import { RecentMediaScopeContext, messagesRecentMediaScope, useRememberSeenAttachment } from '@/lib/media/recent-media-scope';
import { coqueCourante } from '@/lib/native-shell';
import { attachmentOpenReport } from '@/lib/view/attachment-open-report';
import { fileBadgeOf } from '@/lib/view/file-badge';
import '@/styles/conversation-look.css';
import { electAudio, type MediaCarrier } from '@/lib/view/media';
import { partitionAttachments, type MediaGridFrame } from '@/lib/view/media-grid-layout';
import { waveformOf } from '@/lib/view/message';
import { useMediaPlayback } from '@/lib/view/use-media-playback';
import { handOffVideoPosition } from '@/lib/view/video-handoff';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { useCarriedPlayback } from '@/lib/view/audio-carry';
import { useAudioFullscreenRequest } from '@/lib/view/audio-fullscreen-request';
import { keyboardSeekTargetIn, seekFractionIn } from '@/lib/view/seek-track';
import { AUDIO_TRACK_MIN_WIDTH, audioPresentationOf, formatAudioTime } from '@/lib/view/audio-kind-presentation';
import { karaokeSegments } from '@/lib/view/transcript-karaoke';
import { ThreadMediaContext } from '@/lib/view/thread-media-context';
import { useKaraokeIndex } from '@/lib/view/use-karaoke';
import { transcriptionOffered } from '@/lib/view/audio-on-demand';
import { threadRowKeyOf } from '@/lib/view/use-arrival-motion';
import { useAudioOnDemand } from '@/lib/view/use-audio-on-demand';
import { useVoiceNowPlaying } from '@/lib/view/use-voice-now-playing';
import { useVoiceVersions } from '@/lib/view/use-voice-versions';
import { translate } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog, translateMessagePieces } from '@/lib/i18n-message-pieces-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { fileWeightLabel } from '@/lib/view/file-weight';
import { startsAlone } from '@/lib/view/voice-starts-alone';

import { MaskedAttachment } from './masked-attachment';
import { MediaGrid } from './media-grid';
import { AttachmentReactionBadge } from './attachment-reaction-badge';
import { AudioSpeedSlot, audioSpeedShown } from './audio-speed-slot';
import { AudioRemainingCounter, MeeshyAudioCapsule } from './kit/meeshy-audio-capsule';
import { AudioWaveCounter, MeeshyAudioPlayRing, fullscreenDoor, meeshyAudioPlayRingPhaseOf } from './kit/meeshy-audio-play-ring';
import { MeeshyTalkieSpectrum } from './kit/meeshy-talkie-spectrum';
import { VoiceFileName, VoiceKindHeading, VoiceTranscribeZone, VoiceOriginLine } from './voice-bubble-parts';
import { VoiceConsentNotice } from './voice-consent-notice';
import { VoiceTranscript } from './voice-transcript';
import { VeilRevealContext, revealedAttachment, useAttachmentMasked } from './view-once-opened';
import { PieceTransfer } from './transfer-badge';

/**
 * LES WIDGETS DE MÉDIA DU FIL (#5805, redécoupé #6221 « la grille de
 * médias ») — SITE UNIQUE, partagé par `bubble.tsx` et `focal-row.tsx`
 * (rangée plate). `Attachments` est désormais le PARTITIONNEUR
 * (`partitionAttachments`, miroir `BubbleContentBuilder.swift:221-247`) :
 * `visual` (image | vidéo) monte `MediaGrid` (grille 2/3/4+, `media-
 * grid.tsx` — ce fichier n'en connaît plus le détail), `audio` monte
 * `VoiceAttachment` (ci-dessous, INCHANGÉ), `nonMedia` un fichier/lieu.
 *
 * `ImageTile`/`VideoFallback`/`MaskedAttachment` ont DÉMÉNAGÉ vers
 * `media-grid.tsx` / `video-tile.tsx` / `masked-attachment.tsx` — ce fichier
 * ne les redéfinit plus, il les ORCHESTRE.
 *
 * La visionneuse plein écran (`media-viewer.tsx`) est un CHUNK À LA
 * DEMANDE : `lazy(() => import('./media-viewer'))`, monté SEULEMENT quand
 * `openIndex !== null` — jamais un `import` statique depuis ce fichier, qui
 * vit dans le socle du fil (`thread-*.js`, gardé par `measure-weight.mjs`).
 *
 * UNE IMAGE et UN VOCAL, dans la langue du LECTEUR : l'`alt`/la transcription
 * descend le Prisme (`servedTranscript`, `api/prism.ts`) et la PISTE audio
 * élue suit la langue du TEXTE déjà servi — jamais une seconde descente
 * (CLAUDE.md § Prisme, cycle 128 ; `resolveAudioTrack`). Un seul média joue à
 * la fois (`useMediaPlayback` → `mediaCoordinator`, partagé vocal/vidéo).
 *
 * HORS TRANCHE (issues compagnons, § 1.5/§3 de la spécification #6221) : la
 * pellicule conversation-entière et ses trois actions (réagir/répondre/
 * composer), le karaoké segment par segment et la vitesse, le carrousel
 * multi-pistes, l'anneau de téléchargement.
 */
const MediaViewer = lazy(() => import('./media-viewer'));
/** DEPUIS LE FIL (#6303) : la visionneuse conversation-entière, chunk à la demande (D-54 amendé). */
const ThreadMediaViewer = lazy(() => import('./thread-media-viewer'));

/** La carte de visite (#8101) — son lecteur vCard et sa fiche en chunk à la demande. */
const ContactCard = lazy(() => import('./contact-card'));

const VOICE_PLAY_DATA = { 'data-voice-play': '' } as const;
const VOICE_EXPAND_DATA = { 'data-voice-expand': '' } as const;
const VOICE_TIME_DATA = { 'data-voice-time': '' } as const;

/** [0..1] → pourcentage arrondi au DIXIÈME — `MediaConsumptionProgressBar.swift:23-41`. */
const consumptionPercentOf = (fraction: number): number => Math.round(fraction * 1000) / 10;

function VoiceAttachment({
  attachment: received,
  languages,
  displayLanguage,
  fallbackLanguage,
  onExpand,
  carrier,
  message,
  trackOf,
  deps,
}: {
  readonly attachment: Attachment;
  readonly deps?: ConversationsDeps | undefined;
  /** Rang du vocal quand le message en porte plusieurs — annoncé « Vocal 2 sur 3 ». */
  readonly trackOf?: { readonly index: number; readonly total: number } | undefined;
  /** L'auteur et la date du vocal — décrits à la carte de lecture de la coque (#10624). */
  readonly carrier?: MediaCarrier | undefined;
  readonly message?: Message | undefined;
  readonly languages: readonly string[];
  readonly displayLanguage?: string;
  readonly fallbackLanguage: string;
  /** Le lecteur plein écran (#8333, miroir de la pastille de pourcentage iOS) — la lecture en cours y reprend à la même seconde. */
  readonly onExpand: () => void;
}) {
  const thread = useContext(ThreadMediaContext);
  const onDemand = useAudioOnDemand({
    attachment: received,
    fallbackLanguage,
    transcribable: transcriptionOffered({ attachment: received, message, conversationEncryptionMode: thread?.conversationEncryptionMode }),
    ...(deps !== undefined ? { deps } : {}) });
  const attachment = onDemand.served;
  const { described: transcript, track } = electAudio({
    attachment,
    readerLanguages: languages,
    displayLanguage,
    fallbackLanguage,
  });
  // `tracksTime` est OPT-IN : sans lui `position`/`duration` restent à 0 et une
  // tuile du fil ne paie rien. Le vocal en a besoin — le karaoké et le parcours
  // au doigt lisent tous deux la position.
  //
  // `report` (#7225, W6) : REPRISE au montage depuis la consommation SERVIE
  // (`currentUserConsumption`), et RAPPORT au serveur à la pause, au saut, à
  // la fin et au démontage — le hook porte la reprise, le throttle 5 s et le
  // tracker de segments, ce widget ne fait que lui donner ce qu'il connaît.
  const consumption = attachment.currentUserConsumption;
  const own = useMediaPlayback({
      attachmentId: attachment.id,
      tracksTime: true,
      report: {
        kind: 'listened',
        // LA PISTE ÉLUE EST CE QUI A ÉTÉ ÉCOUTÉ (revue #7225) — une piste
        // traduite est une écoute d'une AUTRE version du contenu, et le
        // serveur la stocke comme telle. Sans ce champ, une écoute en
        // français était comptée sur l'original anglais (Prisme : « qu'est-ce
        // qui part À CÔTÉ de ce qu'on vient de résoudre ? »).
        language: track.language,
        ...(attachment.duration !== undefined ? { durationMs: attachment.duration } : {}),
        ...(consumption != null
          ? { resume: { positionMs: consumption.lastPlayPositionMs, complete: consumption.listenedComplete } }
          : {}),
      },
    });
  /* LA BULLE REPREND LA MAIN (#9279) — quand le mini-lecteur joue CE vocal, il
     en est le seul moteur : la bulle reflète sa lecture et la commande, comme
     la bulle iOS reflète `ConversationAudioCoordinator`. Jamais un second son. */
  const carried = useCarriedPlayback(attachment.id);
  /* LA CARTE DE LECTURE DE LA COQUE DIT CE VOCAL (#10624) — la coque les
     relit sur l'`<audio>` qui joue (`data-np-attachment`), ici comme dans la
     visionneuse et le mini-lecteur qui rejouent ce vocal. Coque seulement. */
  useVoiceNowPlaying(attachment.id, {
    carrier,
    conversationTitle: thread?.conversationTitle,
    conversationAvatarUrl: thread?.conversationAvatarUrl,
    message,
    attachment,
  });
  const { bind, reportedFraction } = own;
  const { status, progress, toggle, position, duration, seek, rate, setRate } = carried ?? own;
  const waiting = carried ? false : own.buffering;
  const uiLanguage = currentInterfaceLanguage();
  const heard =
    carried?.trackLanguage === undefined || carried.trackLanguage === track.language
      ? track
      : resolveAudioTrack({ servedLanguage: carried.trackLanguage, originalLanguage: attachment.transcription?.language ?? fallbackLanguage, originalUrl: attachment.fileUrl, translations: attachment.translations });

  /*
   LE KARAOKÉ SUIT LA PISTE QU'ON ENTEND (#6306, #7911).

   Les bornes viennent de la piste JOUÉE : la transcription pour l'original,
   `AttachmentTranslation.segments` pour une piste traduite, et à défaut les
   mots répartis sur la durée. `karaokeSegments` refuse tout karaoké quand le
   texte servi et la piste ne parlent pas la même langue — un karaoké faux est
   pire qu'aucun karaoké, il affirme suivre la voix.

   `AttachmentTranscription` est une UNION — audio, vidéo, document, image — et
   seules les deux premières horodatent : la loi interroge la forme, elle
   n'élargit pas le type de la charge.

   La durée vient de l'élément dès qu'il la connaît (la piste traduite n'a pas
   la durée de l'original), sinon de celle que la piste déclare.
  */
  const declaredMs = track.durationMs ?? (track.translated ? undefined : attachment.duration) ?? 0;
  const durationMs = duration > 0 ? duration * 1000 : declaredMs;
  const segments = useMemo(
    () =>
      karaokeSegments({
        transcription: attachment.transcription,
        translations: attachment.translations,
        servedText: transcript.text,
        servedLanguage: transcript.language,
        trackLanguage: track.language,
        durationMs,
      }),
    [attachment.transcription, attachment.translations, transcript.text, transcript.language, track.language, durationMs],
  );
  // L'élément en ÉTAT, pas en ref : le hook du karaoké doit se réabonner quand
  // `key={track.url}` remonte un `<audio>` neuf.
  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
  const bindAudio = useCallback(
    (element: HTMLAudioElement | null) => {
      bind(element);
      setAudioElement(element);
    },
    [bind],
  );
  const trackSrc = track.url === '' ? '' : attachmentSrc(track.url);
  const presentation = audioPresentationOf(attachment);
  useRememberSeenAttachment({ element: audioElement, attachmentId: attachment.id, src: trackSrc, active: true });
  /* #12285 — le vocal se lit au niveau perçu de la cible (−16 LUFS), l'original seulement. */
  const loudness = useLoudnessLevel({ element: audioElement, lufs: attachment.loudnessLufs, playsOriginal: !track.translated, src: trackSrc, wantsAnalyser: presentation.track === 'spectrum' });
  const playingElement = carried?.element ?? audioElement;
  const activeSegment = useKaraokeIndex(playingElement, segments, status === 'playing');

  const waves = useMemo(() => waveformOf(attachment), [attachment]);
  const spectrum = useSpectrumReading({ element: playingElement, samples: waves, active: presentation.track === 'spectrum' });
  const playToggle = (): void => {
    spectrum.prime();
    toggle();
  };
  // `duration` voyage en MILLISECONDES sur la charge du dépôt ; un audio pas
  // encore servi (#15111) prend celle que l'élément lit sur ses octets locaux.
  const seconds = attachment.duration !== undefined ? Math.round(attachment.duration / 1000) : Math.round(duration);
  const total = duration > 0 ? duration : seconds;
  const servedFraction =
    consumption?.listenedComplete === true
      ? 1
      : consumption?.lastPlayPositionMs != null && attachment.duration
        ? consumption.lastPlayPositionMs / attachment.duration
        : 0;
  // LA BARRE AU REPOS REFLÈTE CE QUI EST RAPPORTÉ (#7225) — `reportedFraction`
  // grandit dès qu'un rapport PART (optimistic update, CLAUDE.md § Instant
  // App), SANS attendre qu'un nouvel `attachment` revienne du serveur. `Math.max`
  // avec la valeur SERVIE : jamais de recul, l'une ou l'autre source peut être
  // la plus fraîche selon qui a parlé en dernier.
  const restingFraction = Math.max(servedFraction, reportedFraction);
  // La teinte de l'onde AU REPOS suit la fraction SERVIE ; EN LECTURE, la
  // progression VIVANTE prend le relais — jamais l'inverse (miroir
  // `MediaConsumptionStore`, `:1445-1451`).
  const tintFraction = Math.max(progress, restingFraction, total > 0 ? position / total : 0);
  const consumptionPercent = consumptionPercentOf(restingFraction);

  const isPlaying = status === 'playing';
  const isError = status === 'error';
  const expand = (): void => {
    if (playingElement !== null && (status === 'playing' || status === 'paused') && playingElement.currentTime > 0) {
      handOffVideoPosition({ attachmentId: attachment.id, positionMs: Math.round(playingElement.currentTime * 1000) });
    }
    if (isPlaying) toggle();
    onExpand();
  };
  useAudioFullscreenRequest(attachment.id, expand);
  /* UNE SEULE PORTE (#25404) : au repos, un fichier son s'ouvre par son titre ; dès qu'il avance, par son pourcentage. Un vocal n'a pas de titre. */
  const titleCanOpen = presentation.heading === 'file';
  const door = fullscreenDoor({ titleCanOpen, percentIsWritten: !titleCanOpen || isPlaying || progress > 0, hasFullscreen: true, inFullscreen: false });
  /**
   * LA LANGUE SERVIE EST TOUJOURS ANNONCÉE (revue-correction #7017).
   *
   * Cette ligne lisait `transcript.language !== READER_LOCALE ? … : undefined`,
   * c'est-à-dire « pas d'attribut redondant sur du contenu déjà en langue de
   * page ». La prémisse était fausse : `READER_LOCALE` n'est PAS la langue du
   * document. `<html lang>` est posé par le script d'amorçage de la langue
   * d'INTERFACE depuis `navigator.languages`
   * (`inline-interface-language-bootstrap.js`, #6206) ; `READER_LOCALE` est le
   * rang 1 du Prisme de CONTENU, et vaut toujours `'fr'` (`lib/reader.ts`).
   * L'attribut disparaissait donc exactement dans le cas où il est
   * indispensable — du français dans un document anglais, le cas NOMINAL d'un
   * francophone sur un appareil anglais : le texte héritait de `lang="en"` et
   * un lecteur d'écran le prononçait avec une voix anglaise.
   *
   * Aucune comparaison ne peut remplacer celle-là sans mentir : le seul terme
   * juste serait la langue EFFECTIVE de l'hôte, que ce composant ne connaît
   * pas et n'a pas à connaître (elle dépend de l'arbre, pas de la pièce).
   * On annonce donc, à tous les rangs — un `lang` redondant est valide et
   * inoffensif, un `lang` manquant ou vide ne l'est pas.
   */
  const lang = transcript.language !== '' ? transcript.language : undefined;
  const transcriptShown = transcript.text !== '' && transcript.text !== attachment.originalName;
  const versions = useVoiceVersions({ attachment, fallbackLanguage, message, carried });

  return (
    /* LE VOCAL EN CARTE TEINTÉE PAR L'ACCENT (#10004, `styles/conversation-look.css`). */
    <div
      className="voice-card flex flex-col gap-1"
      data-voice-card
      data-attachment={attachment.id}
      {...(trackOf !== undefined
        ? {
            role: 'group',
            'aria-label': translate(uiLanguage, 'media.audio.track_of', { index: String(trackOf.index), total: String(trackOf.total) }),
          }
        : {})}
    >
      {/* L'ÉLÉMENT N'EST JAMAIS AFFICHÉ (pas de `controls`) : le chrome est le
          bouton + l'onde ci-dessous, exactement comme iOS.

          `src` OMIS (jamais `src=""`) quand la piste élue n'a pas de fichier
          (fixture legacy « vocal décoratif », `fileUrl: ''` — `m5`,
          `fixtures.ts`) : un `<audio src="">` PRÉSENT déclenche seul, sans
          aucun clic, la chaîne native `play → error → pause` (mesuré) — le
          navigateur résout la chaîne vide contre le DOCUMENT courant et
          échoue à la décoder comme de l'audio. Régression trouvée par
          `check-thread-states.mjs` (§ offline/retry, `/c/c-deploiement`) :
          le premier « Réessayer » de la page devenait celui, INERTE, de ce
          widget en faux état d'erreur — devant le VRAI bouton de reprise
          d'envoi, plus bas dans le fil. */}
      {/* `key={track.url}` (revue #5805) — CHANGER DE LANGUE CHANGE DE
          FICHIER, et un `<audio>` dont le `src` change en cours de lecture
          est arrêté par le navigateur SANS émettre `pause` : l'état du hook
          restait `playing`, le bouton disait « Mettre en pause » sur un
          silence, et `toggle()` ne pouvait plus rien (il appelait `pause()`
          sur un élément déjà en pause, qui n'émet alors aucun événement).
          Une `key` REMONTE l'élément : `bind(null)` relâche le coordinateur,
          coupe le son et revient à `idle` — le bouton redit « Lire l'audio »
          et joue la piste NEUVE. */}
      <audio
        key={`${track.url}${loudness.remountKey}`}
        ref={bindAudio}
        preload={localAwarePreload(trackSrc, 'none')}
        data-np-attachment={attachment.id}
        data-track-language={track.language}
        className="hidden"
        {...loudness.attributes}
        {...(trackSrc === '' ? {} : { src: trackSrc })}
      />
      {presentation.heading === null ? null : (
        <VoiceKindHeading heading={presentation.heading} fileName={presentation.fileName} originalName={attachment.originalName ?? ''} language={uiLanguage} {...(door === 'title' ? { onOpen: expand } : {})} />
      )}
      <div className="flex items-end gap-2.5">
        <MeeshyAudioPlayRing
          media={playingElement}
          isPlaying={isPlaying}
          progress={progress}
          restingFraction={restingFraction}
          fallbackDuration={seconds}
          phase={meeshyAudioPlayRingPhaseOf({ failed: isError, waiting, isPlaying })}
          toggleLabel={translate(uiLanguage, isError ? 'media.playback.failed' : isPlaying ? 'media.audio.pause' : 'media.audio.play')}
          progressLabel={translate(uiLanguage, 'media.audio.position')}
          expandLabel={translate(uiLanguage, 'media.viewer.open_fullscreen')}
          onToggle={playToggle}
          {...(door === 'percent' ? { onExpand: expand } : {})}
          toggleData={VOICE_PLAY_DATA}
          percentData={VOICE_EXPAND_DATA}
          {...(consumptionPercent >= 1 ? { data: { 'data-consumption': String(consumptionPercent) } } : {})}
        />
        {/* L'ONDE SE PARCOURT AU DOIGT (#6306) — elle était `aria-hidden` et
            inerte : on voyait la progression sans pouvoir s'y déplacer.
            `onPointerMove` déplace RÉELLEMENT l'écoute pendant le geste
            (`AVAudioPlayer.currentTime` a son équivalent gratuit ici : poser
            `currentTime` sur un `<audio>` ne coûte aucun décodage), ce que la
            directive « gestes progressifs et annulables » exige — un `onEnded`
            seul y est nommément interdit.
            `role="slider"` plutôt qu'`aria-hidden` : ce qui a un effet doit être
            atteignable au clavier et annoncé. */}
        <span
          role="slider"
          tabIndex={0}
          aria-label={translate(uiLanguage, 'media.audio.position')}
          aria-valuemin={0}
          aria-valuemax={Math.max(1, Math.round(total))}
          aria-valuenow={Math.round(position)}
          aria-valuetext={`${formatAudioTime(position)} / ${formatAudioTime(total)}`}
          className="relative flex h-11 flex-1 cursor-pointer items-center gap-px rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
          {...(presentation.track === 'waveform' ? { 'data-voice-wave': '' } : { style: { minWidth: AUDIO_TRACK_MIN_WIDTH } })}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            seek(seekFractionIn(e.currentTarget, e.clientX) * total);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            seek(seekFractionIn(e.currentTarget, e.clientX) * total);
          }}
          onKeyDown={(e) => {
            const target = keyboardSeekTargetIn(e.currentTarget, { key: e.key, position, duration: total, step: 5 });
            if (target === null) return;
            e.preventDefault();
            seek(target);
          }}
        >
          {presentation.track === 'progress' ? (
            <MeeshyAudioCapsule media={playingElement} isPlaying={isPlaying} progress={progress} restingFraction={restingFraction} fallbackDuration={seconds} height={12} />
          ) : presentation.track === 'spectrum' ? (
            <MeeshyTalkieSpectrum reading={spectrum} playing={isPlaying && !waiting} restLevel={spectrumRestLevel({ samples: waves, fraction: restingFraction })} data={{ 'data-voice-spectrum': '' }} className="min-w-0 flex-1" />
          ) : (
            waves.map((h, i) => (
              <span
                key={i}
                className="flex-1 rounded-full"
                style={{
                  height: `${Math.max(12, h * 2.2)}%`,
                  backgroundColor: 'currentColor',
                  opacity: i / waves.length < tintFraction ? 1 : 0.45,
                }}
              />
            ))
          )}
          {presentation.track === 'progress' ? null : (
            <AudioWaveCounter
              media={playingElement}
              isPlaying={isPlaying}
              restingSeconds={seconds}
              seconds={position}
              data={VOICE_TIME_DATA}
              {...(presentation.track === 'spectrum' ? { place: 'inline' as const } : {})}
            />
          )}
        </span>
        {presentation.track === 'progress' ? (
          <AudioRemainingCounter media={playingElement} isPlaying={isPlaying} restingSeconds={seconds} restingFraction={restingFraction} data={VOICE_TIME_DATA} className="flex h-11 items-center" />
        ) : null}
        <AudioSpeedSlot shown={presentation.forcesSpeed || audioSpeedShown({ isPlaying, position, rate })} height={44} rate={rate} onRate={setRate} language={uiLanguage} />
        {/* LE TRANSFERT SE LIT SUR LE LECTEUR (#25141) — envoi ou enregistrement de CETTE piste. */}
        <PieceTransfer attachmentId={attachment.id} placement="inline" />
      </div>

      {presentation.heading === null ? <VoiceFileName label={presentation.fileName} originalName={attachment.originalName ?? ''} /> : null}
      <VoiceOriginLine track={heard} author={carrier?.sender?.displayName} isPlaying={isPlaying} language={uiLanguage} />
      {/* LES RÉACTIONS DE LA PISTE (#10745) — la pastille partagée, au coin bas-gauche de la carte, comme sur une photo (`FocalAttachmentBlock.reactionsBadge`, toutes natures). */}
      <AttachmentReactionBadge attachment={attachment} />
      <VoiceTranscript
        attachmentId={attachment.id}
        rowKey={message === undefined ? undefined : threadRowKeyOf(message)}
        text={transcriptShown ? transcript.text : null}
        lang={lang}
        segments={segments}
        active={activeSegment}
        seek={seek}
        languages={versions.languages}
        heard={heard.language}
        onListen={versions.listenIn}
        language={uiLanguage}
      />

      {isError ? (
        <div data-audio-status="error" className="flex items-center">
          <button type="button" onClick={toggle} tabIndex={-1} aria-hidden="true" className="active:opacity-80 text-mini underline" style={{ minHeight: 44 }}>
            {translate(currentInterfaceLanguage(), 'media.playback.failed')}
          </button>
        </div>
      ) : null}
      {/* « TRANSCRIRE » / « RETRANSCRIRE » (#21749) — en bas à droite du lecteur, la dernière ligne de la carte. « Retranscrire »
          relance Whisper : il ne s'offre que dans le fil, jamais là où le lecteur n'est que spectateur (admin, médias). */}
      {onDemand.canTranscribe || (onDemand.canRetranscribe && transcriptShown && thread !== null) ? (
        <VoiceTranscribeZone
          language={uiLanguage}
          busy={onDemand.transcribing}
          retranscribe={!onDemand.canTranscribe}
          notice={onDemand.notice}
          onTranscribe={onDemand.transcribe}
        />
      ) : null}
    </div>
  );
}

/**
 * LA RANGÉE D'UN DOCUMENT (#7363, W6) — avant ce lot, un `<div>` STATIQUE
 * (aucun `href`, aucun `onClick`) : un document reçu n'était PAS ouvrable du
 * tout. `<a target="_blank">` : le navigateur RESTITUE le fichier (un PDF
 * s'affiche inline, le reste télécharge selon son propre `Content-
 * Disposition`) — l'équivalent web de la fiche plein écran
 * `DocumentViewerView.swift`. Le clic rapporte IMMÉDIATEMENT (`attachment
 * OpenReport`, miroir `DocumentViewerView.onAppear { reportDocumentOpened()
 * }`) — `isMine` ferme le rapport pour sa propre pièce, jamais l'ouverture
 * elle-même.
 */
/**
 * LA COQUE N'A QU'UNE FENÊTRE (#8402) — `target="_blank"` y est ignoré, et
 * `Bridge.launchIntent` laisse passer `blob:` sans le confier au système : la
 * WebView naviguerait SUR le fichier en cours d'envoi, à la place de l'app.
 * La rangée redevient un lien dès que l'envoi rend l'URL de la passerelle.
 */
const inShell = (): boolean => {
  const platform = coqueCourante()?.getPlatform?.();
  return platform !== undefined && platform !== 'web';
};

function FileAttachmentRow({
  attachment,
  isMine,
  deps,
}: {
  readonly attachment: Attachment;
  readonly isMine: boolean;
  readonly deps?: ConversationsDeps;
}) {
  const lang = currentInterfaceLanguage();
  const name = attachment.originalName;
  const opensInPlace = inShell() && attachment.fileUrl.startsWith('blob:');
  const badge = fileBadgeOf({ originalName: name, mimeType: attachment.mimeType });
  const { text: announced, announce } = useLiveAnnouncer();

  return (
    <>
      <a
        {...(opensInPlace ? {} : { href: attachmentSrc(attachment.fileUrl), target: '_blank', rel: 'noopener noreferrer' })}
        aria-label={translate(lang, 'message-detail.attachment.open', { name })}
        data-attachment-file={attachment.id}
        /* LE FICHIER EN CARTE, SON FORMAT EN BADGE (#10004) — « TXT » pour le
           texte que World Wide accepte de ses invités (#10001). */
        className="file-card flex items-center gap-2.5"
        style={{ minHeight: 44 }}
        onClick={() => {
          if (!opensInPlace) void loadMessagePiecesCatalog(lang).then(() => announce(translateMessagePieces(lang, 'message.piece.opensTab', { name })), () => undefined);
          const report = attachmentOpenReport({ isMine });
          if (report === null) return;
          void reportAttachmentStatus({ ...(deps ?? apiDeps), attachmentId: attachment.id, report });
        }}
      >
        <span aria-hidden data-file-badge={badge} className="file-card-badge">
          {badge}
        </span>
        <span className="min-w-0 flex-1 truncate text-title font-semibold">{name}</span>
        <PieceTransfer attachmentId={attachment.id} placement="inline" />
        {attachment.fileSize > 0 ? <span className="text-time opacity-70">{fileWeightLabel(attachment.fileSize, currentInterfaceLanguage())}</span> : null}
      </a>
      {/* LE CHANGEMENT D'ONGLET SE DIT (#7483) : la région existe avant la phrase, sans quoi elle ne s'annonce pas. */}
      <span role="status" aria-live="polite" className="sr-only" data-attachment-open-announce="">
        {announced}
      </span>
    </>
  );
}

export function Attachments({
  attachments,
  languages,
  displayLanguage,
  fallbackLanguage,
  carrier,
  mediaFrame,
  isMine = false,
  deps,
  message,
}: {
  readonly attachments: readonly Attachment[];
  /** Le prisme du lecteur — descendu pour l'`alt`/la transcription ET la piste audio. */
  readonly languages: readonly string[];
  /** Traduire (#5814) — une langue IMPOSÉE au rang 0, la MÊME insertion que le texte du message. */
  readonly displayLanguage?: string;
  /** La langue de la pièce QUAND elle n'a pas de transcription — `message.originalLanguage`. */
  readonly fallbackLanguage: string;
  /** Remis à la visionneuse plein écran (auteur, date, légende servie) — absent ⇒ aucun bloc auteur (loi 4). */
  readonly carrier?: MediaCarrier;
  /** La forme de la grille, DÉCLARÉE par l'hôte (revue #6169) : `box` en bulle, `tiles` en rangée plate. Obligatoire — un défaut muet ferait porter à l'une des peaux la forme de l'autre. */
  readonly mediaFrame: MediaGridFrame;
  /** CE MESSAGE EST-IL LE MIEN ? (#7363, W6) — gouverne le rapport d'OUVERTURE
   * (image/document) : un expéditeur qui rouvre son propre envoi ne
   * s'auto-déclare pas destinataire (`attachmentOpenReport`). Défaut `false`
   * — comportement historique inchangé pour les appelants qui ne connaissent
   * pas encore la propriété (miroir `DocumentViewerView.isMe`, même défaut). */
  readonly isMine?: boolean;
  /** INJECTABLE pour les témoins — `apiDeps` (singleton réel) par défaut. */
  readonly deps?: ConversationsDeps;
  /**
   * LE MESSAGE QUI PORTE CES PIÈCES (#6303) — posé par les rangées du fil.
   * Avec le `ThreadMediaContext` du fil, une tuile touchée ouvre la
   * visionneuse de TOUTE la conversation et ses actions ; sans lui (écran des
   * médias, flux), la pellicule reste celle du message.
   */
  readonly message?: Message;
}) {
  const { visual, audio, nonMedia } = partitionAttachments(attachments);
  const thread = useContext(ThreadMediaContext);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [openAudioIndex, setOpenAudioIndex] = useState<number | null>(null);
  const maskedAttachment = useAttachmentMasked();
  /* LA VISIONNEUSE MONTRE EN CLAIR CE QUE LA RANGÉE MONTRE EN CLAIR — la pièce
     qu'on vient de toucher (#8008) et celles qu'une révélation a levées
     (#8389, le flou révélé sur place). Les autres pièces masquées gardent leur
     substitut dans la visionneuse (`ViewerMaskedPage`), faute d'avoir été
     touchées ; la visionneuse juge sur la pièce SERVIE. */
  const liftedIds = new Set(visual.filter((attachment) => servedMasked(attachment) && !maskedAttachment(attachment)).map((a) => a.id));
  const viewerItems =
    openIndex === null
      ? visual
      : visual.map((attachment, index) =>
          servedMasked(attachment) && (index === openIndex || liftedIds.has(attachment.id)) ? revealedAttachment(attachment) : attachment,
        );
  const veil = useContext(VeilRevealContext);
  const viewing = openIndex !== null || openAudioIndex !== null;
  /* CE QUI SE RELIT HORS LIGNE (#12052) : seul le fil connaît le message ET
     le régime de sa conversation ; ailleurs, la portée héritée (fail-closed). */
  const outerRecent = useContext(RecentMediaScopeContext);
  const recentScope = useMemo(
    () =>
      message === undefined || thread === null
        ? outerRecent
        : messagesRecentMediaScope({
            outer: outerRecent,
            entries: attachments.map((attachment) => ({ message, attachment })),
            conversationEncrypted: thread.conversationEncryptionMode != null,
            now: Date.now(),
          }),
    [outerRecent, message, thread, attachments],
  );
  useEffect(() => {
    if (veil === null || !viewing) return;
    veil.onViewer(true);
    return () => veil.onViewer(false);
  }, [veil, viewing]);

  return (
    <RecentMediaScopeContext.Provider value={recentScope}>
      {visual.length > 0 ? (
        <MediaGrid
          items={visual}
          frame={mediaFrame}
          languages={languages}
          fallbackLanguage={fallbackLanguage}
          onOpen={setOpenIndex}
          isMine={isMine}
          {...(displayLanguage !== undefined ? { displayLanguage } : {})}
        />
      ) : null}

      {audio.map((attachment, i) =>
        maskedAttachment(attachment) ? (
          <MaskedAttachment key={`audio-${i}`} attachment={attachment} />
        ) : (
          <VoiceAttachment
            key={`audio-${i}`}
            attachment={attachment}
            languages={languages}
            fallbackLanguage={fallbackLanguage}
            onExpand={() => setOpenAudioIndex(i)}
            carrier={carrier}
            message={message}
            trackOf={audio.length > 1 ? { index: i + 1, total: audio.length } : undefined}
            deps={deps}
            {...(displayLanguage !== undefined ? { displayLanguage } : {})}
          />
        ),
      )}
      {/* LA NOTE SOUS MON VOCAL (#16419) — une par message, sous mes vocaux seulement. */}
      {isMine && audio.length > 0 ? <VoiceConsentNotice language={currentInterfaceLanguage()} {...(deps !== undefined ? { deps } : {})} /> : null}

      {nonMedia.map((attachment, i) =>
        maskedAttachment(attachment) ? (
          <MaskedAttachment key={`file-${i}`} attachment={attachment} />
        ) : isContactCardAttachment(attachment) ? (
          <Suspense
            key={`file-${i}`}
            fallback={<FileAttachmentRow attachment={attachment} isMine={isMine} {...(deps !== undefined ? { deps } : {})} />}
          >
            <ContactCard attachment={attachment} />
          </Suspense>
        ) : (
          <FileAttachmentRow key={`file-${i}`} attachment={attachment} isMine={isMine} {...(deps !== undefined ? { deps } : {})} />
        ),
      )}

      {openAudioIndex !== null && thread !== null && message !== undefined ? (
        <Suspense fallback={null}>
          <ThreadMediaViewer
            kind="audio"
            opened={message}
            openedVisual={audio}
            startIndex={openAudioIndex}
            viewerId={thread.viewerId}
            onReplyToMedia={thread.onReplyToMedia}
            onClose={() => setOpenAudioIndex(null)}
            languages={languages}
            fallbackLanguage={fallbackLanguage}
            {...(displayLanguage !== undefined ? { displayLanguage } : {})}
            {...(carrier !== undefined ? { carrier } : {})}
            {...(deps !== undefined ? { deps } : {})}
          />
        </Suspense>
      ) : openAudioIndex !== null ? (
        <Suspense fallback={null}>
          <MediaViewer
            items={audio}
            startIndex={openAudioIndex}
            {...(message !== undefined ? { startsAloneAt: (at: number) => audio[at] !== undefined && startsAlone({ message, attachment: audio[at] }) } : {})}
            onClose={() => setOpenAudioIndex(null)}
            languages={languages}
            fallbackLanguage={fallbackLanguage}
            isMine={isMine}
            {...(displayLanguage !== undefined ? { displayLanguage } : {})}
            {...(carrier !== undefined ? { carrier } : {})}
            {...(deps !== undefined ? { deps } : {})}
          />
        </Suspense>
      ) : null}

      {openIndex !== null && thread !== null && message !== undefined ? (
        <Suspense fallback={null}>
          <ThreadMediaViewer
            opened={message}
            openedVisual={visual}
            liftedIds={liftedIds}
            startIndex={openIndex}
            viewerId={thread.viewerId}
            onReplyToMedia={thread.onReplyToMedia}
            onClose={() => setOpenIndex(null)}
            languages={languages}
            fallbackLanguage={fallbackLanguage}
            {...(displayLanguage !== undefined ? { displayLanguage } : {})}
            {...(carrier !== undefined ? { carrier } : {})}
            {...(deps !== undefined ? { deps } : {})}
          />
        </Suspense>
      ) : openIndex !== null ? (
        <Suspense fallback={null}>
          <MediaViewer
            items={viewerItems}
            startIndex={openIndex}
            onClose={() => setOpenIndex(null)}
            languages={languages}
            fallbackLanguage={fallbackLanguage}
            isMine={isMine}
            {...(displayLanguage !== undefined ? { displayLanguage } : {})}
            {...(carrier !== undefined ? { carrier } : {})}
            {...(deps !== undefined ? { deps } : {})}
          />
        </Suspense>
      ) : null}
    </RecentMediaScopeContext.Provider>
  );
}
