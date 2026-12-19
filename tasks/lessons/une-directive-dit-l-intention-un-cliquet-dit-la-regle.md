## Une directive dit l'INTENTION, un cliquet dit la RÈGLE — et un cliquet transverse ne se trouve pas par une liste (cycles 288-289, #23701, #23722)

**Date** : 2026-12-13 · **Issues** : #23701, #23722, #23763, #4426, #6160 · **Cycles** : 288 et 289

### Ce qu'il faut lire d'abord : c'est une RÉCIDIVE

`tasks/lessons/2026-12-12-mes-gates-locaux-ne-contenaient-aucun-cliquet-de-budget.md`
a été écrite **la veille**, après avoir rendu `dev` rouge de la même façon. Sa
règle générale couvre mon cas mot pour mot :

> « choisir ses gates par ce que le diff TOUCHE, pas par le domaine dont il
> parle »

Je ne l'ai pas appliquée. Cette leçon-ci ne vaut donc pas pour la règle — elle
existait — mais pour **les deux choses qui ont permis de ne pas la voir**.

### Le fait

Le cycle 288 a ajouté quatre lignes à `AuthHandler.ts` : le fichier est passé de
**999 à 1 005 lignes**. `src/__tests__/gateway-file-size-budget.test.ts` (#4426)
pose `MAX_LINES = 1000` et refuse tout fichier hors de la dette héritée au-dessus
du seuil. La CI de `dev` est passée au ROUGE sur ma fusion (`f16f2f645`,
`Tests · gateway · tranche 3/3`, règles 1 et 3).

### Première cause : j'ai substitué la DIRECTIVE au CLIQUET

J'avais MESURÉ les 1 005 lignes. Je l'ai écrit dans le journal du cycle, et j'ai
ouvert **#23763** pour le découpage. Puis j'ai conclu que c'était acceptable, en
citant la directive du `CLAUDE.md` racine :

> « Le plafond DUR est 1200 ; 1000 est le seuil au-delà duquel un découpage se
> justifie sans se discuter. »

1 005 est dans la bande, donc sous le plafond dur. Le raisonnement est juste et
**sans rapport avec ce qui fait le gate**. Le cliquet le dit lui-même :

> « Le plafond demandé par le porteur, **plus strict que la directive** (1200
> depuis le 2026-09-02). »

Le mécanisme est que **la directive était plus facile à trouver** : elle est dans
le `CLAUDE.md` que la session charge d'office, le cliquet est un fichier parmi
3 500. J'ai raisonné depuis ce que j'avais sous les yeux.

> **Devant un seuil CHIFFRÉ, chercher le témoin qui le garde avant de conclure
> qu'on est dedans.** Un document dit ce qu'on VISE, un cliquet dit ce qui PASSE,
> et quand les deux existent le second peut être plus strict sans que le premier
> le mentionne. Toute phrase de `CLAUDE.md` qui porte un nombre est une intention
> tant qu'on n'a pas trouvé son cliquet.

### Seconde cause : la mesure et le suivi ont DÉGUISÉ le cas en cas instruit

C'est la partie que la leçon de la veille ne couvre pas. J'avais fait le travail
de mesure (le chiffre était juste), le travail de journal (il y figure) et le
travail de suivi (**l'issue était ouverte**). L'ensemble a l'apparence complète
d'un arbitrage pris — et rien, dans cette apparence, ne contient l'acte qui
manquait : **lancer le gate**.

> Un chiffre mesuré et une issue ouverte ressemblent beaucoup à une décision
> prise. Ce n'en est une que si quelque chose a dit « ça passe », et seul un
> cliquet le dit.

### La prescription, COMPLÉTÉE

La leçon du 2026-12-12 nommait `gateway-test-file-size-budget` et
`shared-file-size-budget` — les deux cliquets du cas qu'elle traitait, qui
touchait un fichier de témoins. **Elle ne nommait pas celui des sources de
production**, qui est précisément le mien. Le dépôt en a trois, et la liste
complète est :

```bash
# dès qu'un diff touche un fichier .ts sous services/gateway/src ou packages/shared
cd services/gateway && npx jest --silent \
  src/__tests__/gateway-file-size-budget.test.ts \
  src/__tests__/gateway-test-file-size-budget.test.ts \
  src/__tests__/shared-file-size-budget.test.ts
```

Trois secondes. Aucun de ces noms ne contient un mot du domaine d'un lot, ce qui
est exactement pourquoi un choix de gates « par domaine » ne les atteint jamais.

### Et la même classe a frappé DEUX FOIS dans le même run (#23722, #6160)

Quelques heures après le rouge de budget, le cycle 289 a fait tomber un SECOND
cliquet transverse, et la forme est identique — un gate que mes gates ne
contenaient pas.

#23722 a ajouté `cutPairLocally` à `LiveLocationStopTarget`, un port PARTAGÉ. Les
quatre doubles de ce port, écrits par #23711, construisent un objet littéral des
trois effets d'origine : quatre `TS2741` (« Property 'cutPairLocally' is
missing »), et le cliquet #6160 (`tsc-never-loaded-tests-ratchet`) est passé de
76 à **80** erreurs non muettes.

**Pourquoi rien ne l'a dit plus tôt :** `tsconfig.json` **EXCLUT les tests**. Le
`npx tsc --noEmit` que j'ai joué à chaque lot de ce run **ne lit aucun de ces
fichiers**. Le seul typecheck des tests du dépôt est ce cliquet, et il ne tourne
que dans la passe entière.

Le `CLAUDE.md` de la passerelle documente exactement ce piège, et je ne l'ai pas
appliqué :

> « Avant d'écrire "`tsc` le prouve" d'un fichier de test, vérifier que le
> `tsconfig` invoqué le LIT. »

Deux détails qui rendent le cas instructif plutôt qu'anecdotique :

- **`TS2741` n'est pas dans les codes MUETS** (`TS2322`, `TS2339`, `TS2345`,
  `TS2740`). C'est précisément la forme « il manque un membre à ce double » que
  le cliquet existe pour garder : il est tombé pour sa raison d'être.
