import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { sceneLinkFromText, SCENE_LINK_STYLES, type SceneLinkStyle } from '@meeshy/shared/utils/scene-sticker-style';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { MentionSuggestions } from '@/components/mention-suggestions';
import SceneLinkSticker from '@/components/scene-link-sticker';
import { translate } from '@/lib/i18n-catalog';
import type { SceneObjectCatalog } from '@/lib/i18n-scene-object-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { StudioDraft } from '@/lib/stories/studio';
import type { PublicationLookup } from '@/lib/stories/studio-link-facts';
import { studioLinkAddress } from '@/lib/stories/studio-piece-fields';
import { withPosedMention, type StudioPerson } from '@/lib/stories/studio-mention-pose';
import { studioLinkOf } from '@/lib/stories/studio-pieces';
import type { StudioLink } from '@/lib/stories/studio-text';
import { useMentionSource } from '@/lib/view/mention-source';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';
import { mentionOptionId } from '@/lib/view/use-mention-field';
import { useMentionSuggestions } from '@/lib/view/use-mention-suggestions';
import { STUDIO_PLATE } from '@/routes/story-compose-chrome';

/**
 * **LE PANNEAU QUI POSE UN LIEN, UNE MENTION, UNE PUBLICATION** (#26804,
 * #26805, #26806) — une plaque de verre à la place de la rangée du socle,
 * comme le texte du post ; miroir des onglets Lien et Mention du tiroir de
 * stickers d'iOS (`StickerPickerView+Link.swift`, `+Mention.swift`). Chargé à
 * la demande : le studio ne le paie que si l'auteur ouvre l'une des portes.
 */
type PanelProps = {
  readonly lang: InterfaceLanguage;
  /** La langue des textes que l'auteur écrit sur la scène. */
  readonly language: string;
  readonly words: SceneObjectCatalog;
  readonly kind: 'link' | 'mention' | 'publication';
  /** Le lien que « Modifier » rouvre. */
  readonly edited?: StudioLink;
  readonly onLink: (link: StudioLink) => void;
  readonly onLookUp: (link: StudioLink) => Promise<PublicationLookup>;
  readonly onPose: (change: (draft: StudioDraft) => StudioDraft) => void;
  readonly onClose: () => void;
};

export function StudioPiecePanel(props: PanelProps) {
  const { words, kind, onClose } = props;
  const title = words[`sceneObject.${kind}.action`];
  useBackDismiss(onClose, { escape: true });
  return (
    <MeeshyGlass tone="theme" data-story-piece-panel={kind} role="group" aria-label={title} className={`${STUDIO_PLATE} studio-plaque-rise relative flex flex-col gap-3 rounded-[22px] px-3 py-3`}>
      {kind === 'mention' ? <PersonSearch {...props} /> : <AddressForm {...props} />}
    </MeeshyGlass>
  );
}

const INK = { color: 'var(--color-ios-ink)' } as const;

function CloseButton({ lang, onClose }: Pick<PanelProps, 'lang' | 'onClose'>) {
  return (
    <MeeshyGlassButton label={translate(lang, 'common.close')} glyph={<Glyph name="x" size={16} />} size={44} tone="theme" className="btn-press shrink-0" data={{ 'data-story-piece-close': '' }} onPress={onClose} />
  );
}

function FieldRow({ children }: { readonly children: ReactNode }) {
  return <div className="field-box flex items-center gap-1.5">{children}</div>;
}

const FIELD = 'min-h-11 min-w-0 flex-1 bg-transparent px-2 text-body outline-none';

/* ── UNE ADRESSE ──────────────────────────────────────────────────────────── */

type Refusal = 'sceneObject.link.refused' | 'sceneObject.publication.refused' | 'sceneObject.publication.unreachable';

