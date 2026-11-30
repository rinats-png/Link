#!/usr/bin/env bash
# Startet eine eigene, isolierte Dev-Instanz (eigene Ports, eigene Vault), damit mehrere Agenten
# gleichzeitig im Browser testen können, ohne sich zu stören.
#
#   scripts/dev-instance.sh <name> <server-port> <vite-port> [--stable-server]
#
#   --stable-server   Server läuft aus einem Schnappschuss (Tag stable-server, sonst letzter Commit) statt aus dem
#                     Arbeitsverzeichnis. Für Oberflächen-Arbeit, während andere am Server bauen.
#
# Läuft im Vordergrund; mit Strg+C oder `kill` beenden. Vault: $SCRATCH/vault-<name> (aus seed/ befüllt),
# App-Daten: $SCRATCH/data-<name>. Der Server gibt die Adresse zum Anmelden aus („Im Browser öffnen: …/auth?token=…“).
set -euo pipefail
NAME="${1:?name}"; SPORT="${2:?server port}"; VPORT="${3:?vite port}"; MODE="${4:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRATCH="${TESSERA_SCRATCH:-${TMPDIR:-/tmp}/tessera-dev}"
VAULT="$SCRATCH/vault-$NAME"
DATA="$SCRATCH/data-$NAME"
mkdir -p "$SCRATCH"

SERVER_DIR="$ROOT"
if [ "$MODE" = "--stable-server" ]; then
  SERVER_DIR="$SCRATCH/server-$NAME"
  rm -rf "$SERVER_DIR"; mkdir -p "$SERVER_DIR"
  # Schnappschuss vom Tag "stable-server" (falls gesetzt), sonst vom letzten Commit.
  REF="$(git -C "$ROOT" rev-parse -q --verify refs/tags/stable-server >/dev/null && echo stable-server || echo HEAD)"
  PATHS="server shared seed package.json tsconfig.json"
  git -C "$ROOT" cat-file -e "$REF:bin" 2>/dev/null && PATHS="$PATHS bin"
  git -C "$ROOT" archive "$REF" $PATHS | tar -x -C "$SERVER_DIR"
  ln -s "$ROOT/node_modules" "$SERVER_DIR/node_modules"
fi

cleanup() { kill 0 2>/dev/null || true; }
trap cleanup EXIT INT TERM

( cd "$SERVER_DIR" && TESSERA_DEV=1 TESSERA_VAULT="$VAULT" AETHER_DATA_DIR="$DATA" PORT="$SPORT" VITE_PORT="$VPORT" exec node --import tsx server/index.ts ) &
( cd "$ROOT" && PORT="$SPORT" VITE_PORT="$VPORT" exec npx vite --config vite.config.ts --logLevel warn --bypass-lock ) &
echo "Instanz '$NAME': Oberfläche auf Port $VPORT, Server :$SPORT, Vault $VAULT — zum Öffnen die Adresse nehmen, die der Server gleich ausgibt."
wait
