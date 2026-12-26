// Zenix does not directly fetch playlists from commercial music platforms.
// Local text / CSV / M3U / .zenixlist files are parsed strictly offline.

function address() {
  throw Error('Zenix 不内置第三方商业音乐平台歌单抓取接口，请使用文本文件、粘贴曲目清单或 .zenixlist / M3U 本地导入');
}

async function playlistRequest() {
  address();
}

module.exports = { playlistRequest, address };
