import { useEffect, useMemo, useRef, useState } from 'react';

import { releasePreviewUrl } from '@/lib/send/attachment-preview-url';
import { addPendingAttachment, fileSignature, isMemoryOnly, type PendingAttachment } from '@/lib/send/attachments';
import { isProtectedComposition, type ComposeProtection } from '@/lib/send/compose-protection';
import type { DraftPiecesOutcome, DraftPiecesStore } from '@/lib/send/draft-pieces';

/**
 * **LES PIÈCES DU BROUILLON, CÔTÉ COMPOSEUR** (#24425) — le composeur possède
 * `pending` ; ce port lit et range ce qui s'y trouve, sous UNE liaison
 * (lecteur, conversation). L'hôte le fabrique (`useDraftPiecesPort`), le
 * composeur le consomme (`useDraftPieces`) : sans port, rien n'est lu ni rangé.
 */
export type DraftPiecesPort = {
  /** (lecteur, conversation) — quand elle change, les pièces en mémoire de l'ancienne liaison sont lâchées. */
  readonly binding: string;
  readonly load: () => Promise<readonly PendingAttachment[]>;
  readonly save: (pieces: readonly PendingAttachment[], protection: ComposeProtection) => Promise<DraftPiecesOutcome>;
};

/** Les pièces reprises passent EN TÊTE, avant ce qu'on a choisi pendant la lecture ; un doublon ne revient pas, la borne tient. */
function withRestored(restored: readonly PendingAttachment[], current: readonly PendingAttachment[]): readonly PendingAttachment[] {
  const present = new Set(current.map((piece) => fileSignature(piece.file)));
  const fresh = restored.filter((piece) => !present.has(fileSignature(piece.file)));
  return [...fresh, ...current].reduce<readonly PendingAttachment[]>((list, piece) => addPendingAttachment(list, piece), []);
}

const NOTHING: readonly PendingAttachment[] = [];

const selectionKey = (pieces: readonly PendingAttachment[]): string => pieces.map((piece) => fileSignature(piece.file)).join('\u0001');

/** Ce que le disque porte après une écriture : la sélection rangée, rien (gardée, trop lourde), ou l'inconnu (rien d'écrit). */
function diskAfter(outcome: DraftPiecesOutcome, key: string): string | null {
  if (outcome === 'kept') return key;
  if (outcome === 'unavailable') return null;
  return selectionKey(NOTHING);
}

/**
 * Reprend les pièces rangées UNE fois par liaison, puis range chaque sélection.
 *
 * - **Rien ne se range avant que la lecture ait rendu** : la sélection vide du
 *   montage effacerait sinon le brouillon qu'on s'apprête à relire.
 * - **Une liaison qui change, ou qui cesse** (un autre compte prend l'onglet, #19626) lâche
 *   les pièces en mémoire, et leurs vignettes avec : elles ne se montrent ni ne
 *   se rangent sous l'autre. Celles de l'ancien lecteur restent sous SA clé.
 * - **Une pièce sortie du Kernel ne se range jamais** (`memoryOnly`, #24421) :
 *   elle vit en mémoire et part avec l'onglet.
 * - **Ce qui ne tient pas est DIT** (`onNotKept`) ; le texte, rangé ailleurs, reste.
 * - **Relire ne réécrit rien** : une sélection identique à ce que le disque
 *   porte ne repart pas — sauf protection armée ou port neuf (régime servi
 *   changé), qui doivent pouvoir l'effacer.
 * - **Seul le DERNIER rangement parle** : un rangement dépassé qui s'achève ne
 *   dit plus ce que le disque porte (une pièce retirée entre-temps
 *   ressusciterait au rechargement), ni un refus qui ne vaut plus.
 * - **Une lecture qui ne rend rien ne re-rend rien** : le composeur ne repasse
 *   que s'il a une sélection à ranger.
 */
