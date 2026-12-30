import type { ReactNode } from 'react';
import { colorForName } from '@meeshy/shared/utils/conversation-colors';

import { Avatar } from '@/components/avatar';
import { Glyph } from '@/components/glyph';
import { MeeshyBadge } from '@/components/kit/meeshy-badge';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshyFigure, MeeshyFigureBand } from '@/components/kit/meeshy-figures';
import { MeeshyActionGrid, MeeshyLabeledAction } from '@/components/kit/meeshy-labeled-action';
import { MeeshyMeter } from '@/components/kit/meeshy-meter';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { endonymOf, LanguageShareBar } from '@/components/language-share-bar';
import { SECTION_BRAND_INK, SECTION_CARD_STYLE } from '@/components/grouped-section';
import type { RecentArrival, ShareLinkStats } from '@/lib/api/link-stats';
import type { MyShareLink, ShareLinkInactiveReason, ShareLinkPolicy } from '@/lib/api/links';
import { translate } from '@/lib/i18n-catalog';
import { translateInvite, type InviteCatalogKey } from '@/lib/i18n-invite-catalog';
import { translateInvitePlural } from '@/lib/i18n-invite-plural';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { displayUrlOf, flagOf, languageSharesOf } from '@/lib/links/invitation-view';
import { displayNameOf } from '@/lib/links/view';
import { classifyRelativeTime } from '@/lib/relative-time';
import { impact } from '@/lib/view/haptics';
import { initialsOf } from '@/lib/view/conversation';
import { CopyActionGlyph, LinksGlyph, SHARE_TINT, statusLabel, tinted } from '@/routes/links-parts';
import { Link } from '@/routes/route-table';

/**
 * **LES PIÈCES DE LA PAGE DU CRÉATEUR D'UN LIEN** (#7797) — la maquette
 * validée (`WebLienDetail`, `IosLienDetail`) : la carte du lien en dégradé,
 * les trois tuiles Visites / Arrivées / Sans compte, les langues des arrivants,
 * les derniers arrivés et la configuration EN LECTURE. L'édition vit dans
 * `share-link-edit.tsx`.
 *
 * Chaque pièce est PURE (primitives en props) : `share-link.test.tsx` les rend
 * sans passerelle ni TanStack Query.
 *
 * **Les statistiques absentes se dessinent absentes** : tant que la route de
 * la passerelle (#7794) ne répond pas, les tuiles portent « — » et le disent
 * (« pas encore mesuré »), jamais un zéro qui dirait « personne n'est venu ».
 */

const INK = 'var(--color-ios-ink)';
const INK_2 = 'var(--color-ios-ink-2)';
const TITLE_CLASS = 'text-check font-extrabold uppercase tracking-[0.1em]';
const SUB_TITLE_CLASS = 'text-chip font-extrabold uppercase tracking-[0.08em]';
const CARD_CLASS = 'grid gap-3 rounded-hero p-4';
const ACTIVE_GRADIENT = 'linear-gradient(135deg, var(--ios-indigo-600) 0%, var(--ios-indigo-700) 45%, color-mix(in srgb, var(--ios-purple-600) 75%, var(--color-media-backdrop)) 100%)';
const INACTIVE_GRADIENT = 'linear-gradient(135deg, var(--ios-neutral-600), var(--ios-neutral-500))';

const REASON_KEY: Readonly<Record<ShareLinkInactiveReason, 'links.detail.reason.closed' | 'links.detail.reason.expired' | 'links.detail.reason.revoked'>> = {
  CONVERSATION_CLOSED: 'links.detail.reason.closed',
  LINK_EXPIRED: 'links.detail.reason.expired',
  REVOKED: 'links.detail.reason.revoked',
};

