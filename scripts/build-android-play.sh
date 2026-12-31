#!/usr/bin/env bash
# Build in a private workspace. This must never publish an APK or put Play
# assets into the Android Studio project used for direct distribution.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root=$PWD
export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
export JAVA_HOME="${JAVA_HOME:-/usr/lib/jvm/java-21-openjdk-amd64}"
export PATH="$JAVA_HOME/bin:$PATH"
for file in android/keystore.properties android/app/google-services.json android/jdlx-chat-release.keystore; do
  if [[ ! -s "$file" ]]; then
    echo "Play release requires $file" >&2
    exit 1
  fi
done
work=$(mktemp -d "${TMPDIR:-/tmp}/jdlx-play.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
cp -R src scripts public vite.config.js vercel.json capacitor.config.json index.html package.json "$work/"
tar --exclude=build --exclude=.gradle --exclude=.idea --exclude='*.keystore' \
    --exclude=keystore.properties --exclude=local.properties --exclude=google-services.json \
    --exclude=android/app/src/main/assets/public -cf - android | tar -xf - -C "$work"
for file in node_modules android/keystore.properties android/jdlx-chat-release.keystore \
            android/app/google-services.json android/local.properties .env .env.local .env.production .env.production.local; do
  if [[ -e "$file" ]]; then ln -s "$root/$file" "$work/$file"; fi
done

cd "$work"
VITE_APP_VERSION=$(node -p "require('./android/play-release.json').versionName")
export VITE_APP_VERSION
JDLX_ANDROID_CHANNEL=play npm run android:sync
assets=android/app/src/main/assets/public
# These are website hosting files. The sponsored page contains a direct APK link.
rm -f "$assets/sponsored.html" "$assets/_headers" "$assets/_redirects"
node scripts/check-play-assets.mjs "$assets"
cd android
gradle_args=()
if [[ "${JDLX_GRADLE_OFFLINE:-0}" == 1 ]]; then gradle_args+=(--offline); fi
./gradlew --no-daemon --max-workers=2 "${gradle_args[@]}" -PjdlxPlay=true :app:testReleaseUnitTest :app:bundleRelease :app:assembleRelease
outputs=app/build/outputs
bundle="$outputs/bundle/release/app-release.aab"
apk="$outputs/apk/release/app-release.apk"
node ../scripts/check-play-apk.mjs "$apk"
jarsigner -J-Duser.language=en -verify "$bundle" | grep -F 'jar verified.'
signer=$(find "$ANDROID_HOME/build-tools" -name apksigner -type f | sort -V | tail -1)
certificate_digest() {
  # Build Tools 37 prints "V2 Signer:" where earlier versions used "Signer #1".
  "$signer" verify --print-certs "$1" |
    awk '/certificate SHA-256 digest:/ { print tolower($NF) }' | sort -u
}
current=$(certificate_digest ../public/downloads/official-chat.apk)
candidate=$(certificate_digest "$apk")
if [[ ! "$current" =~ ^[a-f0-9]{64}$ || ! "$candidate" =~ ^[a-f0-9]{64}$ ]]; then
  echo 'Could not identify a unique signing certificate for each APK.' >&2
  exit 1
fi
if [[ "$candidate" != "$current" ]]; then
  echo 'Play test APK signing certificate differs from the published APK.' >&2
  exit 1
fi
unzip -tqq "$bundle"
unzip -p "$bundle" base/assets/public/jdlx-play-release.json | cmp - app/src/main/assets/public/jdlx-play-release.json
dest="$root/android/app/build/outputs/play"
mkdir -p "$dest"
cp "$bundle" "$dest/jdlx-chat-play.aab"
cp "$apk" "$dest/jdlx-chat-play-test.apk"
cp "$outputs/mapping/release/mapping.txt" "$dest/mapping.txt"
cd "$dest"
sha256sum jdlx-chat-play.aab jdlx-chat-play-test.apk mapping.txt > SHA256SUMS
echo "Verified Google Play bundle and local test APK in $dest"
