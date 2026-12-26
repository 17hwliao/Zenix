package com.zenix.musicplayer;

import java.net.URI;
import org.json.JSONObject;

/** Zenix does not directly scrape playlists from third-party commercial music platforms. */
final class PlaylistLinksHttp {
    private static final String DISABLED = "Zenix 不内置第三方商业音乐平台歌单抓取接口，请使用文本文件、粘贴曲目清单或 .zenixlist / M3U 本地导入";

    static URI address(String raw) throws Exception {
        throw new Exception(DISABLED);
    }

    static JSONObject request(JSONObject args) throws Exception {
        throw new Exception(DISABLED);
    }
}
