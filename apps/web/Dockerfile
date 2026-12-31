# syntax=docker.io/docker/dockerfile:1
# =============================================================================
# MEESHY WEB v3.1 — l'application à page unique, servie en STATIQUE
# Contexte de construction : la racine du monorepo (../../)
# Dockerfile : apps/web/Dockerfile
# =============================================================================
# CE QUI CHANGE PAR RAPPORT À apps/web-old-version3/Dockerfile, et pourquoi :
#
#   · L'image finale est nginx, pas Node. Cette application n'a AUCUN rendu à
#     l'exécution : Vite émet un bundle et cinq documents préchauffés, point.
#     Un runtime Node n'aurait rien à exécuter — il ne ferait que servir des
#     fichiers, pour ~150 Mo au lieu de ~50.
#
#   · DEUX paquets du monorepo entrent, et seulement ceux que le manifeste
#     déclare : `@meeshy/design-tokens` (la palette dérivée d'iOS) et
#     `@meeshy/shared` (les types du domaine et trois lois — Prisme, présence,
#     accent de conversation). La règle du dépôt est la même dans les deux
#     sens : tout ce que l'application importe hors de `apps/web/` doit
#     entrer dans l'image ET dans les déclencheurs de `docker.yml`, et rien
#     d'autre n'y entre « au cas où ». `packages/shared` a rejoint cette liste
#     avec #5493, quand la projection locale des types a été retirée.
#
#   · La construction TOURNE SOUS BUN, et ce n'est pas une préférence : le
#     greffon de préchauffage de `vite.config.ts` lance
#     `bun run scripts/prerender-institutional.tsx`, qui rend du JSX avec la
#     pragma preact. Une image de construction sans bun produirait un `dist`
#     sans les cinq pages — et un service worker qui servirait la coquille de
#     l'application à leur place. Défaut SILENCIEUX : le build sortirait vert.
ARG BUN_VERSION=1.3.14

# ===== CONSTRUCTION =====
FROM docker.io/oven/bun:${BUN_VERSION}-alpine AS builder

WORKDIR /app

# LE MANIFESTE DE L'APPLICATION DEVIENT CELUI DE LA RACINE, et on lui greffe la
# liste des workspaces RÉELLEMENT présents dans l'image. C'est le motif éprouvé
# d'`apps/web/Dockerfile`, et il ferme un piège : recopier le manifeste de la
# racine du dépôt déclarerait `apps/*`, `services/*`, `packages/*` — neuf
# workspaces dont un seul est ici. L'installation chercherait alors des arbres
# absents.
#
# Corollaire, pour la même raison : PAS de `--frozen-lockfile`. Le lockfile du
# dépôt décrit les neuf workspaces ; l'image n'en porte qu'un, donc un gel
# échouerait sur un écart qui est voulu.
COPY apps/web/package.json ./
COPY packages/design-tokens/ ./packages/design-tokens/
# `@meeshy/shared` est la source de vérité des types ET de trois lois que
# l'application ne réécrit pas (Prisme, présence, accent de conversation). Son
# `exports` pointe `dist/`, donc l'image doit le CONSTRUIRE — c'est du `tsc`
# seul : aucune entrée de son `tsconfig` n'importe `@prisma/client`, ce qui
# tient la génération Prisma hors de cette image.
COPY packages/shared/ ./packages/shared/

# `bun -e` et non `node -e` : l'image de construction est celle de bun, et rien
# n'y garantit un binaire node.
RUN bun -e "const f=require('fs');const p=JSON.parse(f.readFileSync('package.json','utf8'));p.workspaces=['packages/design-tokens','packages/shared'];f.writeFileSync('package.json',JSON.stringify(p,null,2));" \
    && printf 'packages:\n  - "packages/design-tokens"\n  - "packages/shared"\n' > pnpm-workspace.yaml

# `--ignore-scripts` : le postinstall de `grpc-tools` télécharge un binaire par
# une URL S3 que les proxys sortants réécrivent, et l'installation s'arrête là
# en laissant des arbres partiels. Aucun gate de cette application n'en dépend
# (§ « Local Test Parity » du CLAUDE.md racine).
RUN bun install --ignore-scripts --no-save