export function useDraftPieces(params: {
  readonly port: DraftPiecesPort | undefined;
  readonly pending: readonly PendingAttachment[];
  readonly setPending: (update: (current: readonly PendingAttachment[]) => readonly PendingAttachment[]) => void;
  readonly protection: ComposeProtection;
  readonly onNotKept: () => void;
}): void {
  const { port, setPending, protection } = params;
  const pending = useMemo(() => (params.pending.some(isMemoryOnly) ? params.pending.filter((piece) => !isMemoryOnly(piece)) : params.pending), [params.pending]);
  /* La liaison dont la lecture a rendu — une REF, remise à zéro dans le même tour que le changement de
     liaison : un état n'y serait visible qu'au rendu suivant, et l'effet de rangement de ce tour-ci
     effacerait le brouillon d'un lecteur revenu avant que l'autre ait lu. L'état ne sert qu'à relancer. */
  const restoredFor = useRef<string | null>(null);
  const [restoredTick, setRestoredTick] = useState(0);
  const boundTo = useRef<string | null>(null);
  /* Ce que le disque porte, selon la dernière lecture ou écriture, et sous quel port : relire ne réécrit
     rien, mais un port neuf (la conversation passée e2ee) rejuge ce qui est rangé. `null` : inconnu. */
  const onDisk = useRef<string | null>(null);
  const judgedBy = useRef<DraftPiecesPort | undefined>(undefined);
  /* Le numéro du dernier rangement demandé : un rangement dépassé (ou d'une autre liaison) qui s'achève se tait. */
  const latestSave = useRef(0);
  const notKept = useRef(params.onNotKept);
  notKept.current = params.onNotKept;
  const protectionRef = useRef(protection);
  protectionRef.current = protection;
  const pendingNow = useRef(params.pending);
  pendingNow.current = params.pending;
  const binding = port?.binding;

  /* Le composeur part : une pièce du Kernel n'est rangée nulle part, son contenu en clair s'oublie avec lui. */
  useEffect(() => () => pendingNow.current.filter(isMemoryOnly).forEach((piece) => releasePreviewUrl(piece.localId)), []);

  useEffect(() => {
    if (boundTo.current !== null && boundTo.current !== binding) {
      pendingNow.current.forEach((piece) => releasePreviewUrl(piece.localId));
      setPending(() => NOTHING);
    }
    boundTo.current = binding ?? null;
    restoredFor.current = null;
    onDisk.current = null;
    latestSave.current += 1;
    if (port === undefined) return undefined;
    let live = true;
    port
      .load()
      .catch(() => NOTHING)
      .then((restored) => {
        if (!live) return;
        onDisk.current = selectionKey(restored);
        judgedBy.current = port;
        restoredFor.current = port.binding;
        if (restored.length > 0) setPending((current) => withRestored(restored, current));
        else if (pendingNow.current.length > 0) setRestoredTick((tick) => tick + 1);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relu par LIAISON, jamais quand l'hôte reconstruit le port.
  }, [binding]);

  const shielded = isProtectedComposition(protection);
  useEffect(() => {
    if (port === undefined || restoredFor.current !== port.binding) return;
    const key = selectionKey(pending);
    if (!shielded && key === onDisk.current && port === judgedBy.current) return;
    onDisk.current = null;
    judgedBy.current = port;
    latestSave.current += 1;
    const ticket = latestSave.current;
    void port
      .save(pending, protectionRef.current)
      .catch((): DraftPiecesOutcome => 'unavailable')
      .then((outcome) => {
        if (ticket !== latestSave.current) return;
        onDisk.current = diskAfter(outcome, key);
        if (outcome === 'too-heavy') notKept.current();
      });
  }, [port, restoredTick, pending, shielded]);
}

/** Le magasin est chargé au premier brouillon : le fil n'en paie rien à sa première peinture. */
const loadDraftPiecesStore = (): Promise<DraftPiecesStore> => import('@/lib/send/draft-pieces-instance').then((module) => module.draftPieces);

/**
 * LE PORT DU FIL (#24425) — la clé est celle des brouillons de texte : la portée
 * du lecteur (`u_<id>`) et la conversation OUVERTE ; son régime servi voyage
 * jusqu'à la garde. Sans conversation résolue, aucun port : rien n'est lu.
 */
export function useDraftPiecesPort(params: {
  readonly scope: string;
  readonly conversationId: string | undefined;
  readonly encryptionMode?: string | null | undefined;
  readonly store?: () => Promise<DraftPiecesStore>;
}): DraftPiecesPort | undefined {
  const { scope, conversationId } = params;
  const encryptionMode = params.encryptionMode ?? null;
  const store = params.store ?? loadDraftPiecesStore;
  return useMemo(() => {
    if (conversationId === undefined) return undefined;
    return {
      binding: `${scope}\u0000${conversationId}`,
      load: () => store().then((pieces) => pieces.load(scope, conversationId, { servedMode: encryptionMode })),
      save: (pending, protection) => store().then((pieces) => pieces.save(scope, conversationId, pending, { protection, servedMode: encryptionMode })),
    };
  }, [store, scope, conversationId, encryptionMode]);
}