function AddressForm({ lang, words, kind, edited, onLink, onLookUp, onClose }: PanelProps) {
  const publication = kind === 'publication';
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const refusalId = useId();
  const [address, setAddress] = useState(() => (edited === undefined ? '' : studioLinkAddress(edited)));
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [searching, setSearching] = useState(false);
  const live = useRef(true);
  const label = words[publication ? 'sceneObject.publication.field' : 'sceneObject.link.field'];
  const typed = sceneLinkFromText(address);
  const host = typed?.host ?? words['sceneObject.link.specimen'];

  useEffect(() => {
    live.current = true;
    fieldRef.current?.focus();
    return () => {
      live.current = false;
    };
  }, []);

  const refuse = (reason: Refusal) => {
    setRefusal(reason);
    fieldRef.current?.focus();
  };

  const place = async (form: SceneLinkStyle) => {
    const link = typed === null ? null : studioLinkOf(typed.url, form);
    if (link === null) return refuse(publication ? 'sceneObject.publication.refused' : 'sceneObject.link.refused');
    if (!publication) return onLink(link);
    if (searching) return;
    setSearching(true);
    const found = await onLookUp(link);
    if (!live.current) return;
    setSearching(false);
    if (found.kind === 'found') onLink(found.link);
    else refuse(found.kind === 'none' ? 'sceneObject.publication.refused' : 'sceneObject.publication.unreachable');
  };
  const current: SceneLinkStyle = edited?.templateId ?? SCENE_LINK_STYLES[0];

  const paste = async () => {
    const copied = await navigator.clipboard.readText().catch(() => '');
    if (!live.current || copied.trim() === '') return;
    setAddress(copied.trim());
    setRefusal(null);
  };

  return (
    <>
      <FieldRow>
        <input
          ref={fieldRef}
          type="text"
          inputMode="url"
          enterKeyHint="done"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          dir="ltr"
          aria-label={label}
          aria-invalid={refusal !== null}
          {...(refusal !== null ? { 'aria-describedby': refusalId } : {})}
          placeholder={words[publication ? 'sceneObject.publication.placeholder' : 'sceneObject.link.placeholder']}
          value={address}
          onInput={(event) => {
            setAddress(event.currentTarget.value);
            setRefusal(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void place(current);
          }}
          className={FIELD}
          style={INK}
        />
        {typeof navigator.clipboard?.readText === 'function' ? (
          <button type="button" data-story-piece-paste onClick={() => void paste()} className="btn-press min-h-11 shrink-0 rounded-chip px-3 text-caption font-semibold" style={{ color: 'var(--accent)' }}>
            {words['sceneObject.paste']}
          </button>
        ) : null}
        <MeeshyGlassButton
          label={words['sceneObject.place']}
          glyph={<GlyphSvg glyph={GLYPHS.check} size={18} />}
          size={44}
          tone="theme"
          kind="active"
          className="btn-press shrink-0"
          data={{ 'data-story-piece-place': '' }}
          onPress={() => void place(current)}
        />
        <CloseButton lang={lang} onClose={onClose} />
      </FieldRow>
      {refusal !== null ? (
        <p id={refusalId} role="alert" className="px-2 text-caption" style={{ color: 'var(--color-error)' }}>
          {words[refusal]}
        </p>
      ) : null}
      {publication ? null : <FormChoices words={words} host={host} chosen={edited?.templateId ?? null} onChoose={(form) => void place(form)} />}
    </>
  );
}

/** Le côté d'un sticker, ramené à la taille d'une vignette. */
const SPECIMEN_SIDE = '22px';

/** LES SIX FORMES — le dessin même de la scène ; en toucher une pose le lien. */
function FormChoices({ words, host, chosen, onChoose }: { readonly words: SceneObjectCatalog; readonly host: string; readonly chosen: SceneLinkStyle | null; readonly onChoose: (form: SceneLinkStyle) => void }) {
  const title = words['sceneObject.link.forms'];
  const forms = SCENE_LINK_STYLES.map((form) => ({ form, name: words[`sceneObject.form.${form}`] }));
  return (
    <div role="group" aria-label={title} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {forms.map(({ form, name }) => (
        <button
          key={form}
          type="button"
          data-story-piece-form={form}
          aria-label={name}
          {...(chosen === null ? {} : { 'aria-pressed': form === chosen })}
          onClick={() => onChoose(form)}
          className="btn-press grid min-h-14 min-w-0 place-items-center overflow-hidden rounded-card p-2"
          style={{ background: SPECIMEN_GROUND, ...(form === chosen ? { outline: '2px solid var(--accent)', outlineOffset: 2 } : {}) }}
        >
          <span aria-hidden className="pointer-events-none flex max-w-full justify-center" dir="ltr">
            <SceneLinkSticker face={{ form, host }} side={SPECIMEN_SIDE} />
          </span>
        </button>
      ))}
    </div>
  );
}

/** Un fond de scène : une forme claire et une forme blanche doivent s'y lire toutes deux. */
const SPECIMEN_GROUND = 'linear-gradient(135deg, var(--ios-indigo-300), var(--ios-indigo-500))';

/* ── UNE PERSONNE ─────────────────────────────────────────────────────────── */

const DIRECTORY = { directory: true } as const;

/** La recherche lit UN mot (la grammaire d'une mention) : le plus long de ce qui est tapé. */
const needleOf = (value: string): string =>
  value
    .replace(/@/g, ' ')
    .split(/\s+/)
    .reduce((longest, word) => (word.length > longest.length ? word : longest), '');

function PersonSearch({ lang, language, words, onPose, onClose }: PanelProps) {
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const listId = useId();
  const label = words['sceneObject.mention.action'];
  const source = useMentionSource(DIRECTORY);
  const text = `@${needleOf(query)}`;
  const suggestions = useMentionSuggestions({ text, caret: text.length, enabled: true, source });
  const onPerson = (person: StudioPerson) => onPose((draft) => withPosedMention(draft, person, 'brand', language));

  useEffect(() => {
    fieldRef.current?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      suggestions.move(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    const active = suggestions.items[suggestions.activeIndex];
    if (event.key !== 'Enter' || active === undefined) return;
    event.preventDefault();
    onPerson(active);
  };

  return (
    <>
      {suggestions.open ? (
        <MentionSuggestions listId={listId} items={suggestions.items} activeIndex={suggestions.activeIndex} language={lang} onPick={onPerson} onHighlight={suggestions.highlight} placement="above" />
      ) : null}
      <FieldRow>
        <input
          ref={fieldRef}
          type="text"
          role="combobox"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={suggestions.open}
          aria-controls={listId}
          {...(suggestions.open && suggestions.activeIndex >= 0 ? { 'aria-activedescendant': mentionOptionId(listId, suggestions.activeIndex) } : {})}
          placeholder={words['sceneObject.mention.search']}
          value={query}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          className={FIELD}
          style={INK}
        />
        <CloseButton lang={lang} onClose={onClose} />
      </FieldRow>
    </>
  );
}