# CETTE COPIE ÉCRASE LE MANIFESTE PATCHÉ ci-dessus — c'est le défaut que le
# Dockerfile de l'ancienne application avait déjà documenté, et il ne se voit
# pas : l'installation a déjà eu lieu, les liens de workspace tiennent, et rien
# ne rougit tant que personne ne relance une résolution. On le referme en
# rejouant le patch, et on VÉRIFIE que le lien du seul paquet du monorepo est
# bien là avant de construire.
COPY apps/web/ ./

RUN bun -e "const f=require('fs');const p=JSON.parse(f.readFileSync('package.json','utf8'));p.workspaces=['packages/design-tokens','packages/shared'];f.writeFileSync('package.json',JSON.stringify(p,null,2));" \
    && test -e node_modules/@meeshy/design-tokens \
    || { echo "le lien de workspace @meeshy/design-tokens est absent"; exit 1; }
RUN test -e node_modules/@meeshy/shared \
    || { echo "le lien de workspace @meeshy/shared est absent"; exit 1; }

# `@meeshy/shared` sert son `dist/` : sans cette étape, l'import se résout sur
# un répertoire vide et le build échoue — ou pire, un bundler indulgent le
# laisse passer et l'application perd le Prisme en silence.
RUN cd packages/shared && bun run build
RUN test -s packages/shared/dist/utils/conversation-helpers.js \
    || { echo "packages/shared n'a pas produit son dist"; exit 1; }

# **L'ORIGINE DE L'API SE DÉCLARE AU DÉMARRAGE, plus au build (#10208).**
# `MEESHY_API_URL` / `MEESHY_WEB_URL`, lues par `docker/runtime-config.sh`
# (étape `runner`), sinon la passerelle se déduit de l'hôte de la page. Cet
# `ARG` reste pour une COQUE ou une image qui veut figer son origine : il passe
# après la configuration de démarrage, avant la déduction. `docker.yml` ne le
# pose plus — une même image vaut pour le staging et la production.
ARG VITE_API_BASE=""
ENV VITE_API_BASE=${VITE_API_BASE}

# **LA SOURCE DE DONNÉES SE FIGE ICI AUSSI, et pour la même raison (#5929).**
# `config.ts` rend `env.VITE_DATA_SOURCE === 'gateway' ? 'gateway' : 'fixtures'` :
# sans cet `ARG`, l'image se construit sur les FIXTURES — Kwame Mensah, Amina
# Diallo — tout en pointant la vraie passerelle. C'est le pire des deux mondes :
# l'application A L'AIR branchée, et `staging.meeshy.me` a servi des données
# fabriquées jusqu'au 2026-09-10 sans que rien ne rougisse.
#
# Le défaut reste `fixtures` : un `bun run build` local n'exige alors aucune
# passerelle. C'est le workflow qui pose `gateway` sur les images DÉPLOYÉES
# (`docker.yml`, § build-args de `webapp`), là où une passerelle existe.
ARG VITE_DATA_SOURCE=""
ENV VITE_DATA_SOURCE=${VITE_DATA_SOURCE}

# Le troisième levier de construction, DÉCLARÉ pour être réglable — même s'il
# n'est surchargé nulle part aujourd'hui : `vite.config.ts` lit
# `VITE_READING_MODES !== 'off'`, donc son absence VAUT « activés ». Un
# interrupteur qu'aucun `ARG` n'expose ne peut pas être actionné au
# déploiement, quelle que soit la valeur qu'on croit lui donner.
ARG VITE_READING_MODES=""
ENV VITE_READING_MODES=${VITE_READING_MODES}

# **L'ADRESSE DU MOTEUR DE TRADUCTION DE L'APPAREIL se fige ici aussi (#9898).**
# Le Worker charge transformers.js par `import()` à la première traduction ;
# `VITE_DEVICE_TRANSLATION_RUNTIME` permet de l'héberger chez nous plutôt que sur
# le CDN. Vide (le défaut), `deviceRuntimeUrl` retombe sur le CDN épinglé — un
# `ARG` sans valeur ne désigne aucune adresse.
ARG VITE_DEVICE_TRANSLATION_RUNTIME=""
ENV VITE_DEVICE_TRANSLATION_RUNTIME=${VITE_DEVICE_TRANSLATION_RUNTIME}

# **LA CAPACITÉ `identity-ref` (#23274)** : absente ou `on`, le web reçoit les
# personnes de `GET /conversations` réduites à leur identifiant et à leur version
# et les résout dans son cache ; `off` la coupe sans nouvelle version du code.
ARG VITE_IDENTITY_REF=""
ENV VITE_IDENTITY_REF=${VITE_IDENTITY_REF}

