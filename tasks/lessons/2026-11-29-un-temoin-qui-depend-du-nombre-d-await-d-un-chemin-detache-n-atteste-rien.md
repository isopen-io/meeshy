## Un témoin qui dépend du NOMBRE d'`await` d'un chemin détaché n'atteste rien — et il tombe dans les deux sens

**Mesuré le 2026-11-29 (#20989).** Un lot ajoute une lecture d'audience avant une
diffusion de réaction. Aucun comportement ne change pour un appelant — et **deux
témoins tombent**, en affichant « `io.to` n'a jamais été appelé ».

La cause n'est pas dans le lot. La diffusion part en promesse **détachée** :

```ts
this._broadcastReactionEventWithConversationId(…)
  .catch(err => logger.error('reaction:add broadcast failed', { error: err }));
```

`await handler.handleReactionAdd(…)` ne l'attend donc pas. Son émission atterrit
sur une micro-tâche POSTÉRIEURE au retour du gestionnaire, et les deux témoins
l'observaient parce que la production comptait, à ce moment-là, **exactement un**
`await` avant d'émettre. Un `await` de plus la repousse d'un tick.

> **Le témoin ne mesurait pas une propriété, il mesurait un ordonnancement.** Et
> la fragilité est symétrique : en RETIRER un l'aurait cassé aussi, cette
> fois-ci en le rendant vert sur une production qui n'émet plus rien. Un témoin
> qui peut passer au vert pour la raison inverse de celle qu'il annonce est
> pire qu'absent.

### Le remède est déjà écrit dans le dépôt, pour l'autre moitié du problème

Le `CLAUDE.md` du gateway le prescrit pour PROUVER un `.catch` sur promesse
détachée : « se prouve par le runtime, pas par le retour de l'appelant » —
écouter, puis franchir la phase « check » (`setImmediate`), après laquelle toutes
les micro-tâches en attente ont été drainées. La même manœuvre vaut pour
OBSERVER l'effet d'un chemin détaché, pas seulement son échec :

```ts
const flush = () => new Promise(resolve => setImmediate(resolve));
…
await handler.handleReactionAdd(…);
await flush();
expect(io.to).toHaveBeenCalled();
```

Un autre harnais du même dépôt (`AttachmentReactionHandler.test.ts`) portait déjà
cette manœuvre avec son doc-comment — et notait que **les témoins NÉGATIFS
doivent attendre aussi**, sans quoi un `not.toHaveBeenCalled()` passe
trivialement sans avoir rien prouvé. La règle existait donc, appliquée à un
fichier ; elle ne s'était pas propagée à son voisin, qui teste le même patron.

### La question à se poser, et quand

**Au moment où un lot ajoute un `await` sur un chemin qu'un `void` ou un
`.catch(…)` détache** : *quels témoins observent l'effet de ce chemin sans
franchir un tick ?* Ils ne se trouvent pas en lisant le diff — ils ne contiennent
rien du lot. Ils se trouvent en lisant l'appel : un `.catch(` ou un `void` sur la
fonction qu'on vient de rendre plus longue est le signal.

Corollaire de lecture d'échec : « la fonction n'a jamais été appelée » sur un
chemin détaché veut dire « pas ENCORE », jamais « pas du tout ». La distinction
coûte un tick à vérifier, et elle évite de chercher le défaut dans la production.
