# Cycle 253 — la vraie cause du rouge de `dev`, et pourquoi le cycle 249 l'avait manquée (#23487)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-vlzxx9` ·
**Issues** : #23487 (livrée), #23488 (ouverte) · **Milestone** : #282 ·
**Instruit par** : cycle 249 (#23475, dont le diagnostic était FAUX), cycle 247 (un
singleton de module partagé par tous les fichiers d'un processus de test), #21431, leçon 261

## Comment ce cycle a choisi son lot

Il ne l'a pas choisi : **`dev` est redevenue rouge sur le témoin que le cycle 249 venait
de « réparer »**, dans un commit qui contenait son correctif. Run 48923907462, sha
`5796ff46`, 40 531 verts, 1 rouge — le même fichier, le même test.

## Le défaut, et ce que le message disait

```
apps/web/src/components/lens-row-departure.test.tsx:106
  Expected to contain: "Supprimer"
  Received: [ "Épingler", "Silence", "Non lu", "Mode de lecture", "Archiver" ]
```

**Les libellés sont en français.** La langue — la cause que le cycle 249 avait livrée —
était disqualifiée en une seconde.

La vraie cause est un AUTRE singleton de module. `lens-row.tsx` ne dérive l'identité du
lecteur d'aucune prop :

```ts
const guest = useSpeaksAsGuest();                      // sessionStore.session.status === 'guest'
const account = useStore(sessionStore, (s) => s.session.status === 'authenticated') || …
```

et `row-actions.ts` en fait dépendre l'entrée (`hasAccount` → `actions.hide` → `remove`).
Un voisin qui laisse `sessionStore` en `status: 'guest'` fait disparaître « Supprimer »,
**en français**. Reproduit à l'identique — même liste de libellés — par UNE ligne.

Le témoin passe `viewerId="u-moi"` : il **DÉCLARE** son lecteur en prop, et le composant
ne l'écoute pas pour ces deux verdicts.

## Pourquoi le cycle 249 s'est trompé — et c'est la leçon

Sa sabotage (catalogue `en` + `lang = 'en'`) reproduisait **exactement** le message
d'origine : même ligne, même `undefined`. Cette fidélité a été prise pour une preuve du
mécanisme.

Elle ne l'est pas. Le témoin faisait `find(...)` puis lisait `?.dataset` : **toute** cause
d'absence rendait le même `undefined`.

> **Reproduire fidèlement un symptôme prouve qu'une cause SUFFIT, jamais qu'elle est LA
> cause.** Le discriminant manquant tient en une question, à poser avant de conclure :
> *combien de causes distinctes produisent exactement cette observation ?* La réponse
> était « au moins deux », et aucune n'avait été éliminée.

**Et ce qui a tranché est la modification la plus modeste du cycle 249** : juger
l'existence de l'entrée AVANT son `data-destructive`. Elle n'a rien corrigé — elle a rendu
l'échec BAVARD, et c'est ce message qui a trouvé la cause. **Devant un symptôme dégénéré,
le premier lot ne devrait rien réparer : il devrait rendre l'échec bavard et attendre la
prochaine occurrence.** Moins satisfaisant, beaucoup plus rapide.

Détail : `tasks/lessons/2026-12-12-une-reproduction-fidele-du-symptome-ne-prouve-pas-le-mecanisme.md`.

## Ce que le cycle 249 valait quand même

L'épinglage de la langue est un défaut latent RÉEL (≥ 203 témoins, #23477) qui aurait fini
par mordre. **Le défaut n'était pas le correctif, c'était de FERMER l'issue en déclarant
la cause trouvée.** La correction est écrite en commentaire sur #23475, qui dit sans
détour que son diagnostic était faux.

## La famille, et les deux causes sont la MÊME classe

| cause | le singleton | mesuré |
|---|---|---|
| #23475 | `document.documentElement.lang` | 4 fichiers le salissent · ≥ 203 témoins en dépendent |
| #23487 | `sessionStore.session.status` | **19** fichiers posent `status: 'guest'`, **13** ne le restaurent pas |

Un seul cliquet couvrirait les deux, et la propriété ne nomme ni la langue ni la session :
*un témoin ne doit pas dépendre d'un état que son fichier n'a pas posé.* Porté par
**#23488**, avec la mesure qui manque encore (combien de fichiers posent leur session dans
un hook et la relisent dans leurs corps — c'est elle qui autorise ou interdit la
correction en une ligne).

## Preuve

| gate | résultat |
|---|---|
| `bun test lens-row-departure.test.ts` | **1 pass, 0 fail** |
| sous la sabotage `status: 'guest'` d'un voisin | **1 pass** — avant le correctif : ROUGE, mêmes libellés qu'en CI |
| suite web ENTIÈRE | voir le corps de la PR |

## Ce qui est mûr, ce qui reste

| dimension | état |
|---|---|
| 11 Maintenabilité | **mûre pour ce témoin** — il épingle sa langue ET son lecteur |
| 13 Complétude | **partielle** — les deux familles restent exposées, mesurées, portées par #23477 et #23488 |
