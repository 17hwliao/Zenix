package com.zenix.musicplayer;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;
import android.content.Intent;
import android.os.Build;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.ColorDrawable;
import android.view.View;
import android.view.WindowManager;
import java.util.Locale;
import androidx.core.graphics.Insets;
import androidx.core.view.WindowCompat;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

public class MainActivity extends BridgeActivity {
    private Insets safeBars = Insets.NONE;
    private int imeBottom;
    private boolean imeOpen;
    private String lastKeyboardState = "";
    private OnBackPressedCallback webBackCallback;

    void setWebBackReady(boolean ready) {
        runOnUiThread(() -> {
            if (webBackCallback != null) webBackCallback.setEnabled(ready);
            if (ready) pushSafeAreaInsets();
        });
    }

    private void acceptSharedPlaylist(Intent intent, boolean notifyWebView) {
        if (!PlaylistShareInbox.receive(intent)) return;
        setIntent(new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN));
        if (notifyWebView && bridge != null) {
            bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(
                "window.dispatchEvent(new Event('zenix-playlist-share'))", null));
        }
    }

    private void applyKeyboardInsets(View content) {
        // Compare screen coordinates, rather than subtracting two unrelated
        // heights. OEM adjustResize can already end content above the IME.
        int[] contentPosition = new int[2];
        content.getLocationOnScreen(contentPosition);
        int keyboardTop;
        if (Build.VERSION.SDK_INT >= 30) {
            keyboardTop = getWindowManager().getCurrentWindowMetrics().getBounds().bottom - imeBottom;
        } else {
            Rect visible = new Rect();
            content.getWindowVisibleDisplayFrame(visible);
            keyboardTop = visible.bottom;
        }
        int overlap = imeOpen ? Math.max(0, contentPosition[1] + content.getHeight() - keyboardTop) : 0;
        if (content.getPaddingBottom() != overlap || content.getPaddingTop() != 0
                || content.getPaddingLeft() != 0 || content.getPaddingRight() != 0) {
            content.setPadding(0, 0, 0, overlap);
        }
        bridge.getWebView().post(this::notifyKeyboardViewport);
    }

    private void notifyKeyboardViewport() {
        float height = bridge.getWebView().getHeight() / getResources().getDisplayMetrics().density;
        String state = "{open:" + imeOpen + ",height:" + height + "}";
        if (height > 0 && !state.equals(lastKeyboardState)) {
            lastKeyboardState = state;
            bridge.getWebView().evaluateJavascript("window.dispatchEvent(new CustomEvent('zenix-keyboard',{detail:" + state + "}))", null);
        }
    }
    private void pushSafeAreaInsets() {
        if (bridge == null || bridge.getWebView() == null) return;
        float density = getResources().getDisplayMetrics().density;
        String script = String.format(Locale.US,
            "(()=>{const detail={top:%.2f,right:%.2f,bottom:%.2f,left:%.2f};"
            + "const style=document.documentElement.style;"
            + "for(const [edge,px] of Object.entries(detail))style.setProperty('--zenix-safe-'+edge,px+'px');"
            + "window.dispatchEvent(new CustomEvent('zenix-safe-area',{detail}));})()",
            safeBars.top / density, safeBars.right / density, safeBars.bottom / density, safeBars.left / density);
        bridge.getWebView().evaluateJavascript(script, null);
    }

    private void applySystemBarAppearance() {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) applySystemBarAppearance();
    }

    @Override public void onCreate(Bundle state) {
        registerPlugin(ZenixNativePlugin.class); super.onCreate(state);
        // ACTION_SEND launched into a cold process only reaches onCreate. Keep
        // the inbox entry available for the first React mount to read.
        acceptSharedPlaylist(getIntent(), false);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }
        applySystemBarAppearance();
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.rgb(3,5,10)));
        View content = findViewById(android.R.id.content);
        content.setBackgroundColor(Color.rgb(3,5,10));
        bridge.getWebView().setBackgroundColor(Color.rgb(3,5,10));
        bridge.getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            int safe = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
            Insets next = insets.getInsets(safe);
            if (!safeBars.equals(next)) {
                safeBars = next;
                pushSafeAreaInsets();
            }
            imeOpen = insets.isVisible(WindowInsetsCompat.Type.ime());
            imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            applyKeyboardInsets(view);
            // Only the keyboard overlap has already been handled by native padding.
            return new WindowInsetsCompat.Builder(insets).setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build();
        });
        content.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob) -> {
            if (b - t != ob - ot) applyKeyboardInsets(view);
        });
        // Padding changes resize the child without changing content's bounds.
        bridge.getWebView().addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob) -> {
            if (b - t != ob - ot) notifyKeyboardViewport();
        });
        ViewCompat.requestApplyInsets(content);
        webBackCallback = new OnBackPressedCallback(false) {
            @Override public void handleOnBackPressed() {
                if (bridge == null) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    return;
                }
                bridge.getWebView().evaluateJavascript("window.__zenixBackReady===true", result -> {
                    if ("true".equals(result)) {
                        bridge.getWebView().evaluateJavascript("document.dispatchEvent(new Event('zenix-back'))", null);
                    } else {
                        setEnabled(false);
                        getOnBackPressedDispatcher().onBackPressed();
                    }
                });
            }
        };
        getOnBackPressedDispatcher().addCallback(this, webBackCallback);
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);setIntent(intent);
        acceptSharedPlaylist(intent, true);
    }
}
