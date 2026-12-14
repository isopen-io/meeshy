# My Kernel — la liaison UniFFI appelle libkernel_opaque_ffi.so par JNA, qui retrouve les structures
# et les rappels par réflexion : R8 ne doit ni renommer ni retirer ces classes.
-keep class com.sun.jna.** { *; }
-keepclassmembers class * extends com.sun.jna.** { public *; }
-keep class uniffi.kernel_opaque_ffi.** { *; }
-dontwarn java.awt.**
