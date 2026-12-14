## Le périmètre de test d'un lot de COMPORTEMENT se relève par le CONTENU des suites, jamais par leur nom

**Date** : 2026-12-12 · **Mesuré sur** : cycles 278 (#23587) et 279 (#21241)

### Ce qui s'est passé

Le cycle 278 a changé une loi de la messagerie : une liste de mentionnables
illisible n'établit plus rien. J'ai rejoué, avant de fusionner :

- `npx tsc --noEmit` ;
- les 225 cliquets / balayages / gardes, relevés **par leur nom** ;
- les suites du domaine, relevées par un motif de **CHEMIN** :
  `"mention|Mention|agent-response-bridge|messageMentions"` — 47 suites,
  658 témoins, tous verts.

**Trois suites cassées sont passées au travers**, et elles ont été fusionnées
dans `dev` :

| suite | pourquoi le motif de chemin l'a manquée |
|---|---|
| `MessageProcessor.test.ts` | elle exerce la chaîne de mention et ne porte « mention » NULLE PART dans son chemin |
| `bannedButActiveMemberIsNoAudience.test.ts` | son nom parle de BANNISSEMENT et d'AUDIENCE ; son harnais alimente la lecture des mentionnables |
| `unit/services/MessagingService.test.ts` | elle atteste la liaison des pièces jointes ; le lot suivant (#21241) y a ajouté une écriture |

### La règle

Le cycle 275 avait déjà appris un cran de cette leçon : **le périmètre d'un gate
se relève par le NOM des suites, pas par leur RÉPERTOIRE** (j'avais lancé 83
suites d'un dossier au lieu des 224 que leur nom désigne). Le cran suivant est
celui-ci :

> **Pour un lot de COMPORTEMENT, le nom ne suffit pas non plus. Le périmètre est
> l'ensemble des suites qui EXERCENT la loi changée, et il se relève par le
> CONTENU des fichiers de test.**

La commande, à écrire dans le journal du lot :

```bash
cd services/gateway
files=$(grep -rl "<identifiant1>\|<identifiant2>\|…" src --include=*.test.ts)
echo "suites concernées: $(echo "$files" | wc -l)"
npx jest --silent -w 2 --testPathPatterns "$(echo "$files" | sed 's|^src/||; s|[.]|\\.|g' | paste -sd'|')"
```

Les `<identifiant>` sont les noms que la loi EXPOSE — la fonction changée, ses
types, les champs qu'elle écrit — pas le mot du domaine. Pour le cycle 278 :
`extractMentionsWithParticipants`, `resolveMessageMentions`,
`replaceMessageMentions`, `validatedMentions`. **128 suites, 2 916 témoins** là
où le motif de chemin en voyait 47.

### Pourquoi c'était prévisible, et pourquoi je ne l'ai pas vu

Un motif de chemin mesure ce que les fichiers S'APPELLENT ; une loi est exercée
par ce qu'ils FONT. Les deux coïncident pour les suites écrites POUR la loi — et
ce sont exactement celles auxquelles on pense. Les autres l'exercent de biais :
un harnais de processeur, un témoin de bannissement, un témoin de liaison de
pièces jointes.

Et le coût n'est pas symétrique : un motif trop LARGE coûte des minutes de CPU,
un motif trop ÉTROIT coûte une fusion rouge sur `dev` — plus un cycle entier
pour la réparer, pendant lequel toutes les autres sessions ne peuvent plus
distinguer leur propre régression de la mienne.

### Ce que les trois rouges disaient d'autre

Aucun n'était un faux rouge, et deux étaient des **doubles partiels** : leurs
lignes de participant ne portaient pas `user`, donc le chargeur de production
JETAIT, et le `catch` que le lot venait de retirer déguisait ce défaut en
« aucun membre mentionnable ». Le troisième attestait littéralement le
laundering (`extractMentionsWithParticipants(contenu, [])`).

> **Un `catch` qui rend du vide ne cache pas seulement les défauts de la
> production : il rend verts les doubles qui mentent.** Le retrait d'un
> laundering fait donc tomber des suites qui n'ont rien à voir avec le lot — et
> c'est la meilleure raison de relever le périmètre par le contenu.
