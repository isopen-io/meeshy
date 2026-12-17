# Le relais TURN de staging (#11278, #24188)

Le staging a son propre coturn, `meeshy-coturn-staging`, distinct de celui de la
production (`meeshy-coturn`) qui tourne sur le même hôte (#9232).

| | production | staging |
|---|---|---|
| conteneur | `meeshy-coturn`, réseau HÔTE | `meeshy-coturn-staging`, bridge sur `meeshy-staging-edge` |
| écoute | 3478, 3479, 5349 (UDP/TCP) | 3480 → 3478 du conteneur (UDP/TCP) |
| plage de relais | 49152-65535/udp | 40000-40099/udp |
| secret | `TURN_SECRET` du `.env` de production | `TURN_SECRET` du `.env` de staging (distinct, 64 caractères) |
| TLS | 5349 (certificat déposé par Traefik) | aucun pour l'instant (voir « Ce qui reste ») |

Le gabarit est `infrastructure/config/turnserver.staging.conf` ; le service est
`coturn-staging` dans `infrastructure/docker/compose/docker-compose.staging.yml`.
Le compose de l'hôte (`/opt/meeshy/staging/docker-compose.yml`) DIVERGE du dépôt :
on y recopie le service à la main, le déploiement de la CI ne le crée pas.

## Mise en place sur l'hôte (faite le 2026-12-17)

1. Sauvegarder : `cp -a .env .env.bak-<issue>-<date>` et de même pour `docker-compose.yml`.
2. Copier le gabarit : `scp infrastructure/config/turnserver.staging.conf root@meeshy.me:/opt/meeshy/staging/config/`.
3. `.env` de staging : `TURN_EXTERNAL_IP=<IP publique de l'hôte>` (pas un secret).
   `TURN_SECRET` y est déjà, et doit différer de celui de la production
   (comparer sans afficher : `[ "$a" = "$b" ]` sur les deux valeurs lues par `grep`).
4. Compose de l'hôte : ajouter `coturn-staging` (monté depuis `./config/turnserver.staging.conf`),
   et dans `gateway-staging` :
   `TURN_SERVERS=${TURN_SERVERS:-turn.staging.${DOMAIN:-meeshy.me}:3480}`,
   `TURN_TLS_PORT=${TURN_TLS_PORT:-0}`, `TURN_CREDENTIAL_TTL=${TURN_CREDENTIAL_TTL:-86400}`.
   Ne PAS poser `TURN_TLS_SERVERS` tant que le routeur 443 n'existe pas : la passerelle
   annoncerait un `turns:` qui ne répond pas.
5. `docker compose up -d --no-deps coturn-staging`, puis `docker compose up -d --no-deps gateway-staging`.

Pare-feu : les ports publiés par Docker contournent `ufw` (chaîne `DOCKER`), donc
3480 et 40000-40099 sont joignables sans règle `ufw` — mesuré depuis l'extérieur.

## Preuve

La passerelle n'expose pas les serveurs ICE par une route HTTP : ils partent par
le socket (`call:initiate`, `call:join`, rafraîchissement). On les lit en appelant
le service compilé dans le conteneur, identifiants masqués :

```sh
docker exec -w /app meeshy-gateway-staging node -e "
const { TURNCredentialService } = require('/app/dist/src/services/TURNCredentialService.js');
console.log(JSON.stringify(new TURNCredentialService().generateCredentials('000000000000000000000000')
  .map(e => ({ urls: e.urls, auth: Boolean(e.credential) }))))"
```

Attendu : `turn:turn.staging.meeshy.me:3480` et `…:3480?transport=tcp`.

Allocation réelle, depuis une machine HORS de l'hôte : `infrastructure/scripts/turn-allocate-probe.py`
prend un fichier JSON `{"u": <username>, "p": <credential>}` (mode 600, jamais affiché) :

```sh
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 3480 udp cred.json
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 3480 tcp cred.json
```

Attendu : `401` puis `Allocate SUCCES`, adresse de relais = IP publique de l'hôte,
port dans 40000-40099. Un mot de passe faux doit rendre `401 Unauthorized`.

## Retour arrière

```sh
cd /opt/meeshy/staging
docker compose stop coturn-staging && docker compose rm -f coturn-staging
cp -a docker-compose.yml.bak-24188-<date> docker-compose.yml
cp -a .env.bak-24188-<date> .env
docker compose up -d --no-deps gateway-staging
```

La production n'est touchée ni par la mise en place, ni par le retour arrière.

## Ce qui reste

- **Le relais TLS sur 443** (`turn.staging.meeshy.me:443`, routeur TCP `HostSNI` dans
  le Traefik PARTAGÉ avec la production) n'est pas posé : il change le traitement de
  toutes les connexions TLS du 443 de production. Il attend un feu vert explicite,
  puis : labels Traefik du service du dépôt, `TURN_TLS_SERVERS=turn.staging.meeshy.me:443`,
  contrôle de `gate.meeshy.me` et `meeshy.me` avant et après, retrait des labels si
  l'un d'eux change.
