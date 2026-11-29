## 2026-11-29 — Une décision écrite est DATÉE, même quand elle n'est pas dated : sa prémisse peut avoir expiré (#20978)

**2026-11-29 · #20978 · passerelle (`broadcastReadStatus`, drain de reconnexion)**

### Ce qui s'est passé

Le doc-comment de `ReadStatusBroadcastArgs.messageIds`
(`services/gateway/src/socketio/broadcastReadStatus.ts`) porte une table de
décision. Sa ligne `received` disait « rien », avec sa raison écrite :

> `received` garde le repli agrégé parce que **son écriture n'est pas par
> message** : `markMessagesAsReceived(participant, conversation)` avance un
> curseur sur tout le fil, et servir les seuls ids rapportés décrirait MOINS que
> ce que l'appel a figé. C'est une décision, pas un reste.

Juste, motivée, et **fausse pour un appelant sur cinq**. #20084 avait donné au
drain de reconnexion un périmètre d'écriture EXACT (`markMessagesAsReceived(…,
latestMessageId, { messageIds })`), en parlant d'autre chose : du périmètre d'une
ÉCRITURE. Personne n'est revenu relire ce qui en DÉPENDAIT. L'accusé du drain est
donc resté sur l'agrégat **par décision apparente**, et un lot qui le changeait
semblait retourner une décision écrite.

La même phrase tranche dans les DEUX sens selon le périmètre : quand l'appel a
figé exactement cette liste, c'est l'AGRÉGAT qui décrit moins. L'argument de la
décision plaide pour son propre renversement, dans ce cas-là, et c'est lui qu'il
faut citer dans le lot.

### La règle

> **La question à poser à tout lot qui change le PÉRIMÈTRE d'une écriture :
> quelles décisions sur sa DIFFUSION citaient ce périmètre comme raison ?**

Et sa réciproque, pour qui LIT une décision :

> Une décision dont la raison cite une PROPRIÉTÉ MESURABLE du code (une
> signature, un périmètre, un nombre d'appelants) se vérifie contre le code
> d'aujourd'hui, pas contre la date de sa rédaction. Elle n'a pas besoin d'être
> fausse pour avoir expiré : il suffit qu'un appelant soit sorti de sa prémisse.

C'est la forme symétrique dans le TEMPS de la leçon de #16961, que le même
fichier porte déjà : là, une correction s'appuyait sur une prémisse non mesurée
et laissait la moitié qu'elle n'avait pas regardée. Ici, une décision bâtie sur
une prémisse vraie a été défaite par l'avenir.

### Le corollaire actionnable

Un champ OPTIONNEL dont l'absence DÉGRADE (« en son absence, repli LEGACY »)
documente un choix d'appelant, et **ne dit pas qui est encore sur le repli**. Le
drain y était — pas par configuration, mais parce qu'il n'appelait pas l'unité
du tout, ce qu'aucune lecture du champ ne peut révéler.

> **Devant tout champ facultatif qui dégrade, demander : *lesquels de mes
> appelants sont sur le repli, et est-ce un choix ?*** La réponse se compte
> (`grep` des appelants de l'unité), elle ne se lit pas dans le doc-comment.
