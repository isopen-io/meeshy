## Un `| head` sur un relevé d'exhaustivité en fait un ÉCHANTILLON, sans le dire (2026-11-29, #21006)

**2026-11-29 · #21006**

### Ce qui s'est passé

Avant d'écrire un fichier de témoins neuf pour `autoDeliverToOnlineRecipients`,
j'ai relevé les témoins existants :

```bash
grep -rln "autoDeliverToOnlineRecipients" src --include=*.ts | head
```

La sortie faisait **exactement dix lignes**. `head` a tronqué juste avant
`src/__tests__/unit/handlers/MessageHandler.autoDeliver.test.ts` — le fichier
**dédié** à cette unité : 473 lignes, assertions sur les rooms, sur la charge
utile, sur les deux identités, et sur le chemin ANONYME en entier.

J'ai donc écrit son jumeau, en inscrivant dans un doc-comment de production que
« un témoin de ce chemin était impossible à écrire sans construire tout le
handler ». Faux, et faux par ma mesure.

### Pourquoi c'est pire qu'une autre troncature

> **Une sortie tronquée par `head` est indistinguable d'une sortie complète** :
> ni marqueur, ni avertissement, ni reste. Un `tail` laisse voir qu'on a sauté le
> début ; un `head` ne laisse rien voir du tout. Et il tronque d'autant plus
> silencieusement que le relevé est exactement à la limite — dix lignes rendues
> par un `head` sans argument ne ressemblent pas à une coupure, elles
> ressemblent à un résultat.

Le `head` est bon pour **regarder** (« à quoi ça ressemble ? ») et faux pour
**compter** ou pour **conclure à l'absence**. Ce sont deux usages, et c'est la
question posée qui décide : *« y en a-t-il d'autres ? »* n'admet pas de `head`.

### Le second visage, dans le même lot

Mon balayage local de preuve portait sur quatre répertoires — 283 suites,
4 196 témoins, **zéro rouge**. La CI, elle, répartit la suite gateway ENTIÈRE
sur trois tranches, et c'est elle qui a rendu un **troisième** harnais à double
partiel : neuf témoins du chemin anonyme en `TypeError`, dans un répertoire que
ma portée ne couvrait pas.

> **« 283 suites vertes » était vrai ; « l'arbre est vert » ne l'était pas, et
> seule la seconde phrase autorise à fusionner.** Un compte est une affirmation,
> et sa PORTÉE en est une aussi — le `CLAUDE.md` racine le dit déjà des rouges de
> conteneur, et cela vaut des verts.

Le remède n'est jamais un chiffre plus gros : c'est de faire tourner la MÊME
portée que le gate qui tranche, et de DIRE sur quoi on a compté.

### La règle

1. Un relevé qui répond à « y en a-t-il d'autres ? » n'a **pas** de `| head` —
   et s'il est long, c'est `| wc -l` d'abord, puis la liste.
2. Avant d'écrire un fichier de témoins neuf pour une unité, le relevé de ses
   témoins existants est un relevé d'exhaustivité : règle 1.
3. Une preuve locale nomme sa PORTÉE à côté de son compte, et cette portée se
   compare à celle du gate qui décide de la fusion.
