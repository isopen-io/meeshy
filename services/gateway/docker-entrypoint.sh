#!/bin/bash
set -e

echo "[GATEWAY] Démarrage de la passerelle"

# `exec` : le serveur remplace le shell et reçoit SIGTERM. La base est prête : `depends_on` du compose l'attend.
exec node dist/src/server.js
