package in.jdlxmobile.chat;

import android.app.Activity;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.startapp.sdk.ads.banner.Banner;
import com.startapp.sdk.ads.banner.BannerListener;
import com.startapp.sdk.ads.nativead.NativeAdDetails;
import com.startapp.sdk.ads.nativead.NativeAdPreferences;
import com.startapp.sdk.ads.nativead.StartAppNativeAd;
import com.startapp.sdk.adsbase.Ad;
import com.startapp.sdk.adsbase.StartAppSDK;
import com.startapp.sdk.adsbase.adlisteners.AdEventListener;
import com.startapp.sdk.adsbase.model.AdPreferences;

import java.util.ArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * Start.io (formerly StartApp) Ads bridge — Banner + Native formats ONLY.
 *
 * Privacy / policy invariants enforced here (not just in JS):
 * - This plugin deliberately never imports StartAppAd / SplashConfig, never
 *   calls enableAutoInterstitial(), showSplash(), showAd() or onBackPressed(),
 *   so splash, return, autostitial and exit ads cannot occur.
 * - The bridge API accepts exactly two inputs from the WebView: a placement
 *   tag validated against a strict allowlist pattern, and a theme boolean.
 *   There is no parameter that could carry a user id, username, phone,
 *   message text, room id, contact, or any encryption key material — by
 *   construction, the WebView cannot leak private chat data to the ad SDK
 *   through this plugin even if a future JS change tried to.
 * - No age/gender demographic signal is sent (the chat collects no date of
 *   birth; gender is account data and stays out of the ad SDK).
 * - Test ads are enabled only for debuggable builds
 *   (ApplicationInfo.FLAG_DEBUGGABLE), never in release.
 * - The SDK is initialized lazily by JS (after the remote ads-config check
 *   and only from eligible screens); the StartAppInitProvider auto-init
 *   provider is removed in the manifest so nothing runs at process start.
 */
@CapacitorPlugin(name = "StartAds")
public class StartAdsPlugin extends Plugin {

    // Public client identifier (visible in the shipped manifest/SDK calls);
    // not a secret. The real kill-switch is the backend ads-config toggle.
    private static final String STARTIO_APP_ID = "211283103";

    // Placement tags double as Start.io ad tags (letters/digits/underscore).
    private static final Pattern PLACEMENT_PATTERN = Pattern.compile("^[a-z][a-z0-9_]{2,63}$");

    private static final long AD_LOAD_TIMEOUT_MS = 12000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private volatile boolean initialized = false;
    private volatile boolean initializing = false;
    private volatile boolean initAttempted = false;
    private PluginCall pendingInitCall;

    // Only categorical results for this process. Preserve chat results when
    // the user opens About and its own banner starts loading.
    private volatile String dbgInit = "not-started";
    private final AdLoadStatus listCard = new AdLoadStatus();
    private final AdLoadStatus listBanner = new AdLoadStatus();
    private final AdLoadStatus aboutBanner = new AdLoadStatus();
    private AdLoadStatus lastBanner = aboutBanner;

    private FrameLayout adContainer;
    private Banner currentBanner;
    private StartAppNativeAd currentNativeAd;
    private NativeAdDetails currentNativeDetails;

