import { colorForName } from '@meeshy/shared/utils/conversation-colors';
import '@/styles/call-dial.css';
import { memo, useRef } from 'react';

import { CallDialButton } from '@/components/call-dial-button';
import { PeerAvatar } from '@/components/peer-avatar';
import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { CALLS_GLYPHS } from '@/components/glyphs-calls';
import type { PersonSummary } from '@/lib/api/friend-requests';
import type { CallMedia } from '@/lib/calls/call-store';
import { KEYPAD_KEYS } from '@/lib/calls/keypad';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { impact } from '@/lib/view/haptics';
import { useLongPress } from '@/lib/view/long-press';
import { Link } from '@/routes/route-table';

/**
 * **LES PIÈCES DU PAVÉ** (#6454) — miroir de `KeypadTab.swift` : le champ
 * « Numéro ou nom » et son effacement, la zone de résultats (repos, recherche,
 * résultats, aucun résultat, erreur, hors ligne), puis le pavé de douze
 * touches. Chaque pièce est PURE (`routes/calls-keypad.test.tsx`).
 *
 * **La présence n'y paraît pas.** iOS écrit « en ligne » à côté d'un résultat
 * quand la passerelle le sert ; ici, le décodeur de la recherche l'écarte
 * (`decodePerson`) : une personne trouvée par son numéro n'est en général pas
 * une amie, et la loi de visibilité (`resolvePresenceVisibility`) ne sert sa
 * présence qu'aux amis — le pavé ne peint donc rien qu'il ne puisse montrer à
 * tous, et rien n'entre dans le cache persisté.
 */

const INK = 'var(--color-ios-ink)';
const INK_2 = 'var(--color-ios-ink-2)';
const BRAND = 'var(--color-ios-brand)';
const EDGE = '1px solid color-mix(in srgb, var(--color-ios-ink-3) 18%, transparent)';

export function KeypadHeader({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: 64 }}>
      <Link
        to="calls"
        aria-label={translate(language, 'pending.back')}
        data-keypad-back
        className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: BRAND, outlineColor: BRAND }}
      >
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: INK }}>
        {translate(language, 'keypad.title')}
      </h1>
    </header>
  );
}

const CLEAR_CLICK_GRACE_MS = 600;

export function KeypadField({
  language,
  value,
  onChange,
  onDelete,
  onClear,
}: {
  readonly language: InterfaceLanguage;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly onDelete: () => void;
  readonly onClear: () => void;
}) {
  const clearedAt = useRef(0);
  const clearAll = useLongPress({
    onOpen: () => {
      clearedAt.current = Date.now();
      onClear();
    },
  });
  return (
    <div className="flex shrink-0 items-center gap-2 px-4 pb-2">
      <input
        type="text"
        data-keypad-input
        value={value}
        onInput={(event) => onChange((event.currentTarget as HTMLInputElement).value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClear();
        }}
        placeholder={translate(language, 'keypad.input.placeholder')}
        aria-label={translate(language, 'keypad.input.label')}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className="min-h-12 min-w-0 flex-1 rounded-card bg-transparent px-3 text-center text-screen font-semibold tabular-nums outline-none focus-visible:outline-2"
        style={{ color: INK, outlineColor: BRAND, backgroundColor: 'var(--color-ios-card)' }}
      />
      {value === '' ? null : (
        <button
          type="button"
          data-keypad-delete
          aria-label={translate(language, 'keypad.delete')}
          {...clearAll}
          onClick={() => {
            if (Date.now() - clearedAt.current < CLEAR_CLICK_GRACE_MS) return;
            impact('light');
            onDelete();
          }}
          className="call-press grid size-12 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ color: INK_2, outlineColor: BRAND }}
        >
          <GlyphSvg glyph={CALLS_GLYPHS.backspace} size={22} />
        </button>
      )}
    </div>
  );
}

