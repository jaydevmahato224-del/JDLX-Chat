# Add project specific ProGuard / R8 rules here.
#
# Preserve annotations and generic/inner signatures needed by Capacitor plugin
# reflection and Firebase Messaging payload deserialization.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# Keep Manifest components & native call notification helper
-keep public class in.jdlxmobile.chat.MainActivity { *; }
-keep public class in.jdlxmobile.chat.IncomingCallActivity { *; }
-keep public class in.jdlxmobile.chat.CallActionReceiver { *; }
-keep public class in.jdlxmobile.chat.ReconnectActionReceiver { *; }
-keep public class in.jdlxmobile.chat.ChatReplyReceiver { *; }
-keep public class in.jdlxmobile.chat.CallMessagingService { *; }
-keepclassmembers class in.jdlxmobile.chat.CallNotificationHelper { *; }
-keepclassmembers class in.jdlxmobile.chat.ChatNotificationHelper { *; }
-keepclassmembers class in.jdlxmobile.chat.ReconnectNotificationHelper { *; }
-keepclassmembers class in.jdlxmobile.chat.RoomCryptoKeys { *; }
-keepclassmembers class in.jdlxmobile.chat.AppVisibility { *; }

# Keep custom Capacitor plugins and reflection-invoked methods/callbacks
-keep @com.getcapacitor.annotation.CapacitorPlugin public class in.jdlxmobile.chat.** { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}

# Keep Capacitor JS bridge methods invoked natively by WebView
-keepclassmembers class com.getcapacitor.** {
    @android.webkit.JavascriptInterface <methods>;
}
