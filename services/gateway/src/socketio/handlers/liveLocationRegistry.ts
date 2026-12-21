import type { MeeshyIOServer as SocketIOServer } from '../typed-socket';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import type { LocationLiveStoppedEventData } from '@meeshy/shared/types/socketio-events';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { guardedTimeout } from '../../utils/guarded-timer.js';
import {
  liveWireSessionsOf,
  writeLiveLocationSessions,
  type LiveLocationSessionSource,
} from '../liveLocationDeviceRegistry';
import { sessionKey } from './liveLocationBlockCut';

const logger = enhancedLogger.child({ module: 'LocationHandler' });

/**
 * LA PORTE D'ÉCRITURE DU REGISTRE DES PARTAGES EN DIRECT (#23983).
 *
 * Extraite de `LocationHandler` par le budget de taille (#23983), et pas
 * arbitrairement : le handler gardait déjà ce nom pour elle — « LA PORTE
 * D'ÉCRITURE du registre (#23600) : la carte, puis le miroir de la socket qui
 * héberge le partage ». Elle est la cinquième unité du découpage, après
 * `liveLocationBlockCut`, `liveLocationReplay`, `liveLocationAdmission`,
 * `liveLocationAudience` et `liveLocationVerbQueue`.
 *
 * ─── CE QU'ELLE TIENT, ET POURQUOI ELLE EST UNE UNITÉ ───────────────────────
 *
 * Deux états — la carte des sessions et les minuteries du terme — et les cinq
 * gestes qui les écrivent. **La carte fait foi** : chacune de ses écritures
 * republie, dans le sac de la socket qui héberge le partage, la projection que
 * le rattrapage SERT. Le miroir se RECALCULE depuis la carte au lieu de se
 * corriger d'un delta, si bien qu'une republication complète ne peut pas
 * dériver d'elle.
 *
 * **C'est cette propriété-là qui décide de la forme de l'extraction.** Tant que
 * la carte était un membre du handler, « `set` et `delete` sont les deux seules
 * portes » était une phrase de doc-comment : n'importe quelle méthode du
 * handler pouvait écrire `this.sessions.set(...)` sans qu'un témoin rougisse, et
 * une dérive de miroir ne rougit pas (c'est écrit dans l'en-tête que cette
 * unité remplace). Ici la carte est PRIVÉE et ne sort qu'en
 * {@link LiveLocationRegistry.sessions}, une `ReadonlyMap` : la propriété
 * devient STRUCTURELLE, et ses deux lecteurs — la coupure de blocage et le
 * rattrapage — ne peuvent plus l'écrire même par inadvertance.
 *
 * ─── L'HORLOGE TRAVERSE ─────────────────────────────────────────────────────
 *
 * `deps.now` est l'horloge du handler, et tous les chemins la lisent. Cinq
 * sites appelaient `new Date()` en direct, dont les trois FINS DE VIE d'un
 * partage : un partage ouvert sous l'horloge injectée était jugé terminé sous
 * l'horloge RÉELLE, et {@link LiveLocationRegistry.expireNow} sort sur
 * `now >= session.expiresAt`. En production les deux horloges sont la même,
 * donc rien ne se voyait ; le coût était de rendre inobservables, sous horloge
 * contrôlée, exactement les chemins dont le défaut laisse une épingle plantée
 * jusqu'à huit heures.
 */

/**
 * Le partage tel que le registre l'ÉCRIT : ce que la projection en lit, plus la
 * socket qui le porte.
 *
 * Elle est déclarée ici et non chez le handler parce que c'est le registre qui
 * décide de la propriété par socket — c'est lui qui republie le sac, et
 * `socketId` est la seule colonne dont il a besoin au-delà de la projection.
 */
export type RegistrySession = LiveLocationSessionSource & {
  /** Le socket qui a démarré CE partage — le seul dont la mort le retire. */
  readonly socketId: string;
};

export type LiveLocationRegistryDeps = {
  readonly io: SocketIOServer;
  /** Injectable pour les tests ; l'horloge murale en production. */
  readonly now: () => Date;
};

