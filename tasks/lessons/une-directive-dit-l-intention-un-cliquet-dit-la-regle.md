## Une directive dit l'INTENTION, un cliquet dit la RÈGLE — et j'ai refait la faute de la veille (cycle 288, #23701)

**Date** : 2026-12-13 · **Issue** : #23701, #23763 · **Cycle** : 288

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

### Ce que le remède ne devait PAS être

Ajouter `AuthHandler.ts` à l'inventaire de la dette héritée. Il porte écrit qu'il
« ne se regèle PAS à la hausse », et la règle du dépôt pour un ajout qui fait
franchir le seuil est **d'EXTRAIRE d'abord, d'ajouter ensuite**.

Le correctif a donc sorti la responsabilité la plus détachable du handler —
l'étiquette de session d'un socket (`attachSocketSessionId.ts` : une lecture, une
écriture sur `socket.data`, aucun état, un seul appelant) — et ramené le fichier
à **960 lignes**. Le découpage complet reste #23763.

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
