# 2026-11-29 — Le web réarme sa socket après une coupure décidée par la passerelle (#20823)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-82zn4n` · **Issue** : #20823

**Troisième lot de la même routine**, à la suite de #20846 (`947ff5670`) et
#20857 (`1763a8204`), tous deux fusionnés.

## Le défaut

`socket.io-client` ne relance **rien** après un `io server disconnect`. C'est
par conception, et `reconnection: true` / `reconnectionAttempts: Infinity` n'y
changent rien : ces options gouvernent la perte de TRANSPORT, pas le départ
voulu du serveur.

Le web n'avait **aucun miroir** de la loi que les deux natifs portent, donc
toute fermeture décidée par la passerelle laissait l'onglet hors ligne jusqu'au
prochain retour au premier plan ou au réseau — que seul l'utilisateur provoque.

Mesuré contre le VRAI protocole, et c'est ce qui rend le témoin crédible : un
serveur engine.io qui émet `42["error",…]` puis `41`, exactement comme la
passerelle, laissait **une seule poignée de main**.

## Ce que l'issue affirmait de faux, et il faut le dire

> « La politique est donc par MOTIF, pas « toujours » ni « jamais » — et c'est
> exactement ce que les deux miroirs natifs expriment. »

**Mesuré FAUX.** Les deux miroirs natifs n'expriment que la moitié du MOTIF
(« qui a fermé ? »). La moitié du CODE (« faut-il rouvrir ? ») n'était exprimée
par **aucune** des trois plateformes :

- `SocketDisconnectPolicy.retries(afterReason:)` ne reçoit qu'une chaîne de
  motif, dans les deux langues ;
- `handleTransportDisconnected(retries:)` appelle `scheduleReconnectWithBackoff()`
  dès que `retries` est vrai, et aucune occurrence de `suspendReconnect` /
  `reconnectBlocked` / `stopReconnect` n'existe dans les sockets du SDK.

Les deux natifs s'en sortent parce qu'un **écran** « Mettre à jour » prend la
main et arrête l'app (`AppVersionHeader.swift`, `UpgradeRequiredViewModel.kt`) —
pas parce que la politique le dit.

> **Un accident heureux n'est pas une politique.** La boucle de reconnexion
> continue de tourner derrière l'écran, et les quatre autres codes définitifs
> (`ACCOUNT_DELETED`, `SESSION_REVOKED`, `SHARE_LINK_EXPIRED`,
> `GUEST_ACCESS_REVOKED`) n'ont aucun écran équivalent. Dette : **#20955**.

C'est la troisième fois dans cette routine qu'une affirmation d'une issue, ou de
ma propre rédaction, se mesure fausse — et la deuxième où ce qui est décrit comme
« ce que les autres font déjà » n'est fait par personne.

## La loi, et pourquoi elle a DEUX moitiés

`packages/shared/utils/socket-disconnect-policy.ts` :

| moitié | la question | qui la portait |
|---|---|---|
| `serverClosedTheSocket(reason)` | « qui a fermé ? » | les deux natifs |
| `reconnectForbiddenByCode(code)` | « faut-il rouvrir ? » | **personne** |

Et `socketShouldRearm({reason, lastErrorCode})` les compose, dans cet ordre : un
code définitif n'a pas à transformer une coupure d'APP en quoi que ce soit —
elle ne réarmait déjà pas.

## Le sens de DÉFAUT est l'arbitrage du lot

La table des codes est **FERMÉE** : un code inconnu est tenu pour PASSAGER, donc
on réarme.

> Un refus passager qu'on ne rattrape pas laisse un onglet muet **pour
> toujours** ; un refus définitif qu'on rattrape coûte une boucle que le backoff
> borne à une tentative toutes les 16 s. **Entre les deux, on choisit la boucle
> bornée.**

Ce n'est pas le réflexe habituel — le dépôt est plein de gardes fail-closed —
et c'est pourquoi c'est écrit : ici la « fermeture » est un silence définitif,
et le « fail-open » est une boucle mesurable et bornée. Tout code qui mérite
l'autre arbitrage s'ajoute à la table, nommément.

## Le code est RETENU parce que l'ORDRE l'exige

La passerelle émet `error` **puis** ferme. Au moment de décider, le code est
passé : un client qui ne le retient pas ne peut appliquer que la première moitié
de la loi. La fabrique le retient par session, et le remet à zéro à chaque
connexion ÉTABLIE — un refus appartient à la session qui l'a reçu, et le garder
ferait refuser un réarmement légitime des heures plus tard.

## Le piège d'artefact du dépôt, payé en direct

`@meeshy/shared` résout `./utils/*` vers `./dist/utils/*.js`. Le premier
`bun test` du web a donc rendu

```
error: Cannot find module '@meeshy/shared/utils/socket-disconnect-policy'
```

— **un rouge qui nomme mon propre fichier neuf**, et qui n'a rien à voir avec
lui. C'est exactement la ligne que le `CLAUDE.md` racine documente (« un
artefact périmé rend un rouge qui ressemble à un défaut du dépôt »), et le
remède est `cd packages/shared && bun run build`.

> La variante que je n'avais pas anticipée : le document décrit le cas d'un
> `dist` **périmé** par le travail de quelqu'un d'autre. Ici il était périmé par
> le mien, dans la même minute. **Ajouter un module à `shared` est une étape de
> build, pas seulement une étape d'écriture.**

Et `exactOptionalPropertyTypes` du web a exigé que la loi DÉCLARE `undefined`
(`lastErrorCode?: string | null | undefined`) plutôt qu'un cast au site d'appel
— la seule réparation qui ne traverse pas la porte de typage.

## La preuve

- **RED** : les deux témoins de réarmement tombent avant le correctif, contre un
  serveur engine.io réel.
- **Trois mutations, chacune rejetée par le témoin qui la nomme** :

  | mutation | témoins qui tombent |
  |---|---|
  | le miroir web est retiré (le défaut d'origine) | refus passager · coupure sans code |
  | on réarme sans consulter le CODE | refus définitif |
  | on réarme sur TOUT motif, app comprise | refus définitif · coupure d'app |

- `bun run type-check` (`apps/web`) : **0**.
- `packages/shared` : 11 témoins de la loi, verts (vitest).

## Ce que ce lot ne fait pas

- **#20955** (neuf) — les deux natifs ne portent pas la moitié du CODE. Non
  touché : je ne peux ni compiler ni éprouver Swift et Kotlin dans ce
  conteneur (`dl.google.com` refusé par le proxy, pas de Xcode), et un lot natif
  se prouve par `ios.yml` / `android.yml`.
- **#20836** — la même boucle par l'autre bout : les natifs remettent leur
  plancher de backoff à zéro À LA CONNEXION, donc l'échelle ne monte jamais.
  Celui-ci décide **s'il faut** rouvrir ; #20836 décide **à quelle cadence**.
  Aucun des deux ne subsume l'autre.
- **`retryAfter` n'est toujours lu par personne.** `ErrorEventData.retryAfter`
  existe et aucun des trois clients ne le branche (mesuré). Le poser sans le
  brancher serait une valeur qui n'atteint aucun lecteur (leçon du cycle 122),
  donc ce lot n'y touche pas — c'est une des trois options de #20836.
