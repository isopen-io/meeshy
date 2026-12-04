# 2026-12-04 — Les trois causes d'« unproven » épuisent ce que l'adaptateur SIGNALE (#21125)

**Date** : 2026-12-04 · **Branche** : `claude/exciting-planck-87dm1d` · **Issue** : #21125

Second lot du cycle, après #21126. Constat C3 de l'audit adversarial de #21081.
L'issue exigeait une INSTRUCTION avant toute écriture — « à vérifier dans son
dépôt avant d'écrire quoi que ce soit ici » — et c'est elle qui a décidé de la
forme du lot.

## Les deux fenêtres, vérifiées dans la version INSTALLÉE

| fenêtre | ce que le code fait | conséquence |
|---|---|---|
| **(a)** | `const numSub = await this.serverCount()` est lu **avant** `this.pubClient.publish(this.requestChannel, request)`, et `numSub` n'est jamais relu à la résolution | un nœud qui (re)souscrit dans cette fenêtre répond après que `msgCount === numSub` a résolu : ses occupants manquent, **sans rejet** — alors que sa souscription de DIFFUSION, partie dans le même pipeline, lui livre bien l'émission |
| **(b)** | `request.msgCount++` précède `if (!response.sockets \|\| !Array.isArray(response.sockets)) return;` | une réponse sans tableau `sockets` compte comme « répondu », la promesse résout en silence, ce nœud manquant |

Les deux rendent une lecture **faussement complète** : ni rejet, ni échéance, ni
socket orpheline — donc invisibles aux trois causes d'`'unproven'`.

## L'instruction, et ce qu'elle a tranché

| piste | verdict, et sa source |
|---|---|
| monter de version | **impossible** — `npm view @socket.io/redis-adapter versions` : 8.3.0 est la DERNIÈRE publiée, `time.modified` 2024-03-13 |
| attendre un correctif amont | **pas disponible** — `lib/index.ts` de la branche `main` porte les DEUX comportements à l'identique (lu le 2026-12-04) |
| relire `numSub` après les réponses | **hors de portée d'un appelant** — `numSub` vit dans l'état privé de la requête de l'adaptateur |
| valider la forme de chaque réponse | **hors de portée d'un appelant** — l'adaptateur jette la réponse malformée et résout sans rien dire |
| comparer `serverCount()` avant / après NOTRE appel | **NARROWING, pas une fermeture** — un nœud qui souscrit puis se retire dans la fenêtre laisse le compte égal ; coût de deux `PUBSUB NUMSUB` de plus par frappe pour un verdict non concluant |

**Aucune forme accessible au module ne les ferme.** La seule qui le ferait est
amont, et c'est **#21507**, ouverte avec ses deux chemins (PR amont / patch
local) et son critère de fin.

> La mesure qui change le lot est la deuxième ligne. Sans elle, « monter de
> version » reste une piste plausible qu'on laisse en suivi — et un suivi
> plausible non mesuré se recopie de cycle en cycle (§ « un suivi hérité est une
> AFFIRMATION », cycle 107). Elle a coûté une lecture de fichier amont.

## Ce que le lot livre, et pourquoi ce n'est pas du code de production

L'issue le demandait ainsi : « si aucune ne les ferme, le dire : la portée de la
garde est *complète à un nœud, best-effort au-delà*, et c'est une affirmation à
écrire, pas à sous-entendre ».

1. **Le doc-comment de `conversationRoomOccupants.ts` porte les deux fenêtres**,
   citées depuis le code installé, la table d'instruction ci-dessus, l'état
   LATENT et sa raison (`numSub <= 1` ⇒ lecture locale ⇒ exacte), et le renvoi à
   #21507.
2. **Deux témoins de CARACTÉRISATION** gèlent la limite en forme EXÉCUTABLE
   (`conversationRoomOccupants-21081.test.ts`) : l'unité rend `'keys'` — une
   AFFIRMATION — sur une lecture partielle bien formée, et rien ne la distingue
   d'une room qui ne contient vraiment que ces occupants.

> **Une limite écrite seulement en prose est INCAPABLE DE ROUGIR.** Le dépôt l'a
> déjà payé : la limite du balayage de forme 2 vivait dans un doc-comment, et
> #4139 a vécu dedans en entier. Un témoin de caractérisation ne corrige rien ;
> il garantit qu'une détection ajoutée plus tard fasse tomber la portée annoncée
> dans le MÊME lot, au lieu de laisser deux affirmations se contredire.

Et leur propre portée est MESURÉE, pas annoncée — ce serait la faute que l'issue
corrige :

| détection ajoutée | ce qui tombe |
|---|---|
| « une liste VIDE est suspecte » | le témoin de la fenêtre (b) **et** « une room VIDE est une AFFIRMATION » — vérifié par mutation |
| comparer `serverCount()` avant / après | le témoin de la fenêtre (a), **structurellement** : la détection exige d'élargir `ConversationRoomIO`, que le harnais construit |

