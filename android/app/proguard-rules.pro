# kotlinx.serialization, coil, okhttp and media3 ship their own consumer rules.
-dontwarn org.slf4j.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
# Smaller and faster, but with its own names: a crash report from the phone must be readable (data/Crashes.kt).
-dontobfuscate
-keepattributes SourceFile,LineNumberTable
