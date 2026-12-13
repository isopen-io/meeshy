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

### Ce qui a été écrit — et le lot a été livré DEUX FOIS en parallèle

La liste ci-dessous était le reste à écrire au moment de la décision.

**#23639 a livré le VOCABULAIRE, puis a été fermée par la fusion de sa PR AVANT
les commits qui lui donnaient un effet** : pendant un cycle, sur `dev`, le mot a
existé seul — le défaut du cycle 122 (« un correctif dont la valeur n'atteint
aucun lecteur n'a corrigé personne ») reproduit par la mécanique de fusion et
non par un oubli de conception. #23781 a été ouverte pour porter le reste.

**Et #23781 a été livré deux fois, le même soir, par deux sessions.** La PR
#23788 (branche `claude/exciting-planck-e6gdzu`) a fusionné à 18:15:06Z et
**c'est elle qui porte le code de production** ; la seconde l'a découvert par un
conflit dix-huit minutes plus tard, a gardé les corrections de `dev` partout, et
n'a conservé que ses témoins additifs. Détail et leçon :
`tasks/realtime-sync-audit-2026-12-13-cycle292-23781.md`,
`tasks/lessons/2026-12-13-un-commit-de-dix-sept-minutes-sur-la-branche-d-une-autre-session-est-une-branche-vivante.md`.

| ce qui restait | état | par qui |
|---|---|---|
| les deux helpers et leur site unique | **livré** | #23639 |
| l'accusé d'ÉDITION **socket** | **livré** | #23781, PR #23788 |
| l'accusé d'ÉDITION **REST** | **livré** | #23781, PR #23788 |
| le **web** : l'auteur l'apprend | **livré** | #23781, PR #23788 |
| les accusés d'**ENVOI** | ouvert | `processMentionsInDB` rend `string[]` et jette `reconciled` |
| **iOS** et **Android** | ouverts | le champ étant additif, leur silence reste le comportement d'aujourd'hui |
| les deux autres entrées d'ÉDITION | ouvert | **#23795** — elles sont QUATRE, pas deux |

### Ce que la seconde livraison a mesuré, et qui garde une valeur

Elle n'a pas de code de production à son actif. Ses trois témoins additifs, en
revanche, sont chacun justifiés par **la mutation qui le fait tomber quand ceux
de la première restent verts** — et cette discipline est ce qui a permis de
trier, après la collision, ce qui méritait d'être gardé.

**1. Un témoin COMPORTEMENTAL de l'accusé REST.** Le cliquet livré garde cette
route par son **TEXTE SOURCE**, et son doc-comment le dit : « il ne prétend rien
prouver du comportement servi ». Personne ne le prouvait. Mutation
discriminante, mesurée — un schéma de réponse muet sur le marqueur, porté par une
**VARIABLE** plutôt qu'un littéral : le cliquet de texte source reste **3/3
VERTS** (sa regex ne voit pas `response: EDIT_REPLY_SCHEMA`), le témoin
comportemental rend **2 rouges**. C'est la limite que le dépôt documente de ses
propres balayages — *un schéma qui est un appel, un ternaire ou un paramètre n'a
pas de littéral à lire*. Les deux sont gardés : l'un dit « le site d'appel a
changé », l'autre « ce qui PART a changé ».

**2. Les formes TRUTHY.** Les témoins web livrés gardent la POLARITÉ (`false` et
l'absence se taisent), pas la FORME. Sous une lecture `Boolean(x)`, les
**quatorze** restent verts — `Boolean(false)` vaut `false` — et le témoin ajouté
est le seul rouge.

**3. L'auteur VOIT-il la phrase ?** Aucun témoin ne portait sur
`use-message-edit`. Entre l'issue et la phrase il reste une table, un catalogue
chargé à la demande et sept traductions : une issue juste peut s'y annoncer
comme un succès nu sans qu'un témoin d'issue tombe — à la lettre, le défaut du
cycle 122 que tout ce chantier existe pour fermer.

### Et un défaut que la FUSION a fabriqué

La clé `message.edit.mentions-unresolved` s'est retrouvée **deux fois dans
chacun des sept catalogues**, les deux lots l'ayant ajoutée à des lignes
voisines. **Git ne signale rien** — ce ne sont pas les mêmes lignes. Dédoublée,
la formulation livrée gardée.

> **Une fusion sans conflit n'est pas une fusion sans défaut.** Deux ajouts à
> deux endroits différents du même objet littéral se composent proprement et
> produisent une clé en double — que seul le compilateur, ou un lecteur, voit.

### Ce que la livraison a appris sur la FORME des témoins

**L'accusé REST traverse par une ABSENCE de déclaration.**
`PUT /messages/:messageId` ne déclare aucun `response:`, donc rien n'autorise ce
champ — rien ne le supprime non plus. Sa garde ne pouvait pas être un simple
témoin de valeur : elle vit au niveau de la DÉCLARATION de route.

Et la raison de cette garde a dû être réécrite, parce que la première était
fausse : « aucun témoin de valeur ne tomberait » est MESURÉ FAUX — sous un
schéma MUET, les deux tombent. Ce que le témoin de porte achète se mesure par
les mutations qui les DISTINGUENT : un schéma **OUVERT**
(`additionalProperties: true`), sous lequel le champ PASSE et les témoins de
valeur restent VERTS ; et un schéma **par VARIABLE**, que la lecture de texte
source ne voit pas du tout.

**Le `=== true` se garde sur les formes qui ne SONT PAS ce `true`.** Un témoin
posé sur le seul cas `true` ne peut pas distinguer « le marqueur est lu quand il
faut » de « n'importe quelle valeur sous ce nom le déclenche ». Leçon 261
appliquée à la valeur d'un champ plutôt qu'à une liste de sites.

**Les sept langues sont tenues par le COMPILATEUR**, pas par un témoin :
`satisfies MessagePiecesCatalog` fait d'une clé absente d'une langue une erreur
de compilation. Il n'y a donc pas de témoin de parité de catalogue à écrire.
