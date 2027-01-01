package com.zenix.musicplayer;

import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

@androidx.annotation.RequiresApi(24)
public final class LyricOverlayTileService extends TileService {
    static void requestSync(Context context) {
        try {
            TileService.requestListeningState(context, new ComponentName(context, LyricOverlayTileService.class));
        } catch (RuntimeException ignored) { /* Some launchers do not support tile refresh. */ }
    }

    private void sync() {
        Tile tile = getQsTile();
        if (tile == null) return;
        boolean allowed = LyricOverlayService.allowed(this);
        boolean enabled = allowed && ZenixRuntime.get(this).overlay != null;
        tile.setState(enabled ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        if (Build.VERSION.SDK_INT >= 29) tile.setSubtitle(!allowed ? "需悬浮窗权限" : enabled ? "已开启" : "已关闭");
        tile.updateTile();
    }

    @Override public void onStartListening() {
        super.onStartListening();
        sync();
    }

    @Override public void onClick() {
        super.onClick();
        ZenixRuntime runtime = ZenixRuntime.get(this);
        if (!LyricOverlayService.allowed(this)) {
            Intent permission = runtime.overlayPermissionIntent();
            try {
                if (Build.VERSION.SDK_INT >= 34) {
                    startActivityAndCollapse(PendingIntent.getActivity(this, 28, permission,
                            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
                } else startActivityAndCollapse(permission);
            } catch (RuntimeException unavailable) {
                runtime.toggleOverlayFromShade();
            }
        } else runtime.toggleOverlayFromShade();
        sync();
    }
}
