import type { ReactNode } from 'react';

import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshyChipRow } from '@/components/kit/meeshy-chip-row';
import { MeeshyMeter } from '@/components/kit/meeshy-meter';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { MeeshyTicket } from '@/components/kit/meeshy-ticket';
import { translate } from '@/lib/i18n-catalog';
import { translateLinkFamilies, type PlainLinkFamiliesKey } from '@/lib/i18n-link-families-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { CREATED_FAMILIES, type CreatedFamily, type CreatedLinkFilter, type CreatedLinkTarget, type CreatedLinkTicket } from '@/lib/links/created-list';
import { addressHost } from '@/lib/links/hub-face';
import { impact } from '@/lib/view/haptics';
import { FamilySkeleton, HUB_FAMILIES, LINK_FAMILIES, LinkFamilyCard } from '@/routes/link-families-parts';
import { LinksLoadError, shareLinkExpiryLabel, statusLabel } from '@/routes/links-parts';
import { Link } from '@/routes/route-table';

/**
 * **« LIENS CRÉÉS »** (#19341, planche `Moi-Liens`) — une seule liste pour les quatre familles : cinq puces la
 * filtrent, un billet ouvre son lien. Retoucher la puce choisie rétablit « Tous ». Une famille choisie montre d'abord
 * sa carte (`LinkFamilyCard`) : ce qu'elle fait, sa liste complète, son « + ». Sans aucun lien, les quatre cartes
 * tiennent lieu d'état vide : elles disent quoi créer, et l'ouvrent.
 *
 * **« Tous » se lit d'abord en deux billets**, les plus récents, puis « Tout voir » ; un filtre montre toute sa famille.
 */

const PREVIEW = 2;

export type FamilyFigure = { readonly value: string; readonly caption: string };

const FIGURE: Readonly<Record<CreatedFamily, Readonly<Record<'one' | 'other', PlainLinkFamiliesKey>>>> = {
  share: { one: 'links.face.figure.joined.one', other: 'links.face.figure.joined.other' },
  tracking: { one: 'links.face.figure.clicks.one', other: 'links.face.figure.clicks.other' },
  community: { one: 'links.face.figure.members.one', other: 'links.face.figure.members.other' },
  affiliate: { one: 'links.face.figure.signups.one', other: 'links.face.figure.signups.other' },
};

const captionOf = (language: InterfaceLanguage, family: CreatedFamily, count: number): string =>
  translateLinkFamilies(language, FIGURE[family][new Intl.PluralRules(language).select(count) === 'one' ? 'one' : 'other']);

const isFilter = (value: string | undefined): value is CreatedFamily => CREATED_FAMILIES.some((family) => family === value);

const TICKET_LINK = 'block rounded-card focus-visible:outline-2 focus-visible:outline-offset-2';

function TicketLink({ target, label, children }: { readonly target: CreatedLinkTarget; readonly label: string; readonly children: ReactNode }) {
  const common = {
    'aria-label': label,
    onClick: () => impact('light'),
    style: { outlineColor: 'var(--color-ios-brand)' },
    children,
  } as const;
  switch (target.to) {
    case 'shareLink':
      return <Link to="shareLink" params={target.params} {...common} className={`btn-press ${TICKET_LINK}`} />;
    case 'myTrackingLink':
      return <Link to="myTrackingLink" params={target.params} {...common} className={`btn-press ${TICKET_LINK}`} />;
    case 'communityLink':
      return <Link to="communityLink" params={target.params} {...common} className={`btn-press ${TICKET_LINK}`} />;
    case 'affiliateLinks':
      return <Link to="affiliateLinks" {...common} className={`btn-press ${TICKET_LINK}`} />;
  }
}

