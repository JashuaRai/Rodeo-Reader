#!/bin/bash
set -euo pipefail

state=${1:?Usage: deploy-mac.sh STATE_DIRECTORY SSH_HOST}
host=${2:?Usage: deploy-mac.sh STATE_DIRECTORY SSH_HOST}
repo=https://github.com/JashuaRai/Rodeo-Reader.git
mkdir -p "$state"
cd "$state"

if [[ ! -d source.git ]]; then
  git init --bare --quiet source.git
fi
git -C source.git fetch --quiet --depth=1 "$repo" refs/heads/main
commit=$(git -C source.git rev-parse FETCH_HEAD)
if [[ ! -f build.zip || $(cat build.commit 2>/dev/null) != "$commit" ]]; then
  printf '%s %s building\n' "$commit" "$host" > deployment.status
  build=$(mktemp -d "$PWD/build.XXXXXX")
  trap 'rm -rf "$build"' EXIT
  git -C source.git archive "$commit" | tar -xf - -C "$build"
  (
    cd "$build"
    npm ci --no-audit --no-fund
    npm run dist
    app='dist.noindex/mac-arm64/Rodeo Reader.app'
    printf '%s\n' "$commit" > "$app/Contents/Resources/rodeo-build-commit"
    node scripts/sign.mjs
    ditto -c -k --keepParent "$app" app.zip
  )
  printf '%s\n' "$commit" > "$build/build.commit"
  mv "$build/app.zip" build.zip
  mv "$build/build.commit" build.commit
  printf 'Built %s\n' "$commit"
fi

installer=$(cat <<'REMOTE'
set -euo pipefail
commit=$1
mode=$2
bundle_id=com.jashua.rodeoreader
app='/Applications/Rodeo Reader.app'
user_app="$HOME/Applications/Rodeo Reader.app"
if [[ ! -e "$app" && ( -e "$user_app" || ! -w /Applications ) ]]; then
  app=$user_app
fi
bundle_id_of() {
  /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist"
}

[[ $(uname -m) == arm64 ]] || exit 1
if [[ -e "$app" ]]; then
  [[ $(bundle_id_of "$app") == "$bundle_id" ]] || exit 1
  if [[ $(cat "$app/Contents/Resources/rodeo-build-commit" 2>/dev/null) == "$commit" ]]; then
    exit 0
  fi
fi
if pgrep -x 'Rodeo Reader' >/dev/null; then
  exit 75
fi
if [[ $mode == check ]]; then
  exit 10
fi

parent=$(dirname "$app")
mkdir -p "$parent"
stage=$(mktemp -d "$parent/.rodeo-install.XXXXXX")
cleanup() {
  if [[ -e "$stage/previous.app" && ! -e "$app" ]]; then
    mv "$stage/previous.app" "$app" || return
  fi
  rm -rf "$stage"
}
trap cleanup EXIT
cat > "$stage/build.zip"
ditto -x -k "$stage/build.zip" "$stage"
next="$stage/Rodeo Reader.app"
[[ $(bundle_id_of "$next") == "$bundle_id" ]] || exit 1
[[ $(cat "$next/Contents/Resources/rodeo-build-commit") == "$commit" ]] || exit 1
codesign --verify --deep --strict "$next"
if pgrep -x 'Rodeo Reader' >/dev/null; then
  exit 75
fi
if [[ -e "$app" ]]; then
  mv "$app" "$stage/previous.app"
fi
mv "$next" "$app"
printf 'Installed %s at %s\n' "$commit" "$app"
REMOTE
)
printf -v quoted '%q' "$installer"
remote=(ssh -o LogLevel=ERROR -o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=10 -o ServerAliveCountMax=2 "$host")
report() {
  printf '%s %s %s\n' "$commit" "$host" "$1" > deployment.status
}

status=0
"${remote[@]}" "/bin/bash -c $quoted rodeo-installer $commit check" </dev/null || status=$?
if [[ $status == 10 ]]; then
  status=0
  "${remote[@]}" "/bin/bash -c $quoted rodeo-installer $commit install" <build.zip || status=$?
fi
case $status in
  0) report installed ;;
  75) report 'pending (Rodeo Reader is open)' ;;
  255) report 'pending (SSH unavailable)' ;;
  *) report "failed (exit $status)"; exit "$status" ;;
esac
