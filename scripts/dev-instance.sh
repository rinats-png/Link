#!/usr/bin/env bash
# Startet eine eigene, isolierte Dev-Instanz (eigene Ports, eigene Vault), damit mehrere Agenten
# gleichzeitig im Browser testen können, ohne sich zu stören.
#
#   scripts/dev-instance.sh <name> <server-port> <vite-port> [--stable-server]
#
#   --stable-server   Server läuft aus einem Schnappschuss des letzten Commits (HEAD) statt aus dem
#                     Arbeitsverzeichnis. Für Oberflächen-Arbeit, während andere am Server bauen.
#
# Läuft im Vordergrund; mit Strg+C oder `kill` beenden. Vault: $SCRATCH/vault-<name> (aus seed/ befüllt).
set -euo pipefail
NAME="${1:?name}"; SPORT="${2:?server port}"; VPORT="${3:?vite port}"; MODE="${4:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRATCH="${TESSERA_SCRATCH:-${TMPDIR:-/tmp}/tessera-dev}"
VAULT="$SCRATCH/vault-$NAME"
mkdir -p "$SCRATCH"

SERVER_DIR="$ROOT"
if [ "$MODE" = "--stable-server" ]; then
  SERVER_DIR="$SCRATCH/server-$NAME"
  rm -rf "$SERVER_DIR"; mkdir -p "$SERVER_DIR"
  git -C "$ROOT" archive HEAD server shared seed bin package.json tsconfig.json 2>/dev/null | tar -x -C "$SERVER_DIR" \
    || git -C "$ROOT" archive HEAD server shared seed package.json tsconfig.json | tar -x -C "$SERVER_DIR"
  ln -s "$ROOT/node_modules" "$SERVER_DIR/node_modules"
fi

cleanup() { kill 0 2>/dev/null || true; }
trap cleanup EXIT INT TERM

( cd "$SERVER_DIR" && TESSERA_DEV=1 TESSERA_VAULT="$VAULT" PORT="$SPORT" exec node --import tsx server/index.ts ) &
( cd "$ROOT" && PORT="$SPORT" VITE_PORT="$VPORT" exec npx vite --config vite.config.ts --logLevel warn ) &
echo "Tessera-Instanz '$NAME': http://127.0.0.1:$VPORT  (Server :$SPORT, Vault $VAULT)"
wait
