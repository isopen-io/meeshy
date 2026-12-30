import { useQuery } from '@tanstack/react-query';
import { useCallback, useState, type ReactNode } from 'react';

import { MeeshyCodePlate } from '@/components/kit/meeshy-code-card';
import { MeeshyLabeledAction } from '@/components/kit/meeshy-labeled-action';
import { MeeshyTicket } from '@/components/kit/meeshy-ticket';
import { affiliateLinkUrl } from '@/lib/api/affiliate-tokens';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { myReferralCodeQueryOptions } from '@/lib/api/referral-code';
import { translate } from '@/lib/i18n-catalog';
import { translateLinkFamilies, type PlainLinkFamiliesKey } from '@/lib/i18n-link-families-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { copyLinkText } from '@/lib/links/link-copy';
import type { UrlSharing } from '@/lib/links/use-url-sharing';
import { portailDuNavigateur } from '@/lib/view/invitation';
import { AFFILIATE_TINT } from '@/routes/link-families-parts';
import { LinksCodeSheet } from '@/routes/links-code-sheet';
import { LinksGlyph } from '@/routes/links-parts';
import { QR_GLYPH } from '@/routes/links-profile-ticket';
import { LinksSectionStates } from '@/routes/links-section-states';

/**
 * **LE CODE DU COMPTE** (#6585) — miroir du billet « Ton code » d'iOS
 * (`AffiliateView+Referral.swift`). « Copier » pose le code seul, celui qui se
 * colle à l'inscription ; « Partager » et le QR portent le lien qui l'y pose.
 * L'adresse se lit dans la feuille du QR : ici, elle couperait le code.
 */
export function AffiliateCode({
  language,
  enabled,
  sharing,
}: {
  readonly language: InterfaceLanguage;
  readonly enabled: boolean;
  readonly sharing: UrlSharing;
}) {
  const query = useQuery({ ...myReferralCodeQueryOptions(apiDeps), enabled }, appQueryClient);
  const { announce } = sharing.announcer;
  const [enlarged, setEnlarged] = useState(false);
  const t = (key: PlainLinkFamiliesKey) => translateLinkFamilies(language, key);
  const copy = useCallback(
    (code: string) => {
      void copyLinkText(code, portailDuNavigateur()).then((outcome) =>
        outcome === 'copied'
          ? announce(translateLinkFamilies(language, 'linkFamilies.affiliate.code.copied'))
          : announce(translateLinkFamilies(language, 'linkFamilies.affiliate.code.copyFailed'), 'error'),
      );
    },
    [announce, language],
  );
  const code = query.data;
  if (code === undefined) {
    return (
      <LinksSectionStates
        language={language}
        name="referral-code"
        isPending={query.isPending}
        isError={query.isError}
        hasData={false}
        errorTitle={t('linkFamilies.affiliate.code.error')}
        retrying={query.isFetching}
        onRetry={() => void query.refetch()}
      >
        {null}
      </LinksSectionStates>
    );
  }
  const url = affiliateLinkUrl(sharing.origin, code);
  const title = t('linkFamilies.affiliate.code.title');
  const action = (name: string, button: ReactNode) => (
    <span data-referral-code-action={name} style={{ display: 'contents' }}>
      {button}
    </span>
  );
  return (
    <section data-referral-code="" aria-label={title}>
      <MeeshyTicket
        size="hero"
        tint={AFFILIATE_TINT}
        title={title}
        code={code}
        codeTinted
        trailing={<MeeshyCodePlate payload={url} label={t('linkFamilies.affiliate.code.qr')} side={72} />}
        stub={
          <div style={{ display: 'flex', gap: 4, justifyContent: 'space-around' }}>
            {action('copy', <MeeshyLabeledAction tone="theme" title={translate(language, 'links.detail.copy')} label={t('linkFamilies.affiliate.code.copy')} glyph={<LinksGlyph name="copy" size={20} />} onPress={() => copy(code)} />)}
            {action('code', <MeeshyLabeledAction tone="theme" title={t('links.face.profile.code')} label={t('linkFamilies.affiliate.code.qrOpen')} glyph={QR_GLYPH} onPress={() => setEnlarged(true)} />)}
            {action('share', <MeeshyLabeledAction tone="theme" title={translate(language, 'links.detail.share')} label={t('linkFamilies.affiliate.share')} glyph={<LinksGlyph name="export" size={20} />} onPress={() => sharing.share('Meeshy', url)} />)}
          </div>
        }
      />
      {enlarged ? <LinksCodeSheet language={language} url={url} label={t('linkFamilies.affiliate.code.qr')} onClose={() => setEnlarged(false)} /> : null}
    </section>
  );
}
