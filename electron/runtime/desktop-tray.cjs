const {TrayPopover} = require('../tray-popover.cjs');
const path = require('node:path');
class DesktopTray {
  constructor({app, Tray, Menu, show, chat, command, icon, BrowserWindow, screen, broadcast, trayPopover}) {
    Object.assign(this, {app, Menu, show, chat, command}); this.quitting = false;
    this.tray = new Tray(icon || path.join(__dirname, '../../assets/zenix-icon.ico'));
    this.trayPopover = trayPopover || new TrayPopover({BrowserWindow, screen, show, broadcast});
    this.suppressTooltip = Boolean(this.trayPopover && BrowserWindow);
    this.tray.setToolTip(this.suppressTooltip ? '' : 'Zenix · 你的音乐，自成宇宙。');
    this.openMain = () => { this.trayPopover.hide(); show(); };
    const onHover = (_event, position) => {
      if (!this.activeMenu && !this.quitting) this.trayPopover.hover?.(this.tray.getBounds?.(), position);
    };
    this.tray.on('mouse-move', onHover);
    this.tray.on('mouse-enter', onHover);
    this.tray.on('double-click', this.openMain);
    this.tray.on('click', () => this.trayPopover.toggle(this.tray.getBounds?.(), true));
    this.tray.on('right-click', () => this.trayPopover.hide());
    this.update({});
    app.on('before-quit', () => { this.quitting = true; });
    app.on('will-quit', () => { this.trayPopover.destroy(); this.tray.destroy(); });
  }
  update(patch) {
    const state = this.state = {...this.state, ...patch};
    this.trayPopover.update(state);
    const signature=JSON.stringify([state.title,state.artist,state.playing]);if(signature===this.signature)return;this.signature=signature;
    const title = String(state.title || 'Zenix').slice(0, 90);
    this.tray.setToolTip(this.suppressTooltip ? '' : `${title}${state.artist ? ' · '+String(state.artist).slice(0, 30) : ''}`);
    const menu = this.Menu.buildFromTemplate([
      {label:'打开 Zenix', click:this.openMain},
      {label:'显示/隐藏托盘歌曲条',click:()=>this.trayPopover.toggle(this.tray.getBounds?.(), false)}, ...(this.chat ? [{label:'打开助手聊天',click:()=>{void this.chat().catch(()=>{});}}] : []), {type:'separator'},
      {label:state.playing ? '暂停' : '播放',click:()=>this.command('play-pause')},
      {label:'上一首',click:()=>this.command('previous')}, {label:'下一首',click:()=>this.command('next')},
      {type:'separator'}, {label:'退出 Zenix',click:()=>this.app.quit()},
    ]);
    // Windows opens a registered menu directly, bypassing the tray's right-click event.
    menu.on?.('menu-will-show', () => {
      this.activeMenu = menu;
      this.trayPopover.hide();
    });
    menu.on?.('menu-will-close', () => {
      if (this.activeMenu === menu) this.activeMenu = null;
    });
    this.tray.setContextMenu(menu);
  }
  close(event, window) {
    if(this.quitting || !this.tray || this.tray.isDestroyed()) return;
    event.preventDefault(); window.hide();
  }
}
module.exports = {DesktopTray};
