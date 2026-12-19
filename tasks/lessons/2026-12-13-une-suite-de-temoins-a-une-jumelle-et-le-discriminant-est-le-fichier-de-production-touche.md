## 2026-12-13 — Une SUITE DE TÉMOINS a une jumelle, et le discriminant est le fichier de PRODUCTION touché (#23781, #23791)

J'ai rendu `dev` ROUGE en fusionnant #23781. Un seul témoin est tombé, sur les
3 500 suites du dépôt : `MessageHandlerEditDelete.test.ts:751`, qui gèle l'objet
ENTIER de l'accusé d'édition par `toHaveBeenCalledWith` et recevait désormais
`mentionsUnresolved: true` en plus.

**Le comportement reçu était le BON.** Ce harnais ne pose aucun service de
mentions, donc `reconcileEditedMentions` rend `UNRESOLVED` et l'accusé porte
légitimement le marqueur. C'était le témoin qui gelait une forme périmée.

### La jumelle n'était pas une table, c'était une SUITE

Le `CLAUDE.md` de la passerelle pose la question à chaque lot — *« cette entité
a-t-elle une JUMELLE ? »* — et l'illustre par des paires de PRODUCTION :
conversation / communauté, message / post, participant / membre. Le cycle 125 y
a ajouté le MÉDIUM (le même site, la même charge, un autre canal).

Il en existe une quatrième forme, et c'est la plus proche de la main qui écrit :
**deux SUITES qui assertent la même valeur.** J'ai étendu
`MessageHandlerEditedContract.test.ts` — qui assert cet accusé, et dont c'est le
sujet — sans me demander si une autre suite l'assertait aussi. Il y en avait une.

Elle ne porte aucun mot du lot : ni « mention », ni « resolution », ni le nom du
champ. Elle s'appelle `EditDelete`, et c'est un nom de SURFACE, pas de sujet.

### Le discriminant, et pourquoi le mien ne pouvait pas l'attraper

Mes gates étaient :

```bash
npx jest --testPathPatterns "mentionsResolutionField|MessageHandlerEditedContract|mentions-unresolved-rest-ack"
```

Trois chemins, écrits à la main, dérivés de **ce que j'avais édité**. Une telle
liste ne peut pas, par construction, contenir la jumelle qu'on ne sait pas
qu'on cherche — c'est la même faute que le cycle 288 (« une liste choisie à la
main, du même genre que l'erreur qu'elle corrigeait »), au troisième exemplaire
en deux jours.

`gates-transverses.mjs` ne l'attrape pas non plus, et ce n'est pas un défaut de
l'outil : il joue les cliquets TRANSVERSES, et celle-ci est une suite d'UNITÉ.
La voie de parité non plus : la suite lit chez elle.

**Le discriminant juste se dérive du fichier de PRODUCTION touché, jamais des
fichiers de test édités** :

```bash
npx jest --testPathPatterns "socketio/handlers/__tests__/MessageHandler"   # 9 suites, 274 témoins
```

et, pour une valeur qui voyage, de tous ses lecteurs :

```bash
grep -rln "handleMessageEdit" services/gateway/src --include=*.test.ts        # 10 suites
```

Le relevé par `grep` a rendu dix suites là où j'en avais joué trois ; jouées
ensemble avec leurs voisines, 27 suites et 828 témoins.

### La règle

1. **Quand un lot change la FORME d'une valeur** (un champ ajouté à un accusé, à
   une charge, à une ligne servie), jouer **toutes les suites du fichier de
   production touché**, pas celles qu'on a éditées.
2. **Et relever ses lecteurs par `grep` sur le nom de la méthode ou du champ**,
   puis jouer ce que le relevé rend. Un relevé coûte une seconde ; un `dev`
   rouge coûte un cycle.
3. **Devant un témoin qui gèle un objet entier, ne pas le relâcher en
   `objectContaining` pour faire passer le lot.** Le gel EST le service qu'il
   rend : un `objectContaining` ne verrait plus un champ APPARAÎTRE, ce qui est
   exactement l'événement qu'on vient de vivre. Corriger l'attendu, et écrire sur
   place pourquoi le nouveau champ est là et où vit son contrat propre.

### Ce que ça dit de la question « a-t-elle une jumelle ? »

Elle se pose à quatre niveaux, et les trois premiers étaient déjà écrits :
l'ENTITÉ (une autre table), le MÉDIUM (un autre canal de la même charge), le
MOMENT (ce qui RÉÉCRIT la donnée, pas seulement ce qui la produit) — et le
TÉMOIN. Le dernier est le seul dont la réponse ne se trouve pas en lisant du
code de production : elle se trouve en interrogeant le répertoire de tests.
