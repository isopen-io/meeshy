import { useCallback, useRef, useState, type RefObject } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { COMPOSER_GLYPHS } from '@/components/glyphs-composer';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { appQueryClient } from '@/lib/api/query-client';
import { refreshFeedAction } from '@/lib/api/query';
import { STORIES_QUERY_PREFIX } from '@/lib/api/stories';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { createPublicationKeyring, type PublicationKeyring } from '@/lib/stories/publication-mutation-key';
import { STUDIO_PLATE } from '@/routes/story-compose-chrome';
import { useRiseRebound } from '@/routes/studio-rebound';

/**
 * **LA PUBLICATION EN ATTENTE, VISIBLE ET ANNULABLE** (#10316) — hors ligne,
 * Publier ARME l'intention (`story-compose.tsx`) : elle attend le retour du
 * réseau dans le composer, puis part seule. L'auteur doit pouvoir la VOIR en
 * attente et la RETIRER, avant le départ comme pendant l'envoi.
 *
 *  - **armée** (`awaitingNetwork`) — l'annuler la désarme : au retour du
 *    réseau, rien ne part. Le brouillon reste, intact ;
 *  - **en vol** (`sending`) — l'annuler COUPE la requête (`cancelSignal`,
 *    transmis au transport) et arrête la séquence avant la publication
 *    suivante. Si le serveur l'avait déjà reçue, la publication EXISTE : les
 *    plateaux et le fil sont relus, le serveur fait foi — aucun état fantôme.
 *    Un rejeu du même contenu repart sous la même clé (`keyring`), et la
 *    passerelle rend la publication déjà écrite au lieu d'une seconde.
 *
 * Le démontage, lui, ne coupe jamais une requête en vol (`sendRef`, lu entre
 * deux requêtes seulement) : quitter le studio n'est pas annuler.
 */
export type StudioPendingSend = {
  readonly awaitingNetwork: boolean;
  readonly sending: boolean;
  readonly keyring: PublicationKeyring;
  readonly arm: () => void;
  readonly disarm: () => void;
  /** L'envoi commence : rend le signal que l'annulation abandonne. */
  readonly begin: () => AbortSignal;
  /** L'envoi de CE signal a rendu son issue — plus rien à annuler. Un envoi
   * annulé qui rend la sienne APRÈS qu'un nouveau a commencé ne touche pas au
   * nouveau. */
  readonly settle: (signal: AbortSignal) => void;
  readonly cancel: () => void;
};

export function useStudioPendingSend(params: {
  readonly sendRef: RefObject<AbortController | null>;
  /** Rend la capsule à Publier (`publishing`, la progression). */
  readonly release: () => void;
}): StudioPendingSend {
  const [awaitingNetwork, setAwaitingNetwork] = useState(false);
  const [sending, setSending] = useState(false);
  const [keyring] = useState(() => createPublicationKeyring());
  const cancelRef = useRef<AbortController | null>(null);
  const { sendRef, release } = params;

  const arm = useCallback(() => setAwaitingNetwork(true), []);
  const disarm = useCallback(() => setAwaitingNetwork(false), []);
  const begin = useCallback((): AbortSignal => {
    const controller = new AbortController();
    cancelRef.current = controller;
    setAwaitingNetwork(false);
    setSending(true);
    return controller.signal;
  }, []);
  const settle = useCallback((signal: AbortSignal) => {
    if (cancelRef.current?.signal !== signal) return;
    cancelRef.current = null;
    setSending(false);
  }, []);
  const cancel = useCallback(() => {
    const inFlight = cancelRef.current;
    cancelRef.current = null;
    setAwaitingNetwork(false);
    setSending(false);
    if (inFlight === null) return;
    inFlight.abort();
    sendRef.current?.abort();
    release();
    void appQueryClient.invalidateQueries({ queryKey: STORIES_QUERY_PREFIX }).catch(() => undefined);
    void refreshFeedAction().catch(() => undefined);
  }, [sendRef, release]);

  return { awaitingNetwork, sending, keyring, arm, disarm, begin, settle, cancel };
}

