#!/usr/bin/env bash
# Native TeleDrive APK without Gradle: aapt2 + javac + d8 + zipalign + apksigner.
# Env: SDK (dir with android-35/android.jar and build-tools in android-15/), JAVA_HOME, KEYSTORE, KS_PASS.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${SDK:-/tmp/sdk}; BT=$SDK/android-15; AJ=$SDK/android-35/android.jar
export PATH="${JAVA_HOME:-$SDK/jdk}/bin:$PATH"
KEYSTORE=${KEYSTORE:-release.jks}; : "${KS_PASS:?set KS_PASS}"
rm -rf build && mkdir -p build/gen build/classes build/dex build/res
$BT/aapt2 compile --dir res -o build/res/res.zip
$BT/aapt2 link -o build/unsigned.apk -I "$AJ" --manifest AndroidManifest.xml --java build/gen build/res/res.zip --min-sdk-version 24 --target-sdk-version 35 --version-code 7 --version-name 2.1.0
javac -nowarn --release 11 -encoding UTF-8 -classpath "$AJ" -d build/classes $(find src build/gen -name '*.java')
java -cp $BT/lib/d8.jar com.android.tools.r8.D8 --release --min-api 24 --lib "$AJ" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q -j ../unsigned.apk classes.dex)
$BT/zipalign -f -p 4 build/unsigned.apk build/aligned.apk
[ -f "$KEYSTORE" ] || keytool -genkeypair -keystore "$KEYSTORE" -alias teledrive -keyalg RSA -keysize 2048 -validity 10000 -storepass "$KS_PASS" -keypass "$KS_PASS" -dname "CN=TeleDrive, O=Staffwind, C=IR"
$BT/apksigner sign --ks "$KEYSTORE" --ks-key-alias teledrive --ks-pass env:KS_PASS --key-pass env:KS_PASS --out build/TeleDrive.apk build/aligned.apk
$BT/apksigner verify build/TeleDrive.apk && ls -la build/TeleDrive.apk
