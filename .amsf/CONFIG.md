# Outillage détecté et commandes de vérification

| Élément | Valeur | Source |
|---|---|---|
| Orchestrateur | Turborepo 2.11 | `turbo.json` |
| Workspaces | `apps/*`, `services/*`, `packages/*` | `pnpm-workspace.yaml`, `package.json` |
| Gestionnaire | bun 1.3.14 en CI et dans les images, pnpm 9.15.0 en voie de secours | `ci.yml`, Dockerfiles |
| Node | 22 | `package.json` `engines` |
| Versions | Changesets, base `dev` | `.changeset/config.json` |
| Base | MongoDB 8 via Prisma 6.19, Redis 8 | `packages/shared/prisma/schema.prisma` |
| Zones touchées | `scripts/ci-affected.mjs`, voie de parité `scripts/ci/voie-parite.mjs` | `ci.yml` job `changes` |

## Commandes

```bash
bun install --ignore-scripts --no-save
(cd packages/shared && npx prisma generate --generator client && bun run build)
(cd packages/shared && bun run type-check && bun run test)
(cd apps/web && bun run type-check && bun run build && bun run test)
(cd services/gateway && bun run type-check && bun run test)
(cd services/agent && bun run type-check && bun run test)
bun audit
BUN=<bun 1.3.14> node .amsf/scripts/check-image-resolution.mjs gateway agent web
```

## Client Prisma derrière le proxy (2026-12-07)

`binaries.prisma.sh` est refusé, mais la génération des types n'a pas besoin du moteur. Pointer les deux variables sur un fichier quelconque fait sauter le téléchargement :

```bash
printf stub > /tmp/moteur-factice.so.node
cd packages/shared && PRISMA_QUERY_ENGINE_LIBRARY=/tmp/moteur-factice.so.node \
  PRISMA_SCHEMA_ENGINE_BINARY=/tmp/moteur-factice.so.node \
  PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1 npx prisma generate --generator client
```

Le client ainsi généré sert le type-check et les suites de la passerelle et de l'agent, qui simulent Prisma. Il ne peut exécuter aucune requête. Trois suites `*-prisma-accepts` de la passerelle, qui font valider une requête par le moteur réel, restent donc rouges en session.

## Outils d'image pour la suite de la passerelle

La CI les installe ; un conteneur de session non. Sans eux, six suites HEIC, AVIF et EXIF rougissent :

```bash
apt-get update && apt-get install -y --no-install-recommends \
  libjpeg-turbo-progs libavif-bin libheif-examples libheif-plugin-libde265
```

## Limites mesurées des conteneurs de session (2026-12-07)

- Aucun registre d'images n'est joignable (Docker Hub, ghcr, ECR, quay, mcr) : le démon Docker démarre, mais aucune image ne se construit. Un Dockerfile ne se prouve que par `docker.yml`.
- Pas de Xcode. Java et Gradle sont là, mais le SDK Android est refusé par le proxy : iOS, SDK et Android ne se prouvent que par leurs workflows.
- PyPI est joignable, `download.pytorch.org` non : le traducteur n'a pas été rejoué en session, ses quatre jobs CI font foi.
- Le bun de l'image est 1.4.4 : `bun.lock` ne s'écrit que depuis bun 1.3.14 (`npm i bun@1.3.14` dans un dossier à part).
- Repartir de `node_modules` supprimés : une installation `--frozen-lockfile` sur un arbre déjà peuplé ne retire pas les copies périmées (`baselines/2026-12-07.md`).
- 7 Go de mémoire : le type-check du web et une suite jest lancés ensemble se font tuer (sortie 137), et `tsc-never-loaded-tests-ratchet.test.ts` (4,4 Go) ne conclut pas.
- GraphQL GitHub est injoignable : les champs du projet « Meeshy — pilotage » ne se posent pas depuis une session.
