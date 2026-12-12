## Une correction systémique se mesure sur ce qu'elle PREND à ceux qui ne demandaient rien

**Date** : 2026-12-12 · **Issues** : #23475 (livrée), #23477 (ouverte) · **Cycle** : 249

### Ce qui s'est passé

Un témoin du web — un seul, sur 40 470 — rendait `dev` rouge :

```
(fail) LensRow — « Supprimer » … > le menu offre « Supprimer » et son choix pose la demande
apps/web/src/components/lens-row-departure.test.tsx:75
  Expected: "true"   Received: undefined
```

Il cherchait son entrée par son libellé FRANÇAIS. Le libellé vient de
`translate(currentInterfaceLanguage(), …)`, et `currentInterfaceLanguage()` lit
`document.documentElement.lang` — un attribut du DOM global happy-dom, qui est un
singleton de PROCESSUS. Une vingtaine de fichiers du web y posent `en`, `de`, `ar`, `es`.
Le témoin chargeait le catalogue `fr` et **n'épinglait jamais la langue**.

Reproduit à l'identique en deux lignes dans son `beforeAll`. Corrigé en épinglant la
langue dans le CORPS du témoin — un `beforeAll` ne suffit pas, le travail asynchrone d'un
voisin pouvant atterrir après lui.

### La vraie leçon n'est pas là

Elle est dans ce qui a suivi. La correction systémique tenait en **une ligne** : que
`releaseHappyDomIfRegistered()` — que tout fichier appelle dans son `afterAll` —
restaure la langue par défaut. Elle ne peut pas casser le fichier qui la rend, son
`afterAll` passant après ses propres témoins. Elle protégeait d'un coup toute la famille.

Trois mesures ont été faites avant de l'écrire :

| mesure | résultat |
|---|---|
| combien de témoins dépendent de la langue ambiante ? | **≥ 203, dans 70 fichiers** (sonde : `lang = 'en'` imposé) |
| combien de fichiers la laissent sale ? | **4** |
| combien la posent dans un HOOK et la relisent dans leurs corps ? | **7** |

La troisième a tué la ligne. Deux fichiers qui se CHEVAUCHENT — #21431 a mesuré que ça
arrive, c'est la raison d'être du compteur `claims` — et le `release` du premier remet
`fr` sous les pieds du second, **en plein milieu de ses témoins**. On aurait échangé une
instabilité contre une autre, de la même classe, et plus difficile à lire : la première
tombait sur un libellé absent, la seconde tomberait sur une langue qui change entre deux
témoins du même fichier.

> **Une correction systémique a deux bilans, et on n'en regarde spontanément qu'un.**
> Celui qu'on voit est ce qu'elle rend à la surface qui saigne. Celui qu'on ne voit pas
> est ce qu'elle PREND aux surfaces qui ne demandaient rien — et elles sont, par
> construction, hors du champ où l'on cherche. La question à poser à toute ligne qui
> « protège tout le monde » est : **qui, aujourd'hui, DÉPEND de ce que cette ligne va
> changer ?** Elle se répond par un relevé, pas par un raisonnement.

Coût des trois mesures : vingt minutes. Coût de la ligne qu'elles ont écartée : un cycle,
et une instabilité attribuée au mauvais lot pendant les suivants.

### Corollaire sur ce qu'on livre

Le cycle a donc livré **le témoin**, et porté les trois mesures dans une issue (#23477)
plutôt que de deviner la forme du cliquet. Réparer les quatre fuites sans cliquet aurait
en plus donné l'ILLUSION que la classe est fermée — une énumération qui porte la seconde
affirmation que personne ne vérifie (leçon 261). **Mieux vaut une issue qui porte trois
mesures qu'un correctif qui porte une hypothèse.**
