package com.zenix.musicplayer;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import androidx.core.app.NotificationCompat;
import org.json.*;
import java.util.*;
import java.util.concurrent.*;

/** One overlay window keeps the lock and the lyrics in the same coordinate space. */
public final class LyricOverlayService extends Service {
    private static final String CHANNEL = "zenix-floating-lyrics";
    private static final int NOTIFICATION = 2102;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService loader = Executors.newSingleThreadExecutor();
    private ZenixRuntime runtime;
    private WindowManager windows;
    private WindowManager.LayoutParams frame;
    private LinearLayout root, contentBox, controls, rows, footer;
    private FrameLayout lockBar;
    private TextView previousTwo, previous, current, next, nextTwo, playButton, orientationButton, layoutButton;
    private SeekBar progress;
    private Icon lockedBadge;
    private GradientDrawable backdrop;
    private static final long LOCK_AUTO_HIDE_MS = 2500L;
    private int touchSlop;
    private boolean dragging;
    private boolean locked, expanded, compact, vertical, updatingSeek, destroyed, lockHidden;
    private boolean rowsVerticalApplied;
    private int shown = Integer.MIN_VALUE, fontSize = 20;
    private int lyricColor = Color.rgb(197,233,255);
    private String font = "sans-serif-medium";
    private float dragX, dragY;
    private int startX, startY;
    private String trackId = "", message = "等待播放音乐";
    private List<LyricTimeline.Line> timeline = Collections.emptyList();
    private JSONObject lastTrack;
    private long generation;
    private boolean screenActive = true;

