import { memo } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import { AUTH_GLYPHS } from '@/components/glyphs-auth';
import { InfoHintButton, InfoHintText, useInfoHint } from '@/components/info-hint';
import { MeeshyMeter } from '@/components/kit/meeshy-meter';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { appQueryClient } from '@/lib/api/query-client';
import { BATTERY_TONE_COLOR, batteryDetailOf, type BatteryDetail } from '@/lib/battery/battery-view';
import { useBatteryEntry } from '@/lib/battery/use-battery';
import { useBatteryCatalog } from '@/lib/i18n-battery-catalog';
import { translate } from '@/lib/i18n-catalog';
import { usePhoneReachabilityCatalog } from '@/lib/i18n-phone-reachability-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { phoneReachabilityDetailOf } from '@/lib/phone-reachability/phone-reachability-view';
import { usePhoneReachabilityEntry } from '@/lib/phone-reachability/use-phone-reachability';
import { useMinute } from '@/lib/view/use-minute';

/**
 * La jauge montre le niveau et sa teinte ; l'état, le mode économie et l'âge du relevé attendent derrière le (i),
 * repliés mais lus par un lecteur d'écran.
 */
function LiveBattery({ level, detail }: { readonly level: number; readonly detail: BatteryDetail }) {
  const state = useInfoHint();
  const hint = { text: [detail.headline, ...detail.lines].join(' · '), glyph: AUTH_GLYPHS.info, label: detail.headline };
  return (
    <div data-vitrine-live-battery={detail.tone} className="grid gap-1 rounded-card px-4 py-1" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <MeeshyMeter
        value={level}
        total={100}
        label={detail.headline}
        spokenValue={detail.level}
        tint={BATTERY_TONE_COLOR[detail.tone]}
        trailing={
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="text-caption font-semibold tabular-nums" style={{ color: SECTION_INK }}>
              {detail.level}
            </span>
            <InfoHintButton hint={hint} state={state} />
          </span>
        }
      />
      <InfoHintText hint={hint} state={state} className="pb-2" />
    </div>
  );
}

/**
 * **« EN DIRECT »** (#19337) — ce que son téléphone dit à cet instant, tel que la passerelle l'a servi à CE lecteur :
 * sa batterie, son téléphone injoignable. L'accès est jugé côté passerelle (Proche et Sang autorisés) ; ici on
 * OBSERVE les deux caches, sans requête. Rien de servi ⇒ aucune section : ni cadenas, ni « joignable » supposé.
 */
export const ProfileLiveSection = memo(function ProfileLiveSection({ language, userId, client = appQueryClient }: { readonly language: InterfaceLanguage; readonly userId: string; readonly client?: QueryClient }) {
  useMinute();
  const battery = useBatteryEntry(userId, client);
  const phone = usePhoneReachabilityEntry(userId, client);
  const batteryReady = useBatteryCatalog(language, battery !== null);
  const phoneReady = usePhoneReachabilityCatalog(language, phone !== null);
  const now = Date.now();
  const charge = battery === null || !batteryReady ? null : { entry: battery, detail: batteryDetailOf(battery, language, now) };
  const unreachable = phone === null || !phoneReady ? null : phoneReachabilityDetailOf(phone, language, { now });
  if (charge === null && unreachable === null) return null;
  return (
    <section data-vitrine-live="" className="grid min-w-0 gap-3">
      <MeeshySectionHeader title={translate(language, 'lensSection.label.live')} level={2} isLive />
      <div className="grid gap-2">
        {charge === null ? null : <LiveBattery level={charge.entry.level} detail={charge.detail} />}
        {unreachable === null ? null : (
          <div data-vitrine-live-phone="" className="grid gap-0.5 rounded-card px-4 py-3" style={{ backgroundColor: 'var(--color-ios-card)' }}>
            <p className="text-body font-semibold" style={{ color: SECTION_INK }}>
              {unreachable.headline}
            </p>
            {unreachable.cause === null ? null : (
              <p className="text-caption" style={{ color: SECTION_INK_2 }}>
                {unreachable.cause}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
});
