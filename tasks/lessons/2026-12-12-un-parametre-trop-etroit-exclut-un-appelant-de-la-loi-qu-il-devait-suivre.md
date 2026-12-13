## Un paramètre trop ÉTROIT exclut un appelant de la loi qu'il devait suivre (2026-12-12, #23459)

*2026-12-12, cycle 249, en livrant #23459 — trouvée par l'audit adversarial de #23429/#23443.*

### Ce qui s'est passé

#22196 a fermé une course réelle : un raccroché pendant l'accusé de `call:join` émettait
un `call:end` que la passerelle pouvait traiter AVANT la participation qu'elle était en
train de créer — le départ ne trouvait rien à quitter, était jeté, et la jointure créait
ensuite la ligne. **Un fantôme : une participation que les autres voient et qu'aucun des
quatre niveaux de `CallCleanupService` ne balaie, parce qu'ils terminent une SESSION et
jamais un PARTICIPANT.**

Le correctif était bon : un registre de vols (`joinFlights`), une dette réglée APRÈS
l'accusé, et un fichier de témoins qui ÉNUMÈRE les chemins de jointure — `joinExisting`,
`joinLive`, `accept`. Trois chemins, trois fois trois témoins, tous verts.

Il en existait un **quatrième**, et c'était le seul qui s'exécute à CHAQUE reconnexion.

### Pourquoi il était dehors, et ce n'est pas un oubli

`requestJoin` — le site qui ouvre le vol — prenait un `MediaStream` :

```ts
const requestJoin = async (callId: string, stream: MediaStream) => {
  const ticket = joinFlights.begin(callId);
  const ack = decodeAck(await request(CLIENT_EVENTS.CALL_JOIN, { callId, settings: mediaSettings(stream) }));
```

Il ne lisait de ce flux que ses pistes, pour composer deux booléens. Et la rejointe de
reconnexion **n'a pas de flux sous la main** : ses réglages viennent de l'état de
l'appel (`call.micMuted`, `call.cameraOn`). Elle ne POUVAIT donc pas appeler
`requestJoin`. Elle a fait la seule chose qui restait — réémettre `call:join` par
`request()` en direct, sans vol.

> **Un paramètre plus étroit que ce que la fonction utilise est une barrière à l'entrée
> de sa propre loi.** `requestJoin` demandait un `MediaStream` pour en tirer
> `{ audioEnabled, videoEnabled }` : tout appelant qui a les deux booléens mais pas de
> flux est mécaniquement exclu, et son exclusion ne ressemble pas à une violation — elle
> ressemble à « ce chemin-là est différent ». Le correctif tient en un type : `settings`
> passe tel quel, et chaque appelant dit d'où il le tire.

### Ce qui aurait dû attraper ça, et pourquoi il ne l'a pas fait

La table des chemins de #22196 n'avait aucun PROLOGUE : ses trois chemins partent d'un
moteur au repos. Le quatrième exige un appel **déjà joint** avant que la reconnexion
puisse le rejoindre. La table ne pouvait littéralement pas l'accueillir, et sa forme —
pas un oubli de son auteur — décidait de ce qu'elle pouvait prouver.

**La forme d'un témoin table-driven définit la population qu'il peut juger.** Avant de
lire une telle table comme une couverture, demander : *quel chemin ne RENTRE pas dans
cette forme ?* — c'est là que vit le suivant.

### Le cliquet, et pourquoi il n'est pas décoratif

Les quatre témoins ajoutés jugent la rejointe de reconnexion. **Aucun ne tomberait si
quelqu'un ajoutait demain un cinquième émetteur de `call:join`** : c'est la seconde
affirmation de toute énumération, celle que personne ne vérifie (leçon 261). D'où un
témoin qui ne juge aucun comportement mais une PROPRIÉTÉ DE SOURCE — `engine.ts` ne
nomme `CLIENT_EVENTS.CALL_JOIN` qu'une fois, et cette fois-là est dans `requestJoin`.
Mesuré : **2** sites avant le lot, **1** après.
