#!/usr/bin/env bash
# Recompila som/controle-som.apk. Só é preciso se você mexer no código Java; o APK pronto já vem na pasta.
#   sudo apt install default-jdk-headless aapt apksigner zipalign dalvik-exchange libandroid-23-java
set -euo pipefail
cd "$(dirname "$0")"

ANDROID_JAR="${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}"
CHAVE="${CHAVE:-$HOME/.config/controle/som-teste.keystore}"
B="$(mktemp -d)"
trap 'rm -rf "$B"' EXIT
mkdir -p "$B/stubs" "$B/classes"

J=(-nowarn -encoding UTF-8 -source 8 -target 8 -bootclasspath "$ANDROID_JAR")
javac "${J[@]}" -d "$B/stubs" $(find stubs -name '*.java')
javac "${J[@]}" -cp "$B/stubs" -d "$B/classes" $(find src -name '*.java')

dalvik-exchange --dex --min-sdk-version=28 --output="$B/classes.dex" "$B/classes"
aapt package -f -M AndroidManifest.xml -I "$ANDROID_JAR" -F "$B/app.apk"
(cd "$B" && aapt add app.apk classes.dex >/dev/null)
zipalign -f 4 "$B/app.apk" "$B/alinhado.apk"

if [ ! -f "$CHAVE" ]; then
  mkdir -p "$(dirname "$CHAVE")"
  keytool -genkeypair -keystore "$CHAVE" -storepass controle -alias som -keyalg RSA -keysize 2048 \
    -validity 10000 -dname "CN=Controle Som (teste)" 2>/dev/null
fi
apksigner sign --min-sdk-version 24 --ks "$CHAVE" --ks-pass pass:controle --ks-key-alias som --out ../controle-som.apk "$B/alinhado.apk"
rm -f ../controle-som.apk.idsig
echo "Pronto: som/controle-som.apk"