- **Le rouge a été confirmé EN ISOLATION avant d'être traité.** Le `CLAUDE.md`
  racine nomme justement cette suite comme victime de la pression mémoire
  (sixième espèce de faux rouge). Ici elle tombait aussi lancée seule — et le
  témoin tombé était le **PLAFOND**, pas la **non-vacuité** que l'espèce mémoire
  fait tomber. *Quand une suite figure dans un tableau de faux rouges connus, le
  discriminant n'est pas son NOM mais QUEL de ses témoins tombe.*

> **La vraie leçon des deux ensemble n'est pas « jouer les trois cliquets de
> budget ».** C'est que ma prescription d'il y a deux heures était elle-même une
> LISTE CHOISIE À LA MAIN, donc du même genre que l'erreur qu'elle corrigeait.
> Un cliquet transverse ne se reconnaît pas à son sujet — il se reconnaît à ce
> que **son nom ne contient aucun mot du domaine d'un lot**, et c'est une
> propriété qu'on peut balayer :
>
> C'est ce balayage — et non une liste — qui a trouvé le second rouge, avant la
> CI, sous la forme d'un `npx jest --testPathPatterns` écrit à la main.
>
> **Et il est devenu une COMMANDE le jour même** (#23775, #23778), parce qu'une
> prescription en prose se joue une fois sur deux et que c'est précisément la
> faute que cette leçon raconte :
>
> ```bash
> node scripts/ci/gates-transverses.mjs gateway   # zones : gateway · shared · web
> ```
>
> Elle ne reconnaît plus les cliquets à leur NOM mais à ce qu'ils INVENTORIENT,
> suit les imports d'un cran, déclare ce qu'aucun signal de contenu ne peut voir,
> et rend **3 — verdict PARTIEL** quand l'environnement manque des binaires que la
> CI installe, au lieu d'un rouge permanent qui apprendrait à l'ignorer.

### Ce que le remède ne devait PAS être

Ajouter `AuthHandler.ts` à l'inventaire de la dette héritée. Il porte écrit qu'il
« ne se regèle PAS à la hausse », et la règle du dépôt pour un ajout qui fait
franchir le seuil est **d'EXTRAIRE d'abord, d'ajouter ensuite**.

Le correctif a donc sorti la responsabilité la plus détachable du handler —
l'étiquette de session d'un socket (`attachSocketSessionId.ts` : une lecture, une
écriture sur `socket.data`, aucun état, un seul appelant) — et ramené le fichier
à **960 lignes**. Le découpage complet reste #23763.

### Ce que ma lecture de la cause manquait, et qu'une autre session a trouvé

Mon récit s'arrête à « quatre lignes ont porté le fichier de 999 à 1 005 ». C'est
exact et **incomplet sur le POURQUOI il était à 999**, et une session parallèle
(#23763, `b1e263985`) l'a instruit mieux :

- un lot ANTÉRIEUR (`b77a932da`) avait sorti `joinConversationRoomsWithRetry`
  vers `join-user-conversations.ts` **sans son doc-comment**, laissant dix-sept
  lignes qui décrivent un code ABSENT à la fin de la classe ;
- **#16721 avait PRÉDIT exactement cet événement** — « `AuthHandler.ts` est à UNE
  ligne du plafond : le prochain lot qui y touche le franchit ».

> **La cause était une SOMME de deux lots, et aucun n'est fautif seul.** Mon lot
> est celui qui a franchi le seuil ; il n'est pas celui qui l'a amené à une ligne
> du seuil. Les deux faits comptent, et le second est le plus actionnable : une
> extraction qui laisse son doc-comment derrière elle **mesure** encore la place
> d'un code qui n'est plus là.

Leur réparation — rapatrier l'orphelin — ne coûtait aucune extraction de code
vivant, et elle compose avec la mienne : 1 005 → 960 (l'étiquette de session) →
**943** (l'orphelin). Les deux tiennent.

### Et deux sessions ont réparé le MÊME rouge en parallèle

Sans conflit, et chacune par une voie valable — mais c'est du travail fait deux
fois, et la commande qui l'évite ne pouvait pas le dire : `lot-libre.mjs` répond
« ce LOT est-il pris ? » à partir d'un numéro d'issue, et **un déblocage de `dev`
n'est pas un lot**. Je n'en avais pas d'issue à consulter — je réparais un rouge,
sous le numéro du lot qui l'avait causé.

> Devant un `dev` rouge, la question « quelqu'un répare-t-il déjà ? » n'a pas
> d'instrument. Le plus proche est de regarder si une issue OUVERTE nomme déjà le
> fichier fautif — ici #23763 existait, je l'avais ouverte moi-même le matin, et
> c'est sous ce numéro que l'autre session a livré.

### Le coût

Un verdict de CI rouge sur `dev`, et — la branche de session étant unique — un
correctif qui a dû voyager avec le lot suivant (#23721) au lieu d'être isolé.
Aucun comportement de production n'était en cause : le rouge portait entièrement
sur la discipline de taille.

### Voir aussi

- `tasks/lessons/2026-12-12-mes-gates-locaux-ne-contenaient-aucun-cliquet-de-budget.md`
  — la même faute, la veille, et la règle que je n'ai pas appliquée.
- `tasks/lessons/le-discriminant-d-un-saut-de-suite-est-l-environnement-pas-la-disponibilite-du-binaire.md`
  — famille voisine : un gate qu'on ne joue pas ne rougit pas, et son silence a
  la forme d'une autorisation.
- `tasks/realtime-sync-audit-2026-12-13-cycle288-23701.md`
