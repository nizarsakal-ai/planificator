#!/bin/sh
# Serveur PostgreSQL JETABLE pour les tests : données en mémoire (tmpfs), donc aucun volume Docker créé.
# Usage :
#   sh scripts/test/pg-jetable.sh <commande...>   lance la commande avec TEST_PG_ADMIN_URL, puis retire le serveur
#   sh scripts/test/pg-jetable.sh                 laisse le serveur disponible et affiche comment l'arrêter
# Exemple : sh scripts/test/pg-jetable.sh npm run test:lot-e:pg
# Réglages : PGTEST_IMAGE (postgres:17), PGTEST_TAILLE (3g), PGTEST_DUREE (14400 s, puis arrêt automatique).
# Ne retire que le conteneur créé ici, par son identifiant. PostgreSQL 18 range ses données ailleurs : adapter DONNEES.
set -eu
IMAGE="${PGTEST_IMAGE:-postgres:17}"
DONNEES=/var/lib/postgresql/data
ID=""
SUIVI=""
JOURNAL=""
arreter_suivi() {
  [ -z "$SUIVI" ] || { kill "$SUIVI" 2>/dev/null || true; wait "$SUIVI" 2>/dev/null || true; }
  SUIVI=""
}
nettoyer() {
  trap '' HUP INT TERM # un second Ctrl+C ne doit pas interrompre le nettoyage
  arreter_suivi
  [ -z "$JOURNAL" ] || rm -f "$JOURNAL"
  # Le client docker réagit quand même à Ctrl+C : second essai s'il a été interrompu.
  [ -z "$ID" ] || docker rm -fv "$ID" >/dev/null 2>&1 || docker rm -fv "$ID" >/dev/null 2>&1 || true
}
echec() {
  echo "ECHEC : $1. Derniers journaux PostgreSQL :" >&2
  if [ -s "$JOURNAL" ]; then tail -n 20 "$JOURNAL" >&2; else echo "(aucun journal reçu)" >&2; fi
  exit 1
}
trap nettoyer EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# `timeout` arrête le serveur même si ce script est tué (kill -9) ; --rm retire alors le conteneur.
ID=$(docker run -d --rm --label planificator.pgtest=1 \
  --tmpfs "$DONNEES:size=${PGTEST_TAILLE:-3g}" \
  -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1::5432 \
  --entrypoint timeout "$IMAGE" -s INT "${PGTEST_DUREE:-14400}" docker-entrypoint.sh postgres)

# --rm efface les journaux avec le conteneur : les copier au fil de l'eau pendant le démarrage.
JOURNAL=$(mktemp "${TMPDIR:-/tmp}/pg-jetable.XXXXXX")
docker logs -f "$ID" >"$JOURNAL" 2>&1 &
SUIVI=$!

# Par TCP : pendant l'initialisation, l'image n'écoute que sur le socket local.
i=0
until docker exec "$ID" pg_isready -q -h 127.0.0.1 -U postgres 2>/dev/null; do
  if [ "$(docker inspect -f '{{.State.Running}}' "$ID" 2>/dev/null)" != true ]; then
    wait "$SUIVI" 2>/dev/null || true # laisser arriver les dernières lignes
    SUIVI=""
    echec "PostgreSQL s'est arrêté au démarrage"
  fi
  i=$((i + 1))
  [ "$i" -lt 60 ] || echec "PostgreSQL ne répond pas"
  sleep 0.5
done
arreter_suivi
PORT=$(docker port "$ID" 5432/tcp | sed -n 's/^127\.0\.0\.1://p')
[ -n "$PORT" ] || { echo "ECHEC : port introuvable" >&2; exit 1; }
TEST_PG_ADMIN_URL="postgresql://postgres@127.0.0.1:$PORT/postgres"
export TEST_PG_ADMIN_URL

if [ "$#" -eq 0 ]; then
  echo "export TEST_PG_ADMIN_URL=$TEST_PG_ADMIN_URL"
  echo "# Arrêt : docker rm -fv $(printf %.12s "$ID")"
  ID=""
  exit 0
fi
"$@"
