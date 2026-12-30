import { memo, useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';

import { CompactAudioPlayer } from '@/components/compact-audio-player';
import { FeedSceneSurface } from '@/components/feed-scene-surface';
import { GlyphSvg } from '@/components/glyph';
import { SECTION_BRAND_INK } from '@/components/grouped-section';
import { LENS_PREVIEW_GLYPHS } from '@/components/glyphs-lens-preview';
import { MeeshyBadge } from '@/components/kit/meeshy-badge';
import { MeeshyMediaGrid, type MeeshyMediaGridItem } from '@/components/kit/meeshy-media-grid';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { authorPostsInfiniteOptions, flattenAuthorPosts } from '@/lib/api/author-posts';
import { apiDeps } from '@/lib/api/deps';
import type { FeedPost } from '@/lib/api/feed-pages';
import { attachmentSrc } from '@/lib/api/media-url';
import { appQueryClient } from '@/lib/api/query-client';
import { contentCardModelOf, type ContentCardModel } from '@/lib/feed/content-card';
import { translate } from '@/lib/i18n-catalog';
import { translateVoiceRights, useVoiceRightsCatalog } from '@/lib/i18n-voice-rights-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { ServedVoice } from '@/lib/profile/served-vitrine';
import { vitrineFactsOf, type VitrineFactsInput } from '@/lib/profile/vitrine-facts';
import { useDisplayLanguages } from '@/lib/view/use-display-languages';
import { useMinute } from '@/lib/view/use-minute';
import { href, navigate } from '@/routes/route-table';

/**
 * **LES SECTIONS QUE MA VITRINE ET CELLE D'UN AUTRE PARTAGENT** (#19342, #19337) — les puces, la voix, les
 * publications. Une seule source par section : les deux fiches les montent, chacune avec ce que SA porte lui
 * a servi. Rien de servi ⇒ rien de peint, ni titre vide, ni cadenas (loi 4 de la planche, #19674).
 */

/** Les puces sous la bio : ses langues, sa ville, l'heure chez lui. */
export const ProfileFacts = memo(function ProfileFacts({ language, ...served }: VitrineFactsInput & { readonly language: InterfaceLanguage }) {
  useMinute();
  const facts = vitrineFactsOf({ ...served, language, now: new Date() });
  if (facts.length === 0) return null;
  return (
    <ul data-vitrine-facts="" className="-mt-3 flex flex-wrap justify-center gap-2">
      {facts.map((fact) => (
        <li key={fact.key} data-vitrine-fact={fact.kind}>
          <MeeshyBadge
            content={{ label: fact.shown ?? fact.text }}
            label={fact.text}
            size={28}
            {...(fact.kind === 'city' ? { leading: { glyph: <GlyphSvg glyph={LENS_PREVIEW_GLYPHS.mapPin} size={14} /> } } : {})}
          />
        </li>
      ))}
    </ul>
  );
});

/** « Voix » : l'échantillon servi, par le lecteur d'un son hors conversation. Chez moi, sa visibilité se lit à côté. */
export const ProfileVoiceSection = memo(function ProfileVoiceSection({
  language,
  ownerId,
  voicePublic,
  voiceSampleUrl,
  voiceSampleDurationMs,
  own = false,
  accent,
}: ServedVoice & { readonly language: InterfaceLanguage; readonly ownerId: string; readonly own?: boolean; readonly accent: string }) {
  const ready = useVoiceRightsCatalog(language, voiceSampleUrl !== undefined);
  if (voiceSampleUrl === undefined || !ready) return null;
  const title = translateVoiceRights(language, 'voiceRights.title');
  return (
    <section data-vitrine-voice={own ? (voicePublic === true ? 'public' : 'private') : 'served'} className="grid min-w-0 gap-3">
      <MeeshySectionHeader
        title={title}
        level={2}
        {...(own && voicePublic !== undefined
          ? { trailing: <MeeshyBadge content={{ label: translate(language, voicePublic ? 'community.privacy.public' : 'community.privacy.private') }} size={22} /> }
          : {})}
      />
      <div className="rounded-card px-4 py-3" style={{ backgroundColor: 'var(--color-ios-card)' }}>
        <CompactAudioPlayer
          src={attachmentSrc(voiceSampleUrl)}
          label={title}
          waveId={`voice-${ownerId}`}
          language={language}
          tint={accent}
          {...(voiceSampleDurationMs === undefined ? {} : { durationSeconds: voiceSampleDurationMs / 1000 })}
        />
      </div>
    </section>
  );
});

const GRID_COUNT = 6;

type Tile = { readonly item: MeeshyMediaGridItem; readonly model: ContentCardModel };

const tileOf = (post: FeedPost, language: InterfaceLanguage, readerLanguages: readonly string[], now: Date): Tile => {
  const model = contentCardModelOf(post, { preferredLanguages: readerLanguages, now, linkType: null, language });
  const text = model.text?.full ?? '';
  const paints = model.visual.kind === 'scene' || model.media !== undefined;
  const label = text === '' ? model.relativeTime : text.slice(0, 80);
  return { model, item: { id: post.id, kind: paints ? 'media' : 'text', label, ...(paints ? {} : { text: label }) } };
};

function TileImage({ model, readerLanguages }: { readonly model: ContentCardModel; readonly readerLanguages: readonly string[] }) {
  if (model.visual.kind === 'scene' && model.scene !== undefined) {
    return (
      <FeedSceneSurface
        document={model.scene.document}
        sceneIndex={model.visual.index}
        carrier={model.scene.carrier}
        preferredLanguages={readerLanguages}
        active={false}
        frame="page"
        showCaption={false}
        authorName={model.author.name}
      />
    );
  }
  const media = model.media;
  if (media === undefined) return null;
  const src = media.src ?? media.placeholder;
  return src === undefined ? null : <img src={src} alt="" loading="lazy" decoding="async" draggable={false} className="block size-full object-cover" />;
}

/**
 * « Publications » : les plus récentes en grille, et « Tout voir » vers la liste entière. La lecture est celle
 * de l'onglet Publications (même clé) : l'ouvrir ensuite ne redemande rien.
 */
export const ProfilePublicationsGrid = memo(function ProfilePublicationsGrid({ language, authorId, onAll }: { readonly language: InterfaceLanguage; readonly authorId: string; readonly onAll: () => void }) {
  const readerLanguages = useDisplayLanguages();
  const minute = useMinute();
  const posts = useInfiniteQuery({ ...authorPostsInfiniteOptions({ ...apiDeps, authorId }), enabled: authorId !== '' }, appQueryClient);
  const tiles = useMemo(
    () => flattenAuthorPosts(posts.data).slice(0, GRID_COUNT).map((post) => tileOf(post, language, readerLanguages, new Date())),
    // `minute` réévalue l'heure relative que porte l'étiquette d'une tuile sans texte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [posts.data, language, readerLanguages, minute],
  );
  const models = useMemo(() => new Map(tiles.map(({ item, model }) => [item.id, model])), [tiles]);
  if (tiles.length === 0) return null;
  const title = translate(language, 'userProfile.tab.posts');
  const open = (id: string): void => navigate(href(models.get(id)?.routeType === 'REEL' ? 'reel' : 'post', { post: id }));
  return (
    <section data-vitrine-publications="" className="grid min-w-0 gap-3">
      <MeeshySectionHeader
        title={title}
        level={2}
        trailing={
          <button type="button" data-vitrine-publications-all="" onClick={onAll} className={`btn-press inline-flex min-h-11 items-center rounded-chip px-2 text-caption font-semibold focus-visible:outline-2 ${SECTION_BRAND_INK}`}>
            {translate(language, 'conversation.details.media.more')}
          </button>
        }
      />
      <MeeshyMediaGrid
        label={title}
        items={tiles.map(({ item }) => item)}
        shape="tall"
        onOpen={open}
        content={(item) => {
          const model = models.get(item.id);
          return model === undefined ? null : <TileImage model={model} readerLanguages={readerLanguages} />;
        }}
      />
    </section>
  );
});