    private static boolean isDebuggable(Context context) {
        try {
            return (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static String validatedPlacement(PluginCall call) {
        String placement = call.getString("placement", "");
        if (placement == null) return null;
        String trimmed = placement.trim();
        return PLACEMENT_PATTERN.matcher(trimmed).matches() ? trimmed : null;
    }

    private void resolveOnce(PluginCall call, AtomicBoolean guard, boolean shown) {
        if (call == null) return;
        if (guard != null && !guard.compareAndSet(false, true)) return;
        JSObject ret = new JSObject();
        ret.put("shown", shown);
        call.resolve(ret);
    }

    @PluginMethod
    public void initialize(PluginCall call) {
        if (initialized || initAttempted) {
            // The SDK is initialized exactly once per process. Re-calling
            // initParams().init() after a slow first init (consent activity
            // launch, slow network) can strand the callback forever, which
            // previously left JS waiting on ready=false in a retry loop and
            // ads were never even attempted. Once an attempt is in flight
            // or done, report ready immediately: load calls are fail-soft
            // (SDK queues/no-fills) and JS retries with backoff.
            JSObject ret = new JSObject();
            ret.put("ready", true);
            call.resolve(ret);
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity is null");
            return;
        }
        initializing = true;
        initAttempted = true;
        dbgInit = "started";
        pendingInitCall = call;
        activity.runOnUiThread(() -> {
            try {
                Context ctx = activity.getApplicationContext();
                // CCPA: this audience is outside California scope by default,
                // so report "no sale restriction applies" (IAB string 1---).
                // We never sell personal data; this only stops the SDK from
                // assuming an opt-out/share state we have not communicated.
                try {
                    StartAppSDK.getExtras(ctx).edit()
                        .putString("IABUSPrivacy_String", "1---")
                        .apply();
                } catch (Exception ignored) {
                    /* extras are best-effort */
                }
                StartAppSDK.initParams(ctx, STARTIO_APP_ID)
                    .setReturnAdsEnabled(false)
                    .setCallback(() -> mainHandler.post(() -> {
                        initialized = true;
                        initializing = false;
                        dbgInit = "callback";
                        // Test ads in debug builds only — release builds must
                        // never serve test inventory (and must never be able
                        // to click real ads while developing).
                        try {
                            StartAppSDK.setTestAdsEnabled(isDebuggable(ctx));
                        } catch (Exception ignored) {
                            /* test-mode toggle is best-effort */
                        }
                        PluginCall pending = pendingInitCall;
                        pendingInitCall = null;
                        if (pending != null) {
                            JSObject ret = new JSObject();
                            ret.put("ready", true);
                            pending.resolve(ret);
                        }
                    }))
                    .init();
                // Apply test mode immediately too (not only in the callback)
                // so early load attempts in debug builds already serve test
                // inventory if the callback lags behind the consent flow.
                try {
                    StartAppSDK.setTestAdsEnabled(isDebuggable(ctx));
                } catch (Exception ignored) {
                    /* test-mode toggle is best-effort */
                }
                // Watchdog: if the callback has not fired within 6s (slow
                // network / consent activity in front), still report ready.
                // The SDK keeps initializing internally; load calls fail
                // soft (no-fill) and JS retries with backoff. Reporting
                // ready=false here previously caused JS to re-call init in
                // a loop and ads were never attempted at all.
                mainHandler.postDelayed(() -> {
                    if (!initialized && pendingInitCall != null) {
                        PluginCall pending = pendingInitCall;
                        pendingInitCall = null;
                        initializing = false;
                        initialized = true;
                        dbgInit = "watchdog-ready";
                        JSObject ret = new JSObject();
                        ret.put("ready", true);
                        pending.resolve(ret);
                    }
                }, 6000L);
            } catch (Exception e) {
                initializing = false;
                initAttempted = false;
                dbgInit = "error";
                PluginCall pending = pendingInitCall;
                pendingInitCall = null;
                if (pending != null) pending.reject("Start.io init failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void showBanner(PluginCall call) {
        String placement = validatedPlacement(call);
        if (placement == null) {
            call.reject("Invalid placement");
            return;
        }
        if (!initAttempted) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }
        activity.runOnUiThread(() -> showBannerOnUi(activity, placement, call));
    }

    private void showBannerOnUi(Activity activity, String placement, PluginCall call) {
        AdLoadStatus status = "chat_list".equals(placement) ? listBanner : aboutBanner;
        try {
            hideAllOnUi();
            lastBanner = status;
            FrameLayout container = ensureContainer(activity);
            Context ctx = activity;

            AdPreferences prefs = new AdPreferences();
            prefs.setAdTag(placement);
            prefs.setTestMode(isDebuggable(ctx));

            AtomicBoolean resolved = new AtomicBoolean(false);
            // Holder so the listener can refer to the banner being built
            // (a local assigned in its own initializer cannot).
            final Banner[] bannerRef = new Banner[1];
            status.start();
            Banner banner = new Banner(ctx, prefs, new BannerListener() {
                @Override
                public void onReceiveAd(View view) {
                    mainHandler.post(() -> {
                        boolean current = currentBanner == bannerRef[0];
                        if (current) status.finish("filled");
                        resolveOnce(call, resolved, current);
                    });
                }

                @Override
                public void onFailedToReceiveAd(View view) {
                    mainHandler.post(() -> {
                        // After the initial fill, the attached SDK view owns its refreshes.
                        if (resolved.get()) return;
                        if (currentBanner == bannerRef[0]) {
                            status.finish(AdLoadStatus.failure(bannerRef[0].getErrorMessage()));
                            hideAllOnUi();
                        }
                        resolveOnce(call, resolved, false);
                    });
                }

                @Override
                public void onImpression(View view) {
                    mainHandler.post(() -> {
                        if (currentBanner == bannerRef[0]) status.finish("impression");
                    });
                }

                @Override
                public void onClick(View view) {
                    /* click handling (landing activity) is handled by the SDK */
                }
            });
            bannerRef[0] = banner;
            currentBanner = banner;

            FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            params.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
            container.setVisibility(View.VISIBLE);
            container.addView(banner, params);
            // Explicit load trigger as well as attach-trigger: harmless if
            // the attached banner already started loading, and guarantees
            // the request fires on builds where attach alone does not.
            try {
                banner.loadAd();
            } catch (Throwable ignored) {
                /* attach-triggered load still applies */
            }

            // Watchdog: never leave JS (and the reserved spacer) waiting.
            mainHandler.postDelayed(() -> {
                if (resolved.get()) return;
                if (currentBanner == banner) {
                    status.finish("timeout");
                    hideAllOnUi();
                }
                resolveOnce(call, resolved, false);
            }, AD_LOAD_TIMEOUT_MS);
        } catch (Exception e) {
            status.finish("error");
            resolveOnce(call, null, false);
        }
    }

    @PluginMethod
    public void showNative(PluginCall call) {
        String placement = validatedPlacement(call);
        if (placement == null) {
            call.reject("Invalid placement");
            return;
        }
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", true));
        if (!initAttempted) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }
        activity.runOnUiThread(() -> showNativeOnUi(activity, placement, dark, call));
    }

    private void showNativeOnUi(Activity activity, String placement, boolean dark, PluginCall call) {
        try {
            hideAllOnUi();
            Context ctx = activity;
            AtomicBoolean resolved = new AtomicBoolean(false);

            StartAppNativeAd nativeAd = new StartAppNativeAd(ctx);
            currentNativeAd = nativeAd;

            NativeAdPreferences prefs = new NativeAdPreferences();
            prefs.setAdsNumber(1);
            prefs.setAutoBitmapDownload(true);
            prefs.setPrimaryImageSize(2);
            prefs.setAdTag(placement);
            prefs.setTestMode(isDebuggable(ctx));

            listCard.start();
            boolean started = nativeAd.loadAd(prefs, new AdEventListener() {
                @Override
                public void onReceiveAd(Ad ad) {
                    mainHandler.post(() -> {
                        if (currentNativeAd != nativeAd || resolved.get() || activity.isFinishing() || activity.isDestroyed()) {
                            resolveOnce(call, resolved, false);
                            return;
                        }
                        try {
                            ArrayList<NativeAdDetails> ads = nativeAd.getNativeAds(placement);
                            if (ads == null || ads.isEmpty() || ads.get(0) == null) {
                                listCard.finish("empty");
                                resolveOnce(call, resolved, false);
                                return;
                            }
                            NativeAdDetails details = ads.get(0);
                            currentNativeDetails = details;
                            View card = buildNativeCard(ctx, details, dark);
                            // Registers impression + click handling on the
                            // whole card with the SDK (IAB impression rules).
                            details.registerViewForInteraction(card);

                            FrameLayout container = ensureContainer(activity);
                            FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.WRAP_CONTENT
                            );
                            params.gravity = Gravity.BOTTOM;
                            params.leftMargin = dpToPx(ctx, 12);
                            params.rightMargin = dpToPx(ctx, 12);
                            params.bottomMargin = dpToPx(ctx, 8);
                            container.addView(card, params);
                            container.setVisibility(View.VISIBLE);
                            listCard.finish("filled");
                            resolveOnce(call, resolved, true);
                        } catch (Exception e) {
                            if (currentNativeDetails != null) {
                                try { currentNativeDetails.unregisterView(); } catch (Exception ignored) {}
                                currentNativeDetails = null;
                            }
                            if (currentNativeAd == nativeAd) currentNativeAd = null;
                            listCard.finish("error");
                            resolveOnce(call, resolved, false);
                        }
                    });
                }

                @Override
                public void onFailedToReceiveAd(Ad ad) {
                    mainHandler.post(() -> {
                        if (resolved.get()) return;
                        if (currentNativeAd == nativeAd) {
                            String message = ad == null ? null : ad.getErrorMessage();
                            listCard.finish(AdLoadStatus.failure(message != null ? message : nativeAd.getErrorMessage()));
                        }
                        resolveOnce(call, resolved, false);
                    });
                }
            });

            if (!started) {
                listCard.finish(AdLoadStatus.failure(nativeAd.getErrorMessage()));
                resolveOnce(call, resolved, false);
                return;
            }
            mainHandler.postDelayed(() -> {
                if (resolved.get()) return;
                if (currentNativeAd == nativeAd) listCard.finish("timeout");
                resolveOnce(call, resolved, false);
            }, AD_LOAD_TIMEOUT_MS);
        } catch (Exception e) {
            listCard.finish("error");
            resolveOnce(call, null, false);
        }
    }

    /**
     * Builds the native card in the JDLX yellow/white/black theme. Layout is
     * fully programmatic (no layout XML to keep in sync with the WebView):
     * [image 72dp] [title / description / amber CTA] with a small "Ad" label.
     */
    private View buildNativeCard(Context ctx, NativeAdDetails details, boolean dark) {
        float density = ctx.getResources().getDisplayMetrics().density;

        int bg = dark ? Color.parseColor("#14171B") : Color.parseColor("#FFFFFF");
        int border = dark ? Color.parseColor("#26292F") : Color.parseColor("#E4E7EC");
        int titleColor = dark ? Color.parseColor("#F5F5F5") : Color.parseColor("#101828");
        int descColor = dark ? Color.parseColor("#C9CDD4") : Color.parseColor("#475467");
        int amber = Color.parseColor("#F0B429");
        int onAmber = Color.parseColor("#171204");

        LinearLayout card = new LinearLayout(ctx);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        int pad = (int) (10 * density);
        card.setPadding(pad, pad, pad, pad);
        GradientDrawable bgDrawable = new GradientDrawable();
        bgDrawable.setColor(bg);
        bgDrawable.setStroke((int) (1 * density), border);
        bgDrawable.setCornerRadius(16 * density);
        card.setBackground(bgDrawable);
        card.setClipToOutline(true);
        card.setElevation(6 * density);

        // Creative image (pre-cached bitmap requested via setAutoBitmapDownload).
        ImageView image = new ImageView(ctx);
        int imgSize = (int) (72 * density);
        LinearLayout.LayoutParams imgParams = new LinearLayout.LayoutParams(imgSize, imgSize);
        imgParams.rightMargin = (int) (12 * density);
        image.setLayoutParams(imgParams);
        image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        Bitmap bitmap = null;
        try {
            bitmap = details.getImageBitmap();
        } catch (Exception ignored) {
            bitmap = null;
        }
        if (bitmap != null) {
            image.setImageBitmap(bitmap);
        } else {
            GradientDrawable placeholder = new GradientDrawable();
            placeholder.setColor(dark ? Color.parseColor("#1E2229") : Color.parseColor("#F2F4F7"));
            placeholder.setCornerRadius(12 * density);
            image.setBackground(placeholder);
        }

        LinearLayout textColumn = new LinearLayout(ctx);
        textColumn.setOrientation(LinearLayout.VERTICAL);
        // The parent is a FrameLayout. Only the outer row honors layout_weight.
        FrameLayout.LayoutParams textParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        textParams.setMarginEnd(dpToPx(ctx, 28));
        textColumn.setLayoutParams(textParams);

        TextView title = new TextView(ctx);
        title.setText(details.getTitle());
        title.setTextColor(titleColor);
        title.setTextSize(14);
        title.setTypeface(title.getTypeface(), android.graphics.Typeface.BOLD);
        title.setMaxLines(1);
        title.setEllipsize(TextUtils.TruncateAt.END);

        TextView description = new TextView(ctx);
        description.setText(details.getDescription());
        description.setTextColor(descColor);
        description.setTextSize(12);
        description.setMaxLines(2);
        description.setEllipsize(TextUtils.TruncateAt.END);

        TextView cta = new TextView(ctx);
        String ctaText = details.getCallToAction();
        cta.setText(TextUtils.isEmpty(ctaText) ? "Learn more" : ctaText);
        cta.setTextColor(onAmber);
        cta.setTextSize(12);
        cta.setTypeface(cta.getTypeface(), android.graphics.Typeface.BOLD);
        cta.setGravity(Gravity.CENTER);
        GradientDrawable ctaBg = new GradientDrawable();
        ctaBg.setColor(amber);
        ctaBg.setCornerRadius(999 * density);
        cta.setBackground(ctaBg);
        int ctaPadH = (int) (14 * density);
        int ctaPadV = (int) (6 * density);
        cta.setPadding(ctaPadH, ctaPadV, ctaPadH, ctaPadV);
        LinearLayout.LayoutParams ctaParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        ctaParams.topMargin = (int) (8 * density);
        cta.setLayoutParams(ctaParams);

        textColumn.addView(title);
        textColumn.addView(description);
        textColumn.addView(cta);

        // Small disclosure label so sponsored content is identifiable as an ad.
        TextView adLabel = new TextView(ctx);
        adLabel.setText("Ad");
        adLabel.setTextSize(9);
        adLabel.setTextColor(descColor);
        adLabel.setPadding((int) (6 * density), (int) (2 * density), (int) (6 * density), (int) (2 * density));
        GradientDrawable labelBg = new GradientDrawable();
        labelBg.setColor(dark ? Color.parseColor("#1E2229") : Color.parseColor("#F2F4F7"));
        labelBg.setCornerRadius(6 * density);
        adLabel.setBackground(labelBg);

        FrameLayout rightSide = new FrameLayout(ctx);
        rightSide.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        rightSide.addView(textColumn);
        FrameLayout.LayoutParams labelParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        labelParams.gravity = Gravity.TOP | Gravity.END;
        rightSide.addView(adLabel, labelParams);

        card.addView(image);
        card.addView(rightSide);
        return card;
    }

    @PluginMethod
    public void hideAll(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(this::hideAllOnUi);
        }
        JSObject ret = new JSObject();
        ret.put("hidden", true);
        call.resolve(ret);
    }

    private void hideAllOnUi() {
        listCard.cancel();
        lastBanner.cancel();
        try {
            if (currentNativeDetails != null) {
                try {
                    currentNativeDetails.unregisterView();
                } catch (Exception ignored) {
                    /* unregister is best-effort */
                }
                currentNativeDetails = null;
            }
            currentNativeAd = null;
            if (currentBanner != null) {
                try {
                    currentBanner.hideBanner();
                } catch (Exception ignored) {
                    /* hide is best-effort; removal below is authoritative */
                }
                currentBanner = null;
            }
            if (adContainer != null) {
                adContainer.removeAllViews();
                adContainer.setVisibility(View.GONE);
            }
        } catch (Exception ignored) {
            /* cleanup must never crash the host activity */
        }
    }

    private FrameLayout ensureContainer(Activity activity) {
        if (adContainer != null && adContainer.getParent() != null) {
            return adContainer;
        }
        FrameLayout container = new FrameLayout(activity);
        container.setClickable(false);
        container.setFocusable(false);
        container.setVisibility(View.GONE);
        ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
        // Capacitor pads the decor on older WebViews and passes the insets
        // through on newer ones. Reserve only what the parent hasn't consumed.
        ViewCompat.setOnApplyWindowInsetsListener(container, (view, insets) -> {
            int bottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()
                | WindowInsetsCompat.Type.displayCutout()).bottom;
            view.setPadding(0, 0, 0, bottom);
            return insets;
        });
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        params.gravity = Gravity.BOTTOM;
        decor.addView(container, params);
        ViewCompat.requestApplyInsets(container);
        adContainer = container;
        return container;
    }

    /** Read-only diagnostics for About and the debug-only overlay. */
    @PluginMethod
    public void getAdDebugState(PluginCall call) {
        mainHandler.post(() -> resolveDebugState(call));
    }

    private void resolveDebugState(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("isDebugBuild", isDebuggable(getContext()));
        ret.put("initialized", initialized);
        ret.put("initAttempted", initAttempted);
        ret.put("init", dbgInit);
        ret.put("native", listCard.result());
        ret.put("banner", lastBanner.result());
        ret.put("listBanner", listBanner.result());
        ret.put("aboutBanner", aboutBanner.result());
        View ad = adContainer == null ? null : adContainer.getChildAt(0);
        ret.put("onScreen", ad != null && ad.isShown() && ad.getGlobalVisibleRect(new android.graphics.Rect()));
        ret.put("containerChildren", adContainer != null ? adContainer.getChildCount() : -1);
        ret.put("containerVisible", adContainer != null && adContainer.getVisibility() == View.VISIBLE);
        ret.put("bannerAttached", currentBanner != null && currentBanner.isAttachedToWindow());
        ret.put("nativeAttached", currentNativeDetails != null);
        call.resolve(ret);
    }

    private static int dpToPx(Context ctx, int dp) {
        return (int) (dp * ctx.getResources().getDisplayMetrics().density + 0.5f);
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        try {
            hideAllOnUi();
            if (adContainer != null) {
                ViewGroup parent = (ViewGroup) adContainer.getParent();
                if (parent != null) parent.removeView(adContainer);
                adContainer = null;
            }
        } catch (Exception ignored) {
            /* destroy cleanup is best-effort */
        }
    }
}