function CreatedTicket({ language, ticket }: { readonly language: InterfaceLanguage; readonly ticket: CreatedLinkTicket }) {
  const spec = LINK_FAMILIES[ticket.family];
  const format = new Intl.NumberFormat(language);
  const figure = ticket.figure === null ? null : { value: format.format(ticket.figure), caption: captionOf(language, ticket.family, ticket.figure) };
  const state = ticket.isActive ? null : statusLabel(language, false);
  const expiry = shareLinkExpiryLabel(language, ticket.expiresAt);
  const code = addressHost(ticket.url);
  const label = [ticket.title, spec.title(language), code, figure === null ? null : `${figure.value} ${figure.caption}`, state, expiry].filter((part) => part !== null).join(', ');
  const capped = ticket.maxUses !== null && ticket.figure !== null ? { value: ticket.figure, total: ticket.maxUses } : null;
  const amount = figure === null ? null : capped === null ? figure.value : `${format.format(capped.value)} / ${format.format(capped.total)}`;
  const stub =
    capped === null && expiry === null ? undefined : (
      <div className="grid gap-1.5">
        {capped === null ? null : (
          <MeeshyMeter value={capped.value} total={capped.total} label={ticket.title} {...(figure === null ? {} : { valueText: `${amount} ${figure.caption}` })} tint={spec.tint} />
        )}
        {expiry === null ? null : (
          <span className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
            {expiry}
          </span>
        )}
      </div>
    );
  return (
    <li data-created-link={ticket.id} data-created-family={ticket.family}>
      <TicketLink target={ticket.target} label={label}>
        <MeeshyTicket
          size="row"
          title={ticket.title}
          code={code}
          glyph={spec.glyph}
          tint={spec.tint}
          {...(state === null ? {} : { kind: 'struck', statusLabel: state })}
          {...(figure === null || capped !== null ? {} : { figure: figure.value, figureCaption: figure.caption })}
          {...(stub === undefined ? {} : { stub })}
        />
      </TicketLink>
    </li>
  );
}

export function LinksCreated({
  language,
  tickets,
  filter,
  onFilter,
  figureOf,
  expanded,
  onExpand,
  isPending,
  isError,
  onRetry,
  retrying = false,
}: {
  readonly language: InterfaceLanguage;
  /** Les billets du filtre choisi (`buildCreatedList`). */
  readonly tickets: readonly CreatedLinkTicket[];
  readonly filter: CreatedLinkFilter;
  readonly onFilter: (next: CreatedLinkFilter) => void;
  readonly figureOf?: ((family: CreatedFamily) => FamilyFigure | undefined) | undefined;
  /** Toute la liste de « Tous », ou ses deux billets les plus récents. */
  readonly expanded: boolean;
  readonly onExpand: () => void;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly onRetry: () => void;
  readonly retrying?: boolean;
}) {
  const title = translateLinkFamilies(language, 'links.created.title');
  const isEmpty = tickets.length === 0;
  const isFolded = !expanded && filter === 'all' && tickets.length > PREVIEW + 1;
  const shown = isFolded ? tickets.slice(0, PREVIEW) : tickets;
  const settled = !isEmpty || (!isPending && !isError);
  const cards = filter !== 'all' ? [filter] : isEmpty && settled ? HUB_FAMILIES : [];
  return (
    <section data-links-created="" className="grid min-w-0 gap-3" lang={language}>
      <MeeshySectionHeader title={title} level={2} {...(isEmpty ? {} : { count: tickets.length })} />
      <MeeshyChipRow
        label={title}
        mode="singleOrNone"
        surface="theme"
        selection={[filter]}
        chips={[{ id: 'all', title: translateLinkFamilies(language, 'links.created.all') }, ...HUB_FAMILIES.map((family) => ({ id: family, title: LINK_FAMILIES[family].title(language) }))]}
        onChange={([next]) => onFilter(isFilter(next) ? next : 'all')}
      />
      {cards.length === 0 ? null : (
        <div className="grid gap-3" {...(isEmpty && settled ? { 'data-links-created-empty': '' } : {})}>
          {cards.map((family) => (
            <LinkFamilyCard key={family} language={language} family={family} figure={figureOf?.(family)} />
          ))}
        </div>
      )}
      {!isEmpty ? (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
          {shown.map((ticket) => (
            <CreatedTicket key={`${ticket.family}:${ticket.id}`} language={language} ticket={ticket} />
          ))}
        </ul>
      ) : isPending ? (
        <div data-links-created-loading="">
          <FamilySkeleton label={translate(language, 'links.share.loading')} />
        </div>
      ) : isError ? (
        <div data-links-created-error="">
          <LinksLoadError language={language} onRetry={onRetry} retrying={retrying} />
        </div>
      ) : null}
      {isFolded ? (
        <div data-links-created-all="" className="justify-self-center">
          <MeeshyButton kind="text" size={36} tint="var(--color-ios-brand)" title={translateLinkFamilies(language, 'linkFamilies.affiliate.referrals.all')} onPress={onExpand} />
        </div>
      ) : null}
    </section>
  );
}
