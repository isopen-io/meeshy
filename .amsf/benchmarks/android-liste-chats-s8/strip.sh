#!/bin/zsh
# strip.sh <apk> <sortie> : garde arm64-v8a seul (place sur le S8), réaligne et resigne avec la clé de debug.
# Exige JAVA_HOME et ANDROID_HOME.
BT=$(ls -d $ANDROID_HOME/build-tools/* | tail -1)
cp $1 $2.tmp && zip -q -d $2.tmp 'lib/x86/*' 'lib/x86_64/*' 'lib/armeabi-v7a/*' && $BT/zipalign -f -p 4 $2.tmp $2 && rm $2.tmp \
  && $BT/apksigner sign --ks ~/.android/debug.keystore --ks-pass pass:android --ks-key-alias androiddebugkey --key-pass pass:android $2