export function KeypadPad({ onKey }: { readonly onKey: (digit: string) => void }) {
  return (
    <div data-keypad-pad className="mx-auto grid w-full max-w-xs shrink-0 grid-cols-3 gap-2 px-6 pb-4 pt-2">
      {KEYPAD_KEYS.map((key) => (
        <button
          key={key.digit}
          type="button"
          data-keypad-key={key.digit}
          aria-label={key.digit}
          onClick={() => {
            impact('light');
            onKey(key.digit);
          }}
          className="call-press mx-auto grid size-14 place-items-center rounded-full leading-none focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ backgroundColor: 'var(--color-ios-card)', color: INK, outlineColor: BRAND }}
        >
          <span aria-hidden="true" className="grid justify-items-center gap-0.5">
            <span className="text-screen font-medium">{key.digit}</span>
            {key.letters === '' ? null : (
              <span className="text-[9px] font-semibold tracking-widest" style={{ color: INK_2 }}>
                {key.letters}
              </span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

export type KeypadStatus = 'idle' | 'searching' | 'none' | 'error' | 'offline';

const STATUS_COPY: Readonly<Record<KeypadStatus, readonly ['keypad.searching' | 'keypad.noMatch.title' | 'keypad.error.title' | 'keypad.offline.title', 'keypad.error.body' | 'keypad.offline.body' | null] | null>> = {
  idle: null,
  searching: ['keypad.searching', null],
  none: ['keypad.noMatch.title', null],
  error: ['keypad.error.title', 'keypad.error.body'],
  offline: ['keypad.offline.title', 'keypad.offline.body'],
};

export function KeypadStatusView({
  language,
  status,
  onRetry,
  isPending = false,
}: {
  readonly language: InterfaceLanguage;
  readonly status: KeypadStatus;
  readonly onRetry: () => void;
  readonly isPending?: boolean | undefined;
}) {
  const copy = STATUS_COPY[status];
  if (copy === null) return <div role="status" data-keypad-status={status} className="flex-1" />;
  const [title, body] = copy;
  if (status === 'error') {
    return (
      <div data-keypad-status={status} className="grid flex-1 content-center px-6 py-6">
        <MeeshyStateBlock
          kind="error"
          title={translate(language, title)}
          message={body === null ? undefined : translate(language, body)}
          art="none"
          primary={{ title: translate(language, 'keypad.retry'), perform: onRetry, isPending, data: { 'data-keypad-retry': '' } }}
        />
      </div>
    );
  }
  return (
    <div role="status" data-keypad-status={status} className="grid flex-1 content-center justify-items-center gap-2 px-6 py-6 text-center">
      <p className="text-body font-semibold" style={{ color: INK }}>
        {translate(language, title)}
      </p>
      {body === null ? null : (
        <p className="text-caption" style={{ color: INK_2 }}>
          {translate(language, body)}
        </p>
      )}
    </div>
  );
}

const personName = (person: PersonSummary): string => person.displayName ?? person.username;

export const KeypadResult = memo(function KeypadResult({
  language,
  person,
  onCall,
  busy = null,
  disabled = false,
}: {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly onCall: (person: PersonSummary, media: CallMedia) => void;
  readonly busy?: CallMedia | null;
  readonly disabled?: boolean;
}) {
  const name = personName(person);
  return (
    <li data-keypad-result={person.id} className="flex items-center" style={{ borderBottom: EDGE }}>
      <Link
        to="userProfile"
        params={{ username: person.username }}
        data-keypad-profile
        aria-label={`${name}, @${person.username}`}
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 ps-4 pe-2 focus-visible:outline-2 focus-visible:-outline-offset-2"
        style={{ outlineColor: BRAND }}
      >
        <PeerAvatar presenceKey={person.id} ringRef={person.ring} initials={initialsOf(name)} color={colorForName(name)} size={40} {...(person.avatar === null ? {} : { src: person.avatar })} />
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-body font-semibold" style={{ color: INK }}>
            {name}
          </span>
          <span className="truncate text-caption" style={{ color: INK_2 }}>
            @{person.username}
          </span>
        </span>
      </Link>
      <CallDialButton
        language={language}
        media="audio"
        label={translate(language, 'keypad.call.named', { name })}
        itemAttribute="data-keypad-call"
        busy={busy}
        disabled={disabled}
        onDial={(media) => onCall(person, media)}
      />
    </li>
  );
});

export function KeypadCallFailed({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <p role="alert" data-keypad-call-failed className="px-4 py-2 text-center text-caption font-medium" style={{ color: 'var(--color-error)' }}>
      {translate(language, 'keypad.call.failed')}
    </p>
  );
}
