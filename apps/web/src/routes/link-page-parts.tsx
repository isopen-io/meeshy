import { createContext, useContext, type CSSProperties, type ReactNode } from 'react';

import '@/styles/kit-motion.css';
import '@/styles/link-page-motion.css';

import { AuthColumn } from '@/components/auth-column';
import { Glyph } from '@/components/glyph';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { GlyphName } from '@/components/glyphs';
import type { ReachFailure } from '@/lib/api/link-failure';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { Link } from '@/routes/route-table';
import { SettingsHeaderBar } from '@/routes/settings-header-bar';

/**
 * **LES PIÈCES DES PAGES D'UN LIEN REÇU** (#6714, #6715) — `/l/:token`, son état
 * clos, la suppression de compte, le changement d'adresse et le désabonnement.
 *
 * Ces pages s'ouvrent depuis un e-mail, une messagerie, une publication :
 * souvent sans session, souvent sur mobile, parfois hors ligne. Elles prennent
 * la GÉOMÉTRIE des pages d'accès (`AuthColumn`, D-72) — une colonne centrée,
 * lisible sur un téléphone comme sur un écran de 1 440 px — et un seul
 * vocabulaire : un glyphe, un titre, ce qui se passe, puis les gestes.
 *
 * **Chaque geste mesure 52 px de haut** (au-delà des 44 exigés) et reste un
 * LIEN quand il navigue : ouvrir en nouvel onglet, lire l'adresse, précharger.
 *
 * **Le rouge d'une action destructrice est celui de la déconnexion**
 * (`LogoutButton`, `settings-sections.tsx`) : `--color-danger` sur un voile du
 * même rouge, dont le contraste suit le thème. Un aplat `--ios-error` sous un
 * texte blanc n'atteindrait pas AA.
 */

export type LinkPageTone = 'brand' | 'danger' | 'success';

const TONE_INK: Readonly<Record<LinkPageTone, string>> = {
  brand: 'var(--color-ios-brand)',
  danger: 'var(--color-danger)',
  success: 'var(--color-success)',
};

type LinkPageFrameValue = { readonly language: InterfaceLanguage; readonly title: string };

const LinkPageFrame = createContext<LinkPageFrameValue | null>(null);

export function SettingsLinkFrame({ language, title, children }: LinkPageFrameValue & { readonly children: ReactNode }) {
  return <LinkPageFrame.Provider value={{ language, title }}>{children}</LinkPageFrame.Provider>;
}

function LinkPageContent({
  glyph,
  tone,
  title,
  body,
  busy,
  heading: Heading,
}: {
  readonly glyph: GlyphName;
  readonly tone: LinkPageTone;
  readonly title: string;
  readonly body: ReactNode;
  readonly busy: boolean;
  readonly heading: 'h1' | 'h2' | null;
}) {
  return (
    <div key={`${tone}-${glyph}`} data-link-result data-tone={tone} className="link-result grid gap-6">
      <span aria-hidden="true" className="mx-auto" style={{ color: TONE_INK[tone] }}>
        <Glyph name={glyph} size={48} />
      </span>
      <div role="status" aria-busy={busy} className="grid gap-3">
        {Heading === null ? null : (
          <Heading className="text-screen font-bold" style={{ color: 'var(--color-ios-ink)' }}>
            {title}
          </Heading>
        )}
        {body}
      </div>
    </div>
  );
}