const BAND = `${STUDIO_PLATE} studio-plaque-rise flex items-center gap-3 rounded-2xl px-4 py-1 text-caption`;

/** Le retrait d'une publication armée ou en vol (#25401) : un bouton rond du
 * kit, posé dans la rangée du socle à côté de la capsule qui porte l'état —
 * jamais une plaque qui ne contiendrait que lui. */
export function StudioPendingCancel({ lang, pending }: { readonly lang: InterfaceLanguage; readonly pending: Pick<StudioPendingSend, 'awaitingNetwork' | 'sending' | 'cancel'> }) {
  const rebound = useRiseRebound(pending.awaitingNetwork || pending.sending);
  if (!pending.awaitingNetwork && !pending.sending) return null;
  return (
    <MeeshyGlassButton
      label={translate(lang, 'story.studio.pending.cancel')}
      glyph={<GlyphSvg glyph={COMPOSER_GLYPHS.x} size={18} />}
      onPress={pending.cancel}
      size={44}
      tone="theme"
      kind="destructive"
      className={`btn-press shrink-0 ${rebound}`}
      data={{ 'data-studio-cancel-send': '', 'data-studio-pending': pending.sending ? 'sending' : 'awaiting' }}
    />
  );
}

/** L'état d'une publication armée ou en vol, pour le lecteur d'écran : la
 * capsule Publier le peint, elle n'est pas une région vivante. */
export function StudioPendingStatus({ pending, label }: { readonly pending: Pick<StudioPendingSend, 'awaitingNetwork' | 'sending'>; readonly label: string }) {
  return (
    <p className="sr-only" role="status" data-studio-pending-status>
      {pending.awaitingNetwork || pending.sending ? label : ''}
    </p>
  );
}

/** Le bandeau du SOCLE, juste au-dessus de la rangée Publier (#25401) : hors
 * ligne sans rien d'armé, il le dit ; une publication armée ou en vol n'y
 * paraît pas, son retrait est dans la rangée ; une publication NON
 * ENVOYÉE d'une session précédente (#13416), et son abandon — la reprise
 * est Publier, réarmé sur son choix ; hors ligne, cette même plaque dit
 * aussi l'absence de réseau, seule voix puisque la pastille se tait sur le
 * studio (#25509) ; un appareil
 * qui ne garde pas les médias (navigation privée, quota), dit tant qu'il y en
 * a. */
export function StudioPendingBand(props: {
  readonly lang: InterfaceLanguage;
  readonly online: boolean;
  readonly pending: Pick<StudioPendingSend, 'awaitingNetwork' | 'sending'>;
  readonly unsent?: { readonly discard: () => void } | null;
  readonly volatile?: boolean;
}) {
  const { awaitingNetwork, sending } = props.pending;
  const cancellable = awaitingNetwork || sending;
  const unsent = cancellable ? null : (props.unsent ?? null);
  if (unsent !== null) {
    return (
      <MeeshyGlass tone="theme" role="status" data-studio-unsent {...(props.online ? {} : { 'data-studio-offline': '' })} className={BAND} style={{ color: 'var(--color-ios-ink)' }}>
        <p className="min-w-0 flex-1">{translate(props.lang, props.online ? 'story.studio.unsent' : 'story.studio.unsent.offline')}</p>
        <button type="button" data-studio-unsent-discard onClick={unsent.discard} className="btn-press min-h-11 min-w-11 shrink-0 font-semibold" style={{ color: 'var(--color-danger)' }}>
          {translate(props.lang, 'story.studio.unsent.discard')}
        </button>
      </MeeshyGlass>
    );
  }
  if (cancellable) return null;
  const volatile = props.volatile === true && props.online;
  if (props.online && !volatile) return null;
  return (
    <MeeshyGlass
      tone="theme"
      role="status"
      {...(volatile ? { 'data-studio-volatile': '' } : { 'data-studio-offline': '' })}
      className={BAND}
      style={{ color: 'var(--color-ios-ink)' }}
    >
      <p className="min-w-0 flex-1">{translate(props.lang, volatile ? 'story.studio.volatile' : 'story.studio.offline')}</p>
    </MeeshyGlass>
  );
}
