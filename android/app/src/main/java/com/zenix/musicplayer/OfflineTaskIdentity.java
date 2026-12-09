package com.zenix.musicplayer;

import org.json.*;
import java.util.*;

/** A scene, quality and recording set describe one preparation, regardless of order. */
final class OfflineTaskIdentity {
    static boolean matches(JSONObject task, String quality, String group, boolean pin, JSONArray items) {
        return !task.optString("status").equals("cancelled")
            && quality.equals(task.optString("quality")) && group.equals(task.optString("group"))
            && pin == task.optBoolean("pin") && ids(items).equals(ids(task.optJSONArray("items")));
    }
    private static Set<String> ids(JSONArray items) {
        Set<String> ids = new TreeSet<>();
        if (items != null) for (int i=0;i<items.length();i++) {
            JSONObject item=items.optJSONObject(i), track=item==null?null:item.optJSONObject("track");
            if(track!=null) ids.add(track.optString("id"));
        }
        return ids;
    }
}