# **LE PUSH DU NAVIGATEUR (#7306)** : cinq valeurs PUBLIQUES. Vides (le défaut),
# `resolveWebPushConfig` rend `null` et la fonction est absente, sans demande de
# permission. Elles se posent ensemble, une fois le fournisseur choisi.
ARG VITE_FIREBASE_API_KEY=""
ARG VITE_FIREBASE_PROJECT_ID=""
ARG VITE_FIREBASE_MESSAGING_SENDER_ID=""
ARG VITE_FIREBASE_APP_ID=""
ARG VITE_FIREBASE_VAPID_KEY=""
ENV VITE_FIREBASE_API_KEY=${VITE_FIREBASE_API_KEY}
ENV VITE_FIREBASE_PROJECT_ID=${VITE_FIREBASE_PROJECT_ID}
ENV VITE_FIREBASE_MESSAGING_SENDER_ID=${VITE_FIREBASE_MESSAGING_SENDER_ID}
ENV VITE_FIREBASE_APP_ID=${VITE_FIREBASE_APP_ID}
ENV VITE_FIREBASE_VAPID_KEY=${VITE_FIREBASE_VAPID_KEY}

# **LA RÉVISION SERVIE DOIT ÊTRE LISIBLE DE L'EXTÉRIEUR, comme pour le gateway
# (#6551).** `VCS_REF`/`BUILD_DATE` sont déjà poussés à CHAQUE image du
# workflow (`docker.yml`, § build-args de `Build and push` — le bloc n'est
# pas conditionné par service), mais cette image ne les DÉCLARAIT pas : des
# `--build-arg` sans `ARG` correspondant sont silencieusement ignorés. Sans
# ça, un gate de dérive ne peut confronter que la passerelle à sa branche —
# jamais le frontend, qui peut pourtant rester périmé SEUL (c'est l'incident
# que #6551 documente : `gateway-staging` recréé, `frontend-staging` non).
#
# Contrairement au gateway, il n'y a ici AUCUN process au runtime pour lire
# une variable d'environnement — nginx sert des fichiers. La révision est
# donc gravée en fichier STATIQUE au build, dans la même forme que
# `resolveBuildInfo()` (`packages/shared/utils/build-info.ts`) sert sous
# `/health` côté gateway : `{ build: { commit, commitShort, builtAt } }`. Le
# gate de dérive (`revision-drift-check.yml`) lit `.build.commit` sur les
# deux sans distinguer leur origine.
ARG VCS_REF=""
ARG BUILD_DATE=""

# Le build EST le préchauffage : le greffon de `vite.config.ts` écrit les cinq
# documents avant que `vite-plugin-pwa` ne scelle son manifeste de précache.
RUN bun run build

# Aucune valeur de repli fabriquée : une image construite sans `VCS_REF` (un
# `bun run build` local, hors CI) rend `commit: null`, jamais une chaîne
# plausible qui se lirait comme une révision réelle — même règle que
# `resolveBuildInfo()` côté gateway.
RUN bun -e "\
  const fs = require('fs'); \
  const commit = (process.env.VCS_REF || '').trim() || null; \
  const info = { build: { commit, commitShort: commit ? commit.slice(0, 7) : null, builtAt: (process.env.BUILD_DATE || '').trim() || null } }; \
  fs.writeFileSync('dist/build-info.json', JSON.stringify(info)); \
"

# La preuve que les neuf documents ET la révision sont là — ici, pas en
# production. Sans elle, une régression du greffon donnerait une image qui
# démarre, sert l'application, et rend une page blanche sur /about au
# deuxième passage ; sans la seconde, le gate de dérive rougirait sur CHAQUE
# image plutôt que sur une seule périmée.
RUN set -eu; for p in about child-safety contact faq help minors partners privacy terms; do \
      test -s "/app/dist/$p.html" || { echo "MANQUE dist/$p.html"; exit 1; }; \
      test -s "/app/dist/$p/index.html" || { echo "MANQUE dist/$p/index.html"; exit 1; }; \
    done; \
    grep -q 'about.html' /app/dist/sw.js || { echo "sw.js ne precache pas les pages"; exit 1; }; \
    test -s /app/dist/build-info.json \
      || { echo "MANQUE dist/build-info.json"; exit 1; }; \
    test -s /app/dist/config.js || { echo "MANQUE dist/config.js"; exit 1; }; \
    test -s /app/dist/config.json || { echo "MANQUE dist/config.json"; exit 1; }; \
    if grep -q '"url":"config.js\(on\)\{0,1\}"\|url:"config.js\(on\)\{0,1\}"' /app/dist/sw.js; then echo "sw.js precache la configuration"; exit 1; fi; \
    if grep -q 'src="/config.js"' /app/dist/index.html; then echo "index.html charge encore config.js"; exit 1; fi; \
    echo "les huit pages sont presentes et precachees, build-info.json ecrit"

