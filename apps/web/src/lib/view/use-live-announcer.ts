import { useCallback, useEffect, useRef, useState } from 'react';

/** MÊME DURÉE que l'ancien `actionNotice` de `useMessageMenu` avant
 * l'unification — « Message copié » de la capture cible tient 1,5 s.
 *
 * EXPORTÉE pour que son témoin puisse l'ÉPINGLER (« la durée du produit est
 * bien 1,5 s ») sans avoir à l'ATTENDRE : attendre 1,5 s en horloge réelle
 * laissait un minuteur en vol après la dernière assertion, et sous charge le
 * `setText` d'expiration retombait hors de tout `act()` — voir #5888. */
export const ANNOUNCEMENT_DURATION_MS = 1500;

/**
 * LE SILENCE EST UNE VALEUR, pas deux états à tenir d'accord : texte vide et
 * ton neutre voyagent ensemble, sinon une encre d'erreur survivrait au texte
 * qu'elle qualifiait.
 *
 * **La MÊME référence à chaque expiration** : React ABANDONNE le rendu quand
 * l'état ne change pas, donc une pastille déjà éteinte ne réveille personne
 * (Zero Unnecessary Re-render). Le chemin d'ANNONCE, lui, compose un objet
 * neuf — et c'est voulu : deux échecs identiques à la suite doivent se
 * ré-ÉNONCER, là où l'état `string` d'avant les confondait en silence.
 */
const SILENT = { text: '', tone: 'neutral', quiet: false } as const;

/**
 * **CE QUE L'ANNONCE VAUT, pas seulement ce qu'elle dit** (revue #7083, défaut
 * majeur 3) — un geste REFUSÉ par la passerelle défaisait son état optimiste
 * et ne laissait AUCUNE trace : le bouton revenait à « Ajouter », sans un mot.
 * Le texte de l'échec existait pourtant déjà (`ANNOUNCE[kind].failed`) ; il
 * n'avait ni voix visible, ni encre qui le distingue d'un succès.
 *
 * Le ton voyage AVEC le texte parce qu'il en est une propriété : deux états
 * séparés se désynchroniseraient à la première annonce qui en chasse une
 * autre, et c'est exactement ce que ce hook a été écrit pour empêcher.
 */
export type AnnouncementTone = 'neutral' | 'error';

/**
 * `toast` se voit et se dit ; `quiet` se dit seulement. `ambient` se dit
 * seulement ET CÈDE LA PLACE (#26868) : personne ne l'a demandée (la fin d'un
 * chargement), elle n'efface donc jamais une annonce encore dite. Vide, elle
 * retire la précédente annonce ambiante.
 */
export type AnnouncementPresentation = 'toast' | 'quiet' | 'ambient';

export type Announcer = {
  /** Le texte À LIRE en ce moment — `''` hors annonce, jamais `undefined` :
   * l'hôte le pose tel quel dans son UNIQUE région `role="status"`. */
  readonly text: string;
  /** L'encre de l'annonce COURANTE — `'neutral'` hors annonce. */
  readonly tone: AnnouncementTone;
  readonly quiet: boolean;
  /** Pose une annonce et réarme son propre effacement — voir le doc-comment
   * ci-dessous : n'importe quelle source peut appeler, la DERNIÈRE gagne.
   * Le ton est optionnel : une annonce qui ne dit pas le sien est neutre. */
  readonly announce: (message: string, tone?: AnnouncementTone, presentation?: AnnouncementPresentation) => void;
};

