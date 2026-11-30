## Une énumération de sites se vérifie sur le MÉCANISME, pas sur la famille par laquelle on les a trouvés

**2026-11-30 — #21081, #16800.** Forme aiguë de la leçon 261.

#16800 avait relevé « les TROIS signaux éphémères du salon » dont l'exclusion de
blocage se composait depuis `userSockets`, une carte de processus : la frappe, le
regard, la position en direct. L'issue était juste, instruite, mesurée, et son
relevé portait la bonne cause. Elle avait manqué un QUATRIÈME site.

La diffusion de présence (`MeeshySocketIOManager._broadcastUserStatus`) lisait la
même carte pour le même usage. Elle n'y figurait pas parce que **le relevé avait
été fait dans la langue de la famille** — « quels signaux de salon filtrent le
blocage ? » — et que la présence n'est pas un signal de salon : elle ne vit pas
dans un handler, elle n'a pas de room de conversation, elle n'est pas éphémère.
Trois raisons de ne pas apparaître, aucune ne la dispensant du défaut.

La question qui l'attrape ne nomme aucune famille :

> **« Qui compose un `except` depuis une carte de PROCESSUS ? »**

Elle se répond par une commande — `grep -rn 'userSockets' src/` — et elle a rendu
les quatre en une fois, plus un cinquième site qu'elle a permis d'écarter pour la
bonne raison (`midSessionRoomAdmission`, qui joint à l'échelle de la grappe et ne
garde la carte que pour un bilan local).

**Ce qui généralise.** Une énumération porte deux affirmations : « ces sites ont
le défaut » (vérifiable, et #16800 l'avait vérifiée) et « ce sont LES sites »
(presque jamais vérifiée). La seconde ne se contrôle pas en relisant la famille —
par construction, la famille est ce qui a produit la liste. Elle se contrôle en
redescendant au MÉCANISME partagé, qui est en général une ligne de code, et en le
cherchant littéralement. Le discriminant utile est donc syntaxique, pas
sémantique : « signal éphémère de salon » est un concept produit, `userSockets.get(`
est une chaîne. La seconde se balaie, la première s'interprète — et une
interprétation a toujours une frontière que le défaut peut franchir.

**Le corollaire de réparation.** Pour deux des quatre sites, la substitution a
rendu `userSockets` **inutilisé**, et c'est `tsc` qui l'a dit (`TS6133`). La carte
n'avait d'autre usage que l'exclusion fautive ; elle a quitté leurs dépendances.

> **Une régression retirée vaut mieux qu'une régression interdite.** Un cliquet
> sur « ne compose pas d'`except` depuis `userSockets` » se contourne en écrivant
> un site de plus ; retirer la dépendance rend la faute inexprimable.

Et il fallait l'une ou l'autre, parce que **`.except()` accepte un nom de room ET
un `socket.id`** : la substitution ne change pas le TYPE du paramètre, seulement
son SENS. Aucun compilateur ne la voit. Devant un paramètre dont deux sémantiques
partagent un type, la garde est un témoin ou la disparition de la source — jamais
la relecture.

**Et le lot a commis l'erreur deux heures après l'avoir écrite.** Le relevé des
harnais de test à recâbler a été fait sur un motif de NOM DE FICHIER
(`ConversationViewing*.test.ts`), et il a manqué
`src/socketio/__tests__/conversation-viewing-e2e.test.ts`, qui construit le même
handler sous un autre nom. Le site n'a rougi en aucune suite — ts-jest ne typeche
plus les tests depuis #10203, et une clé en trop est inerte à l'exécution : c'est
le cliquet de TYPES (#6160, gate A) qui l'a nommé, en passant de 76 à 77.
**Écrire une règle ne l'applique pas au lot qui l'écrit** ; la relire contre son
propre diff est une étape, pas une évidence.
