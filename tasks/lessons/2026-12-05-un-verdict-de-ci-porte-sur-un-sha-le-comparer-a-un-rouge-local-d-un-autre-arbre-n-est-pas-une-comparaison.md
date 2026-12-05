## Un verdict de CI porte sur un SHA — le comparer à un rouge local d'un AUTRE arbre n'est pas une comparaison

**Date** : 2026-12-05 · **Cycle** : 235 (#21834) · **Coût** : une conclusion
fausse publiée dans deux endroits, et une méthode fausse enseignée avec elle.

`check-settings.mjs` rendait **8 invariants rompus** dans mon conteneur : le
segmenté du thème à 36 px au lieu de 44, et un contraste de **1,06:1** sur le
libellé non choisi. J'ai cherché le discriminant, et j'ai trouvé celui-ci :

> « `check-settings.mjs` tourne en **tranche 2**, et la tranche 2 est `success`
> sur le sha même où la tranche 3 rougissait (run 47503837918). Le discriminant
> est le moteur — Chromium **1243** ici contre **1255** en CI. Rien à corriger :
> c'est la cinquième espèce de rouge local du `CLAUDE.md`, celle qui se
> constate. »

**Tout y est vrai sauf la conclusion.** La tranche 2 ÉTAIT verte sur ce run. Le
gap de moteur EST réel. Et le défaut était néanmoins RÉEL :

| | horodatage |
|---|---|
| `fc031279`, le sha du verdict dont la tranche 2 était verte | 2026-12-05 **09:21 UTC** |
| `661c128ab`, le lot du thème qui a posé le défaut | 2026-12-05 **11:47 UTC** |

**Deux heures et demie plus tard.** Le verdict vert jugeait un arbre qui ne
contenait PAS le lot fautif ; mon arbre local, fusionné sur `dev` à
`f644342014`, le contenait. J'ai donc comparé mon rouge à un verdict portant sur
un AUTRE arbre, et conclu « artefact de moteur » sur une comparaison qui n'en
était pas une.

Mesuré ensuite, sur l'arbre courant, une fois le lot des réglages (#21902)
fusionné : `check-settings.mjs` **exit 0**, et les chiffres disent lesquels —
`themeLibre` **1,06 → 12,36**, `themeChoisi` **1,11 → 17,79**. Le défaut était
un libellé quasi invisible et des cibles tactiles de 36 px ; il est réparé.

### La leçon

> **Un verdict de CI est attaché à un SHA, pas à une branche ni à une
> journée.** Avant d'opposer un rouge local à un vert de CI, vérifier que le
> vert JUGEAIT le code qui produit le rouge — c'est-à-dire que le commit
> suspect est un ANCÊTRE du sha vert. Une seule commande le dit :
> `git merge-base --is-ancestor <suspect> <sha-du-vert>`.

Le dépôt le savait, et je l'avais lu le matin même : `scripts/ci/dev-verte.mjs`
existe précisément pour dire « ce verdict porte sur tel sha, et la branche a
avancé de N commits depuis — il ne dit rien d'eux ». J'ai appliqué cette
prudence au verdict de `dev` (c'est elle qui a ouvert le cycle) et je l'ai
oubliée en comparant une TRANCHE.

### Pourquoi cette erreur est plus coûteuse qu'un rouge mal diagnostiqué

Un mauvais diagnostic coûte du temps. Celui-ci a **publié une méthode fausse** :
« tranche verte ailleurs ⇒ mon rouge est un artefact de moteur », dans un
commentaire de PR et dans un journal de cycle, où le prochain lecteur l'aurait
reprise. Et il l'a publiée sous la forme la plus crédible qui soit — avec une
mesure exacte (1243 contre 1255), un renvoi au `CLAUDE.md`, et le mot
« mesuré ».

> **Une conclusion étayée par des faits vrais n'est pas pour autant vraie.** La
> question à poser à sa propre démonstration est : *mes faits portent-ils sur le
> même objet ?* Ici le numéro de version et le verdict de tranche étaient tous
> deux exacts, et parlaient de deux arbres différents.

### Le corollaire sur la direction du doute

La règle du dépôt dit « un rouge local que la CI ne reproduit pas est un rouge
d'ARBRE jusqu'à preuve du contraire ». J'ai inversé la charge : j'ai traité le
rouge comme un artefact dès qu'une explication d'environnement était disponible,
parce qu'elle était disponible. **Une explication qui DISPENSE d'agir mérite
d'être vérifiée plus durement qu'une qui oblige à agir** — l'économie qu'elle
promet est précisément ce qui la rend attirante.