/**
 * LA RÉGION LIVE UNIQUE DU FIL (revue #5814, défaut majeur 9) — avant ce
 * hook, `useSend` (« Message envoyé » / « Message non envoyé ») et
 * `useMessageMenu` (« Message copié », refus de réaction, « Message
 * protégé »…) portaient chacun son PROPRE état, combinés dans
 * `routes/thread.tsx` par `announcement || messageMenu.actionNotice`. Deux
 * défauts dans ce seul `||` :
 *
 *  1. `useSend.announcement` n'était JAMAIS remis à `''` — un premier envoi
 *     réussi le fixait à « Message envoyé » pour le RESTE DE LA SESSION,
 *     masquant tout `actionNotice` derrière lui (mesuré, `recette6.mjs`) ;
 *  2. même corrigé, la source de GAUCHE aurait toujours gagné sur celle de
 *     DROITE dans la même image — un choix arbitraire entre deux annonces
 *     indépendantes, jamais « la plus récente ».
 *
 * CE HOOK REMPLACE LES DEUX ÉTATS PAR UN SEUL, possédé par l'hôte
 * (`routes/thread.tsx`) et passé en paramètre à `useSend`/`useMessageMenu` :
 * `announce()` REMPLACE inconditionnellement le texte affiché et réarme son
 * propre minuteur de {@link ANNOUNCEMENT_DURATION_MS} — la dernière source à
 * appeler est donc TOUJOURS celle qu'un lecteur d'écran entend, quelle
 * qu'elle soit. Aucune fusion à écrire ailleurs : un seul possesseur d'état,
 * jamais une seconde loi de préséance.
 *
 * `durationMs` n'existe que pour les TÉMOINS, et sa valeur par défaut est la
 * seule employée en production — aucun appelant ne la passe (`thread.tsx:233`
 * est l'unique site). Elle évite qu'un témoin ait à laisser courir 1,5 s
 * d'horloge réelle : c'est ce minuteur en vol après la dernière assertion qui
 * produisait, sous charge, une mise à jour d'état hors `act()` puis une
 * exception du scheduler React APRÈS le démontage de happy-dom (#5888).
 */
export function useLiveAnnouncer(durationMs: number = ANNOUNCEMENT_DURATION_MS): Announcer {
  const [current, setCurrent] = useState<{ readonly text: string; readonly tone: AnnouncementTone; readonly quiet: boolean }>(SILENT);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Une annonce demandée est encore dite : lu au moment de l'appel, avant le rendu. */
  const holdsRef = useRef(false);
  /** `announce` est une fermeture DISTRIBUÉE : l'hôte la remet à ses sources
   * (`useSend`, `useMessageMenu`, `use-admin-action`…), et une promesse en vol
   * la tient encore après que l'écran a changé. Le nettoyage de démontage ne
   * peut rien contre un appel qui n'a pas encore eu lieu — d'où ce drapeau,
   * qui rend l'entrée elle-même inerte. */
  const mountedRef = useRef(true);

  const announce = useCallback(
    (message: string, tone: AnnouncementTone = 'neutral', presentation: AnnouncementPresentation = 'toast') => {
      if (!mountedRef.current) return;
      const ambient = presentation === 'ambient';
      if (ambient && holdsRef.current) return;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      holdsRef.current = !ambient;
      setCurrent({ text: message, tone, quiet: presentation !== 'toast' });
      timerRef.current = setTimeout(() => {
        holdsRef.current = false;
        setCurrent(SILENT);
      }, durationMs);
    },
    [durationMs],
  );

  /** NI LE MINUTEUR NI L'ENTRÉE NE SURVIVENT AU DÉMONTAGE — deux portes, pas
   * une (#22298).
   *
   * Le `clearTimeout` ferme celle de l'EXPIRATION : sans lui, un
   * `setCurrent(SILENT)` tardif (l'écran change avant les 1,5 s) appelle un
   * `setState` sur un composant disparu.
   *
   * Le drapeau ferme celle de l'ANNONCE, et elle était restée ouverte : une
   * source dont la promesse se résout trop tard appelait `setCurrent` **et
   * réarmait un minuteur que ce nettoyage, déjà joué, ne verrait jamais**. La
   * rétention que le paragraphe ci-dessus déclare interdite entrait donc par
   * la porte voisine — mesuré sur « Tests · web » (runs 47633678199,
   * 47659054578 : `0 fail, 1 error`, RC=1, et un témoin innocent d'un autre
   * fichier emporté par le rendu abandonné).
   *
   * Une annonce est une parole adressée à une région `role="status"` qui
   * n'existe plus : la jeter est la seule issue juste, et la jeter ICI
   * dispense les quarante hôtes d'y penser (CLAUDE.md § 12 — la complexité se
   * paie dans le code).
   *
   * **LE DRAPEAU SE RÉARME DANS LE CORPS, et ce n'est pas une précaution** :
   * `main.tsx` monte l'application sous `<StrictMode>`, qui joue délibérément
   * MONTAGE → NETTOYAGE → REMONTAGE sur chaque effet. Un drapeau posé à
   * `false` et jamais relevé resterait `false` pour le reste de la session —
   * `announce` inerte sur un composant vivant, et plus un lecteur d'écran
   * n'entendrait ni « Message envoyé », ni « Message copié », ni un seul refus,
   * sur les quarante hôtes à la fois. Un défaut PIRE que l'erreur de CI qu'on
   * vient de corriger. */
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  return { text: current.text, tone: current.tone, quiet: current.quiet, announce };
}