const dateOf = (language: InterfaceLanguage, iso: string, withTime = false): string =>
  new Intl.DateTimeFormat(language, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(new Date(iso));

/** Le fil d'Ariane du bureau — Liens › Liens de conversation › le lien. */
export function LinkBreadcrumb({ language, name }: { readonly language: InterfaceLanguage; readonly name: string }) {
  return (
    <nav aria-label={translateInvite(language, 'linkDetail.breadcrumb')} data-link-breadcrumb className="hidden md:block">
      <ol className="flex flex-wrap items-center gap-2 text-caption font-semibold" style={{ color: INK_2 }}>
        <li>
          <Link to="links" className="rounded-[6px] underline-offset-2 hover:underline focus-visible:outline-2" style={{ color: INK_2 }}>
            {translateInvite(language, 'linkDetail.breadcrumb.links')}
          </Link>
        </li>
        <li aria-hidden="true">›</li>
        <li>
          <Link to="shareLinks" className="rounded-[6px] underline-offset-2 hover:underline focus-visible:outline-2" style={{ color: INK_2 }}>
            {translateInvite(language, 'linkDetail.breadcrumb.share')}
          </Link>
        </li>
        <li aria-hidden="true">›</li>
        <li aria-current="page" className="min-w-0 truncate" style={{ color: INK }}>
          {name}
        </li>
      </ol>
    </nav>
  );
}

const conversationIdOf = (link: MyShareLink): string | null => (typeof link.conversationId === 'string' && link.conversationId !== '' ? link.conversationId : null);

function LeadsTo({ language, group, conversationId }: { readonly language: InterfaceLanguage; readonly group: string; readonly conversationId: string | null }) {
  const text = translateInvite(language, 'linkDetail.card.leadsTo', { group });
  if (conversationId === null) {
    return (
      <span data-share-link-leads-to dir="auto" className="truncate text-caption font-semibold" style={{ opacity: 0.92 }}>
        {text}
      </span>
    );
  }
  return (
    <Link
      to="thread"
      params={{ conversation: conversationId }}
      data-share-link-leads-to
      aria-label={text}
      onClick={() => impact('light')}
      className="btn-press-fade -my-2 flex min-w-0 items-center gap-1 self-start rounded-chip text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ minHeight: 44 }}
    >
      <span dir="auto" className="min-w-0 truncate">
        {text}
      </span>
      <span aria-hidden="true" className="shrink-0">
        <LinksGlyph name="caretRight" size={12} />
      </span>
    </Link>
  );
}

/**
 * La carte du lien — le groupe, la date, l'état, l'adresse `meeshy.me/chat/…`,
 * le message d'invitation, puis Copier · QR · Partager · Modifier. En dégradé quand
 * le lien est actif, en gris quand il ne l'est plus : la couleur le dit,
 * l'interrupteur « Actif » juste dessous l'ÉCRIT, et le nom du billet le dit
 * au lecteur d'écran (WCAG 1.4.1).
 */
export function InviteLinkCard({
  language,
  link,
  url,
  copied,
  onShare,
  onCopy,
  onCode,
  onEdit,
}: {
  readonly language: InterfaceLanguage;
  readonly link: MyShareLink;
  readonly url: string;
  readonly copied: boolean;
  readonly onShare: () => void;
  readonly onCopy: () => void;
  readonly onCode: () => void;
  readonly onEdit: () => void;
}) {
  const title = displayNameOf(link);
  const group = link.conversationTitle === null || link.conversationTitle === '' ? null : link.conversationTitle;
  return (
    <div className="grid gap-3.5">
      <section
        data-share-link-hero
        aria-label={[title, displayUrlOf(url), statusLabel(language, link.isActive)].join(', ')}
        className="grid gap-3.5 rounded-[28px] p-5 text-ios-on-brand"
        style={{
          /* Le dégradé est une IMAGE : la couleur pleine sous lui est la teinte la
             plus claire qu'il traverse, celle que mesurent les contrôles de
             contraste (`scripts/lib/contrast.mjs` ne lit que la couleur). */
          backgroundColor: link.isActive ? 'var(--ios-indigo-600)' : 'var(--ios-neutral-500)',
          backgroundImage: link.isActive ? ACTIVE_GRADIENT : INACTIVE_GRADIENT,
          boxShadow: '0 18px 40px color-mix(in srgb, var(--ios-indigo-600) 30%, transparent)',
        }}
      >
        <div className="flex items-center gap-3.5">
          <span
            aria-hidden="true"
            className="grid size-14 shrink-0 place-items-center rounded-card text-thread font-extrabold"
            style={{ border: '2px solid var(--color-on-media-3)', backgroundColor: 'color-mix(in srgb, var(--ios-indigo-950) 45%, transparent)' }}
          >
            {initialsOf(title)}
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span data-share-link-conversation dir="auto" className="line-clamp-2 break-words text-thread font-extrabold">
              {title}
            </span>
            {group === null ? null : <LeadsTo language={language} group={group} conversationId={conversationIdOf(link)} />}
            <span className="text-caption" style={{ opacity: 0.92 }}>
              {translateInvite(language, 'linkDetail.card.created', { date: dateOf(language, link.createdAt) })}
            </span>
          </span>
        </div>
        <p className="flex min-w-0 items-center gap-2.5 rounded-field px-3.5 py-3" style={{ backgroundColor: 'color-mix(in srgb, var(--ios-indigo-950) 32%, transparent)' }}>
          <span aria-hidden="true" className="shrink-0">
            <Glyph name="linkSimple" size={18} />
          </span>
          <span data-share-link-url dir="ltr" className="min-w-0 truncate font-mono text-body">
            {displayUrlOf(url)}
          </span>
        </p>
        {link.inactiveReason === null ? null : (
          <p data-share-link-reason className="text-caption font-semibold">
            {translate(language, REASON_KEY[link.inactiveReason])}
          </p>
        )}
        {link.description === null ? null : (
          <p data-share-link-message dir="auto" className="text-body leading-relaxed" style={{ opacity: 0.95 }}>
            « {link.description} »
          </p>
        )}
      </section>
      <div data-share-link-actions>
        <MeeshyActionGrid columns={{ fixed: 4 }}>
          <MeeshyLabeledAction
            title={translateInvite(language, copied ? 'linkDetail.card.copied' : 'linkDetail.card.copy')}
            glyph={<CopyActionGlyph copied={copied} size={22} />}
            tint={SHARE_TINT}
            tone="theme"
            glassTint="card"
            onPress={onCopy}
            data={{ 'data-share-link-action': 'copy' }}
          />
          <MeeshyLabeledAction
            title={translateLinkFamilies(language, 'links.face.profile.code')}
            glyph={<LinksGlyph name="qrCode" size={22} />}
            tint={SHARE_TINT}
            tone="theme"
            glassTint="card"
            onPress={onCode}
            data={{ 'data-share-link-action': 'qr' }}
          />
          <MeeshyLabeledAction
            title={translateInvite(language, 'linkDetail.card.share')}
            glyph={<LinksGlyph name="export" size={22} />}
            tint={SHARE_TINT}
            tone="theme"
            glassTint="card"
            onPress={onShare}
            data={{ 'data-share-link-action': 'share' }}
          />
          <MeeshyLabeledAction
            title={translateInvite(language, 'linkDetail.config.edit')}
            glyph={<LinksGlyph name="pencilSimple" size={22} />}
            tint={SHARE_TINT}
            tone="theme"
            glassTint="card"
            disabled={link.policy === null}
            hint={translateInvite(language, 'linkDetail.config.pending')}
            onPress={onEdit}
            data={{ 'data-share-link-action': 'edit' }}
          />
        </MeeshyActionGrid>
      </div>
    </div>
  );
}

type Expiry = { readonly kind: 'never' } | { readonly kind: 'expired' } | { readonly kind: 'today' } | { readonly kind: 'days'; readonly days: number };

const DAY_MS = 86_400_000;
const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

export function shareLinkExpiry(expiresAt: string | null, now: Date): Expiry {
  if (expiresAt === null) return { kind: 'never' };
  const end = new Date(expiresAt);
  if (end.getTime() <= now.getTime()) return { kind: 'expired' };
  const days = Math.round((startOfDay(end) - startOfDay(now)) / DAY_MS);
  return days <= 0 ? { kind: 'today' } : { kind: 'days', days };
}

const expiryIsSoon = (expiry: Expiry): boolean => expiry.kind === 'today' || (expiry.kind === 'days' && expiry.days <= 7);

function ExpiryBadge({ language, expiry }: { readonly language: InterfaceLanguage; readonly expiry: Expiry }) {
  if (expiry.kind === 'never') return null;
  const label =
    expiry.kind === 'expired'
      ? translateInvite(language, 'linkDetail.expiry.expired')
      : expiry.kind === 'today'
        ? translateInvite(language, 'linkDetail.expiry.today')
        : expiry.days === 1
          ? translateInvite(language, 'linkDetail.expiry.tomorrow')
          : translateInvitePlural(language, 'linkDetail.expiry.days', expiry.days);
  return (
    <span data-share-link-expiry={expiry.kind} className="shrink-0">
      <MeeshyBadge
        content={{ label }}
        leading={{ glyph: <Glyph name={expiry.kind === 'expired' ? 'warningCircle' : 'timer'} size={13} /> }}
        surface={expiry.kind === 'expired' ? 'tonal' : 'outline'}
        kind={expiry.kind === 'expired' ? 'err' : expiryIsSoon(expiry) ? 'warn' : 'neutral'}
        size={28}
      />
    </span>
  );
}

/** Miroir d'`entriesMeter` d'iOS : le nombre d'entrées et l'échéance sous l'interrupteur, puis la jauge d'un lien plafonné. */
export function ShareLinkEntries({ language, link, now }: { readonly language: InterfaceLanguage; readonly link: MyShareLink; readonly now: Date }) {
  const format = new Intl.NumberFormat(language);
  const limit = link.maxUses !== null && link.maxUses > 0 ? link.maxUses : null;
  const served = shareLinkExpiry(link.expiresAt, now);
  const expiry: Expiry = served.kind === 'expired' && link.inactiveReason === 'LINK_EXPIRED' ? { kind: 'never' } : served;
  const title = translateInvite(language, 'linkDetail.entries.title');
  return (
    <section data-share-link-entries aria-label={title} className="grid gap-2 px-1">
      <MeeshySectionHeader title={title} form="overline" level={2} />
      <div className="flex items-end justify-between gap-3">
        <MeeshyFigure
          value={format.format(link.currentUses)}
          unit={limit === null ? translateInvite(language, 'linkDetail.entries.unit') : translateInvite(language, 'linkDetail.entries.unitOf', { max: format.format(limit) })}
          tint={SHARE_TINT}
        />
        <ExpiryBadge language={language} expiry={expiry} />
      </div>
      {limit === null ? null : <EntriesMeter language={language} used={link.currentUses} limit={limit} title={title} />}
    </section>
  );
}

function EntriesMeter({ language, used, limit, title }: { readonly language: InterfaceLanguage; readonly used: number; readonly limit: number; readonly title: string }) {
  const format = new Intl.NumberFormat(language);
  const fraction = Math.min(1, used / limit);
  const remaining = Math.max(0, limit - used);
  return (
    <MeeshyMeter
      value={fraction}
      label={title}
      spokenValue={translateInvite(language, 'linkDetail.entries.spoken', { count: format.format(used), max: format.format(limit) })}
      kind="accent"
      fullKind="warn"
      tint={SHARE_TINT}
      size={12}
      startCaption={translateInvite(language, 'linkDetail.entries.share', { percent: new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(fraction) })}
      endCaption={remaining === 0 ? translateInvite(language, 'linkDetail.entries.full') : translateInvite(language, 'linkDetail.entries.left', { count: format.format(remaining) })}
    />
  );
}

/** Le pied de fiche d'iOS : dès qu'une entrée est comptée, le compteur se remet à zéro, après confirmation. */
export function ShareLinkResetUses({
  language,
  link,
  disabled,
  onPress,
}: {
  readonly language: InterfaceLanguage;
  readonly link: MyShareLink;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  if (link.currentUses <= 0) return null;
  return (
    <MeeshyButton
      kind="outline"
      width="fill"
      title={translateInvite(language, 'linkDetail.reset.action')}
      glyph={<LinksGlyph name="clockCounterClockwise" size={18} />}
      disabled={disabled}
      onPress={onPress}
      data={{ 'data-share-link-reset': '' }}
    />
  );
}

type StatKey = 'visits' | 'arrivals' | 'anonymous';

const STAT_LABEL: Readonly<Record<StatKey, Extract<InviteCatalogKey, `linkDetail.stats.${StatKey}`>>> = {
  visits: 'linkDetail.stats.visits',
  arrivals: 'linkDetail.stats.arrivals',
  anonymous: 'linkDetail.stats.anonymous',
};

/**
 * Visites / Arrivées / Sans compte, en chiffres du kit (`figuresBand` d'iOS).
 * `stats === null` : la route ne sert pas encore — « — », dit « pas encore
 * mesuré ». `undefined` : rien de lu — le chiffre scintille pendant la première
 * lecture, et dit « — » si elle a échoué (l'hôte dit l'échec).
 */
export function LinkStatTiles({ language, stats, isLoading = stats === undefined }: { readonly language: InterfaceLanguage; readonly stats: ShareLinkStats | null | undefined; readonly isLoading?: boolean }) {
  const format = new Intl.NumberFormat(language);
  const values: Readonly<Record<StatKey, number | null>> = {
    visits: stats?.visits ?? null,
    arrivals: stats?.arrivals ?? null,
    anonymous: stats?.anonymousArrivals ?? null,
  };
  return (
    <section aria-label={translateInvite(language, 'linkDetail.stats.title')} className="grid gap-2" aria-busy={isLoading}>
      <MeeshyFigureBand size="compact">
        {(['visits', 'arrivals', 'anonymous'] as const).map((key) => {
          const value = values[key];
          return (
            <div key={key} data-share-link-stat={key} className="contents">
              <MeeshyFigure
                unit={translateInvite(language, STAT_LABEL[key])}
                tint={SHARE_TINT}
                isLoading={isLoading}
                isEmphasized={key === 'anonymous'}
                emptyLabel={translateInvite(language, 'linkDetail.stats.unknown')}
                {...(value === null ? {} : { value: format.format(value) })}
              />
            </div>
          );
        })}
      </MeeshyFigureBand>
      {stats === null ? (
        <p data-share-link-stats-unavailable className="ps-1 text-caption" style={{ color: INK_2 }}>
          {translateInvite(language, 'linkDetail.stats.unavailable')}
        </p>
      ) : null}
    </section>
  );
}

/** Miroir de « Arrivées par pays » d'iOS : une barre par pays, du plus fourni au moins fourni. */
export function ArrivalCountries({ language, stats }: { readonly language: InterfaceLanguage; readonly stats: ShareLinkStats }) {
  if (stats.arrivalsByCountry.length === 0) return null;
  const total = stats.arrivalsByCountry.reduce((sum, item) => sum + item.count, 0);
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
  const rows = [...stats.arrivalsByCountry].sort((a, b) => b.count - a.count);
  return (
    <section aria-labelledby="link-arrival-countries" data-share-link-countries className={CARD_CLASS} style={SECTION_CARD_STYLE}>
      <h2 id="link-arrival-countries" className={`${TITLE_CLASS} ${SECTION_BRAND_INK}`}>
        {translateInvite(language, 'linkDetail.countries.title')}
      </h2>
      <ul className="grid gap-2.5">
        {rows.map((row) => {
          const share = total === 0 ? 0 : row.count / total;
          const flag = flagOf(row.country);
          return (
            <li key={row.country} data-share-link-country={row.country} className="grid gap-1">
              <span className="flex items-center gap-2 text-caption">
                {flag === null ? null : (
                  <span aria-hidden="true" className="shrink-0">
                    {flag}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate" style={{ color: INK }}>
                  {countryLabel(row.country, language)}
                </span>
                <span className="shrink-0 font-semibold tabular-nums" style={{ color: INK_2 }}>
                  {percent.format(share)}
                </span>
              </span>
              <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: tinted(SHARE_TINT, 15) }}>
                <span className="block h-full rounded-full" style={{ width: `${Math.round(share * 100)}%`, backgroundColor: SHARE_TINT }} />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Langues des arrivants — la même barre que la page d'accueil (`LanguageShareBar`). Absente tant qu'il n'y a aucune arrivée : la rubrique « Arrivés récemment » dit le vide, une seule fois. */
export function ArrivalLanguages({ language, stats }: { readonly language: InterfaceLanguage; readonly stats: ShareLinkStats }) {
  const shares = languageSharesOf(stats.arrivalsByLanguage);
  if (shares.length === 0) return null;
  return (
    <section aria-labelledby="link-arrival-languages" data-share-link-languages className={CARD_CLASS} style={SECTION_CARD_STYLE}>
      <h2 id="link-arrival-languages" className={`${TITLE_CLASS} ${SECTION_BRAND_INK}`}>
        {translateInvite(language, 'linkDetail.languages.title')}
      </h2>
      <LanguageShareBar language={language} shares={shares} compose={(name, percent) => translateInvite(language, 'invite.stats.share', { language: name, percent })} />
    </section>
  );
}

/** L'ancienneté d'une arrivée, dans la langue de l'interface (`Intl.RelativeTimeFormat`). */
export function arrivalAge(joinedAt: string, now: Date, language: InterfaceLanguage): string {
  const unit = classifyRelativeTime(new Date(joinedAt), now);
  const relative = new Intl.RelativeTimeFormat(language, { numeric: 'auto', style: 'short' });
  switch (unit.kind) {
    case 'now':
      return relative.format(0, 'second');
    case 'seconds':
      return relative.format(-unit.value, 'second');
    case 'minutes':
      return relative.format(-unit.value, 'minute');
    case 'hours':
      return relative.format(-unit.value, 'hour');
    case 'days':
      return relative.format(-unit.value, 'day');
    case 'weeks':
      return relative.format(-unit.value, 'week');
    case 'months':
      return relative.format(-unit.value, 'month');
    case 'date':
      return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(unit.value);
  }
}

export const countryLabel = (country: string, language: InterfaceLanguage): string => {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(country) ?? country;
  } catch {
    return country;
  }
};

function ArrivalRow({ language, arrival, now }: { readonly language: InterfaceLanguage; readonly arrival: RecentArrival; readonly now: Date }) {
  const flag = arrival.country === null ? null : flagOf(arrival.country);
  return (
    <li data-share-link-arrival={arrival.participantId} className="flex min-w-0 items-center gap-3">
      <span aria-hidden="true" className="shrink-0">
        <Avatar initials={initialsOf(arrival.displayName)} color={colorForName(arrival.displayName)} size={42} {...(arrival.avatar === null ? {} : { src: arrival.avatar })} />
      </span>
      <span className="min-w-0 flex-1 truncate text-body font-bold" style={{ color: INK }}>
        {arrival.displayName}
      </span>
      {flag === null || arrival.country === null ? null : (
        <span role="img" aria-label={countryLabel(arrival.country, language)} className="shrink-0 text-body">
          {flag}
        </span>
      )}
      {arrival.isAnonymous ? (
        <span data-share-link-arrival-anonymous className={`shrink-0 rounded-chip px-2.5 py-1 text-chip font-bold ${SECTION_BRAND_INK}`} style={{ backgroundColor: 'color-mix(in srgb, var(--ios-indigo-500) 12%, var(--color-ios-card))' }}>
          {translateInvite(language, 'linkDetail.recent.anonymous')}
        </span>
      ) : null}
      <time dateTime={arrival.joinedAt} className="shrink-0 text-caption" style={{ color: INK_2 }}>
        {arrivalAge(arrival.joinedAt, now, language)}
      </time>
    </li>
  );
}

/**
 * Arrivés récemment — nom, drapeau du pays, badge « sans compte », ancienneté.
 * Quand le lien a produit plus d'arrivées que les récentes, « Voir les N
 * arrivées » mène à la liste complète (#7813).
 */
export function RecentArrivals({
  language,
  linkId,
  stats,
  now,
}: {
  readonly language: InterfaceLanguage;
  readonly linkId: string;
  readonly stats: ShareLinkStats;
  readonly now: Date;
}) {
  return (
    <section aria-labelledby="link-recent-arrivals" data-share-link-recent className={CARD_CLASS} style={SECTION_CARD_STYLE}>
      <h2 id="link-recent-arrivals" className={`${TITLE_CLASS} ${SECTION_BRAND_INK}`}>
        {translateInvite(language, 'linkDetail.recent.title')}
      </h2>
      {stats.recentArrivals.length === 0 ? (
        <p className="text-caption" style={{ color: INK_2 }}>
          {translateInvite(language, 'linkDetail.recent.empty')}
        </p>
      ) : (
        <ul className="grid gap-3.5">
          {stats.recentArrivals.map((arrival) => (
            <ArrivalRow key={arrival.participantId} language={language} arrival={arrival} now={now} />
          ))}
        </ul>
      )}
      {stats.arrivals > stats.recentArrivals.length ? (
        <Link
          to="shareLinkArrivals"
          params={{ link: linkId }}
          data-share-link-arrivals-all
          onClick={() => impact('light')}
          className={`btn-press-fade flex min-h-11 items-center justify-between gap-2 rounded-chip text-body font-bold focus-visible:outline-2 focus-visible:outline-offset-2 ${SECTION_BRAND_INK}`}
        >
          <span>{translateInvite(language, 'linkDetail.recent.seeAll', { count: new Intl.NumberFormat(language).format(stats.arrivals) })}</span>
          <span aria-hidden="true">
            <LinksGlyph name="caretRight" size={14} />
          </span>
        </Link>
      ) : null}
    </section>
  );
}

function ConfigRow({ row, label, children }: { readonly row: string; readonly label: string; readonly children: ReactNode }) {
  return (
    <div data-share-link-config={row} className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-body" style={{ color: INK_2 }}>
        {label}
      </dt>
      <dd className="min-w-0 text-end text-body font-semibold" style={{ color: INK }}>
        {children}
      </dd>
    </div>
  );
}

function RightMark({ language, label, granted }: { readonly language: InterfaceLanguage; readonly label: string; readonly granted: boolean }) {
  return (
    <li className="flex items-center gap-2 text-body font-semibold" style={{ color: granted ? INK : INK_2 }}>
      <span aria-hidden="true" style={{ color: granted ? 'var(--color-success)' : 'var(--color-error)' }}>
        {granted ? <Glyph name="check" size={16} /> : <Glyph name="x" size={16} />}
      </span>
      <span className={granted ? '' : 'line-through decoration-1'}>{label}</span>
      <span className="sr-only">{translateInvite(language, granted ? 'invite.rights.granted' : 'invite.rights.denied')}</span>
    </li>
  );
}

/**
 * LA CONFIGURATION, EN LECTURE — droits des invités sans compte, conditions
 * d'entrée, limites, langues autorisées ; « Modifier » mène au formulaire.
 * Sans politique lue (cache d'avant #7797), elle le dit le temps de la relire.
 */
export function ConfigurationCard({
  language,
  policy,
}: {
  readonly language: InterfaceLanguage;
  readonly policy: ShareLinkPolicy | null;
}) {
  const format = new Intl.NumberFormat(language);
  const list = new Intl.ListFormat(language, { type: 'conjunction' });
  const asked =
    policy === null || policy.requireAccount
      ? []
      : [
          ...(policy.requireNickname ? [{ row: 'nickname', label: translateInvite(language, 'linkDetail.config.asked.nickname') }] : []),
          ...(policy.requireEmail ? [{ row: 'email', label: translateInvite(language, 'linkDetail.config.asked.email') }] : []),
          ...(policy.requireBirthday ? [{ row: 'birthday', label: translateInvite(language, 'linkDetail.config.asked.birthday') }] : []),
        ];
  return (
    <section aria-labelledby="link-configuration" data-share-link-configuration className={CARD_CLASS} style={SECTION_CARD_STYLE}>
      <h2 id="link-configuration" className={`${TITLE_CLASS} ${SECTION_BRAND_INK}`}>
        {translateInvite(language, 'linkDetail.config.title')}
      </h2>
      {policy === null ? (
        <p aria-busy="true" className="text-caption" style={{ color: INK_2 }}>
          {translateInvite(language, 'linkDetail.config.pending')}
        </p>
      ) : (
        <>
          <h3 className={SUB_TITLE_CLASS} style={{ color: INK_2 }}>
            {translateInvite(language, 'linkDetail.config.rights')}
          </h3>
          <ul data-share-link-config-rights className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <RightMark language={language} label={translateInvite(language, 'linkDetail.rights.messages')} granted={policy.allowAnonymousMessages} />
            <RightMark language={language} label={translateInvite(language, 'linkDetail.rights.images')} granted={policy.allowAnonymousImages} />
            <RightMark language={language} label={translateInvite(language, 'linkDetail.rights.files')} granted={policy.allowAnonymousFiles} />
            <RightMark language={language} label={translateInvite(language, 'linkDetail.rights.history')} granted={policy.allowViewHistory} />
          </ul>
          <h3 className={SUB_TITLE_CLASS} style={{ color: INK_2 }}>
            {translateInvite(language, 'linkDetail.config.entry')}
          </h3>
          <dl>
            <ConfigRow row="account" label={translateInvite(language, 'linkDetail.config.account')}>
              {translateInvite(language, policy.requireAccount ? 'linkDetail.config.account.required' : 'linkDetail.config.account.optional')}
            </ConfigRow>
            {asked.map((field) => (
              <ConfigRow key={field.row} row={field.row} label={field.label}>
                {translateInvite(language, 'linkDetail.config.account.required')}
              </ConfigRow>
            ))}
          </dl>
          <h3 className={SUB_TITLE_CLASS} style={{ color: INK_2 }}>
            {translateInvite(language, 'linkDetail.config.limits')}
          </h3>
          <dl>
            <ConfigRow row="concurrent" label={translateInvite(language, 'linkDetail.config.concurrent')}>
              {policy.maxConcurrentUsers === null
                ? translateInvite(language, 'linkDetail.config.unlimited')
                : translateInvite(language, 'linkDetail.config.concurrent.value', { count: format.format(policy.maxConcurrentUsers) })}
            </ConfigRow>
          </dl>
          <h3 className={SUB_TITLE_CLASS} style={{ color: INK_2 }}>
            {translateInvite(language, 'linkDetail.config.languages')}
          </h3>
          <p data-share-link-config-languages className="text-body font-semibold" style={{ color: INK }}>
            {policy.allowedLanguages.length === 0 ? translateInvite(language, 'linkDetail.config.languages.all') : list.format(policy.allowedLanguages.map(endonymOf))}
          </p>
        </>
      )}
    </section>
  );
}
