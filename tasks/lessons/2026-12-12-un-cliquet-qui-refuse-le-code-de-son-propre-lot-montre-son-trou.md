## Un cliquet qui refuse le code de son propre lot est en train de montrer son trou (2026-12-12, #23488)

*2026-12-12, cycle 256 — le premier fichier à avoir besoin d'une forme était celui du lot
qui écrivait la garde.*

### Ce qui s'est passé

Le cliquet de #23488 refuse qu'un fichier de témoins laisse écrit un singleton de module.
Il reconnaissait le DOM profond à sa forme littérale :
`document.documentElement.lang = …`.

Son helper d'isolation, `isolateInterfaceLanguage`, a dû lire le DOM autrement : un
fichier peut DÉSENREGISTRER la fenêtre happy-dom dans son propre `afterAll`, et un
`document` nu lève alors `ReferenceError`. La lecture sûre passe par un alias —
`const racine = globalThis.document?.documentElement`.

Le cliquet a aussitôt rougi, en disant que **son propre helper ne rendait plus rien**.

### La tentation, et pourquoi elle était fausse

La réaction immédiate est de ramener le helper à la forme littérale, ou de l'inscrire
comme exception : c'est un fichier d'outillage, le cliquet « a tort sur lui ».

Il n'avait pas tort. **Il disait la vérité sur lui-même** : il ne reconnaissait qu'une
forme, donc il suffisait d'un alias local — deux lignes, aucune intention de contournement
— pour sortir entièrement de sa portée. Le trou n'était pas dans le helper ; il était dans
la garde, et le helper venait seulement d'être le premier à marcher dessus.

### La règle

> **Quand un cliquet refuse le code du lot qui l'écrit, le premier réflexe est de le
> croire.** Un garde de FORME ne garde que les formes qu'il connaît, et son auteur est le
> premier à en écrire une qu'il ne connaît pas — parce qu'il est le premier à écrire du
> code dans son domaine avec une contrainte réelle en face. Le refus est un échantillon
> gratuit de la population que la garde va manquer.

Le discriminant pratique, en une question : **est-ce que ce que je viens d'écrire est
illégitime, ou seulement inhabituel ?** Si c'est légitime, le correctif est dans la
garde, pas dans le code refusé — et il faut le mesurer : ici,
`collectAliasDocumentElement` plus `estDocument` sur les quatre porteurs
(`document`, `globalThis`/`window`/`self`.document, avec `?.`).

### Pourquoi c'est l'inverse du cycle 255

Le cycle 255 a appris qu'**écrire une règle ne l'applique pas au lot qui l'écrit** : la
règle fraîche se sent acquise et son auteur la viole.

Ici, l'auteur ne viole rien — il écrit du code juste, et c'est la GARDE qui est trop
étroite. Les deux se ressemblent au premier coup d'œil (« mon lot et ma règle sont en
désaccord ») et appellent des gestes opposés : au cycle 255, corriger le lot ; ici,
élargir la garde. **Ce qui les sépare est la question ci-dessus, et elle se pose dans cet
ordre — on juge la légitimité du code AVANT de juger le verdict de la garde.**

### Le corollaire d'exemption

Ce lot a aussi posé que **toute exemption d'un cliquet est vérifiée** :
`RESTAURES_AU_PRELOAD` exige que le module exemptant soit encore préchargé,
`HELPERS_DE_RENDU` que le helper écrive encore ses cibles. C'est la même famille de
défaut vue d'un autre bord : une exemption qui survit à sa raison d'être fait AFFICHER un
vert à une famille non gardée, et un vert ne pose aucune question. Si le cliquet n'avait
pas vérifié son helper, vider son corps l'aurait laissé muet sur 36 fichiers.

### Les signes

- Un garde que son propre lot doit contourner, même « juste pour l'outillage ».
- Une exception nommée dont la justification est « c'est notre fichier ».
- Une exemption dont rien ne vérifie que le module exemptant fait toujours le travail.
