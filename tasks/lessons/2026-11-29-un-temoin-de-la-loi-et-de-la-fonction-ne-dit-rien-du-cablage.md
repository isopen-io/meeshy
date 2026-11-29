## Un témoin de la LOI et un témoin de la FONCTION ne disent rien du CÂBLAGE (#20897)

**2026-11-29 · #20897 · passerelle · mesuré par l'audit adversarial du lot**

### La mesure

Lot livré avec 20 témoins : 12 sur la LOI (`namedReadersWithheld`, les deux
lois composées) et 8 sur la FONCTION (`emitMentionCreated`, qui consomme le
verdict). Les deux familles prouvent leur rouge sous mutation.

L'audit a rendu UN des quatre SITES D'APPEL à la loi du plancher seul —
exactement la mutation que le journal du lot nomme comme la sienne :

```ts
withheld: editReaders.kind === 'unknown'
  ? { kind: 'unknown' as const }
  : { kind: 'withheld' as const, keys: blockedReaderKeys(editReaders) },
```

**368 suites, 5 035 témoins — tous verts.** Les 20 témoins du lot compris.

### Pourquoi aucune des deux familles ne pouvait le voir

Le défaut vit dans l'espace ENTRE la loi et la fonction — le site d'appel — et
c'est l'espace exact où vivait le défaut d'origine. Les deux familles sont de
part et d'autre.

Et le compilateur ne peut pas le tenir : `{ kind: 'withheld', keys:
blockedReaderKeys(readership) }` satisfait le type du verdict **aussi bien que
le verdict composé**.

> **Le type dit la FORME, jamais la PROVENANCE.** Un type somme bien conçu rend
> l'ignorance inexprimable (`'unknown'` n'est pas un ensemble vide) et ne rend
> rien du tout sur l'origine de la valeur. Dès qu'une garde est « appeler X et
> passer son résultat à Y », le type est muet sur le seul point qui compte.

### La forme générale, et c'est une récidive

C'est la leçon C3 de l'audit de #20906 — « les projections élargies n'avaient
AUCUN témoin » — rejouée un lot plus tard sur le CÂBLAGE au lieu de la
PROJECTION. **Et le lot qui l'a rejouée est celui qui venait d'écrire cette
leçon dans le même dépôt, le même jour.**

> Écrire une règle ne l'applique pas au lot qui l'écrit. **La relire contre son
> propre diff est une étape, pas une évidence.** Le dépôt le dit déjà, au § des
> cinq portes de liens de partage — et il le dit parce que c'était déjà arrivé.

La question à poser à tout lot qui livre une garde composée : **« si quelqu'un
rebranche UN site sur l'ancienne valeur, qu'est-ce qui rougit ? »** Si la
réponse est « un témoin de la loi » ou « un témoin de l'unité qui consomme », la
réponse est non.

### Les deux gardes, et pourquoi il en faut deux

- **un cliquet de PROVENANCE** (balayage de source, inventaire VIDE) : il couvre
  tous les sites, présents et FUTURS — ce que des témoins de comportement ne
  font jamais, et l'unité en question existait précisément parce qu'« un
  cinquième transport aurait la même occasion de ne pas recopier » le bloc ;
- **un témoin de CHAÎNE** sur au moins un transport : un balayage de source ne
  prouve pas qu'un `await` remonte jusqu'à l'émission.

Aucun ne subsume l'autre, et tous deux doivent tomber sous la mutation.

Deux pièges du cliquet, tous deux rencontrés :
- **un balayage négatif dont la sonde ne trouve rien reste VERT** — il atteste le
  vide. Il doit prouver d'abord qu'il BALAIE (inventaire des sites trouvés, figé) ;
- **un inventaire GELÉ et un inventaire VIDE ne se fondent pas.** « Mesuré, pas
  encore instruit » n'est pas « décidé large » : dans un inventaire unique, on
  lira toujours « décidé ».

Et un témoin de chaîne va par **PAIRE** : le cas qui retient ET le cas qui ne
retient pas. Sans le second, « la garde a retenu Bob » passe aussi par un
fail-closed déclenché par un harnais incomplet — pour une raison étrangère à
celle qu'on croit prouver.
