## Annuler un run EN FILE le laisse zombie, et il garde son groupe de concurrence (cycle 246, #23402)

**Mesuré le 2026-12-11, cycle 246.** J'avais un `workflow_dispatch` de `ci.yml`
en file sur une tête périmée. Par propreté — pour ne pas laisser un verdict qui
jugerait le mauvais arbre, et pour ne pas consommer des runners rares — je l'ai
annulé avant de dispatcher sur la tête courante :

```bash
gh api -X POST repos/isopen-io/meeshy/actions/runs/<vieux>/cancel
gh api -X POST repos/isopen-io/meeshy/actions/workflows/ci.yml/dispatches -f ref=<ma-branche>
```

**Quarante-cinq minutes plus tard, le nouveau run n'avait TOUJOURS pas démarré** :
`status=pending`, **zéro job**, `updated_at` à quatre secondes de sa création —
pendant que des runs créés après le mien, sur d'autres branches, étaient
`in_progress`. La file bougeait ; le mien était bloqué.

La cause tient en deux lignes :

```yaml
concurrency:
  group: ci-${{ github.event_name == 'schedule' && 'verdict-planifie' || github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/dev' && github.ref != 'refs/heads/main' }}
```

Le vieux run était **toujours `status=queued`** : ses JOBS étaient bien passés
`cancelled` (mon moniteur les avait vus), mais le RUN ne s'était jamais finalisé.
Il tenait donc encore le groupe `ci-refs/heads/<ma-branche>`, et le nouveau
attendait derrière lui — indéfiniment, parce qu'un run qui ne finit pas ne libère
rien, et que `cancel-in-progress` n'évince que ce qui est *in progress*.

Le remède, et il faut le connaître parce qu'il n'est pas dans `gh pr` :

```bash
gh api -X POST repos/isopen-io/meeshy/actions/runs/<zombie>/force-cancel
```

Immédiatement après : le zombie passe `completed cancelled`, et le run en attente
passe `pending` → `queued`.

### Les trois règles qui en sortent

- **« Annuler » n'est pas une opération atomique sur un run en FILE.** Sur un run
  démarré, l'annulation a des jobs à interrompre et le run se termine. Sur un run
  jamais démarré, il n'y a rien à interrompre, et l'état terminal n'est pas
  garanti. Après tout `cancel`, **vérifier `status` jusqu'à `completed`** — pas
  les jobs, le RUN : c'est lui qui tient le groupe.
- **Un run `pending` à ZÉRO job n'attend pas un runner, il attend un groupe.**
  C'est le discriminant, et il est gratuit : un run qui attend des runners a ses
  jobs créés en `queued`. Zéro job plus `updated_at ≈ created_at` ⇒ regarder le
  bloc `concurrency` du workflow, pas la capacité du parc. (Un run `pending` de
  `dev` est normal ici : `cancel-in-progress` y vaut `false`, donc les runs de
  `dev` font la queue par conception.)
- **Le geste de propreté est ce qui a coûté le temps.** Laisser le vieux run
  tourner aurait rendu un verdict inutile mais inoffensif, et le nouveau serait
  parti derrière lui. Annuler était le bon RAISONNEMENT (ne pas prouver le mauvais
  arbre, ménager des runners rares) et le mauvais GESTE. *Avant d'optimiser une
  file qu'on ne contrôle pas, connaître l'état terminal de l'opération qu'on
  emploie.*

### Et une note sur l'instrument

Mon moniteur surveillait le run par son id et sortait sur `completed`. Il a
expiré **deux fois sans un seul événement**, ce qui était exactement la bonne
information — « silence inattendu » — et je l'ai d'abord lu comme « la file est
lente ». Le message d'expiration le dit lui-même (*« widen the filter if silence
was unexpected »*). **Un silence prolongé d'un moniteur posé sur une chose qui
devrait bouger est un signal, pas une absence de signal** — même famille que
*un instrument de mesure cassé rend un zéro* (cycle 245) et que *une suite sautée
est VERTE* (#21126).
