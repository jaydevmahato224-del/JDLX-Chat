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
"${signers[${#signers[@]}-1]}" verify "$release_apk"

# Refresh release manifest metadata (versionCode, versionName, sizeBytes, sha256)
# when running inside the full repository, without breaking disposable test harnesses.
if [[ -f scripts/sync-apk-release-meta.mjs && -f android/app/build.gradle ]]; then
  node scripts/sync-apk-release-meta.mjs "$release_apk"
fi

# Stage all copies before replacing any downloads. A reader sees a complete APK
# even while an update is being published.
destinations=(public/downloads backend/static/downloads dist/downloads)
staged=()
staged_apks=()
meta_targets=()
staged_metas=()
cleanup() {
  for file in "${staged[@]}"; do rm -f -- "$file"; done
}
trap cleanup EXIT
for directory in "${destinations[@]}"; do
  mkdir -p "$directory"
  file=$(mktemp "$directory/.official-chat.apk.XXXXXX")
  staged+=("$file")
  staged_apks+=("$file")
  cp "$release_apk" "$file"
  chmod 644 "$file"
  if [[ -f public/downloads/apk-release.json && "$directory" != "public/downloads" ]]; then
    meta_file=$(mktemp "$directory/.apk-release.json.XXXXXX")
    staged+=("$meta_file")
    staged_metas+=("$meta_file")
    meta_targets+=("$directory/apk-release.json")
    cp public/downloads/apk-release.json "$meta_file"
    chmod 644 "$meta_file"
  fi
done
for index in "${!destinations[@]}"; do
  mv -f -- "${staged_apks[index]}" "${destinations[index]}/official-chat.apk"
done
for index in "${!staged_metas[@]}"; do
  mv -f -- "${staged_metas[index]}" "${meta_targets[index]}"
done
