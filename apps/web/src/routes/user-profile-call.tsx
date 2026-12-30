import { memo, useCallback, useState } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { CALLS_GLYPHS } from '@/components/glyphs-calls';
import { MeeshyActionGrid, MeeshyLabeledAction } from '@/components/kit/meeshy-labeled-action';
import { createDirectConversation } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import { callActions } from '@/lib/calls/call-actions';
import { startCallWithPerson, type CallPerson } from '@/lib/calls/call-starter';
import type { CallMedia } from '@/lib/calls/call-store';
import { primeTones } from '@/lib/calls/call-tones';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **APPELER DEPUIS UNE FICHE** (A7) — la fiche `/u/:username` a une PERSONNE,
 * pas une conversation : le direct s'ouvre (ou se retrouve) puis l'appel part
 * dedans, par la même règle que le pavé (`startCallWithPerson`, miroir
 * `CallStarter.swift`). La rangée n'est montrée qu'à un lecteur connecté,
 * jamais sur sa propre fiche ni sur un compte bloqué — l'hôte en décide.
 */

export const ProfileCallButtons = memo(function ProfileCallButtons({
  language,
  name,
  pending,
  online,
  onCall,
}: {
  readonly language: InterfaceLanguage;
  readonly name: string;
  readonly pending: CallMedia | null;
  readonly online: boolean;
  readonly onCall: (media: CallMedia) => void;
}) {
  return (
    <div data-profile-call="">
      <MeeshyActionGrid columns={{ fixed: 2 }}>
        {(['audio', 'video'] as const).map((media) => (
          <MeeshyLabeledAction
            tone="theme"
            glassTint="card"
            key={media}
            title={translate(language, media === 'video' ? 'call.action.video' : 'call.action.audio')}
            label={translate(language, media === 'video' ? 'keypad.call.video.named' : 'keypad.call.audio.named', { name })}
            glyph={media === 'video' ? <GlyphSvg glyph={CALLS_GLYPHS.videoCamera} size={22} /> : <Glyph name="phone" size={22} />}
            isPending={pending === media}
            disabled={!online || (pending !== null && pending !== media)}
            onPress={() => onCall(media)}
          />
        ))}
      </MeeshyActionGrid>
    </div>
  );
});

export function ProfileCall({
  language,
  person,
  online,
  onFailed,
}: {
  readonly language: InterfaceLanguage;
  readonly person: CallPerson;
  readonly online: boolean;
  readonly onFailed: (message: string) => void;
}) {
  const [pending, setPending] = useState<CallMedia | null>(null);
  const onCall = useCallback(
    (media: CallMedia) => {
      setPending(media);
      void startCallWithPerson({
        person,
        media,
        prime: primeTones,
        openDirect: async (participantId) => {
          const opened = await createDirectConversation(apiDeps, participantId);
          return opened.ok ? { ok: true, data: { id: opened.data.id } } : opened;
        },
        start: callActions.start,
      }).then((outcome) => {
        setPending(null);
        if (!outcome.ok) onFailed(translate(language, 'keypad.call.failed'));
      });
    },
    [language, onFailed, person],
  );
  return <ProfileCallButtons language={language} name={person.name} pending={pending} online={online} onCall={onCall} />;
}