    static boolean allowed(Context context) { return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(context); }
    static void start(Context context) { start(context, true); }
    static void start(Context context, boolean unlock) {
        Intent intent = new Intent(context, LyricOverlayService.class).putExtra("unlock", unlock);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent); else context.startService(intent);
    }
    @Override public void onCreate() {
        super.onCreate(); runtime = ZenixRuntime.get(this); windows = (WindowManager) getSystemService(WINDOW_SERVICE);
        if (!allowed(this)) { stopSelf(); return; }
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "悬浮歌词", NotificationManager.IMPORTANCE_LOW);
            channel.setSound(null, null); ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(channel);
        }
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE); else startForeground(NOTIFICATION, notification);
        JSONObject settings = runtime.store.object("overlay");
        if (settings != null && settings.optBoolean("locked")) {
            Json.put(settings, "locked", false);
            try { runtime.store.enqueue(Json.obj("overlay", settings)); }
            catch (java.io.IOException error) { android.util.Log.w("LyricOverlay", "Failed to save unlocked state", error); }
        }
        configure(settings);
        locked = false;
        expanded = true;
        touchSlop = ViewConfiguration.get(this).getScaledTouchSlop();
        try { build(); } catch (SecurityException | WindowManager.BadTokenException failure) { stopSelf(); return; }
        runtime.overlay = this;
        updateNotification();
        IntentFilter events = new IntentFilter(); events.addAction(Intent.ACTION_SCREEN_OFF); events.addAction(Intent.ACTION_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenReceiver, events, Context.RECEIVER_NOT_EXPORTED); else registerReceiver(screenReceiver, events);
        main.post(tick); runtime.syncOverlayControls();
    }
    private Notification buildNotification() {
        Intent launch = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent home = PendingIntent.getActivity(this, 22, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent close = PendingIntent.getService(this, 23, new Intent(this, LyricOverlayService.class).setAction("close"), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent toggleLock = PendingIntent.getService(this, 24, new Intent(this, LyricOverlayService.class).setAction("toggle_lock"), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(com.zenix.musicplayer.R.drawable.zenix_icon)
                .setContentTitle(locked ? "Zenix 悬浮歌词（已锁定）" : "Zenix 悬浮歌词")
                .setContentText(locked ? "背景透明，触摸穿透。可在此通知或应用设置中解锁或关闭歌词。" : "点击返回音乐空间；可锁定或关闭悬浮歌词")
                .setContentIntent(home).setOngoing(true).setSilent(true)
                .addAction(0, locked ? "解锁歌词" : "锁定歌词", toggleLock)
                .addAction(0, "关闭歌词", close).build();
    }
    private void updateNotification() {
        if (destroyed) return;
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(NOTIFICATION, buildNotification());
    }
    private void setLockedState(boolean nextLocked, boolean persist) {
        locked = nextLocked;
        main.removeCallbacks(hideLock);
        main.removeCallbacks(collapse);
        expanded = !locked;
        lockHidden = false;
        updateBadge(false);
        if (locked) main.postDelayed(hideLock, LOCK_AUTO_HIDE_MS);
        else main.postDelayed(collapse, 3500);
        shown = Integer.MIN_VALUE;
        if (root != null) { resize(); render(); }
        updateNotification();
        if (persist) save();
        runtime.syncOverlayControls();
    }
    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent != null && "close".equals(intent.getAction())) { stopSelf(); return START_NOT_STICKY; }
        if (intent != null && "toggle_lock".equals(intent.getAction())) { setLockedState(!locked, true); }
        else if (intent != null && ("unlock".equals(intent.getAction()) || intent.getBooleanExtra("unlock", false) && (locked || !expanded))) { setLockedState(false, true); }
        return START_NOT_STICKY;
    }
    @Override public IBinder onBind(Intent intent) { return null; }

    JSONObject status() { return Json.obj("enabled", !destroyed && root != null, "permitted", allowed(this), "locked", locked, "compact", compact, "vertical", vertical, "orientation", vertical ? "vertical" : "horizontal", "fontSize", fontSize, "font",font,"color", String.format("#%06x", lyricColor & 0xffffff)); }
    void configure(JSONObject values) {
        if (values == null) return;
        boolean nextLocked = values.optBoolean("locked", locked);
        compact = values.optBoolean("compact", compact);
        if (values.has("vertical")) vertical = values.optBoolean("vertical", vertical);
        else if (values.has("orientation")) vertical = "vertical".equals(values.optString("orientation", "horizontal"));
        fontSize = Math.max(14, Math.min(30, values.optInt("fontSize", fontSize)));
        String selectedFont=values.optString("font",font);if(Arrays.asList("sans-serif-medium","serif","monospace").contains(selectedFont))font=selectedFont;
        try { lyricColor = Color.parseColor(values.optString("color", "#c5e9ff")); } catch (Exception ignored) {}
        if (root == null) {
            locked = nextLocked;
            lockHidden = locked;
        } else if (nextLocked != locked) {
            setLockedState(nextLocked, false);
        } else {
            shown = Integer.MIN_VALUE;
            if (locked) resize(); else reveal();
            render();
        }
    }
    private int dp(float value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private LinearLayout column() { LinearLayout view = new LinearLayout(this); view.setOrientation(LinearLayout.VERTICAL); return view; }
    private TextView text(int size) { TextView view = new TextView(this); view.setTextSize(size); view.setTextColor(Color.WHITE); view.setShadowLayer(dp(2),0,dp(1),0x99000000); view.setGravity(Gravity.CENTER); view.setIncludeFontPadding(false); view.setMaxLines(2); return view; }
    private TextView button(String glyph, String description, Runnable action) {
        TextView view = text(18); view.setText(glyph); view.setContentDescription(description); view.setOnClickListener(v -> { action.run(); reveal(); }); return view;
    }
    private void build() {
        root = new LinearLayout(this) {
            @Override protected void onMeasure(int widthSpec, int heightSpec) {
                int limit = maxWindowHeight();
                if (MeasureSpec.getMode(heightSpec) != MeasureSpec.UNSPECIFIED) {
                    limit = Math.min(limit, MeasureSpec.getSize(heightSpec));
                }
                super.onMeasure(widthSpec, MeasureSpec.makeMeasureSpec(limit, MeasureSpec.AT_MOST));
            }
        };
        root.setOrientation(LinearLayout.VERTICAL);
        lockBar = new FrameLayout(this);
        lockBar.setBackgroundColor(Color.TRANSPARENT);
        lockedBadge = new Icon(this, true);
        lockedBadge.locked = true;
        lockedBadge.whiteBadge = true;
        lockedBadge.setBackground(null);
        lockedBadge.setContentDescription("悬浮歌词已锁定");
        lockBar.addView(lockedBadge, new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER));
        root.addView(lockBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(40)));

        contentBox = column();
        contentBox.setPadding(dp(12), dp(8), dp(12), dp(10));
        root.addView(contentBox, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        backdrop = new GradientDrawable();
        backdrop.setShape(GradientDrawable.RECTANGLE);
        controls = new LinearLayout(this); controls.setGravity(Gravity.CENTER_VERTICAL);
        Icon home = new Icon(this,false); home.setContentDescription("返回 Zenix 主窗口"); home.setOnClickListener(v -> startActivity(new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)));
        controls.addView(home,new LinearLayout.LayoutParams(dp(30),dp(30)));
        TextView grip = text(14); grip.setText("• • •"); grip.setTextColor(0x99ffffff); grip.setContentDescription("拖动悬浮歌词"); controls.addView(grip,new LinearLayout.LayoutParams(0,dp(30),1));
        grip.setOnTouchListener(this::onDragTouch);
        orientationButton = button(vertical?"横":"竖","切换横竖排歌词",()->{vertical=!vertical;shown=Integer.MIN_VALUE;resize();render();save();});
        orientationButton.setTextSize(13);
        controls.addView(orientationButton,new LinearLayout.LayoutParams(dp(30),dp(30)));
        layoutButton = button(compact?"☷":"≡","切换歌词布局",()->{compact=!compact;shown=Integer.MIN_VALUE;resize();render();save();});
        controls.addView(layoutButton,new LinearLayout.LayoutParams(dp(30),dp(30)));
        Icon lock = new Icon(this, true);
        lock.setContentDescription("锁定悬浮歌词");
        lock.setOnClickListener(v -> setLockedState(true, true));
        controls.addView(lock, new LinearLayout.LayoutParams(dp(30), dp(30)));
        controls.addView(button("×","关闭悬浮歌词",this::stopSelf),new LinearLayout.LayoutParams(dp(30),dp(30)));
        contentBox.addView(controls);
        rows=column(); previousTwo=text(fontSize-7);previous=text(fontSize-3);current=text(fontSize);next=text(fontSize-3);nextTwo=text(fontSize-7);
        for (TextView row : Arrays.asList(previousTwo, previous, current, next, nextTwo)) {
            row.setClickable(false);
            row.setFocusable(false);
            rows.addView(row);
        }
        rowsVerticalApplied = false;
        contentBox.addView(rows, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        controls.setOnTouchListener(this::onDragTouch);
        contentBox.setOnTouchListener(this::onDragTouch);
        rows.setOnTouchListener(this::onDragTouch);
        rows.setOnClickListener(v -> toggleControls());
        footer=column();footer.setOnTouchListener(this::onDragTouch);progress=new SeekBar(this);progress.setMax(1000);progress.setProgressTintList(android.content.res.ColorStateList.valueOf(lyricColor));progress.setThumbTintList(android.content.res.ColorStateList.valueOf(lyricColor));
        progress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){public void onStartTrackingTouch(SeekBar bar){updatingSeek=true;main.removeCallbacks(collapse);}public void onProgressChanged(SeekBar bar,int value,boolean user){}public void onStopTrackingTouch(SeekBar bar){if(runtime.service!=null)runtime.service.seek(bar.getProgress()/1000.0*runtime.service.progress().optDouble("duration"));updatingSeek=false;reveal();}});footer.addView(progress,new LinearLayout.LayoutParams(-1,dp(26)));
        LinearLayout playback=new LinearLayout(this);playback.setGravity(Gravity.CENTER);playback.setOnTouchListener(this::onDragTouch);
        playback.addView(button("‹","上一首",()->{if(runtime.service!=null)runtime.service.advance(-1);}),new LinearLayout.LayoutParams(dp(40),dp(32)));
        playButton=button("▶","播放或暂停",()->{if(runtime.service!=null)runtime.service.toggle();});playback.addView(playButton,new LinearLayout.LayoutParams(dp(40),dp(32)));
        playback.addView(button("›","下一首",()->{if(runtime.service!=null)runtime.service.advance(1);}),new LinearLayout.LayoutParams(dp(40),dp(32)));
        playback.addView(button("♡","喜欢当前歌曲",()->saved("liked")),new LinearLayout.LayoutParams(dp(40),dp(32)));
        playback.addView(button("☆","收藏当前歌曲",()->saved("favorites")),new LinearLayout.LayoutParams(dp(40),dp(32)));footer.addView(playback);contentBox.addView(footer);
        int type=Build.VERSION.SDK_INT>=26?WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY:WindowManager.LayoutParams.TYPE_PHONE;
        frame=new WindowManager.LayoutParams(dp(330),WindowManager.LayoutParams.WRAP_CONTENT,type,WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE|WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT);
        frame.gravity = Gravity.TOP | Gravity.LEFT;
        frame.flags |= WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED;
        frame.alpha = 1f;
        JSONObject settings=runtime.store.object("overlay");frame.x=settings==null?dp(15):dp(settings.optInt("x",15));frame.y=settings==null?dp(130):dp(settings.optInt("y",130));
        updateBadge(false);
        if (locked) resize(); else reveal();
        windows.addView(root, frame);
        root.addOnLayoutChangeListener((v,a,b,c,d,e,f,g,h)->{if(c-a!=g-e||d-b!=h-f){clamp();updateWindow();}});
    }
    private void saved(String kind) { if(lastTrack==null)return;JSONObject track=Json.copy(lastTrack);runtime.work.execute(()->{try{runtime.store.personal("toggle",Json.obj("kind",kind,"track",track));runtime.emit();}catch(Exception ignored){}}); }
    private double position(){return runtime.service==null?0:runtime.service.progress().optDouble("position")-runtime.service.lyricOffset();}
    private void toggleControls() {
        if (locked) return;
        if (!expanded) { reveal(); return; }
        main.removeCallbacks(collapse);
        expanded = false;
        resize();
    }
    private boolean onDragTouch(View view, MotionEvent event) {
        if (locked) return false;
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            dragging = false;
            dragX = event.getRawX();
            dragY = event.getRawY();
            startX = frame.x;
            startY = frame.y;
            main.removeCallbacks(collapse);
        } else if (action == MotionEvent.ACTION_MOVE || action == MotionEvent.ACTION_UP) {
            float dx = event.getRawX() - dragX, dy = event.getRawY() - dragY;
            if (Math.hypot(dx, dy) >= touchSlop) dragging = true;
            if (dragging) {
                frame.x = startX + Math.round(dx);
                frame.y = startY + Math.round(dy);
                clamp();
                updateWindow();
                if (action == MotionEvent.ACTION_UP) {
                    save();
                    if (expanded) main.postDelayed(collapse, 3500);
                }
            } else if (action == MotionEvent.ACTION_UP) {
                rows.performClick();
            }
        } else if (action == MotionEvent.ACTION_CANCEL && expanded) {
            main.postDelayed(collapse, 3500);
        }
        return true;
    }
    private final Runnable collapse = () -> {
        if (!locked && !updatingSeek) { expanded = false; resize(); }
    };
    private final Runnable hideLock = () -> {
        lockHidden = true;
        updateBadge(true);
    };
    private boolean shouldShowLockedBadge() {
        return locked && screenActive && !lockHidden;
    }
    private void updateBadge(boolean animate) {
        if (lockedBadge == null) return;
        boolean visible = shouldShowLockedBadge();
        lockedBadge.setImportantForAccessibility(visible ? View.IMPORTANT_FOR_ACCESSIBILITY_YES
                : View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        lockedBadge.animate().cancel();
        if (animate) lockedBadge.animate().alpha(visible ? 1f : 0f).setDuration(visible ? 150 : 180).start();
        else lockedBadge.setAlpha(visible ? 1f : 0f);
    }
    private void reveal() {
        if (locked) return;
        expanded = true;
        resize();
        main.removeCallbacks(collapse);
        main.postDelayed(collapse, 3500);
    }
    private int statusBarInset(){
        int id=getResources().getIdentifier("status_bar_height","dimen","android");
        int px=id>0?getResources().getDimensionPixelSize(id):dp(28);
        return Math.max(dp(12), Math.min(dp(56), px));
    }
    private void resize(){
        if(root==null)return;
        boolean showControls = !locked && expanded;
        lockBar.setVisibility(locked ? View.VISIBLE : View.GONE);
        rows.setContentDescription(locked ? "歌词已锁定" : expanded ? "轻触收起控制栏" : "拖动歌词，轻触展开控制栏");
        controls.setVisibility(showControls?View.VISIBLE:View.GONE);footer.setVisibility(showControls?View.VISIBLE:View.GONE);
        if(orientationButton!=null)orientationButton.setText(vertical?"横":"竖");
        if(layoutButton!=null)layoutButton.setText(compact?"☷":"≡");
        if (locked) {
            backdrop.setColor(Color.TRANSPARENT);
            backdrop.setStroke(0, Color.TRANSPARENT);
            contentBox.setBackground(null);
            root.setBackground(null);
            frame.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
            // Android 12+ checks window opacity even when the background is transparent.
            android.hardware.input.InputManager input = Build.VERSION.SDK_INT >= 31
                    ? getSystemService(android.hardware.input.InputManager.class) : null;
            frame.alpha = input != null ? input.getMaximumObscuringOpacityForTouch() : 1f;
        } else {
            frame.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
            frame.alpha = 1f;
            backdrop.setColor(showControls ? 0xDE080B12 : 0xA6080B12);
            backdrop.setStroke(dp(1), showControls ? 0x38FFFFFF : 0x24FFFFFF);
            backdrop.setCornerRadius(dp(showControls ? 16 : 14));
            contentBox.setBackground(backdrop);
        }
        int screenWidth=getResources().getDisplayMetrics().widthPixels,screenHeight=getResources().getDisplayMetrics().heightPixels;
        boolean landscape = screenWidth > screenHeight;
        int baseWidth = vertical
                ? (showControls ? dp(224) : dp(compact ? 132 : 168))
                : dp(compact ? (landscape ? 300 : 255) : (landscape ? 440 : 330));
        frame.width = Math.min(baseWidth, Math.max(1, screenWidth - dp(24)));
        if(rowsVerticalApplied!=vertical){
            rows.removeAllViews();
            List<TextView> ordered = vertical
                    ? Arrays.asList(nextTwo,next,current,previous,previousTwo)
                    : Arrays.asList(previousTwo,previous,current,next,nextTwo);
            rows.setOrientation(vertical?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
            rows.setGravity(vertical?Gravity.CENTER_HORIZONTAL|Gravity.TOP:Gravity.CENTER_HORIZONTAL);
            for(TextView row:ordered)rows.addView(row);
            rowsVerticalApplied=vertical;
        }
        float scale = vertical ? 0.86f : 1f;
        previousTwo.setTextSize(fontSize*.48f*scale);nextTwo.setTextSize(fontSize*.48f*scale);previousTwo.setTextColor((lyricColor&0xffffff)|0x66_000000);nextTwo.setTextColor((lyricColor&0xffffff)|0x66_000000);
        previous.setTextSize(fontSize*.72f*scale);current.setTextSize(fontSize*scale);next.setTextSize(fontSize*.72f*scale);
        previous.setTextColor((lyricColor&0xffffff)|0xAA_000000);next.setTextColor((lyricColor&0xffffff)|0xAA_000000);current.setTextColor(lyricColor);
        int rowSpace = maxWindowHeight() - contentBox.getPaddingTop() - contentBox.getPaddingBottom()
                - (locked ? dp(40) : showControls ? dp(30) + dp(26) + dp(32) : 0);
        int verticalMaxHeight = Math.max(1, Math.min(dp(compact ? 240 : 320), rowSpace));
        int horizontalMaxHeight = Math.max(1, rowSpace / 5);
        for(TextView row:Arrays.asList(previousTwo,previous,current,next,nextTwo)){
            row.setTypeface(Typeface.create(font, row==current?Typeface.BOLD:Typeface.NORMAL));
            row.setShadowLayer(dp(locked?3:2),0,dp(1),locked?0xCC000000:0x99000000);
            if(vertical){
                LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, row==current?1.35f:1f);
                row.setLayoutParams(lp);
                row.setGravity(Gravity.CENTER_HORIZONTAL|Gravity.TOP);
                row.setMaxLines(compact?14:18);
                row.setMinHeight(Math.min(dp(compact ? 130 : 170), verticalMaxHeight));
                row.setMaxHeight(verticalMaxHeight);
                row.setPadding(dp(2),dp(4),dp(2),dp(4));
            }else{
                LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                row.setLayoutParams(lp);
                row.setGravity(Gravity.CENTER);
                row.setMaxLines(2);
                row.setMinHeight(Math.min(dp(compact ? 24 : 32), horizontalMaxHeight));
                row.setMaxHeight(Math.min(horizontalMaxHeight, row.getLineHeight() * 2 + dp(3) * 2));
                row.setPadding(dp(4),dp(3),dp(4),dp(3));
            }
        }
        clamp();
        updateWindow();
    }
    private String formatLine(String text){
        if(!vertical||text==null)return text==null?"":text;
        String trimmed=text.trim();
        if(trimmed.isEmpty())return "";
        int limit=compact?14:18;
        StringBuilder out=new StringBuilder(trimmed.length()*2);
        int count=0;
        for(int i=0;i<trimmed.length()&&count<limit;){
            int cp=trimmed.codePointAt(i);
            i+=Character.charCount(cp);
            if(Character.isWhitespace(cp))continue;
            if(count>0)out.append('\n');
            out.appendCodePoint(cp);
            count++;
        }
        return out.toString();
    }
    private int maxWindowHeight() {
        return Math.max(1, getResources().getDisplayMetrics().heightPixels - statusBarInset() - dp(4) - dp(20));
    }
    private void clamp() {
        if (frame == null) return;
        int width = getResources().getDisplayMetrics().widthPixels;
        int height = getResources().getDisplayMetrics().heightPixels;
        int minY = statusBarInset() + dp(4);
        int viewHeight = Math.min(maxWindowHeight(), root.getHeight());
        frame.x = Math.max(dp(4), Math.min(width - frame.width - dp(4), frame.x));
        frame.y = Math.max(minY, Math.min(height - viewHeight - dp(20), frame.y));
    }
    private void updateWindow() {
        if (frame == null || root.getParent() == null) return;
        try { windows.updateViewLayout(root, frame); }
        catch (IllegalArgumentException ignored) {}
    }
    private void save(){try{JSONObject saved=status();Json.put(saved,"x",Math.round(frame.x/getResources().getDisplayMetrics().density));Json.put(saved,"y",Math.round(frame.y/getResources().getDisplayMetrics().density));saved.remove("enabled");saved.remove("permitted");runtime.store.enqueue(Json.obj("overlay",saved));runtime.emit();}catch(Exception ignored){}}
    private void render(){
        int index=LyricTimeline.active(timeline,position());
        if(index==shown)return;shown=index;
        if(timeline.isEmpty()){previousTwo.setText("");previous.setText("");current.setText(formatLine(message));next.setText(formatLine(lastTrack==null?"":lastTrack.optString("title")));nextTwo.setText("");}
        else{TextView[] views={previousTwo,previous,current,next,nextTwo};for(int at=0;at<views.length;at++){int line=index+at-2;views[at].setText(formatLine(line>=0&&line<timeline.size()?timeline.get(line).text:""));}}
    }
    private final Runnable tick=new Runnable(){@Override public void run(){
        if(destroyed)return;
        if(!allowed(LyricOverlayService.this)){stopSelf();return;}
        if(screenActive&&runtime.service!=null){JSONObject player=runtime.service.state();JSONObject track=player.optJSONObject("track");String id=track==null?"":track.optString("id");
            if(!id.equals(trackId)){trackId=id;lastTrack=track==null?null:Json.copy(track);timeline=Collections.emptyList();shown=Integer.MIN_VALUE;message=id.isEmpty()?"等待播放音乐":"正在获取歌词";long token=++generation;render();
                if(track!=null){JSONObject song=Json.copy(track);loader.execute(()->{List<LyricTimeline.Line> value=Collections.emptyList();try{value=LyricTimeline.parse(runtime.sources.lyrics(song));}catch(Exception ignored){}List<LyricTimeline.Line> result=value;main.post(()->{if(!destroyed&&token==generation){timeline=result;message="暂未找到歌词";shown=Integer.MIN_VALUE;render();}});});}}
            render();if(!updatingSeek)progress.setProgress((int)(player.optDouble("position")/Math.max(1,player.optDouble("duration"))*1000));playButton.setText(player.optBoolean("playWhenReady",player.optBoolean("playing"))?"Ⅱ":"▶");
        }main.postDelayed(this,screenActive?350:2000);
    }};
    private final BroadcastReceiver screenReceiver=new BroadcastReceiver(){@Override public void onReceive(Context context,Intent intent){screenActive=!Intent.ACTION_SCREEN_OFF.equals(intent.getAction());if(root!=null){root.setVisibility(screenActive?View.VISIBLE:View.INVISIBLE);updateBadge(false);updateWindow();}}};
    @Override public void onConfigurationChanged(android.content.res.Configuration configuration){super.onConfigurationChanged(configuration);main.post(()->{shown=Integer.MIN_VALUE;resize();render();});}
    @Override public void onDestroy() {
        destroyed = true;
        generation++;
        main.removeCallbacksAndMessages(null);
        loader.shutdownNow();
        try { unregisterReceiver(screenReceiver); } catch (Exception ignored) {}
        if (lockedBadge != null) lockedBadge.animate().cancel();
        if (windows != null && root != null && root.getParent() != null) windows.removeView(root);
        if (runtime != null) {
            if (runtime.overlay == this) runtime.overlay = null;
            runtime.syncOverlayControls();
        }
        super.onDestroy();
    }

    private static final class Icon extends View {
        final boolean isLock;boolean locked, whiteBadge;final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        Icon(Context context,boolean lock){super(context);isLock=lock;setMinimumWidth(30);setMinimumHeight(30);}
        private void drawLock(Canvas canvas) {
            canvas.drawRoundRect(9, 13, 21, 23, 2, 2, paint);
            canvas.drawArc(11, 6, 19, 18, 180, locked ? 180 : 145, false, paint);
            canvas.drawLine(11, 12, 11, 13, paint);
            if (locked) canvas.drawLine(19, 12, 19, 13, paint);
            canvas.drawLine(15, 17, 15, 20, paint);
        }
        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float scale = Math.min(getWidth(), getHeight()) / 30f;
            canvas.save();
            canvas.scale(scale, scale);
            paint.setColor(Color.WHITE);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(1.6f);
            paint.setStrokeCap(Paint.Cap.ROUND);
            if (isLock) {
                if (whiteBadge) {
                    paint.setColor(0x8C000000);
                    paint.setStrokeWidth(4.2f);
                    drawLock(canvas);
                    paint.setColor(Color.WHITE);
                    paint.setStrokeWidth(2.0f);
                }
                drawLock(canvas);
            } else {
                Path path=new Path();path.moveTo(7,14);path.lineTo(15,7);path.lineTo(23,14);path.moveTo(9,13);path.lineTo(9,23);path.lineTo(21,23);path.lineTo(21,13);path.moveTo(13,23);path.lineTo(13,17);path.lineTo(17,17);path.lineTo(17,23);canvas.drawPath(path,paint);
            }
            canvas.restore();
        }
    }
}
