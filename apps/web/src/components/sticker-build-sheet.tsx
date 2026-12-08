import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import type { StickerSemantics } from '@meeshy/shared/types/sticker-copy';
import type { StickerDefinition } from '@meeshy/shared/types/sticker-definition';
import { composedStickerSemantics, type StickerVideoWindow as Window } from '@meeshy/shared/utils/sticker-composition';

import { apiDeps } from '@/lib/api/deps';
import { STICKERS_QUERY_KEY, createSticker, withStickerFirst } from '@/lib/api/stickers';
import { isMessagePiecesCatalogLoaded, loadMessagePiecesCatalog, translateMessagePieces, type PlainMessagePiecesKey } from '@/lib/i18n-message-pieces-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { buildComposedSticker } from '@/lib/stickers/build-composed-sticker';
import { catalogueEntryOfTemplate, catalogueSemanticsOf, stickerCatalogue } from '@/lib/stickers/catalogue';
import { isFavorite, readFavorites, toggleFavorite, writeFavorites } from '@/lib/stickers/favorites';
import { useBuiltStickerSender, type BuiltStickerPick } from '@/lib/stickers/sticker-build-request';
import type { StickerBuildSubject } from '@/lib/stickers/sticker-build-subject';
import { initialWindow } from '@/lib/stickers/sticker-video-window-gesture';
import { captureFilmstrip } from '@/lib/stickers/video-filmstrip';

import { Sheet } from './sheet';
import { StickerVideoWindow } from './sticker-video-window';

/**
 * **« CONSTRUIRE UN STICKER »** (#22985, décision porteur du 2026-12-08) — le
 * sticker d'origine et la réponse composés sur l'appareil (loi partagée
 * #22982, GIF transparent #22983), l'aperçu animé au-dessus, la fenêtre de la
 * vidéo en dessous quand la réponse en est une (#22984). Trois gestes au plus :
 * Enregistrer (dans « Mes stickers », avec ce qu'il VEUT DIRE), Favori, Envoyer.
 * Favori et Envoyer enregistrent d'abord : on ne met en favori, et on
 * n'envoie, qu'un sticker de la bibliothèque.
 */

const REBUILD_DELAY_MS = 250;
const FILMSTRIP_FRAMES = 8;

export type StickerBuildPorts = {
  readonly build: typeof buildComposedSticker;
  readonly save: (file: File, semantics: StickerSemantics) => Promise<StickerDefinition | null>;
  readonly originSemantics: (templateId: string | undefined, language: string) => Promise<StickerSemantics | null>;
  readonly filmstrip: typeof captureFilmstrip;
};

const defaultPorts: StickerBuildPorts = {
  build: buildComposedSticker,
  save: async (file, semantics) => {
    const result = await createSticker(apiDeps, { file, origin: 'upload', semantics });
    return result.ok ? result.data : null;
  },
  originSemantics: async (templateId, language) => {
    const index = await stickerCatalogue(language).catch(() => null);
    const entry = index === null ? undefined : catalogueEntryOfTemplate(index, templateId);
    return index === null || entry === undefined ? null : catalogueSemanticsOf(index, entry);
  },
  filmstrip: captureFilmstrip,
};

type Phase = 'building' | 'ready' | 'failed';

function useObjectUrl(file: File | null): string | null {
  const url = useMemo(() => (file === null ? null : URL.createObjectURL(file)), [file]);
  useEffect(() => () => (url === null ? undefined : URL.revokeObjectURL(url)), [url]);
  return url;
}

