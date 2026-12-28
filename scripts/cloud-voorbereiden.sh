#!/usr/bin/env bash

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0

DOTNET_MAP="$HOME/.dotnet"
INSTALLATIESCRIPT="https://dot.net/v1/dotnet-install.sh"

meld() {
  echo "cloud-voorbereiden: mislukt: $1"
}

cd "${CLAUDE_PROJECT_DIR:-.}" || { meld "projectmap ${CLAUDE_PROJECT_DIR:-.} openen"; exit 0; }
werkmap=$(mktemp -d) || { meld "tijdelijke map maken"; exit 0; }
trap 'rm -rf "$werkmap"' EXIT

stap() {
  local naam=$1
  shift
  "$@" </dev/null >"$werkmap/log" 2>&1 && return 0
  meld "$naam"
  tail -n 5 "$werkmap/log"
  return 1
}

zoek() {
  find . \( -name node_modules -o -name .git -o -name worktrees -o -name bin -o -name obj \) -prune -o "$@"
}

gevraagde_sdks() {
  local versie=""
  if [ -f global.json ]; then
    versie=$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' global.json | head -n 1)
  fi
  if [ -n "$versie" ]; then
    echo "--version $versie"
    return
  fi
  zoek \( -name '*.csproj' -o -name Directory.Build.props \) -exec grep -hE '<TargetFrameworks?>' {} + |
    grep -oE 'net[0-9]+\.[0-9]+' | sort -u | sed 's/^net/--channel /'
}

is_aanwezig() {
  local patroon="${2//./\\.}"
  if [ "$1" = "--version" ]; then patroon="^$patroon "; else patroon="^$patroon\\."; fi
  "$3" --list-sdks 2>/dev/null | grep -q "$patroon"
}

installeer_sdk() {
  if [ ! -f "$werkmap/dotnet-install.sh" ]; then
    curl -fsSL "$INSTALLATIESCRIPT" -o "$werkmap/download" && mv "$werkmap/download" "$werkmap/dotnet-install.sh" || return 1
  fi
  bash "$werkmap/dotnet-install.sh" "$1" "$2" --install-dir "$DOTNET_MAP"
}

zet_in_sessie() {
  local regel
  for regel in 'export DOTNET_ROOT="$HOME/.dotnet"' 'export PATH="$HOME/.dotnet:$PATH"'; do
    grep -qxF "$regel" "$CLAUDE_ENV_FILE" 2>/dev/null || echo "$regel" >>"$CLAUDE_ENV_FILE" || return 1
  done
}

[ -x "$DOTNET_MAP/dotnet" ] && PATH="$DOTNET_MAP:$PATH"

sdks=$(gevraagde_sdks)
ontbreekt=""
while read -r soort versie; do
  [ -z "$soort" ] || is_aanwezig "$soort" "$versie" dotnet || ontbreekt=ja
done <<<"$sdks"

if [ -n "$ontbreekt" ]; then
  while read -r soort versie; do
    is_aanwezig "$soort" "$versie" "$DOTNET_MAP/dotnet" && continue
    stap ".NET SDK $versie installeren" installeer_sdk "$soort" "$versie" && PATH="$DOTNET_MAP:$PATH"
  done <<<"$sdks"
fi

if [ -x "$DOTNET_MAP/dotnet" ]; then
  if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
    stap "dotnet in de sessie zetten" zet_in_sessie
  else
    meld "dotnet in de sessie zetten, CLAUDE_ENV_FILE ontbreekt"
  fi
fi

npm_ci() (
  cd "$1" && npm ci
)

while IFS= read -r slot; do
  map=$(dirname "$slot")
  geinstalleerd="$map/node_modules/.package-lock.json"
  [ -f "$geinstalleerd" ] && ! [ "$slot" -nt "$geinstalleerd" ] && continue
  stap "npm ci in $map" npm_ci "$map"
done < <(zoek -name package-lock.json -print)

start_docker() {
  local daemonlog="${TMPDIR:-/tmp}/dockerd.log" poging
  nohup dockerd >"$daemonlog" 2>&1 </dev/null &
  local daemon=$!
  for poging in {1..25}; do
    docker info >/dev/null 2>&1 && return 0
    kill -0 "$daemon" 2>/dev/null || break
    sleep 1
  done
  tail -n 4 "$daemonlog"
  echo "de daemon komt niet op"
  return 1
}

if command -v docker >/dev/null 2>&1 && ! docker info >/dev/null 2>&1; then
  stap "Docker starten" start_docker
fi

exit 0
