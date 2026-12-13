## L'auteur apprend qu'une mention n'a pas pu être établie (#23639)

> **SQUELETTE — lot en cours.** Ce fichier réserve le lot et instruit les quatre
> questions que #23639 demande de trancher AVANT d'écrire. Il est poussé avant
> la première ligne de logique (§ « La branche poussée tôt »).

### Le défaut

#23587 a fermé le côté serveur : une liste de mentionnables illisible n'établit
plus rien et ne détruit plus les mentions d'un message édité. **L'abstention est
SILENCIEUSE** : l'auteur voit son message partir, et rien ne lui dit que son
`@Alice Dupont` n'a atteint personne. Le seul signal est une ABSENCE de
surlignage — et une absence n'est pas un message, surtout sur un client qui met
la réponse en cache (`staleTime: Infinity` côté web).

Et le défaut n'est pas seulement sur l'édition : `messageNewPayload.ts` sert
`validatedMentions: message.validatedMentions ?? []`, donc une résolution non
établie part sur le fil comme **« aucune mention »**.

### Les quatre questions, tranchées

**1. Qui est le destinataire du signal ? — L'AUTEUR SEUL.** Le canal est donc
l'ACCUSÉ (réponse REST et ack socket), jamais la diffusion. Un lecteur tiers n'a
rien à faire d'une mention non résolue, et la diffuser la lui apprendrait.

**2. Que fait le client ? — (b) il le DIT à l'auteur.** L'issue note que « (a)
réessayer en déclarant les ids explicitement est la seule qui répare » — vrai, et
c'est la raison pour laquelle (a) n'est pas ce lot : une mention tapée en texte
brut (`@alice`) n'a **aucun id** à redéclarer, donc (a) ne couvre que les
mentions issues du sélecteur et laisse l'autre moitié silencieuse. Le milestone
promet « ou son auteur l'apprend », pas « le serveur répare » : (b) le tient pour
TOUTES les mentions. (a) devient une issue de suite, et le champ posé ici est
exactement ce dont elle aura besoin.

**3. Rétrocompatibilité — le champ est ADDITIF et son ABSENCE ne dit rien.**

| ce que l'accusé porte | phrase | le client |
|---|---|---|
| `validatedMentions: [...]`, pas de marqueur | j'ai calculé : voici | écrit |
| `validatedMentions: []`, pas de marqueur | j'ai calculé : aucune | efface |
| **`mentionsUnresolved: true`** | **je n'ai pas pu calculer** | **garde, et le dit à l'auteur** |
| ni l'un ni l'autre (serveur d'avant ce lot) | muet | garde — le comportement d'aujourd'hui |

Changer la FORME de `validatedMentions` (un type somme) était l'autre option :
rejetée, parce qu'un client livré le décoderait en échec — le dépôt a déjà payé
ce prix (un décodeur strict rend l'élargissement plus cher que le nom neuf,
cycle 128). Un champ neuf est ignoré par les clients livrés : aucune bascule
(#9223).

**4. Les trois clients — ce lot en sert UN, et le dit.** Le critère de fin
demande « au moins un client l'honore ». C'est le **web**, dont la suite tourne
en local. iOS et Android reçoivent chacun leur issue de suite : le champ étant
additif, leur silence actuel reste le comportement d'aujourd'hui, jamais une
régression.

### La forme : un seul site écrit le champ

Deux helpers, sur le patron de `bridgeComputed` / `bridgeNotComputed`
(`unreadBridgeField.ts`) : **le seul état qui EFFACE est celui qu'on écrit en
connaissance de cause**, et un émetteur futur qui ne sait rien des mentions ne
peut pas détruire par omission.

### Ce qui a été écrit — #23639 puis #23781

La liste ci-dessous était le reste à écrire au moment de la décision. **#23639 a
livré la première ligne et a été FERMÉE par la fusion de sa PR avant les
commits qui lui donnaient un effet** : sur `dev`, le vocabulaire a existé seul
pendant un cycle — le mot existait et personne ne le prononçait, soit exactement
le défaut du cycle 122 (« un correctif dont la valeur n'atteint aucun lecteur
n'a corrigé personne »), reproduit par la mécanique de fusion et non par un
oubli de conception. **#23781 a livré le reste**, moins le chemin d'ENVOI.

| ce qui restait | état | où |
|---|---|---|
| les deux helpers et leur site unique | **livré** (#23639) | `services/messaging/mentionsResolutionField.ts` |
| l'accusé d'ÉDITION **socket** | **livré** (#23781) | `socketio/handlers/MessageHandler.ts` |
| l'accusé d'ÉDITION **REST** | **livré** (#23781) | `routes/messages-writes.ts` |
| le **web** : l'auteur l'apprend | **livré** (#23781) | `apps/web/src/lib/api/edit-message.ts`, `.../view/use-message-edit.ts` |
| les accusés d'**ENVOI** | ouvert | `processMentionsInDB` rend `string[]` et jette `reconciled` |
| **iOS** et **Android** | ouverts | le champ étant additif, leur silence reste le comportement d'aujourd'hui |

### Ce que la livraison a appris, et qui n'était pas dans la décision

**L'accusé REST traverse par une ABSENCE de déclaration.**
`PUT /messages/:messageId` ne déclare aucun `response:`, donc rien n'autorise ce
champ — rien ne le supprime non plus. Sa garde ne pouvait donc pas être un
témoin de valeur : elle vit au niveau de la DÉCLARATION de route (`onRoute`).

Et la raison de cette garde a dû être réécrite, parce que la première était
fausse : « aucun témoin de valeur ne tomberait » est MESURÉ FAUX — sous un
schéma MUET, les deux tombent. Ce que le témoin de porte achète se mesure par
la mutation qui les DISTINGUE : sous un schéma **OUVERT**
(`additionalProperties: true`), le champ PASSE, les témoins de valeur restent
VERTS, et seul celui-ci rougit. C'est donc un AUTRE filet, délibérément
sur-approximant — il rougit sur tout schéma qui ne nomme pas le marqueur, y
compris celui qui le laisserait passer —, et sa valeur est d'être le fil de
déclenchement du « piège armé » du cycle 84 : ce qui tient tient par une
omission, et la première personne qui donne un schéma à cette route doit
DÉCIDER de ce champ au lieu de l'emporter sans le voir.

**Le `=== true` se garde sur les formes qui ne SONT PAS ce `true`.** Un témoin
posé sur le seul cas `true` ne peut pas distinguer « le marqueur est lu quand il
faut » de « n'importe quelle valeur sous ce nom le déclenche ». C'est la leçon
261 appliquée à la valeur d'un champ plutôt qu'à une liste de sites, et le
jumeau du « témoin de RANG qui s'écrit sur un rang AUTRE que le premier ».

**Les sept langues sont tenues par le COMPILATEUR**, pas par un témoin :
`satisfies MessagePiecesCatalog` fait d'une clé absente d'une langue une erreur
de compilation. Il n'y a donc pas de témoin de parité de catalogue à écrire — en
écrire un doublerait `tsc` sans rien garder de plus.
