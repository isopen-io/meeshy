/**
 * Un défaut du CODE n'est pas une panne de lecture : il remonte.
 *
 * **Site UNIQUE de la famille de la CAPTURE** (#23478). La règle est née sur
 * `readEvidence` (#23409) ; le repli de l'audience d'un avis la doit
 * identiquement, et une règle qu'il faut retaper à chaque site est une règle
 * qu'un site finira par ne pas avoir. Les deux appelants sont sur le même
 * chemin — la déclaration de capture — donc tout ce qui suit vaut des deux.
 *
 * **DEUX classes, et le choix des deux autres est délibéré** (second audit) :
 *
 *  - `SyntaxError` est, en Node, canoniquement levé par `JSON.parse` — donc par
 *    la DONNÉE, pas par le code. Le nommer INVERSERAIT l'intention.
 *  - `RangeError` est la classe du débordement de pile. Aucune récursion
 *    n'existe sous ce chemin aujourd'hui, et le nommer couplerait un refus
 *    fail-closed à toute récursion accidentelle future dans les cinq modules de
 *    la loi de lecture.
 *
 * **Ce que cette liste SUPPOSE, mesuré :** aucune erreur Prisma n'est un
 * `TypeError`. Les cinq classes du runtime étendent `Error`
 * (`PrismaClientInitializationError`, `…KnownRequestError`, `…RustPanicError`,
 * `…UnknownRequestError`, `…ValidationError`), la source est `provider =
 * "mongodb"` sur un `DATABASE_URL` direct — donc moteur Rust, pas de `fetch`,
 * pas de `TypeError: fetch failed` d'undici. Une réponse malformée du moteur
 * devient `…UnknownRequestError`, donc reste ABSORBÉE.
 *
 * **La réserve, écrite parce qu'elle se découvrirait autrement :** le seul
 * `TypeError` de forme DONNÉE sur ce chemin serait
 * `message.createdAt.getTime()` si `createdAt` arrivait en chaîne — ce que
 * Prisma ne fait pas, mais que `contentCaptureNotices.ts` atteint par un
 * `as unknown as CapturedMessage`, soit une affirmation et non une
 * vérification. Il
 * deviendrait un 500 là où le dépôt refusait en silence.
 *
 * **Et le coût de faire du bruit**, qu'il faut assumer : un défaut DÉTERMINISTE
 * devient une boucle de la file cliente, et elle vide le seau PLUS VITE qu'il
 * n'y paraît. `INTERNAL_ERROR` n'est pas dans la liste `isFinal` d'iOS
 * (`["UNAUTHENTICATED","VALIDATION_ERROR","NOT_A_PARTICIPANT","RATE_LIMITED","CONVERSATION_CLOSED"]`
 * plus `HTTP_4*`), donc le refus socket traverse le `catch` de
 * `sendContentCapture` et **appelle le jumeau REST** : chaque essai de file
 * dépense DEUX jetons `MESSAGE_CAPTURE`, aucun rendu (la levée précède
 * `budget.rendre`). Le seau de six est donc vidé **dès le deuxième essai**, et
 * non après le cinquième ; au-delà les appels sont refusés à la garde de budget
 * — bon marché (deux lectures) mais rejoués, `RATE_LIMITED` étant testé AVANT
 * `isFinal` sur les deux clients. **Toute capture légitime de cette fenêtre est
 * refusée.**
 *
 * « De cette FENÊTRE », pas « de cette minute » : la fenêtre de
 * `MESSAGE_CAPTURE` est alignée sur l'ÉPOQUE (#21946) alors que le recul de
 * `RetryPolicy.messageOutbox` étale la séquence sur ~30 s, donc elle peut
 * chevaucher deux fenêtres.
 *
 * Faire du bruit reste le bon choix — un défaut déguisé en « rien à annoncer »
 * perd TOUS les avis en silence — mais il coûte l'avis d'une capture sans
 * rapport, et c'est écrit ici pour que le prochain lot le sache.
 */
export const isProgrammingError = (error: unknown): boolean =>
  error instanceof TypeError || error instanceof ReferenceError;