export class LiveLocationRegistry<S extends RegistrySession> {
  /**
   * **PAR PROCESSUS, ET MIROITÉE SUR LA GRAPPE DEPUIS #23600.**
   *
   * La SOURCE : elle porte le filtre d'annonce du blocage, la minuterie du
   * terme et la propriété par socket, et c'est elle que les cinq fins de vie
   * écrivent. PRIVÉE par décision — voir l'en-tête.
   */
  private readonly entries = new Map<string, S>();
  private readonly expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly deps: LiveLocationRegistryDeps) {}

  /**
   * La carte en LECTURE SEULE — ce que la coupure de blocage et le rattrapage
   * reçoivent. Le type est la garde : ils ne décident d'aucune fin de vie.
   */
  get sessions(): ReadonlyMap<string, S> {
    return this.entries;
  }

  get(key: string): S | undefined {
    return this.entries.get(key);
  }

  /**
   * Ouvre un partage et arme son terme.
   *
   * Un redémarrage remplace la session précédente : sa minuterie doit mourir
   * avec elle, sinon l'ancien terme retirerait le NOUVEAU partage.
   */
  open(session: S): void {
    const key = sessionKey(session.conversationId, session.userId);
    this.closeSilently(key);
    this.set(key, session);

    const timer = guardedTimeout({ name: 'live-location-expiry', afterMs: Math.max(0, session.expiresAt.getTime() - session.startedAt.getTime()), logger, run: () => {
      this.expiryTimers.delete(key);
      // L'entrée SURVIT à son terme, elle n'est pas supprimée ici : c'est elle
      // qui fait taire les `live-update` d'après (cf. handleLiveLocationUpdate).
      // La déconnexion du partageur est ce qui la ramasse.
      this.broadcastStopped(session);
      // #23855 — ce chemin n'écrivait RIEN : l'extinction par terme ne passe par
      // aucun `set`, donc le sac gardait la position jusqu'à la déconnexion.
      // Les deux extinctions republient la projection filtrée.
      this.publishSessionsOf(session.socketId);
    } });
    if (typeof (timer as { unref?: () => void }).unref === 'function') {
      (timer as { unref: () => void }).unref();
    }
    this.expiryTimers.set(key, timer);
  }

  /** Désarme le terme et retire l'entrée, SANS rien annoncer. */
  closeSilently(key: string): void {
    const timer = this.expiryTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.expiryTimers.delete(key);
    }
    this.delete(key);
  }

  /**
   * LA PORTE D'ÉCRITURE (#23600) : la carte, puis le miroir de la socket qui
   * héberge le partage.
   *
   * Le miroir se RECALCULE depuis la carte au lieu de se corriger d'un delta —
   * la carte fait foi, et une republication complète ne peut pas dériver d'elle.
   */
  set(key: string, session: S): void {
    this.entries.set(key, session);
    this.publishSessionsOf(session.socketId);
  }

  /**
   * Le retrait, miroir compris. Le `socketId` se lit sur l'entrée AVANT de la
   * retirer : sans lui, la republication ne saurait pas quel sac vider — et une
   * reprise par un SECOND appareil retire la session d'un socket qui n'est pas
   * celui qui a demandé l'arrêt.
   */
  delete(key: string): void {
    const session = this.entries.get(key);
    this.entries.delete(key);
    if (session) this.publishSessionsOf(session.socketId);
  }

  /**
   * Republie, dans le sac de CETTE socket, les partages que le registre lui
   * attribue — sa projection servie par le rattrapage, et rien de plus.
   *
   * La socket est cherchée dans le namespace LOCAL, et c'est correct par
   * construction : une session n'est créée que par le nœud qui porte la socket
   * du partageur. Une socket déjà disparue (déconnexion, redémarrage) n'a plus
   * de sac à tenir, et son absence du registre de l'adaptateur dit déjà qu'elle
   * ne partage plus — la propriété est STRUCTURELLE, pas réglée.
   */
  publishSessionsOf(socketId: string): void {
    const socket = this.deps.io.sockets.sockets.get(socketId);
    if (!socket) return;
    // #23855 — la projection NE PORTE QUE LES VIVANTS ; voir
    // {@link liveWireSessionsOf}, qui dit ce qu'une coordonnée éteinte coûtait.
    writeLiveLocationSessions(socket, liveWireSessionsOf(this.entries.values(), socketId, this.deps.now()));
  }

  /**
   * Avance le terme à MAINTENANT et diffuse le retrait — l'extinction, en un
   * seul geste et pour les deux fins qui l'exigent.
   *
   * Avancer le terme plutôt que supprimer l'entrée est ce qui fait tenir les
   * trois propriétés du cycle de vie sans en écrire une seule : les
   * `live-update` d'après sont tus par la borne de `handleLiveLocationUpdate`,
   * `replayLiveLocationsTo` saute l'entrée, et `handleSocketDisconnecting` la
   * ramasse en voyant qu'elle n'est plus vive — donc sans rediffuser une fin
   * déjà annoncée.
   *
   * Un partage DÉJÀ terminé est sauté : son retrait a été diffusé par la
   * minuterie, et rien n'a à l'annoncer deux fois.
   */
  expireNow(key: string, session: S, now: Date): void {
    if (now >= session.expiresAt) return;

    const timer = this.expiryTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.expiryTimers.delete(key);
    }
    this.set(key, { ...session, expiresAt: now });
    this.broadcastStopped(session);
  }

  /**
   * Diffusion À TOUTE la room, partageur inclus — la seule des quatre à ne pas
   * passer par `socket.to`. Elle porte une décision du SERVEUR (le terme est
   * atteint, ou le socket est mort), pas le geste d'un pair : le partageur doit
   * l'apprendre pour cesser d'émettre. Les clients rangent les
   * `LOCATION_LIVE_*` par `userId` de pair distant, où sa propre entrée n'existe
   * pas — un self-echo de `stopped` y est donc sans effet, et il est le seul
   * point d'accroche possible pour un client qui voudra arrêter sa minuterie.
   */
  broadcastStopped(session: Pick<RegistrySession, 'conversationId' | 'userId'>): void {
    const eventData: LocationLiveStoppedEventData = {
      conversationId: session.conversationId,
      userId: session.userId,
      stoppedAt: this.deps.now(),
    };
    // AUCUNE exclusion : une rétractation ne se filtre pas (#16745, cf.
    // `liveLocationBlockCut.ts`). C'est aussi ce qui rend cette unité tenable là
    // où elle est appelée — `handleSocketDisconnecting` est synchrone À DESSEIN
    // (dernière fenêtre où le socket est dans ses rooms), et une seule `await`
    // suffirait à laisser la diffusion partir après la sortie des rooms.
    this.deps.io.to(ROOMS.conversation(session.conversationId)).emit(
      SERVER_EVENTS.LOCATION_LIVE_STOPPED,
      eventData
    );
  }

  /** Désarme les minuteries — arrêt de la passerelle, et isolation des tests. */
  dispose(): void {
    for (const timer of this.expiryTimers.values()) clearTimeout(timer);
    this.expiryTimers.clear();
    // Les sacs se vident par la porte, pas par un `clear` qui les laisserait
    // peuplés : `dispose` sert aussi à ISOLER un témoin, où les sockets
    // survivent au handler.
    for (const key of [...this.entries.keys()]) this.delete(key);
  }
}
