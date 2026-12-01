# R8 for the release APK. kotlinx.serialization and OkHttp bring their own rules (META-INF/proguard, r8);
# these keep what the app reaches by name or reflection on top of that.

# Generated serializers of the contract models (data/Models.kt) and their companions.
-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod
-keep,includedescriptorclasses class app.aether.android.**$$serializer { *; }
-keepclassmembers @kotlinx.serialization.Serializable class app.aether.android.** {
    *** Companion;
    *** INSTANCE;
    kotlinx.serialization.KSerializer serializer(...);
}
-keepclasseswithmembers class app.aether.android.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# OkHttp: optional TLS providers it looks for at run time, absent on Android.
-dontwarn okhttp3.internal.platform.**
-dontwarn org.bouncycastle.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**
