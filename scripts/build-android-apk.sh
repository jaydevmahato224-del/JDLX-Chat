#!/usr/bin/env bash
set -euo pipefail

export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
export JAVA_HOME="${JAVA_HOME:-/usr/lib/jvm/java-21-openjdk-amd64}"

case "${1:-}" in
  debug)
    npm run android:sync
    (cd android && ./gradlew assembleDebug)
    exit 0
    ;;
  release)
    if [[ ! -f android/keystore.properties ]]; then
      echo 'A signed release requires android/keystore.properties.' >&2
      exit 1
    fi
    ;;
  *)
    echo 'Usage: build-android-apk.sh debug|release' >&2
    exit 2
    ;;
esac

npm run android:sync
(cd android && ./gradlew assembleRelease)
release_apk=android/app/build/outputs/apk/release/app-release.apk
shopt -s nullglob
signers=("$ANDROID_HOME"/build-tools/*/apksigner)
if (( ${#signers[@]} == 0 )); then
  echo 'Android SDK Build Tools with apksigner are required to publish the release.' >&2
  exit 1
fi

# Verify one staged APK and copy those same bytes to every destination.
# Publish all binaries before any JSON advertises the new version.
destinations=(public/downloads backend/static/downloads dist/downloads)
staged=()
staged_apks=()
staged_metas=()
cleanup() {
  for file in "${staged[@]}"; do rm -f -- "$file"; done
}
trap cleanup EXIT
for directory in "${destinations[@]}"; do
  mkdir -p "$directory"
  file=$(mktemp "$directory/.official-chat.apk.XXXXXX")
  staged+=("$file")
  meta_file=$(mktemp "$directory/.apk-release.json.XXXXXX")
  staged+=("$meta_file")
  if (( ${#staged_apks[@]} == 0 )); then
    cp "$release_apk" "$file"
    "${signers[${#signers[@]}-1]}" verify "$file"
    node scripts/sync-apk-release-meta.mjs "$file" "$meta_file"
  else
    cp "${staged_apks[0]}" "$file"
    cp "${staged_metas[0]}" "$meta_file"
  fi
  chmod 644 "$file" "$meta_file"
  staged_apks+=("$file")
  staged_metas+=("$meta_file")
done
for index in "${!destinations[@]}"; do
  mv -f -- "${staged_apks[index]}" "${destinations[index]}/official-chat.apk"
done
for index in "${!staged_metas[@]}"; do
  mv -f -- "${staged_metas[index]}" "${destinations[index]}/apk-release.json"
done
