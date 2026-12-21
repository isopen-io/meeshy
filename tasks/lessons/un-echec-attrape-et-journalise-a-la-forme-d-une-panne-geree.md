## Un échec attrapé et journalisé a la forme d'une panne GÉRÉE (cycle 315, #24931)

**Date** : 2026-12-20 · **Issues** : #24931, #24932 · **Cycle** : 315

### Le fait

Les deux issues demandaient un nettoyage : retirer deux `OutboxKind` déclarés et
enfilés par personne. Chacune disait, dans les mêmes termes, que le retrait
« est une MIGRATION (une ligne gravée par une version antérieure doit se jeter
sans faire tomber le décodage de la file), pas un `sed` ».

En mesurant ce que « faire tomber le décodage » signifie vraiment, le lot a
trouvé un défaut d'une autre classe que celle qu'il venait solder. `outbox.kind`
porte un `rawValue` et `OutboxRecord` se décode par `Codable` : **une seule**
ligne au genre inconnu fait lever tout `fetchAll` de la table. Or les deux sites
qui en dépendent attrapent, exactement comme il faut :

```swift
// OutboxFlusher.drainDueRows
} catch {
    outboxFlusherLog.error("Pending batch read failed — outbox not drained this pass: …")
    pending = []
}
```

`pending = []` termine le `repeat { } while pending.count == 50`, la fonction
rend `nil`, aucun réveil n'est réarmé. **Toute la file cesse de partir** —
messages non envoyés, réactions, posts, commentaires — et rien ne rougit. Le
seul site qui pourrait la réparer, `bootRecovery`, lit lui aussi par `fetchAll`
avant d'écrire : il lève à son tour, et la purge de fin de file qu'il porte ne
tourne jamais.

### Pourquoi c'est invisible

Les deux `catch` sont JUSTES. Ils ont été écrits pour empêcher un plantage, ils
l'empêchent, ils tracent. C'est cela qui rend le défaut indétectable : la file
ne tombe pas, **elle se tait**.

| ce qui se voit | ce qui se passe |
|---|---|
| l'app ne plante pas | la file est gelée |
| une ligne de journal, niveau `error` | personne ne la lit |
| la pastille de synchro | compte 0 (son `fetchCount` ne décode rien) |

Un plantage aurait désigné la ligne fautive en deux minutes. Une panne gérée
n'a aucun observateur.

> Devant un `catch` qui remplace un résultat par son élément NEUTRE — un tableau
> vide, un `nil`, un `0` — demander : *si cette branche se prend à chaque appel,
> qu'est-ce que l'utilisateur perd, et qui le lui dit ?* La valeur neutre est
> rarement neutre : `[]` ne veut pas dire « rien à envoyer », il veut dire
> « je ne sais pas ».

C'est le symétrique de la leçon #21126 — *une suite sautée est VERTE*. Là, une
mesure qui n'a pas lieu rend le silence ; ici, une lecture qui échoue rend
l'absence. Les deux se lisent comme une autorisation.

### La forme du correctif, et ce qu'elle refuse

Trois propriétés, une par façon de rater ce défaut :

1. **En SQL brut.** Rien ne se décode, donc une ligne illisible ne peut pas
   faire tomber la purge. Un filtre posé sur une requête `OutboxRecord` — la
   forme à laquelle on pense d'abord — aurait eu à décoder pour compter.
2. **Avant toute lecture décodée.** La purge OUVRE `bootRecovery`. Placée
   ailleurs dans la même transaction, elle aurait été protégée par le site
   qu'elle protège : l'ordre n'est pas un détail de style, c'est la propriété.
3. **Dérivée de `OutboxKind.allCases`**, jamais d'une liste des genres retirés
   ce jour-là.

La troisième est celle que les deux issues n'avaient pas vue en écrivant
« migration ». Une `DatabaseMigration` tourne UNE fois, sur la liste qu'on lui a
écrite : elle couvre son propre retrait et rien d'autre, et le retrait suivant
devrait s'en souvenir. La purge dérivée tourne à chaque démarrage et sait ce que
le build SAIT — c'est une propriété, pas un inventaire. Le témoin qui en fait la
différence grave un genre qu'**aucune version n'a jamais livré** : sous une
liste, il survivrait.

### Ce qui se transfère

Un `catch` qui rend l'élément neutre d'un type est un site à relire comme une
PANNE SILENCIEUSE, pas comme une robustesse acquise. La question n'est pas
« attrape-t-on l'erreur ? » mais **« que vaut la branche d'échec si elle devient
le cas nominal ? »** — et, quand la réponse est « tout s'arrête sans que rien ne
le dise », le correctif n'est pas de mieux journaliser : c'est de rendre la
lecture INCAPABLE d'échouer pour cette raison-là.