Le témoin de la fenêtre (a) ne tombe PAS sous la première détection : sa liste
n'est pas vide. Les deux ne sont pas interchangeables, et le dire fait partie du
lot.

## Les trois rouges de l'arbre, et aucun n'était de ce lot

`tsc` a rendu des erreurs dans `src/services/kernel/` — un répertoire que ce lot
ne touche pas. Les trois remèdes du `CLAUDE.md` racine, dans l'ordre où ils ont
mordu :

| rouge | remède |
|---|---|
| `Property 'KERNEL_STATE' does not exist on type …` | `cd packages/shared && bun run build` |
| `Cannot find module '@serenity-kit/opaque'` | `bun install --ignore-scripts --no-save` |
| `PrismaClient … is missing kernelVault, kernelCategoryKey, kernelItem …` | `cd packages/shared && npx prisma generate --generator client` |

> **Un rouge local qui nomme le code d'un lot fraîchement fusionné se confronte
> d'abord à l'ARBRE.** Les trois sont documentés, et les trois sont tombés le
> même soir sur un arbre à jour — le troisième n'était pas dans la table du
> `CLAUDE.md` sous cette forme (des MODÈLES neufs, pas un champ neuf), et c'est
> la même cause.

Et le `TSC=0` du premier passage était FAUX : `npx tsc --noEmit 2>&1 | tail -2`
rend le code de `tail`. C'est le piège que le `CLAUDE.md` de la passerelle écrit
(« ne jamais passer un gate par un pipe quand c'est son code de sortie qu'on
interroge ») — rencontré en l'ayant lu, ce qui est la mesure de ce que vaut une
règle qu'on n'a pas outillée.

## Preuve

| garde | verdict |
|---|---|
| les deux témoins de caractérisation | verts, et **tombés par mutation** dans la direction qui compte (une détection ajoutée) |
| `src/socketio` entier + budgets de taille + `jest-suite-count` | **246 suites / 3 521 témoins verts** |
| `tsc --noEmit` passerelle, code de sortie LU | **0 erreur** (après les trois remèdes d'arbre ci-dessus) |
| taille du fichier gardé | 338 lignes, dans le budget |

## La CI n'a pas mesuré ce lot, et c'est à écrire

Le run dispatché (47413565683, tête `22c1bddad`) porte **quatre** rouges, et
**aucun n'est de ce lot** — chacun reproduit hors de la branche, et chacun a
déjà son issue :

| job | cause | preuve que ce n'est pas le lot | suivi |
|---|---|---|---|
| `Qualité TS (bun)` | dette `any` 487 / 481 (`KernelPrisma`) | reproduit sur `origin/dev` **détaché** (`baa598415`) ; le diff n'ajoute aucun `any` | #21513 |
| `Tests · voie de parité` | `/kernel/destroy` émis, non servie | idem, reproduit sur `dev` détaché | #21509, #21514 |
| `Playwright · tranche 3` | la MÊME adresse morte, par un autre script du shard | idem | #21514 |
| `Playwright · tranche 4` | `doigt : un glissé fait défiler le carrousel des montages` | le diff ne porte **aucun** fichier `apps/web` ni `packages/shared` | #8736 (ouverte, ce gate est l'un de ses témoins) |

**Et le premier a une conséquence qui dépasse son job.** `ci.yml` déclare
`test: needs: [quality, changes]` : `Qualité TS` rouge ⇒ le job de tests est
**SKIPPED**, matrice non déployée — le run le montre littéralement, le nom du
job n'étant même pas interpolé (`skipped · Tests · ${{ matrix.package.name }}`).
**Aucune tranche passerelle n'a donc tourné sur ce lot**, et c'est vrai de toute
PR du dépôt dans cette fenêtre. C'est #16947 observé en vrai : la preuve passe
de « rouge » à « non mesuré ».

> **Un rouge qui SKIPPE coûte plus qu'un rouge qui tombe.** Les deux sont rouges
> au tableau ; seul le second dit quelque chose du code. Devant un gate rouge,
> la question n'est donc pas seulement « qu'est-ce qui est cassé ? » mais
> **« qu'est-ce qui n'a plus été MESURÉ parce que ça l'était ? »** — et elle se
> répond sur les `needs:` du workflow, pas sur le journal du job.

La preuve de ce lot reste donc **locale**, sur l'arbre fusionné (table
ci-dessus), et ce document le dit plutôt que de laisser croire à une preuve de
gate. Elle sera à refaire en CI après #21513.

## Ce qui reste

- **#21507** — la fermeture amont des deux fenêtres (ouverte par ce lot).
- **#21127** — trois registres de salon encore par processus : ouverte, non touchée.
- **#21084** — remesurée ce jour : la fenêtre de course n'est pas close, mais
  #21081 a fermé la fenêtre symétrique d'`AuthHandler`.