# LES CONDENSATS DE LA CSP SONT CEUX DE CE `dist/` (#18986). `nginx.conf`
# n'autorise que les scripts en ligne dont il porte le condensat, calculé sur
# le `dist/` de la CI. Celui-ci est construit ICI, par la bun de l'image : un
# écart bloquerait les amorces en silence sur staging. Il fait échouer la
# construction (`scripts/check-csp-hashes.mjs`, `scripts/lib/csp.test.ts`).
RUN bun scripts/check-csp-hashes.mjs

# ===== SERVICE =====
FROM docker.io/nginx:1.31-alpine AS runner

RUN apk add --no-cache tini curl

COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist/ /usr/share/nginx/html/

# LE RELAIS DES APERÇUS (`nginx.conf` § `$meeshy_unfurl_path`) lit
# `/etc/nginx/meeshy-unfurl.conf`, que le script de démarrage réécrit à chaque
# lancement ; écrit ICI une première fois pour que nginx démarre dans les
# vérifications qui suivent (sans passerelle, le robot y reçoit la copie
# préconstruite de la famille).
COPY apps/web/docker/runtime-config.sh /usr/local/bin/meeshy-runtime-config
RUN chmod 0755 /usr/local/bin/meeshy-runtime-config \
 && MEESHY_CONFIG_FILE=/tmp/c.js MEESHY_CONFIG_JSON_FILE=/tmp/c.json meeshy-runtime-config true \
 && rm -f /tmp/c.js /tmp/c.json \
 && nginx -t

# LES ADRESSES PUBLIQUES DU DOMAINE (#6713) — le legacy est décommissionné
# (#6702) : liens universels, robots, logo des e-mails, anciens formats de lien
# et redirections relatives. Prouvées ICI, sur le serveur construit : une image
# dont une adresse est fausse ne se construit pas.
COPY apps/web/scripts/check-nginx-public.sh /tmp/check-nginx-public.sh
RUN sh /tmp/check-nginx-public.sh && rm /tmp/check-nginx-public.sh

# LA CONFIGURATION DE DÉMARRAGE (#10208), prouvée ICI : une origine déclarée
# s'écrit dans `config.json` (la donnée que lit l'application, #18988) et dans
# `config.js` (les bundles d'avant, #9223), une origine invalide refuse de
# démarrer.
RUN set -eu; \
    MEESHY_CONFIG_FILE=/tmp/c.js MEESHY_CONFIG_JSON_FILE=/tmp/c.json MEESHY_API_URL=http://10.0.0.5:3000 MEESHY_WEB_URL=https://chat.acme.fr \
      meeshy-runtime-config true; \
    grep -q '"apiUrl": "http://10.0.0.5:3000"' /tmp/c.js && grep -q '"webUrl": "https://chat.acme.fr"' /tmp/c.js \
      || { echo "config.js ne porte pas les origines declarees"; exit 1; }; \
    grep -q '^{"apiUrl": "http://10.0.0.5:3000", "webUrl": "https://chat.acme.fr"}$' /tmp/c.json \
      || { echo "config.json ne porte pas les origines declarees"; exit 1; }; \
    if MEESHY_CONFIG_FILE=/tmp/c.js MEESHY_CONFIG_JSON_FILE=/tmp/c.json MEESHY_API_URL='https://x";alert(1)//' meeshy-runtime-config true 2>/dev/null; then \
      echo "une origine invalide a ete acceptee"; exit 1; fi; \
    rm -f /tmp/c.js /tmp/c.json

# 3400 : 3100 est au legacy, 3300 à l'ancienne refonte. Les trois peuvent
# tourner côte à côte pendant la bascule.
EXPOSE 3400

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3400/healthz || exit 1

ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/meeshy-runtime-config"]
CMD ["nginx", "-g", "daemon off;"]