export function LinkPage({
  glyph,
  tone,
  title,
  body,
  busy = false,
  restatesFrame = false,
  children,
}: {
  readonly glyph: GlyphName;
  readonly tone: LinkPageTone;
  readonly title: string;
  readonly body?: ReactNode;
  readonly busy?: boolean;
  /** Le titre redit celui de l'en-tête des réglages : encadrée, la page ne le rend pas (iso iOS, un seul titre). Un état (prêt, envoyé) garde le sien. */
  readonly restatesFrame?: boolean;
  readonly children?: ReactNode;
}) {
  const frame = useContext(LinkPageFrame);
  const actions = children === undefined ? null : <div className="grid gap-3">{children}</div>;
  if (frame === null) {
    return (
      <AuthColumn className="justify-center gap-6 px-8 text-center">
        <LinkPageContent glyph={glyph} tone={tone} title={title} body={body} busy={busy} heading="h1" />
        {actions}
      </AuthColumn>
    );
  }
  return (
    <div className="flex h-dvh flex-col overflow-hidden pt-safe" data-link-page-framed>
      <SettingsHeaderBar language={frame.language} back="settings" title={frame.title} />
      <main id="contenu" className="flex flex-1 flex-col items-center overflow-y-auto px-8 pb-safe">
        <div data-auth-column className="relative flex w-full max-w-sm flex-1 flex-col justify-center gap-6 pb-16 text-center">
          <LinkPageContent glyph={glyph} tone={tone} title={title} body={body} busy={busy} heading={restatesFrame ? null : 'h2'} />
          {actions}
        </div>
      </main>
    </div>
  );
}

export function LinkText({ children }: { readonly children: ReactNode }) {
  return <p style={{ color: 'var(--color-ios-ink-2)' }}>{children}</p>;
}

export function LinkAlert({ id, children }: { readonly id?: string; readonly children: ReactNode }) {
  return (
    <p id={id} role="alert" style={{ color: 'var(--color-danger)' }}>
      {children}
    </p>
  );
}

const ACTION_CLASS =
  'btn-press-fade grid w-full place-items-center rounded-field px-6 text-center font-bold focus-visible:outline-2 focus-visible:outline-offset-2';

const ACTION_HEIGHT = 52;

export type ActionTone = 'primary' | 'danger' | 'secondary';

const ACTION_FILL: Readonly<Record<ActionTone, CSSProperties>> = {
  primary: {
    color: 'var(--color-ios-on-brand)',
    background: 'linear-gradient(90deg, var(--ios-indigo-600), var(--ios-indigo-400))',
    outlineColor: 'var(--color-ios-brand)',
  },
  danger: {
    color: 'var(--color-danger)',
    backgroundColor: 'color-mix(in srgb, var(--color-danger) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--color-danger) 30%, transparent)',
    outlineColor: 'var(--color-danger)',
  },
  secondary: {
    color: 'var(--color-ios-ink)',
    border: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 60%, transparent)',
    outlineColor: 'var(--color-ios-brand)',
  },
};

/** Le libellé d'attente d'un bouton qui envoie : l'anneau du kit devant le mot, en couleur du texte. */
export function PendingLabel({ pending, children }: { readonly pending: boolean; readonly children: ReactNode }) {
  if (!pending) return <>{children}</>;
  return (
    <span className="inline-flex items-center gap-2">
      <MeeshyProgressRing progress={null} label={null} diameter={18} tint={{ solid: 'currentColor' }} />
      {children}
    </span>
  );
}

export function ActionButton({
  tone = 'primary',
  type = 'button',
  disabled = false,
  busy = false,
  onClick,
  data,
  children,
}: {
  readonly tone?: ActionTone;
  readonly type?: 'button' | 'submit';
  readonly disabled?: boolean;
  /** Le geste attend la passerelle : un anneau du kit tourne devant le libellé, sans texte de plus. */
  readonly busy?: boolean;
  readonly onClick?: () => void;
  /** Les attributs `data-*` par lesquels un témoin ou une recette nomme ce geste. */
  readonly data?: Readonly<Record<`data-${string}`, string>>;
  readonly children: string;
}) {
  return (
    <button
      {...data}
      data-link-action=""
      type={type}
      disabled={disabled}
      aria-busy={busy}
      onClick={onClick}
      className={ACTION_CLASS}
      style={{ ...ACTION_FILL[tone], minHeight: ACTION_HEIGHT, opacity: disabled && !busy ? 0.5 : 1 }}
    >
      {busy ? (
        <span className="inline-flex items-center gap-2">
          <MeeshyProgressRing progress={null} label={null} diameter={18} tint={{ solid: 'currentColor' }} />
          {children}
        </span>
      ) : (
        children
      )}
    </button>
  );
}

