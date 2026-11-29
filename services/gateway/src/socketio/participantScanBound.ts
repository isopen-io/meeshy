/**
 * L'adaptateur qui sépare les DEUX façons dont une lecture bornée de
 * participants peut être incomplète — extrait de `translationReaders.ts`, dont
 * il était privé, par #20918.
 *
 * `scanLiveParticipants` (`conversationAudienceRooms.ts`) est le site unique de
 * la borne, de la sonde `cap + 1`, du journal de troncature et du verdict de
 * complétude. Il ne LÈVE jamais : une panne et une troncature en sortent par la
 * MÊME valeur, `complete: false`. C'est juste pour le site de la borne — les
 * deux sont bien « je n'ai pas tout vu » — et c'est insuffisant pour un
 * appelant, parce que les deux ne s'arbitrent pas pareil :
 *
 * - une **troncature** est une RÉPONSE : la lecture a nommé des lignes, elles
 *   sont vraies, il en manque. L'appelant peut servir ce qu'il a, ou refuser —
 *   c'est sa décision, et elle dépend de ce que sa charge coûte.
 * - une **panne** n'est pas une réponse : elle LÈVE, parce que ses appelants la
 *   NOMMENT par leur propre `onError` et que c'est leur seul diagnostic. La
 *   convertir en « audience vide » les priverait de lui, et un `warn` d'un
 *   module que personne ne regarde ne remplace pas une cause remontée.
 *
 * ## Pourquoi il vit ici et plus chez `translationReaders`
 *
 * Il avait UN appelant, et un idiome à un appelant ne garde pas une règle : il
 * documente qu'un site l'applique (§ « La forme OUTILLÉE de la question » du
 * `CLAUDE.md` de la passerelle). `readerSignedTargets` est le second, et sa
 * lecture était NUE — sans `take`, donc sans borne, sans sonde et sans verdict —
 * précisément parce que rien d'importable ne portait cette distinction.
 */
import type { LiveParticipantScan, ParticipantScanOptions } from './conversationAudienceRooms';

export async function boundedParticipantRead<Row>(
  read: (options: ParticipantScanOptions) => Promise<LiveParticipantScan<Row>>,
  scanLabel: string,
  cap: number | undefined,
): Promise<LiveParticipantScan<Row>> {
  const failures: unknown[] = [];
  const scan = await read({
    scanLabel,
    ...(cap === undefined ? {} : { cap }),
    onError: (error) => failures.push(error),
  });
  if (failures.length > 0) throw failures[0];
  return scan;
}
