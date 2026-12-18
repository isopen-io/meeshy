## Une reproduction FIDÈLE du symptôme ne prouve pas le mécanisme, quand le symptôme est dégénéré (2026-12-12, #23475, #23487)

*2026-12-12, cycle 253, en voyant `dev` redevenir rouge sur le témoin que je venais de « réparer ».*

### Ce qui s'est passé

`Tests · web` rouge sur un témoin parmi 40 532 :

```
lens-row-departure.test.tsx:75  Expected: "true"  Received: undefined
```

J'ai trouvé que le témoin cherchait son entrée de menu par son libellé FRANÇAIS sans
épingler `document.documentElement.lang` — un attribut du DOM global happy-dom, singleton
de PROCESSUS qu'une vingtaine de fichiers du web posent à `en`, `de`, `ar`, `es`. J'ai
écrit la sabotage, et elle a rendu **exactement** le message d'origine : même ligne, même
fichier, même `undefined`.

J'ai livré. `dev` est redevenue rouge **sur le même témoin**, dans un commit **qui
contenait mon correctif** :

```
Expected to contain: "Supprimer"
Received: [ "Épingler", "Silence", "Non lu", "Mode de lecture", "Archiver" ]
```

**Les libellés sont en français.** La langue n'était pas la cause. La vraie cause est un
AUTRE magasin de module : un voisin laisse `sessionStore` en `status: 'guest'`, donc
`hasAccount` est faux, donc `actions.hide` est faux, donc l'entrée n'existe pas.

### La leçon

Le témoin faisait `find(...)` puis lisait `?.dataset` : **toute** cause d'absence rendait
le même `undefined`. Un symptôme dégénéré se reproduit par n'importe laquelle de ses
causes, et la reproduction ne départage rien.

> **Reproduire fidèlement un symptôme prouve qu'une cause SUFFIT, jamais qu'elle est LA
> cause.** La fidélité du message — même ligne, même valeur — donne à cette inférence une
> force qu'elle n'a pas : c'est précisément parce que la reproduction était parfaite que
> je n'ai pas cherché plus loin.
>
> Le discriminant manquant tient en une question, à poser AVANT de conclure :
> **« combien de causes distinctes produisent exactement cette observation ? »** Ici la
> réponse était « au moins deux », et je n'en avais éliminé aucune. Un `undefined`, un
> `null`, un tableau vide, un `false` : toutes les valeurs par défaut du langage sont des
> symptômes dégénérés, et ce sont elles qu'on rencontre.

### Le corollaire pratique

**Dé-dégénérer l'observation est la PREMIÈRE action, pas une amélioration de confort.**
Des trois modifications livrées par #23475, celle qui a tout décidé est la plus modeste :
juger l'existence de l'entrée AVANT de lire son attribut.

```ts
expect(labels.map((b) => b.textContent)).toContain('Supprimer');   // ← celle-ci
expect(remove?.dataset.destructive).toBe('true');
```

Elle n'a rien corrigé. Elle a fait parler l'échec — `Received: [ … ]` — et ce message a
disqualifié la langue en une seconde, là où une relecture du code ne l'avait pas fait en
un cycle. **Devant un symptôme dégénéré, le premier lot ne devrait rien réparer : il
devrait rendre l'échec bavard, et attendre la prochaine occurrence.** C'est moins
satisfaisant et beaucoup plus rapide.

### Ce que le lot fautif valait quand même

L'épinglage de la langue est un défaut latent RÉEL — mesuré sur ≥ 203 témoins dans 70
fichiers (#23477) — et il aurait fini par mordre. Un correctif juste sur une cause qui
n'était pas celle du jour n'est pas une perte ; **le défaut était de FERMER l'issue en
déclarant la cause trouvée.** La reproduction autorisait « cette cause existe » ; elle
n'autorisait pas « c'est celle-là ».

### La famille, mesurée

Les deux causes sont la MÊME classe, et c'est ce qui rend la paire instructive : un
témoin qui hérite d'un singleton de module ambiant au lieu de le poser. Mesuré sur
`sessionStore` : **19** fichiers posent `status: 'guest'`, **13** ne le restaurent dans
aucun hook de sortie. Sur `documentElement.lang` : 4 le salissent, ≥ 203 témoins en
dépendent. **Un seul cliquet couvrirait les deux** — c'est le sujet de #23477 et #23487.
