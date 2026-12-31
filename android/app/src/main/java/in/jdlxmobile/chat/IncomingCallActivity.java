package in.jdlxmobile.chat;

import android.animation.AnimatorSet;
import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.AccelerateDecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.content.ContextCompat;
import androidx.core.graphics.drawable.RoundedBitmapDrawable;
import androidx.core.graphics.drawable.RoundedBitmapDrawableFactory;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * WhatsApp-style native full-screen incoming call UI. Shown over the lock
 * screen while the app is backgrounded or killed (when the full-screen UI
 * preference is enabled), so the callee can answer without waiting for the
 * WebView to boot.
 */
public class IncomingCallActivity extends Activity {

    private static final long RING_TIMEOUT_MS = 60_000L;

    private Bundle extras = new Bundle();
    private MediaPlayer ringtone;
    private Vibrator vibrator;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private BroadcastReceiver dismissReceiver;
    private AnimatorSet pulseAnimator;
    private ImageView avatarImageView;
    // True when the in-app theme synced from JS is light; every color below
    // branches on it (dark remains the exact previous palette). The pref is
    // written by CallBridgePlugin.configure and may be absent on older
    // shells / before first sync — absent means dark, as before.
    private boolean lightTheme = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (getIntent() != null && getIntent().getExtras() != null) {
            extras = getIntent().getExtras();
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        getWindow().addFlags(
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
        );
        setVolumeControlStream(AudioManager.STREAM_RING);

        try {
            lightTheme = "light".equals(CallNotificationHelper.prefs(this).getString(
                CallNotificationHelper.PREF_CHAT_THEME, "dark"));
        } catch (Exception ignored) {
            lightTheme = false;
        }

        setContentView(buildContentView());
        loadCallerAvatar();
        startRingtone();
        startVibration();
        registerDismissReceiver();

        handler.postDelayed(() -> {
            if (!isFinishing()) {
                // Unanswered ring timeout: dismiss/cancel locally without falsely
                // launching MainActivity in the background or marking as declined.
                CallNotificationHelper.dismissForCall(this, extras.getString(CallNotificationHelper.EXTRA_CALL_ID, ""));
                finish();
            }
        }, RING_TIMEOUT_MS);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getExtras() != null) {
            recreate();
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private String callerInitial(String callerName) {
        if (callerName == null) return "?";
        String trimmed = callerName.trim();
        if (trimmed.isEmpty()) return "?";
        return String.valueOf(Character.toUpperCase(trimmed.charAt(0)));
    }

    private void loadCallerAvatar() {
        if (avatarImageView == null) return;
        final String url = resolveAvatarUrl(
            extras.getString(CallNotificationHelper.EXTRA_CALLER_AVATAR, "")
        );
        if (url == null) return;

        final int targetSizePx = dp(124);
        new Thread(() -> {
            final Bitmap bitmap = downloadAvatarBitmap(url, targetSizePx);
            if (bitmap == null) return;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || avatarImageView == null) return;
                RoundedBitmapDrawable rounded =
                    RoundedBitmapDrawableFactory.create(getResources(), bitmap);
                rounded.setCircular(true);
                avatarImageView.setImageDrawable(rounded);
                avatarImageView.setVisibility(View.VISIBLE);
            });
        }, "jdlx-caller-avatar").start();
    }

    private String resolveAvatarUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) return null;
        if (value.startsWith("http://") || value.startsWith("https://")) return value;
        if (value.startsWith("//")) return "https:" + value;

        String apiBase = CallNotificationHelper.prefs(this).getString(
            CallNotificationHelper.PREF_API_BASE,
            CallNotificationHelper.DEFAULT_API_BASE
        );
        String origin = backendOrigin(apiBase);
        if (origin == null) origin = backendOrigin(CallNotificationHelper.DEFAULT_API_BASE);
        if (origin == null) return null;
        return value.startsWith("/") ? origin + value : origin + "/" + value;
    }

    private static String backendOrigin(String apiBase) {
        try {
            Uri uri = Uri.parse(apiBase == null ? "" : apiBase);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null) return null;
            int port = uri.getPort();
            return scheme + "://" + host + (port > 0 ? ":" + port : "");
        } catch (Exception ignored) {
            return null;
        }
    }

    private Bitmap downloadAvatarBitmap(String url, int targetSizePx) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(5000);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestProperty("Accept", "image/*");
            int code = connection.getResponseCode();
            if (code < 200 || code >= 300) return null;

            try (InputStream input = connection.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] chunk = new byte[16 * 1024];
                int read;
                int total = 0;
                while ((read = input.read(chunk)) != -1) {
                    total += read;
                    if (total > 8 * 1024 * 1024) return null;
                    out.write(chunk, 0, read);
                }

                byte[] bytes = out.toByteArray();
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
                if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;

                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inSampleSize = avatarSampleSize(
                    bounds.outWidth, bounds.outHeight, Math.max(1, targetSizePx)
                );
                return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
            }
        } catch (Exception ignored) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static int avatarSampleSize(int width, int height, int target) {
        int sample = 1;
        int longest = Math.max(width, height);
        while (longest / (sample * 2) >= target) sample *= 2;
        return sample;
    }

    private View buildContentView() {
        boolean video = "video".equalsIgnoreCase(extras.getString(CallNotificationHelper.EXTRA_CALL_TYPE, "voice"));
        String rawCaller = extras.getString(CallNotificationHelper.EXTRA_CALLER_NAME, "Someone");
        String callerName = (rawCaller == null || rawCaller.trim().isEmpty()) ? "Someone" : rawCaller.trim();

        GradientDrawable rootBg = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            lightTheme
                ? new int[]{Color.rgb(246, 247, 249), Color.rgb(255, 255, 255), Color.rgb(236, 253, 245)}
                : new int[]{Color.rgb(12, 14, 18), Color.rgb(9, 10, 12), Color.rgb(10, 18, 14)}
        );

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setPadding(dp(24), dp(52), dp(24), dp(44));
        root.setBackground(rootBg);

        // Top section: Encrypted brand pill + call type
        LinearLayout topSection = new LinearLayout(this);
        topSection.setOrientation(LinearLayout.VERTICAL);
        topSection.setGravity(Gravity.CENTER_HORIZONTAL);

        TextView brandPill = new TextView(this);
        brandPill.setText("JDLX CHAT");
        brandPill.setTextColor(lightTheme ? Color.rgb(180, 83, 9) : Color.rgb(250, 204, 21));
        brandPill.setTextSize(12);
        brandPill.setTypeface(Typeface.DEFAULT_BOLD);
        brandPill.setLetterSpacing(0.08f);
        brandPill.setPadding(dp(16), dp(8), dp(16), dp(8));
        GradientDrawable pillBg = new GradientDrawable();
        pillBg.setColor(Color.argb(28, 250, 204, 21));
        pillBg.setStroke(dp(1), Color.argb(70, 250, 204, 21));
        pillBg.setCornerRadius(dp(99));
        brandPill.setBackground(pillBg);
        topSection.addView(brandPill);

        TextView callTypeLabel = new TextView(this);
        callTypeLabel.setText(video ? "Incoming Video Call" : "Incoming Voice Call");
        callTypeLabel.setTextColor(lightTheme ? Color.rgb(100, 116, 139) : Color.rgb(161, 161, 170));
        callTypeLabel.setTextSize(15);
        callTypeLabel.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams typeLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        typeLp.topMargin = dp(18);
        topSection.addView(callTypeLabel, typeLp);

        root.addView(topSection);

        // Center hero: pulsing avatar halo + caller name + ringing status
        LinearLayout centerSection = new LinearLayout(this);
        centerSection.setOrientation(LinearLayout.VERTICAL);
        centerSection.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams centerLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f);
        root.addView(centerSection, centerLp);

        FrameLayout avatarContainer = new FrameLayout(this);
        int containerSize = dp(196);
        LinearLayout.LayoutParams avatarContainerLp = new LinearLayout.LayoutParams(containerSize, containerSize);
        centerSection.addView(avatarContainer, avatarContainerLp);

        View pulseHalo = new View(this);
        GradientDrawable haloBg = new GradientDrawable();
        haloBg.setShape(GradientDrawable.OVAL);
        haloBg.setColor(Color.argb(30, 34, 197, 94));
        haloBg.setStroke(dp(1), Color.argb(90, 34, 197, 94));
        pulseHalo.setBackground(haloBg);
        FrameLayout.LayoutParams haloLp = new FrameLayout.LayoutParams(dp(172), dp(172), Gravity.CENTER);
        avatarContainer.addView(pulseHalo, haloLp);
        startHaloPulse(pulseHalo);

        FrameLayout avatarCircle = new FrameLayout(this);
        GradientDrawable avatarBg = new GradientDrawable();
        avatarBg.setShape(GradientDrawable.OVAL);
        avatarBg.setColor(lightTheme ? Color.WHITE : Color.rgb(20, 22, 28));
        avatarBg.setStroke(dp(2), Color.argb(130, 250, 204, 21));
        avatarCircle.setBackground(avatarBg);
        avatarCircle.setElevation(dp(8));
        FrameLayout.LayoutParams circleLp = new FrameLayout.LayoutParams(dp(132), dp(132), Gravity.CENTER);
        avatarContainer.addView(avatarCircle, circleLp);

        TextView initialView = new TextView(this);
        initialView.setText(callerInitial(callerName));
        initialView.setTextColor(lightTheme ? Color.rgb(217, 119, 6) : Color.rgb(250, 204, 21));
        initialView.setTextSize(48);
        initialView.setTypeface(Typeface.DEFAULT_BOLD);
        initialView.setGravity(Gravity.CENTER);
        avatarCircle.addView(initialView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        // Caller DP loaded from the push payload; the initial letter above stays
        // as the fallback until (or unless) the image arrives.
        avatarImageView = new ImageView(this);
        avatarImageView.setScaleType(ImageView.ScaleType.CENTER_CROP);
        avatarImageView.setVisibility(View.GONE);
        avatarCircle.addView(avatarImageView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        TextView nameView = new TextView(this);
        nameView.setText(callerName);
        nameView.setTextColor(lightTheme ? Color.rgb(15, 23, 42) : Color.WHITE);
        nameView.setTextSize(32);
        nameView.setTypeface(Typeface.DEFAULT_BOLD);
        nameView.setGravity(Gravity.CENTER);
        nameView.setMaxLines(2);
        nameView.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams nameLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        nameLp.topMargin = dp(22);
        centerSection.addView(nameView, nameLp);

        TextView statusView = new TextView(this);
        statusView.setText("Ringing…");
        statusView.setTextColor(lightTheme ? Color.rgb(5, 150, 105) : Color.rgb(134, 239, 172));
        statusView.setTextSize(16);
        statusView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        statusLp.topMargin = dp(8);
        centerSection.addView(statusView, statusLp);

        // Bottom WhatsApp-style circular Decline & Answer action dock
        LinearLayout bottomDock = new LinearLayout(this);
        bottomDock.setOrientation(LinearLayout.HORIZONTAL);
        bottomDock.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams dockLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        dockLp.bottomMargin = dp(12);
        root.addView(bottomDock, dockLp);

        bottomDock.addView(buildCircleAction(
            "Decline",
            Color.rgb(220, 38, 38),
            lightTheme ? Color.rgb(185, 28, 28) : Color.rgb(252, 165, 165),
            135f,
            v -> {
                CallNotificationHelper.decline(this, extras);
                finish();
            }
        ), new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        bottomDock.addView(buildCircleAction(
            "Answer",
            Color.rgb(22, 163, 74),
            lightTheme ? Color.rgb(4, 120, 87) : Color.rgb(134, 239, 172),
            0f,
            v -> {
                CallNotificationHelper.launchAnswer(this, extras);
                finish();
            }
        ), new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        return root;
    }

    private LinearLayout buildCircleAction(
        String label,
        int circleColor,
        int labelColor,
        float iconRotation,
        View.OnClickListener onClick
    ) {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);

        FrameLayout circleBtn = new FrameLayout(this);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(circleColor);
        bg.setStroke(dp(1), lightTheme ? Color.argb(40, 0, 0, 0) : Color.argb(90, 255, 255, 255));
        circleBtn.setBackground(bg);
        circleBtn.setElevation(dp(6));
        circleBtn.setClickable(true);
        circleBtn.setFocusable(true);
        circleBtn.setContentDescription(label);
        circleBtn.setOnClickListener(onClick);

        ImageView icon = new ImageView(this);
        icon.setImageResource(android.R.drawable.ic_menu_call);
        icon.setColorFilter(Color.WHITE);
        icon.setRotation(iconRotation);
        circleBtn.addView(icon, new FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER));

        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(dp(80), dp(80));
        column.addView(circleBtn, btnLp);

        TextView text = new TextView(this);
        text.setText(label);
        text.setTextColor(labelColor);
        text.setTextSize(14);
        text.setTypeface(Typeface.DEFAULT_BOLD);
        text.setTypeface(Typeface.DEFAULT_BOLD);
        text.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams textLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        textLp.topMargin = dp(10);
        column.addView(text, textLp);

        return column;
    }

    private void startHaloPulse(View target) {
        ObjectAnimator scaleX = ObjectAnimator.ofFloat(target, View.SCALE_X, 0.92f, 1.15f);
        ObjectAnimator scaleY = ObjectAnimator.ofFloat(target, View.SCALE_Y, 0.92f, 1.15f);
        ObjectAnimator alpha = ObjectAnimator.ofFloat(target, View.ALPHA, 0.85f, 0.15f);
        for (ObjectAnimator anim : new ObjectAnimator[]{scaleX, scaleY, alpha}) {
            anim.setDuration(1400);
            anim.setRepeatCount(ValueAnimator.INFINITE);
            anim.setRepeatMode(ValueAnimator.REVERSE);
            anim.setInterpolator(new AccelerateDecelerateInterpolator());
        }
        pulseAnimator = new AnimatorSet();
        pulseAnimator.playTogether(scaleX, scaleY, alpha);
        pulseAnimator.start();
    }

    private void startRingtone() {
        try {
            Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            if (uri == null) return;

            ringtone = new MediaPlayer();
            ringtone.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
            ringtone.setDataSource(this, uri);
            ringtone.setLooping(true);
            ringtone.prepare();
            ringtone.start();
        } catch (Exception ignored) {
            // Device may have no ringtone or media resources busy.
        }
    }

    private void startVibration() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager manager =
                    (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (manager != null) vibrator = manager.getDefaultVibrator();
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator == null || !vibrator.hasVibrator()) return;

            long[] pattern = new long[]{0, 1000, 1000};
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
            } else {
                vibrator.vibrate(pattern, 0);
            }
        } catch (Exception ignored) {
            // Vibration is best-effort.
        }
    }

    private void stopRingtone() {
        if (ringtone != null) {
            try {
                if (ringtone.isPlaying()) ringtone.stop();
            } catch (Exception ignored) { }
            try {
                ringtone.release();
            } catch (Exception ignored) { }
            ringtone = null;
        }
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) { }
            vibrator = null;
        }
    }

    private void registerDismissReceiver() {
        dismissReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!CallNotificationHelper.ACTION_DISMISS.equals(intent.getAction())) return;
                String incomingId = intent.getStringExtra(CallNotificationHelper.EXTRA_CALL_ID);
                String ourId = extras.getString(CallNotificationHelper.EXTRA_CALL_ID);
                if (incomingId == null || ourId == null || incomingId.equals(ourId)) {
                    finish();
                }
            }
        };
        ContextCompat.registerReceiver(
            this,
            dismissReceiver,
            new IntentFilter(CallNotificationHelper.ACTION_DISMISS),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    public void onBackPressed() {
        CallNotificationHelper.decline(this, extras);
        finish();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (pulseAnimator != null) {
            pulseAnimator.cancel();
            pulseAnimator = null;
        }
        stopRingtone();
        if (dismissReceiver != null) {
            try {
                unregisterReceiver(dismissReceiver);
            } catch (Exception ignored) { }
            dismissReceiver = null;
        }
        super.onDestroy();
    }
}
