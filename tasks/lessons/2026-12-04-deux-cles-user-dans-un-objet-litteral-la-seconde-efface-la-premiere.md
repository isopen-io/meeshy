## Deux clés identiques dans un objet littéral : la seconde efface la première, et c'est une fusion qui les écrit

**Date** : 2026-12-04 · **Lot** : #20720 (réparation des casualties de #20717) · **Trouvé par un cliquet, pas par une relecture**

### Ce qui s'est passé

En fusionnant 3 230 commits de `dev` dans la branche du lot #20717, trois doubles
Prisma de test ont reçu **deux clés `user:` dans le même objet littéral** :

```ts
return {
  user: usableAccounts,                    // la version de `dev` (#20679)
  friendRequest: …,
  postMention: …,
  user: noBlockUserDelegate(),             // la mienne (#20717)
} as any;
```

En JavaScript, **la seconde gagne**. Mon délégué de blocage effaçait donc
silencieusement la réponse de `dev` sur les comptes utilisables, et trois suites
rougissaient — dont une sur un témoin NÉGATIF (« garde les choisis »), c'est-à-dire
là où un vert aurait pu tenir pour la mauvaise raison.

Ce n'est pas une faute de relecture : la résolution d'un conflit prend les deux
côtés quand les deux côtés ajoutent une clé, et la bonne résolution — **une seule
clé, les deux lectures fusionnées** — n'a pas de forme que `git` puisse proposer.

### Ce qui l'a attrapé

Ni `tsc` du code de production (ces fichiers n'y sont pas), ni la relecture du
diff (les deux clés sont à huit lignes d'écart, chacune avec son commentaire
justifiant sa présence). C'est le **cliquet de typecheck des tests**
(`tsc-never-loaded-tests-ratchet`, qui compile `tsconfig.test.json` et plafonne le
nombre d'erreurs non muettes) : il est passé de 76 à 99, et parmi les 23 erreurs
nouvelles, trois `TS1117 — An object literal cannot have multiple properties with
the same name` nommaient exactement les trois sites.

> Un cliquet qui PLAFONNE une mesure du code de test attrape une classe de
> défauts qu'aucune suite ne peut attraper : ceux dont le symptôme est un test
> rouge pour la mauvaise raison, ou vert pour la mauvaise raison.

### La règle que je m'applique

**Après toute fusion qui touche un double Prisma, chercher les clés en double
avant de chercher les rouges.** Concrètement, sur l'arbre fusionné :

1. rejouer le cliquet de typecheck des tests (`tsc -p tsconfig.test.json`), pas
   seulement `tsc --noEmit` du code de production — ce sont deux programmes
   différents, et le second ne voit aucun fichier de test ;
2. devant un `TS1117`, ne pas supprimer une des deux clés : **fusionner les deux
   lectures sous une seule** (`{ ...noBlockUserDelegate(), findMany: usableAccountsFindMany() }`),
   parce que chacune a été ajoutée pour une garde réelle, et qu'en jeter une
   rouvre la garde correspondante ;
3. quand les deux clés portent le même sous-nom (`findMany` ici), choisir
   explicitement laquelle sert, et l'écrire — la réponse dépend de la garde que la
   suite éprouve, pas d'une préférence.

### Le corollaire de volume, qui est une autre issue

Deux gardes de six lignes ont demandé la réparation de **treize suites**, dont
cinq qui ne touchaient ni l'une ni l'autre. Chaque double Prisma écrit à la main
est une copie de la forme du schéma, et chaque garde nouvelle les périme toutes à
la fois. C'est #20724, et ce lot en est la mesure chiffrée.
