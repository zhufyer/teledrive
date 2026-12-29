#!/usr/bin/env bash
# Builds TeleDrive.apk without Gradle: aapt + javac + d8 + zipalign + apksigner.
# Needs: AAPT_JAR (android-33 android.jar, for aapt v1), ANDROID_JAR (android-35 android.jar), D8_JAR (build-tools d8.jar), aapt, zipalign, apksigner, JDK 17+.
# Signing: KEYSTORE (default ./release.jks), KS_PASS env var.
set -euo pipefail
cd "$(dirname "$0")"
ANDROID_JAR=${ANDROID_JAR:-/tmp/sdk/android-35/android.jar}
AAPT_JAR=${AAPT_JAR:-/tmp/sdk/p33/android-13/android.jar}  # aapt v1 cannot parse android-35 resources
D8_JAR=${D8_JAR:-/tmp/sdk/android-15/lib/d8.jar}
KEYSTORE=${KEYSTORE:-release.jks}
: "${KS_PASS:?set KS_PASS}"
rm -rf build && mkdir -p build/gen build/classes build/dex
aapt package -f -m -J build/gen -M AndroidManifest.xml -S res -I "$AAPT_JAR"
javac -nowarn --release 11 -encoding UTF-8 -classpath "$ANDROID_JAR" \
  -d build/classes $(find src build/gen -name '*.java')
java -cp "$D8_JAR" com.android.tools.r8.D8 --release --min-api 24 --lib "$ANDROID_JAR" --output build/dex $(find build/classes -name '*.class')
aapt package -f -M AndroidManifest.xml -S res -A assets -I "$AAPT_JAR" -F build/unsigned.apk build/dex
zipalign -f -p 4 build/unsigned.apk build/aligned.apk
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -alias teledrive -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KS_PASS" -keypass "$KS_PASS" -dname "CN=TeleDrive, O=Staffwind, C=IR"
fi
apksigner sign --ks "$KEYSTORE" --ks-key-alias teledrive --ks-pass env:KS_PASS --key-pass env:KS_PASS --out build/TeleDrive.apk build/aligned.apk
apksigner verify build/TeleDrive.apk && ls -la build/TeleDrive.apk
