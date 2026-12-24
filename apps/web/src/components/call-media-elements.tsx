import { useEffect, useRef, type MutableRefObject } from 'react';
import { useStore } from 'zustand/react';

import { callOutputStore } from '@/lib/calls/call-output';

/**
 * **UN FLUX, UN ÉLÉMENT** (#6382) — `srcObject` ne passe pas par un attribut :
 * il se pose sur l'élément, à chaque changement de flux. Les vidéos sont
 * TOUJOURS muettes : le son d'un pair joue par son `<audio>`, monté par la
 * couche d'appel quel que soit l'affichage (plein écran ou pastille), pour
 * qu'un appel réduit continue de s'entendre.
 */

export function useSrcObject<T extends HTMLMediaElement>(stream: MediaStream | null, held?: MutableRefObject<T | null>) {
  const own = useRef<T | null>(null);
  const ref = held ?? own;
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    if (element.srcObject !== stream) element.srcObject = stream;
    if (stream !== null) void element.play?.().catch(() => undefined);
  }, [stream]);
  return ref;
}

/** `fit` : `cover` remplit le cadre (un visage) ; `contain` montre TOUT (un écran partagé, #8063 — rogner un écran en cache le texte). */
export function StreamVideo({
  stream,
  mirrored,
  className,
  label,
  fit = 'cover',
  videoRef,
  member,
  self = false,
  onFirstFrame,
}: {
  readonly stream: MediaStream | null;
  readonly mirrored: boolean;
  readonly className?: string;
  readonly label?: string;
  readonly fit?: 'cover' | 'contain';
  /** L'élément tenu par qui le NOMME (#8737) : la capture du mode Effets lit MA vidéo par lui, jamais en fouillant l'écran. */
  readonly videoRef?: MutableRefObject<HTMLVideoElement | null>;
  /** À QUI est cette vidéo (#8743) : le membre montré — la capture pose chaque visage dans SA case d'un cadre. */
  readonly member?: string | undefined;
  /** Ma propre vidéo. */
  readonly self?: boolean;
  /** La première image est là : jusque-là, l'élément ne montre rien. */
  readonly onFirstFrame?: (() => void) | undefined;
}) {
  const ref = useSrcObject<HTMLVideoElement>(stream, videoRef);
  const transform = mirrored ? 'scaleX(-1)' : '';
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      aria-label={label}
      className={className}
      style={{ objectFit: fit, transform: transform === '' ? undefined : transform, backgroundColor: 'var(--color-media-backdrop)' }}
      onLoadedData={onFirstFrame}
      data-call-stream={fit}
      data-call-member={member}
      {...(self ? { 'data-call-self': '' } : {})}
      {...(mirrored ? { 'data-call-mirrored': '' } : {})}
    />
  );
}

/**
 * Sous la colonne du journal (W1), la scène ne s'arrête pas sur le fond de
 * l'écran : la même image, floutée, s'y prolonge et le verre se lit dessus.
 * Décor seulement : ni libellé, ni `data-call-stream` — une capture ne la
 * prend jamais pour une tuile.
 */
export function StageBleed({ stream, mirrored, width }: { readonly stream: MediaStream | null; readonly mirrored: boolean; readonly width: number }) {
  const ref = useSrcObject<HTMLVideoElement>(stream);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 overflow-hidden" style={{ insetInlineStart: 0, insetInlineEnd: -width }} data-call-stage-bleed="">
      <video ref={ref} autoPlay playsInline muted className="absolute inset-0 size-full object-cover blur-2xl" style={{ transform: mirrored ? 'scaleX(-1.1) scaleY(1.1)' : 'scale(1.1)' }} />
    </div>
  );
}

type SinkableAudio = HTMLAudioElement & { readonly setSinkId?: (sinkId: string) => Promise<void> };

/**
 * La sortie choisie (#8046) : chaque pair, même arrivé APRÈS le choix, sort
 * sur le même casque. `''` rend la sortie par défaut du système. Là où
 * `setSinkId` manque (Safari iOS, WebView), le sélecteur ne propose pas de
 * sortie : rien à appliquer.
 */
export function StreamAudio({ stream }: { readonly stream: MediaStream }) {
  const ref = useSrcObject<HTMLAudioElement>(stream);
  const sinkId = useStore(callOutputStore, (state) => state.sinkId);
  useEffect(() => {
    const element = ref.current as SinkableAudio | null;
    if (element === null || typeof element.setSinkId !== 'function') return;
    void element.setSinkId(sinkId ?? '').catch(() => undefined);
  }, [sinkId, ref]);
  return <audio ref={ref} autoPlay data-call-audio="" data-call-sink={sinkId ?? 'default'} />;
}
