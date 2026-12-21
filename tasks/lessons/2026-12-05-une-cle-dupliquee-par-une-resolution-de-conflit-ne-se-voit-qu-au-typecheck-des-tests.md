## Une clé dupliquée par une résolution de conflit ne se voit ni à `tsc`, ni aux témoins, ni à la relecture — seulement au typecheck des TESTS

- **Date** : 2026-12-05
- **Correction du porteur** : `34453c3d1a`, poussée directement sur `claude/exciting-planck-r9och7`
- **Lot** : PR #21500, fusion de `dev` (`762e0717e5`)

### Ce qui s'est passé

En résolvant neuf conflits, j'ai gardé dans `comments-audience.test.ts` **deux clés `findMany:`** dans le même objet littéral — la mienne et celle de `dev`. En JavaScript, la seconde gagne et la première disparaît en silence. Le porteur a dû le corriger lui-même, à 01:18, avec la preuve : « cliquet de typecheck des tests vert (76) ; comments-audience 39/39 ».

### Pourquoi rien ne l'a vu

| instrument | ce qu'il a dit |
|---|---|
| `tsc -p tsconfig.json` | **0 erreur** — le `tsconfig` de la passerelle EXCLUT `__tests__` |
| les 178 témoins que j'ai lancés | **verts** — la seconde clé faisait le travail de la première |
| ma relecture du conflit | rien — les deux blocs étaient séparés par vingt lignes, chacun avec son commentaire plausible |
| `tsc -p tsconfig.test.json` (cliquet) | **TS1117, 77 > 76** |

Le seul instrument capable de le voir est celui que je n'ai **pas** lancé.

### Et je connaissais déjà ce défaut

Plus tôt dans la MÊME session, une fusion de `dev` avait produit **trois** clés `user:` dupliquées dans trois fichiers de témoins, et la seconde effaçait à chaque fois le `usableAccountsFindMany` de `dev`. Je l'avais trouvée par ce cliquet, réparée, et écrite. Puis j'ai refait exactement la même chose, deux fusions plus tard, sans relancer le cliquet.

> **Connaître un défaut ne protège pas contre lui : seul l'instrument protège.** Une leçon écrite n'est pas une garde ; elle ne vaut que si elle se transforme en commande lancée.

### La règle

**Une résolution de conflit dans un fichier de TÉMOINS se termine par `tsc -p tsconfig.test.json`, toujours.** C'est la seule porte qui voie les fichiers de tests, et la famille de défauts qu'elle attrape — clé dupliquée, clé fantôme, double partiel — est exactement celle qu'une fusion fabrique, puisqu'une fusion assemble deux objets littéraux écrits séparément.

Et la liste des gates d'une fusion n'est pas celle d'un lot ordinaire :

```bash
cd packages/shared && npx prisma generate --generator client && bun run build  # préconditions
cd services/gateway
npx tsc --noEmit -p tsconfig.json          # la production
npx tsc --noEmit -p tsconfig.test.json     # ← CELUI-LÀ, que les témoins verts ne remplacent pas
npx jest --silent <les suites touchées>
bash ../../scripts/check-any-debt.sh
```

### Le signe qui aurait dû suffire

Mon propre message de fusion énumérait fièrement « 10 suites et 178 témoins verts » — un compte, donc une **affirmation**, et le dépôt enseigne qu'un compte porte aussi sa PORTÉE. 178 témoins verts ne disent rien des fichiers que le compilateur ne lit pas. **Un vert ne pose aucune question** : c'est la leçon du même jour sur les artefacts périmés, et elle vaut pour la portée d'un gate autant que pour la fraîcheur d'un `dist`.
