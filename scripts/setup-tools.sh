#!/usr/bin/env bash
# Richtet die externen Agenten-Werkzeuge für dieses Projekt ein.
# Idempotent: kann beliebig oft laufen. Alles landet in .tools/ und .claude/skills/
# (beides gitignored), es wird nichts Fremdes ins Repo eingecheckt.
#
#   bash scripts/setup-tools.sh            # alles
#   SKIP_CLI=1 bash scripts/setup-tools.sh # nur klonen + Skills synchronisieren
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TOOLS="$ROOT/.tools"
SKILLS="$ROOT/.claude/skills"
AGENTS="$ROOT/.claude/agents"
mkdir -p "$TOOLS" "$SKILLS" "$AGENTS"

REPOS=(
  vercel-labs/agent-browser
  GoogleChrome/modern-web-guidance
  Graphify-Labs/graphify
  microsoft/playwright-mcp
  affaan-m/ECC
  Nutlope/hallmark
  chaseai-yt/claudex-loop
  google-research/harness2
  multica-ai/andrej-karpathy-skills
  Leonxlnx/taste-skill
  morluto/rea
  emilkowalski/skills
  cloudflare/security-audit-skill
  Leonxlnx/unlazy
  kaankiziltug/logo-design-skill
  ypinpo/skill-finder
)

ok=(); failed=()
note() { printf '\n== %s\n' "$*"; }

note "1/3 Repos klonen bzw. aktualisieren"
for r in "${REPOS[@]}"; do
  n="$(basename "$r")"
  [ "$r" = "emilkowalski/skills" ] && n="emilkowalski-skills"   # "skills" allein wäre nichtssagend
  if [ -d "$TOOLS/$n/.git" ]; then
    git -C "$TOOLS/$n" pull -q --ff-only --depth 1 2>/dev/null || true
  else
    git clone -q --depth 1 "https://github.com/$r.git" "$TOOLS/$n" || { failed+=("clone:$n"); continue; }
  fi
  ok+=("repo:$n")
done

note "2/3 Skills und Agenten ins Projekt synchronisieren"
# sync <quelle> <skill-name>  — kopiert einen Skill-Ordner samt Lizenz des Ursprungs-Repos
sync() {
  local src="$TOOLS/$1" name="$2" repo="${1%%/*}"
  [ -d "$src" ] || { failed+=("skill:$name"); return; }
  rm -rf "${SKILLS:?}/$name"
  cp -R "$src" "$SKILLS/$name"
  [ -f "$TOOLS/$repo/LICENSE" ] && cp "$TOOLS/$repo/LICENSE" "$SKILLS/$name/LICENSE.upstream"
  ok+=("skill:$name")
}
sync agent-browser/skills/agent-browser                      agent-browser
sync modern-web-guidance/skills/modern-web-guidance          modern-web-guidance
sync graphify/skills/graphify                                graphify
sync hallmark/skills/hallmark                                hallmark
sync taste-skill/skills/taste-skill                          taste-skill
sync andrej-karpathy-skills/skills/karpathy-guidelines       karpathy-guidelines
sync claudex-loop/skills/claudex-route                       claudex-route
sync claudex-loop/skills/claudex-loop                        claudex-loop
sync rea/.agents/skills/reverse-engineer-anything            reverse-engineer-anything
# Emil Kowalskis Skills für Oberflächen-Handwerk und Bewegung (nur die für Web relevanten)
for s in emil-design-eng animate review-animations improve-animations find-animation-opportunities \
         remove-animations animation-performance gestures choreograph break-ui animation-vocabulary; do
  sync "emilkowalski-skills/skills/$s" "emil-${s#emil-}"
done
# Sicherheitsprüfung (Cloudflare), Abschluss-Disziplin (unlazy; dessen Stop-Hook wird bewusst NICHT installiert),
# Logo-Gestaltung und Skill-Suche. unlazy und skill-finder liegen als Skill direkt in der Wurzel ihres Repos.
sync security-audit-skill/skills/security-audit               security-audit
sync logo-design-skill/skills/logo-design                     logo-design
sync_root() {
  local repo="$1" name="$2"
  [ -f "$TOOLS/$repo/SKILL.md" ] || { failed+=("skill:$name"); return; }
  rm -rf "${SKILLS:?}/$name"; mkdir -p "$SKILLS/$name"
  ( cd "$TOOLS/$repo" && find . -mindepth 1 -maxdepth 1 ! -name .git ! -name .github -exec cp -R {} "$SKILLS/$name/" \; )
  ok+=("skill:$name")
}
sync_root unlazy       unlazy
sync_root skill-finder skill-finder
# ECC bringt 328 Skills und 72 Agenten mit. Hier nur die, die zu diesem Stack passen;
# die Hooks von ECC werden bewusst NICHT installiert (sie führen bei jedem Tool-Aufruf Code aus).
for s in tdd-workflow verification-loop coding-standards frontend-patterns backend-patterns \
         react-patterns typescript-patterns e2e-testing security-review search-first; do
  sync "ECC/skills/$s" "ecc-$s"
done
for a in planner architect code-reviewer typescript-reviewer react-reviewer security-reviewer \
         build-error-resolver e2e-runner silent-failure-hunter; do
  if [ -f "$TOOLS/ECC/agents/$a.md" ]; then cp "$TOOLS/ECC/agents/$a.md" "$AGENTS/ecc-$a.md"; ok+=("agent:ecc-$a"); else failed+=("agent:$a"); fi
done

if [ "${SKIP_CLI:-0}" != "1" ]; then
  note "3/3 Kommandozeilen-Werkzeuge installieren"
  if command -v npm >/dev/null; then
    npm install -g --silent agent-browser >/dev/null 2>&1 && ok+=("cli:agent-browser") || failed+=("cli:agent-browser")
  fi
  if command -v uv >/dev/null; then
    uv tool install -q graphifyy >/dev/null 2>&1 && ok+=("cli:graphify") || failed+=("cli:graphify")
  elif command -v pipx >/dev/null; then
    pipx install graphifyy >/dev/null 2>&1 && ok+=("cli:graphify") || failed+=("cli:graphify")
  fi
  # harness2 ist ein Forschungs-Framework (Python). Editierbar in eine eigene venv, ohne globale Seiteneffekte.
  if command -v uv >/dev/null && [ -f "$TOOLS/harness2/pyproject.toml" ]; then
    (cd "$TOOLS/harness2" && uv venv -q .venv >/dev/null 2>&1 && uv pip install -q -p .venv -e . >/dev/null 2>&1) \
      && ok+=("cli:harness2") || failed+=("cli:harness2")
  fi
fi

note "Ergebnis"
printf 'ok      (%d): %s\n' "${#ok[@]}" "${ok[*]}"
printf 'fehler  (%d): %s\n' "${#failed[@]}" "${failed[*]:-–}"
echo
echo "Browser für agent-browser: vorhandenes Chromium nutzen, z. B."
echo "  export AGENT_BROWSER_EXECUTABLE_PATH=/opt/pw-browsers/chromium   # oder Pfad zu Chrome"
echo "MCP-Server (Playwright, REA) stehen in .mcp.json und starten beim nächsten Sitzungsbeginn."
[ "${#failed[@]}" -eq 0 ]
