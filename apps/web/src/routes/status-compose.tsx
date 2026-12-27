import { Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand';

import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { MOOD_NOTE_MAX_LENGTH } from '@/lib/api/status';
import { performMoodPost } from '@/lib/api/status-actions';
import { useStatusMoods } from '@/lib/api/query';
import { resolveViewer } from '@/lib/api/viewer';
import { translate } from '@/lib/i18n-catalog';
import { moodComposeText } from '@/lib/i18n-mood-compose-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { navigate } from '@/lib/router';
import { currentHistory, reelsExitOf } from '@/lib/reels/exit';
import { returnToOrigin } from '@/lib/view/header-back';
import { useMentionSource } from '@/lib/view/mention-source';
import { moodPublishStep } from '@/lib/view/mood-bare-publish';
import { useComposeLanguage } from '@/lib/view/use-compose-language';
import { useComposeLanguageQuestion } from '@/lib/view/use-compose-language-question';
import { useMentionField } from '@/lib/view/use-mention-field';
import { ComposerEmojiSheet } from '@/components/composer-sheets-lazy';
import { ComposeLanguageControl } from '@/components/compose-language-control';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Glyph } from '@/components/glyph';
import { MentionFieldPanel } from '@/components/mention-suggestions';
import { selfRailEntry } from '@/lib/view/story-rail-self';
import { Link, href } from '@/routes/route-table';
import { MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { PopOn } from '@/components/toggle-pop';
import { impact } from '@/lib/view/haptics';

/**
 * **MON HUMEUR** (#6150) — la seconde porte de ma cellule du rail, à son
 * adresse propre (`/status/new`).
 *
 * ## DÉLIBÉRÉMENT MINIMAL — c'est la directive, pas une économie
 *
 * Directive porteur du 2026-09-17 : « Ce flow doit pas etre lourd, des choses
 * simples facilement implémentables et répliquant ce qui existe sur iOS ». On
 * prend donc de `ComposerMoodSurface.swift` (1 108 lignes) ses DEUX pièces
 * utiles — la grille d'emojis et un mot court — et rien d'autre. Ce que cet
 * écran ne fait PAS est une issue de suivi, jamais une dette silencieuse.
 *
 * ## POURQUOI UNE ADRESSE, PAS UN MODE DE `/stories/new`
 *
 * Une humeur n'est pas une story : `Post.type = 'STATUS'`, corpus distinct côté
 * passerelle (`?scope=statuses`), ni scène, ni durée, ni média. Et le bouton
 * système « retour » doit refermer la composition d'humeur SEULE — un mode
 * d'un autre écran ferait remonter d'un cran de trop.
 *
 * ## CE QUI SE VOIT AVANT LE RÉSEAU
 *
 * L'humeur EN COURS est lue depuis le cache que le rail alimente déjà
 * (`useStatusMoods`, même clé) : arriver ici ne déclenche aucune requête et
 * n'affiche aucun squelette, et l'emoji courant est pré-sélectionné.
 * `performMoodPost` écrit dans ce même cache avant d'appeler le réseau — la
 * pastille du rail a changé avant que l'écran ne se referme.
 */

/**
 * LES HUMEURS OFFERTES — celles que le schéma cite en exemple
 * (`Post.moodEmoji`, `schema.prisma` : « ex: "😴", "🎉", "💪", "☕" ») et leurs
 * voisines immédiates. Une grille FERMÉE plutôt qu'un sélecteur d'emoji
 * complet : douze choix se touchent sans réfléchir, et zéro configuration
 * obligatoire (dimension 7). Qui veut autre chose ouvre la feuille d'emojis
 * du dépôt par `MoodMoreButton` (#10527).
 */
export const MOOD_CHOICES: readonly string[] = [
  '😊',
  '🎉',
  '💪',
  '☕',
  '😴',
  '🤔',
  '🔥',
  '😌',
  '🥳',
  '😢',
  '❤️',
  '🚀',
];

/**
 * **L'EN-TÊTE D'iOS** (#25763, `ComposerMoodSurface.swift:428-452`) : la
 * croix dans le disque de verre du kit, la QUESTION en titre — la clé
 * `status.composer.mood.question` d'iOS, qui a remplacé « Mon humeur » — et
 * « Publier » à droite, à côté de ce qu'il publie. La croix reste un lien vers
 * la liste : elle revient à l'origine quand l'entrée précédente est dans
 * Meeshy, sinon elle remplace l'adresse.
 */
export function StatusComposeHeader({ language, publish }: { readonly language: InterfaceLanguage; readonly publish?: ReactNode }) {
  return (
    <header className="flex shrink-0 items-center gap-2 px-4 pt-3 pb-2">
      <Link
        to="list"
        replace
        onClick={returnToOrigin}
        aria-label={translate(language, 'common.close')}
        className="btn-press grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ outlineColor: 'var(--color-ios-brand)' }}
      >
        <MeeshyGlassButtonFace size={36} glyph={<Glyph name="x" size={14} />} glyphTint="var(--color-ios-ink)" tone="theme" />
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
        {moodComposeText(language, 'status.composer.mood.question')}
      </h1>
      {publish}
    </header>
  );
}

/**
 * **« PUBLIER », LA CAPSULE DE VERRE PROÉMINENTE D'iOS** (#25763) —
 * `adaptiveGlassProminent(in: Capsule(), tint: MeeshyColors.brandPrimary)`
 * (`MeeshyComposerHost+Socle.swift:424`) : le verre dense du kit, teinté de la
 * MARQUE, et l'opacité d'iOS (0,45) quand rien ne peut partir. Éteinte, elle
 * reste focalisable et le dit par `aria-disabled` ; occupée, elle le dit par
 * `aria-busy` et son libellé.
 */
const PUBLISH_TINT: CSSProperties & Readonly<Record<'--accent', string>> = { '--accent': 'var(--color-ios-brand)' };

export function MoodPublishCapsule({
  language,
  enabled,
  busy,
  onPress,
}: {
  readonly language: InterfaceLanguage;
  readonly enabled: boolean;
  readonly busy: boolean;
  readonly onPress: () => void;
}) {
  return (
    <MeeshyGlass
      as="button"
      type="button"
      tone="theme"
      density="dense"
      tint="accent"
      interactive={enabled}
      data-mood-publish=""
      aria-disabled={enabled ? undefined : true}
      aria-busy={busy ? true : undefined}
      onClick={() => {
        if (enabled && !busy) onPress();
      }}
      className="shrink-0 rounded-full px-4 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ ...PUBLISH_TINT, minHeight: 44, color: 'var(--color-ios-on-brand)', outlineColor: 'var(--color-ios-brand)', opacity: enabled ? 1 : 0.45 }}
    >
      {translate(language, busy ? 'status.compose.publishing' : 'status.compose.publish')}
    </MeeshyGlass>
  );
}

/** LE REFUS, dans le ton d'erreur sémantique déclaré (`--color-error`, #8936). */
export function MoodRefusal({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <p role="alert" data-mood-error className="px-4 pb-2 text-check" style={{ color: 'var(--color-error)' }}>
      {translate(language, 'status.compose.error')}
    </p>
  );
}

/**
 * LA GRILLE — un `radiogroup`, jamais douze boutons indépendants : ce que
 * l'utilisateur fait ici est CHOISIR UN parmi douze, et c'est ce rôle qui
 * l'annonce juste au lecteur d'écran et lui donne la navigation par flèches
 * que le clavier attend d'un choix exclusif.
 */
export function MoodGrid({
  language,
  selected,
  onSelect,
}: {
  readonly language: InterfaceLanguage;
  readonly selected: string | undefined;
  readonly onSelect: (emoji: string) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={translate(language, 'status.compose.pick')}
      data-mood-grid
      className="grid grid-cols-4 gap-3 px-4 py-2 sm:grid-cols-6"
    >
      {MOOD_CHOICES.map((emoji) => {
        const actif = emoji === selected;
        return (
          <button
            key={emoji}
            type="button"
            role="radio"
            aria-checked={actif}
            aria-label={emoji}
            data-mood-choice={emoji}
            onClick={() => {
              if (!actif) impact('medium');
              onSelect(emoji);
            }}
            className="grid place-items-center rounded-card focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{
              minWidth: 44,
              minHeight: 44,
              aspectRatio: '1',
              fontSize: 26,
              outlineColor: 'var(--color-ios-brand)',
              background: actif ? 'var(--color-ios-brand)' : 'var(--color-ios-card)',
              boxShadow: actif ? '0 0 0 2px var(--color-ios-brand)' : 'none',
              transform: actif ? 'scale(1.1)' : 'scale(1)',
              transition: 'transform var(--motion-morph-duration) var(--motion-morph)',
            }}
          >
            <span aria-hidden="true">{emoji}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * **UN AUTRE EMOJI QUE CEUX PROPOSÉS** (#10527) — la porte vers la feuille
 * d'emojis du dépôt (`ComposerEmojiSheet`, celle du composeur et des
 * commentaires : tous les emojis, par catégories, avec recherche et récents
 * depuis #10531). HORS du `radiogroup` : ce
 * bouton n'est pas un treizième choix, il en ouvre d'autres.
 */
export function MoodMoreButton({
  language,
  onOpen,
}: {
  readonly language: InterfaceLanguage;
  readonly onOpen: () => void;
}) {
  const label = moodComposeText(language, 'status.compose.more');
  return (
    <div className="flex px-4 pb-1">
      <button
        type="button"
        data-mood-more
        aria-label={label}
        aria-haspopup="dialog"
        onClick={onOpen}
        className="inline-flex items-center gap-2 rounded-chip px-3 text-check focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{
          minWidth: 44,
          minHeight: 44,
          color: 'var(--color-ios-ink-2)',
          backgroundColor: 'var(--color-ios-card)',
          outlineColor: 'var(--color-ios-brand)',
        }}
      >
        <Glyph name="plus" size={16} />
        <span aria-hidden="true">{label}</span>
      </button>
    </div>
  );
}

/**
 * **« SANS UN PETIT MOT ? »** (#10527, #25763) — l'alerte d'iOS
 * (`ComposerMoodBarePublish.swift:106-121`) dans la feuille de confirmation
 * partagée : « Ajouter un mot » est la réponse par défaut (le premier focus,
 * et Échap y mène), « Publier quand même » publie. Le bas de l'écran ne
 * change plus de contenu.
 */
export function MoodBareQuestion({
  language,
  onAddWord,
  onPublish,
}: {
  readonly language: InterfaceLanguage;
  readonly onAddWord: () => void;
  readonly onPublish: () => void;
}) {
  return (
    <ConfirmDialog
      name="mood-bare"
      title={moodComposeText(language, 'status.compose.bare.ask')}
      cancelLabel={moodComposeText(language, 'status.compose.bare.add')}
      confirmLabel={moodComposeText(language, 'status.compose.bare.publish')}
      tone="default"
      onConfirm={onPublish}
      onCancel={onAddWord}
    />
  );
}

const DIRECTORY = { directory: true } as const;

export default function StatusComposeScreen() {
  const language = currentInterfaceLanguage();
  const session = useStore(sessionStore, (s) => s.session);
  const viewer = useMemo(() => resolveViewer({ source: apiDeps.source, session }), [session]);
  const moods = useStatusMoods();
  const queryClient = useQueryClient();
  const online = useOnline();

  /* MON HUMEUR COURANTE, par la MÊME loi que la pastille du rail — jamais une
     seconde lecture du corpus, qui pourrait un jour élire une autre ligne que
     celle que la pastille montre. */
  const courante = useMemo(
    () => selfRailEntry({ viewerId: viewer.id ?? undefined, groups: [], moods: moods.data ?? [], now: Date.now() })?.moodEmoji,
    [viewer.id, moods.data],
  );

  const [choisi, setChoisi] = useState<string | undefined>(undefined);
  const [note, setNote] = useState('');
  /* LA NOTE D'UNE HUMEUR EST LE `content` DU POST MOOD — la passerelle y lit
     les mentions comme dans toute publication (#7846). Pas encore publiée :
     la recherche passe par l'annuaire. */
  const noteRef = useRef<HTMLInputElement>(null);
  const mentionSource = useMentionSource(DIRECTORY);
  const mention = useMentionField({ text: note, fieldRef: noteRef, onText: setNote, source: mentionSource });
  const compose = useComposeLanguage();
  const { ask, question: languageQuestion } = useComposeLanguageQuestion(compose, 'publication');
  const { setText: hearNote } = compose;
  useEffect(() => hearNote(note), [note, hearNote]);
  const [enVol, setEnVol] = useState(false);
  const [refus, setRefus] = useState(false);
  const [feuille, setFeuille] = useState(false);
  const [demande, setDemande] = useState(false);

  const selection = choisi ?? courante;
  const viewerId = viewer.id ?? undefined;
  /**
   * **HORS LIGNE, PUBLIER EST INERTE — loi 4, un contrôle existe s'il a un
   * effet.** `performMoodPost` refuse hors ligne (rien qu'on ne puisse tenir) :
   * laisser le bouton ACTIF donnait un clic qui ne produisait strictement rien
   * de visible — ni humeur, ni message, ni mouvement. Le bouton s'éteint donc
   * avec le réseau, et l'état hors ligne dessiné juste au-dessus dit pourquoi ;
   * l'inverse — un bouton vif au-dessus d'un message « hors ligne » — aurait
   * fait porter l'explication par un texte que personne ne lit avant d'avoir
   * cliqué.
   */
  const publiable = selection !== undefined && viewerId !== undefined && online;

  /* LA QUESTION NE VIT QUE TANT QU'ELLE A UN SENS : un mot écrit, le réseau
     perdu ou un envoi en vol la retirent sans qu'on ait à la refermer. */
  const question = demande && publiable && !enVol && moodPublishStep({ note }) === 'ask';

  const valider = () => {
    if (moodPublishStep({ note }) === 'ask') {
      setDemande(true);
      return;
    }
    ask(note, (spoken) => void publier(spoken));
  };

  const publier = async (spoken: string) => {
    if (selection === undefined || viewerId === undefined || enVol) return;
    setDemande(false);
    setEnVol(true);
    setRefus(false);
    const out = await performMoodPost({
      moodEmoji: selection,
      note,
      language: spoken,
      deps: {
        source: apiDeps.source,
        transport: apiDeps.transport,
        queryClient,
        viewerId,
        isOnline: () => online,
      },
    });
    setEnVol(false);
    if (out.status === 'saved') {
      if (reelsExitOf(currentHistory()) === 'back') window.history.back();
      else navigate(href('list'), true);
      return;
    }
    if (out.status === 'refused') setRefus(true);
  };

  return (
    <main className="flex h-dvh flex-col overflow-hidden pt-safe">
      <StatusComposeHeader
        language={language}
        publish={<MoodPublishCapsule language={language} enabled={publiable} busy={enVol} onPress={valider} />}
      />

      <div className="scrollbar-none flex-1 overflow-y-auto pb-safe">
        {/* L'APERÇU — ce qui sera posé, gros, avant de publier. Sans lui, le
            seul retour d'un choix est un cadre coloré de 44 px. */}
        <p data-mood-preview className="py-4 text-center" style={{ fontSize: 56, lineHeight: 1 }}>
          <PopOn value={selection} className="inline-block">
            <span aria-hidden="true">{selection ?? '\u{1F4AD}'}</span>
          </PopOn>
        </p>

        <MoodGrid language={language} selected={selection} onSelect={setChoisi} />
        <MoodMoreButton
          language={language}
          onOpen={() => {
            setFeuille(true);
          }}
        />

        <div className="relative px-4 py-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-check" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translate(language, 'status.compose.note')}
            </span>
            <input
              ref={noteRef}
              data-mood-note
              type="text"
              value={note}
              maxLength={MOOD_NOTE_MAX_LENGTH}
              onInput={(e) => {
                setNote(e.currentTarget.value);
                mention.syncCaret(e.currentTarget);
              }}
              onFocus={mention.onFocus}
              onBlur={mention.onBlur}
              onClick={(e) => mention.syncCaret(e.currentTarget)}
              onKeyUp={(e) => mention.syncCaret(e.currentTarget)}
              onKeyDown={(e) => void mention.onKeyDown(e.nativeEvent)}
              {...mention.aria}
              className="w-full rounded-card px-3 py-2.5 text-body focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{
                backgroundColor: 'var(--color-ios-card)',
                color: 'var(--color-ios-ink)',
                outlineColor: 'var(--color-ios-brand)',
              }}
            />
          </label>
          <MentionFieldPanel field={mention} language={language} placement="below" />
          {note.trim() === '' ? null : <ComposeLanguageControl compose={compose} />}
        </div>

        {/* LES DEUX ÉTATS DESSINÉS — hors ligne AVANT le geste (on ne promet
            rien qu'on ne puisse tenir), refus APRÈS. */}
        {online ? null : (
          <p role="status" data-mood-offline className="px-4 pb-2 text-check" style={{ color: 'var(--color-ios-ink-2)' }}>
            {translate(language, 'status.compose.offline')}
          </p>
        )}
        {refus ? <MoodRefusal language={language} /> : null}
      </div>

      {languageQuestion}
      {question ? (
        <MoodBareQuestion
          language={language}
          onAddWord={() => {
            setDemande(false);
            noteRef.current?.focus();
          }}
          onPublish={() => {
            void publier(compose.language);
          }}
        />
      ) : null}

      {feuille ? (
        <Suspense fallback={null}>
          <ComposerEmojiSheet
            title={moodComposeText(language, 'status.compose.more')}
            onPick={(emoji) => {
              setFeuille(false);
              setChoisi(emoji);
            }}
            onClose={() => {
              setFeuille(false);
            }}
          />
        </Suspense>
      ) : null}
    </main>
  );
}
