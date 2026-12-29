import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { safeAreaInsets } from './safe-area';
import { threadInsets, type ThreadEdges, type ThreadInsets } from './thread-insets';

/**
 * LE CÂBLAGE DES RÉSERVES DU DÉFILEUR (#6213) — miroir du `GeometryReader`
 * qu'iOS pose sous son composeur (`ConversationView.swift:2013-2019`,
 * `updateComposerHeight`) : la hauteur du bord bas est MESURÉE, jamais
 * supposée, parce qu'elle grandit avec le texte saisi, la bande de citation
 * et le tiroir de pièces jointes.
 *
 * La mesure initiale est posée par la CALLBACK DE RÉF, qui court au moment
 * du layout — avant la peinture : sinon la première image montrerait le fil
 * avec la réserve de repli, et il sauterait d'une centaine de pixels sous les
 * yeux du lecteur.
 *
 * L'escamotage du chrome ne rentre PAS ici, et c'est voulu : `EdgeHiddenChrome`
 * translate le composeur, il ne le redimensionne pas — `ResizeObserver` reste
 * muet, la réserve ne bouge pas, le fil ne se re-scale pas pendant le geste
 * (« le composeur garde sa hauteur mesurée », `ConversationView.swift:2026-2028`).
 *
 * **LES CÔTES SE POSENT SUR L'HÔTE, SANS RENDU (#22414).** Elles n'étaient lues
 * que par le CSS (`--thread-pad-*`, `--thread-notice-bottom`,
 * `--thread-scroll-button-bottom`, `--day-pill-top`), mais passaient par un
 * état de l'écran : chaque passage du texte à la ligne suivante re-rendait tout
 * le fil — 40 ms de script et une longue image au processeur ×4 (profil du
 * 2026-12-06), pendant que le lecteur écrit. Le crochet les écrit donc
 * directement sur `host` : à la mesure du bord bas, au changement d'encoche,
 * et après chaque rendu de l'écran (un hôte remonté, ou monté APRÈS le bord bas
 * — une réf d'enfant s'attache avant celle de son parent, les reçoit là).
 *
 * **ET LES RÉSERVES BASSES S'ARRÊTENT AUX ENFANTS DIRECTS DE L'HÔTE (#22488).**
 * Une variable est héritée : sans barrière, chaque passage à la ligne
 * recalculait le style de toutes les rangées. `thread-scene.css` les remet à
 * leur valeur initiale sur les petits-enfants ; seuls le défileur, le bouton
 * « revenir en bas » et la pastille d'avis les lisent.
 *
 * **EN RÉSUMÉ, L'EN-TÊTE EST RÉSERVÉ AUSSI (#6358).** `reserveHeader` mesure la
 * bande, dépliage compris, par le même chemin sans rendu ; ailleurs, le contenu
 * continue de passer dessous.
 */
export function useThreadInsets(
  host: { readonly current: HTMLElement | null },
  { reserveHeader }: { readonly reserveHeader: boolean },
): {
  /** À poser en `ref` sur l'élément qui occupe le bord bas (composeur, barre de sélection). */
  readonly bottomEdgeRef: (node: HTMLElement | null) => void;
} {
  /* L'encoche est lue DÈS LE PREMIER RENDU, comme l'était l'état d'avant :
     l'effet de relecture ne court qu'après la peinture. */
  const [edges] = useState<{ current: ThreadEdges }>(() => {
    const safe = safeAreaInsets();
    return { current: { bottomEdgeHeight: 0, safeAreaTop: safe.top, safeAreaBottom: safe.bottom } };
  });
  const written = useRef<{ node: HTMLElement | null; vars: string }>({ node: null, vars: '' });
  const observed = useRef<{ node: HTMLElement; observer: ResizeObserver } | null>(null);
  const header = useRef<{ node: HTMLElement; observer: ResizeObserver } | null>(null);

  const apply = useCallback(() => {
    const node = host.current;
    if (node === null) return;
    const vars = insetVars(threadInsets(edges.current));
    const signature = vars.map(([, value]) => value).join(' ');
    if (written.current.node === node && written.current.vars === signature) return;
    for (const [name, value] of vars) node.style.setProperty(name, value);
    written.current = { node, vars: signature };
  }, [host, edges]);

  const setEdges = useCallback(
    (patch: Partial<ThreadEdges>) => {
      edges.current = { ...edges.current, ...patch };
      apply();
    },
    [apply, edges],
  );

  /* L'encoche CHANGE — rotation, passage en plein écran, barre d'URL mobile
     qui se replie. Une lecture unique au montage figeait la réserve sur la
     valeur du portrait. */
  useEffect(() => {
    const reread = () => {
      const safe = safeAreaInsets();
      setEdges({ safeAreaTop: safe.top, safeAreaBottom: safe.bottom });
    };
    reread();
    window.addEventListener('resize', reread);
    window.addEventListener('orientationchange', reread);
    return () => {
      window.removeEventListener('resize', reread);
      window.removeEventListener('orientationchange', reread);
    };
  }, [setEdges]);

  /* Après CHAQUE rendu, et avant la peinture : l'hôte a pu se monter après le
     bord bas, ou être remplacé (squelette → fil). `apply` n'écrit que si
     quelque chose a changé. */
  useLayoutEffect(() => {
    const node = reserveHeader ? (host.current?.querySelector<HTMLElement>('.thread-header') ?? null) : null;
    if (header.current?.node !== node) {
      header.current?.observer.disconnect();
      const measure = () => setEdges({ topEdgeHeight: node?.offsetHeight ?? 0 });
      header.current = node === null ? null : { node, observer: new ResizeObserver(measure) };
      if (node !== null) header.current?.observer.observe(node);
      measure();
    }
    apply();
  });
  useEffect(
    () => () => {
      header.current?.observer.disconnect();
      header.current = null;
    },
    [],
  );

  const bottomEdgeRef = useCallback(
    (node: HTMLElement | null) => {
      if (observed.current !== null) {
        observed.current.observer.disconnect();
        observed.current = null;
      }
      if (node === null) {
        /* Le bord bas se DÉMONTE en Résumé Vivant : sans cette remise à zéro la
           réserve gardait la hauteur du composeur d'avant, et le Résumé
           s'ouvrait avec cent pixels de vide en bas. */
        setEdges({ bottomEdgeHeight: 0 });
        return;
      }
      /* `offsetHeight` (boîte de BORDURE) et non `contentRect` (boîte de
         CONTENU) : la racine du composeur porte `pb-safe`, donc son encoche
         vit dans son PADDING — `contentRect` l'aurait justement laissée dehors,
         et la dernière bulle serait repassée sous l'indicateur home. */
      const observer = new ResizeObserver(() => setEdges({ bottomEdgeHeight: node.offsetHeight }));
      observer.observe(node);
      observed.current = { node, observer };
      setEdges({ bottomEdgeHeight: node.offsetHeight });
    },
    [setEdges],
  );

  return { bottomEdgeRef };
}

function insetVars(insets: ThreadInsets): readonly (readonly [string, string])[] {
  return [
    ['--thread-pad-top', `${insets.top}px`],
    ['--thread-pad-bottom', `${insets.bottom}px`],
    ['--thread-notice-bottom', `${insets.noticeBottom}px`],
    ['--thread-scroll-button-bottom', `${insets.scrollButtonBottom}px`],
    ['--day-pill-top', `${insets.dayPillTop}px`],
  ];
}