export function StickerBuildSheet({
  subject,
  onClose,
  announce,
  ports = defaultPorts,
}: {
  readonly subject: StickerBuildSubject;
  readonly onClose: () => void;
  readonly announce: (message: string) => void;
  readonly ports?: StickerBuildPorts;
}) {
  const language = currentInterfaceLanguage();
  const queryClient = useQueryClient();
  const send = useBuiltStickerSender();
  const reply = subject.reply;
  const knownDuration = reply.kind === 'video' ? reply.durationSeconds : null;
  const [ready, setReady] = useState(() => isMessagePiecesCatalogLoaded(language));
  const [duration, setDuration] = useState<number | null>(knownDuration);
  const [part, setPart] = useState<Window | null>(() => (knownDuration === null ? null : initialWindow(knownDuration)));
  const [frames, setFrames] = useState<readonly string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>('building');
  const [saved, setSaved] = useState<StickerDefinition | null>(null);
  const [busy, setBusy] = useState(false);
  const [favorites, setFavorites] = useState(() => readFavorites());
  const preview = useObjectUrl(file);

  useEffect(() => {
    if (ready) return;
    let live = true;
    void loadMessagePiecesCatalog(language).then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [language, ready]);

  useEffect(() => {
    if (reply.kind !== 'video' || duration !== null) return;
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    const known = () => {
      const seconds = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : 0;
      setDuration(seconds);
      setPart(initialWindow(seconds));
    };
    probe.addEventListener('loadedmetadata', known, { once: true });
    probe.src = reply.url;
    return () => probe.removeEventListener('loadedmetadata', known);
  }, [reply, duration]);

  useEffect(() => {
    if (reply.kind !== 'video' || duration === null || duration <= 0) return;
    let live = true;
    void ports.filmstrip({ url: reply.url, mediaDuration: duration, count: FILMSTRIP_FRAMES, height: 48 }).then((next) => live && setFrames(next));
    return () => {
      live = false;
    };
  }, [reply, duration, ports]);

  useEffect(() => {
    if (reply.kind === 'video' && part === null) return;
    let live = true;
    setPhase('building');
    setSaved(null);
    const timer = setTimeout(() => {
      void ports.build({ subject, window: part }).then((built) => {
        if (!live) return;
        setFile(built);
        setPhase(built === null ? 'failed' : 'ready');
      });
    }, reply.kind === 'video' ? REBUILD_DELAY_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [subject, reply.kind, part, ports]);

  if (!ready) return null;
  const t = (key: PlainMessagePiecesKey) => translateMessagePieces(language, key);

  const ensureSaved = async (): Promise<StickerDefinition | null> => {
    if (saved !== null) return saved;
    if (file === null) return null;
    const origin = await ports.originSemantics(subject.origin.sticker.templateId, language);
    const semantics = composedStickerSemantics({
      origin: origin ?? (subject.origin.sticker.templateId === undefined ? null : { templateId: subject.origin.sticker.templateId }),
      replyKind: reply.kind,
    });
    const created = await ports.save(file, semantics);
    if (created === null) {
      announce(t('message.sticker.build.saveFailed'));
      return null;
    }
    queryClient.setQueryData<readonly StickerDefinition[]>(STICKERS_QUERY_KEY, (list) => withStickerFirst(list ?? [], created));
    setSaved(created);
    return created;
  };

  const run = async (gesture: (sticker: StickerDefinition) => void) => {
    if (busy) return;
    setBusy(true);
    const sticker = await ensureSaved();
    setBusy(false);
    if (sticker !== null) gesture(sticker);
  };

  const favorite = saved !== null && isFavorite(favorites, { kind: 'library', value: saved.id });
  const onSave = () => void run(() => announce(t('message.sticker.added')));
  const onFavorite = () =>
    void run((sticker) => {
      const next = toggleFavorite(favorites, { kind: 'library', value: sticker.id });
      writeFavorites(next);
      setFavorites(next);
    });
  const onSend = (deliver: (picked: BuiltStickerPick) => void) => () =>
    void run((sticker) => {
      if (file === null) return;
      deliver({ file, sticker: { stickerId: sticker.id } });
      onClose();
    });

  const action = 'flex min-h-11 flex-1 items-center justify-center rounded-full px-4 text-body font-semibold disabled:opacity-50';
  const locked = phase !== 'ready' || busy;

  return (
    <Sheet title={t('message.sticker.build.title')} bodyAs="div" onClose={onClose} dialogData={{ 'data-sticker-build': reply.kind }}>
      <div className="flex flex-col gap-4 px-4 pb-4">
        <div
          data-build-preview
          aria-busy={phase === 'building'}
          className="mx-auto grid aspect-square w-56 place-items-center rounded-ios-lg"
          style={{ backgroundImage: 'repeating-conic-gradient(color-mix(in srgb, var(--color-ios-ink) 6%, transparent) 0% 25%, transparent 0% 50%)', backgroundSize: '24px 24px' }}
        >
          {phase === 'ready' && preview !== null ? (
            <img src={preview} alt={t('message.sticker.build.preview')} className="h-full w-full object-contain" />
          ) : (
            <p role="status" className="px-4 text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
              {phase === 'failed' ? t('message.sticker.build.failed') : t('message.sticker.build.making')}
            </p>
          )}
        </div>
        {reply.kind === 'video' && part !== null && duration !== null && duration > 0 ? (
          <StickerVideoWindow src={reply.url} mediaDuration={duration} value={part} onChange={setPart} frames={frames} />
        ) : null}
        <div className="flex gap-2">
          <button type="button" data-build-save disabled={locked || saved !== null} onClick={onSave} className={`${action} active:opacity-80`} style={{ backgroundColor: 'var(--color-ios-fill, rgba(120,120,128,0.12))', color: 'var(--color-ios-ink)' }}>
            {saved === null ? t('message.sticker.build.save') : t('message.sticker.build.saved')}
          </button>
          <button
            type="button"
            data-build-favorite
            aria-pressed={favorite}
            disabled={locked}
            onClick={onFavorite}
            className={`${action} active:opacity-80`}
            style={{ backgroundColor: 'var(--color-ios-fill, rgba(120,120,128,0.12))', color: 'var(--color-ios-ink)' }}
          >
            {favorite ? t('message.sticker.build.unfavorite') : t('message.sticker.build.favorite')}
          </button>
          {send === null ? null : (
            <button type="button" data-build-send disabled={locked} onClick={onSend(send)} className={`${action} active:opacity-80`} style={{ backgroundColor: 'var(--accent, var(--color-ios-brand))', color: 'white' }}>
              {t('message.sticker.build.send')}
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}