/** Les seules destinations qu'une page de lien propose : la landing (`home`, #10002), la liste, la connexion, les réglages. */
export type LinkDestination = 'home' | 'list' | 'login' | 'settings';

/**
 * `replace` : la page d'un lien reçu est une ENTRÉE, pas une étape. La
 * remplacer évite que « retour » ramène sur un lien déjà consommé — un clic
 * recompté, un jeton déjà dépensé.
 */
export function ActionLink({
  to,
  search,
  tone,
  children,
}: {
  readonly to: LinkDestination;
  readonly search?: Readonly<Record<string, string>>;
  readonly tone: ActionTone;
  readonly children: string;
}) {
  const frame = useContext(LinkPageFrame);
  if (frame !== null && to === 'settings' && search === undefined) return null;
  return (
    <Link to={to} {...(search === undefined ? {} : { search: { ...search } })} replace className={ACTION_CLASS} style={{ ...ACTION_FILL[tone], minHeight: ACTION_HEIGHT }}>
      {children}
    </Link>
  );
}

/** La ligne qui DIT l'échec — le titre de la page : « Hors ligne » se comprend seul, aucune phrase ne le paraphrase. */
export const REACH_FAILURE_LINE = {
  offline: 'linkPage.offline.title',
  'rate-limited': 'linkPage.rateLimited',
  unavailable: 'linkPage.unavailable.title',
} as const satisfies Readonly<Record<ReachFailure, string>>;

const REACH_FAILURE_TITLE = {
  offline: 'linkPage.offline.title',
  'rate-limited': 'linkPage.unavailable.title',
  unavailable: 'linkPage.unavailable.title',
} as const satisfies Readonly<Record<ReachFailure, string>>;

export type ReachFailureExit = { readonly to: 'list' | 'settings'; readonly label: InterfaceCatalogKey };

const HOME_EXIT: ReachFailureExit = { to: 'list', label: 'linkPage.home' };

export const SETTINGS_EXIT: ReachFailureExit = { to: 'settings', label: 'linkPage.settings' };

/**
 * La passerelle n'a pas répondu, ou a refusé pour une raison qui ne tient pas
 * au lien : l'état le DIT, et propose de réessayer. Jamais « lien mort » — un
 * lecteur hors ligne qui le lirait ne réessaierait jamais.
 */
export function ReachFailurePage({
  language,
  failure,
  onRetry,
  exit = HOME_EXIT,
}: {
  readonly language: InterfaceLanguage;
  readonly failure: ReachFailure;
  readonly onRetry: () => void;
  readonly exit?: ReachFailureExit;
}) {
  return (
    <LinkPage
      glyph="warningCircle"
      tone="brand"
      title={translate(language, REACH_FAILURE_TITLE[failure])}
      body={failure === 'rate-limited' ? <LinkText>{translate(language, REACH_FAILURE_LINE[failure])}</LinkText> : undefined}
    >
      <ActionButton onClick={onRetry}>{translate(language, 'linkPage.retry')}</ActionButton>
      <ActionLink to={exit.to} tone="secondary">
        {translate(language, exit.label)}
      </ActionLink>
    </LinkPage>
  );
}

/**
 * Le lien agit sur le compte CONNECTÉ et il n'y a pas de session : rien n'est
 * dépensé, et la page dit quoi faire. La connexion ne sait pas encore ramener
 * ici — d'où « rouvrez-le depuis l'e-mail », LU AU REPOS (règle 7, #17594) mais
 * seulement quand on est VENU d'un e-mail (`fromEmail`) : ailleurs, la phrase
 * serait fausse.
 */
export function SignedOutPage({ language, fromEmail = false }: { readonly language: InterfaceLanguage; readonly fromEmail?: boolean }) {
  return (
    <LinkPage
      glyph="lock"
      tone="brand"
      title={translate(language, 'linkPage.signedOut.title')}
      body={fromEmail ? <LinkText>{translate(language, 'linkPage.signedOut.hint')}</LinkText> : undefined}
    >
      <ActionLink to="login" tone="primary">
        {translate(language, 'linkPage.signIn')}
      </ActionLink>
    </LinkPage>
  );
}
