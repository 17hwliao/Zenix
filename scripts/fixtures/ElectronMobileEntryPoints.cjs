const {app, BrowserWindow} = require('electron');
const assert = require('node:assert/strict');

if (!process.env.ZENIX_TEST_USER_DATA || !process.env.ZENIX_TEST_UI_URL) {
  throw Error('Isolated mobile entry-point fixture is required');
}

app.setPath('userData', process.env.ZENIX_TEST_USER_DATA);
app.disableHardwareAcceleration();

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: 390,
    height: 844,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const evaluate = code => window.webContents.executeJavaScript(code, true);
  const waitFor = async (code, label, attempts = 600) => {
    let last = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      last = await evaluate(code);
      if (last) return last;
      await sleep(50);
    }
    throw Error(`Mobile entry timeout: ${label}; last result: ${JSON.stringify(last)}`);
  };
  const normalize = value => String(value || '').replace(/\s+/g, '');
  const clickHomeTool = async label => {
    const expected = normalize(label);
    const result = await evaluate(`(() => {
      const normalize = value => String(value || '').replace(/\\s+/g, '');
      const page = document.querySelector('.mobile-content[data-page="home"]');
      const buttons = [...document.querySelectorAll('.home-tools-grid button')];
      const button = buttons.find(candidate => normalize(candidate.querySelector('span')?.textContent) === ${JSON.stringify(expected)});
      if (!page || !button) {
        return {
          clicked: false,
          page: page?.getAttribute('data-page') || '',
          labels: buttons.map(candidate => normalize(candidate.querySelector('span')?.textContent)),
        };
      }
      document.documentElement.style.scrollBehavior = 'auto';
      button.scrollIntoView({block: 'center', inline: 'center'});
      const rect = button.getBoundingClientRect();
      button.focus({preventScroll: true});
      button.click();
      return {
        clicked: true,
        label: normalize(button.querySelector('span')?.textContent),
        rendered: rect.width > 0 && rect.height > 0,
        inViewport: rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth,
      };
    })()`);
    assert.equal(result.clicked, true, `cold-start home entry ${label} was not found: ${JSON.stringify(result)}`);
    assert.equal(result.label, expected, 'the clicked home entry has the expected label');
    assert.equal(result.rendered, true, `cold-start home entry ${label} has a rendered box`);
    assert.equal(result.inViewport, true, `cold-start home entry ${label} can be brought into view`);
    return result;
  };
  const clickWorkbenchClose = async () => {
    const clicked = await evaluate(`(() => {
      const button = document.querySelector('.zenix-feature-workbench > header > button');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    assert.equal(clicked, true, 'the workbench exposes its close control');
    await waitFor(`!document.querySelector('.zenix-feature-workbench')`, 'workbench close');
  };
  const clickBottomNavigation = async label => {
    const expected = normalize(label);
    const result = await evaluate(`(() => {
      const normalize = value => String(value || '').replace(/\\s+/g, '');
      const buttons = [...document.querySelectorAll('.mobile-nav > button')];
      const button = buttons.find(candidate => normalize(candidate.textContent) === ${JSON.stringify(expected)});
      if (!button) {
        return {
          clicked: false,
          labels: buttons.map(candidate => normalize(candidate.textContent)),
        };
      }
      button.click();
      return {clicked: true, label: normalize(button.textContent)};
    })()`);
    assert.equal(result.clicked, true, `mobile bottom navigation ${label} was not found: ${JSON.stringify(result)}`);
    assert.equal(result.label, expected, 'the clicked bottom navigation entry has the expected label');
  };

  await window.loadURL(process.env.ZENIX_TEST_UI_URL);
  await waitFor(
    `Boolean(window.fixture && document.querySelector('.mobile-content[data-page="home"]') && !document.querySelector('.mobile-boot,.zenix-intro'))`,
    'mobile cold start',
  );

  const karaokeEntry = await clickHomeTool('\u6b4c\u66f2PK');
  await waitFor(
    `Boolean(document.querySelector('.zenix-feature-workbench') && document.querySelector('.zenix-karaoke-mobile-join'))`,
    'karaoke PK join screen',
  );
  const activeKaraokeMode = await evaluate(`(() => {
    const current = document.querySelector('.zenix-karaoke-mode-buttons button[aria-pressed="true"]');
    return String(current?.textContent || '').replace(/\\s+/g, '');
  })()`);
  assert.equal(activeKaraokeMode, '\u6b4c\u66f2PK', 'the karaoke PK entry opens the LAN join mode');
  await clickWorkbenchClose();

  const assistantEntry = await clickHomeTool('\u97f3\u4e50\u52a9\u624b');
  await waitFor(
    `Boolean(document.querySelector('.zenix-feature-workbench .zenix-assistant-panel'))`,
    'music assistant panel',
  );
  const activeHomeAssistantTab = await evaluate(`(() => {
    const current = document.querySelector('.zenix-feature-workbench nav button[aria-pressed="true"]');
    return String(current?.textContent || '').replace(/\\s+/g, '');
  })()`);
  assert.equal(activeHomeAssistantTab, '\u97f3\u4e50\u52a9\u624b', 'the home music assistant entry opens the assistant tab');
  await clickWorkbenchClose();

  await clickBottomNavigation('\u8bbe\u7f6e');
  await waitFor(
    `Boolean(document.querySelector('.mobile-content[data-page="settings"]') && document.querySelector('.mobile-route-transition[data-phase="idle"]') && document.querySelector('.mobile-settings'))`,
    'settings page',
  );
  const assistantCategory = await evaluate(`(() => {
    const normalize = value => String(value || '').replace(/\\s+/g, '');
    const button = [...document.querySelectorAll('.listening-settings-tabs button')]
      .find(candidate => normalize(candidate.textContent) === '\u52a9\u624b');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  assert.equal(assistantCategory, true, 'settings exposes the assistant category');
  await waitFor(
    `Boolean(document.querySelector('[data-mobile-setting="assistant"] button'))`,
    'assistant settings category',
  );
  const settingsAssistantEntry = await evaluate(`(() => {
    const normalize = value => String(value || '').replace(/\\s+/g, '');
    const section = document.querySelector('[data-mobile-setting="assistant"]');
    const button = [...section.querySelectorAll('button')]
      .find(candidate => normalize(candidate.textContent) === '\u6253\u5f00\u97f3\u4e50\u52a9\u624b');
    if (!button) return {clicked: false, labels: [...section.querySelectorAll('button')].map(candidate => normalize(candidate.textContent))};
    document.documentElement.style.scrollBehavior = 'auto';
    button.scrollIntoView({block: 'center', inline: 'center'});
    const rect = button.getBoundingClientRect();
    button.click();
    return {
      clicked: true,
      label: normalize(button.textContent),
      rendered: rect.width > 0 && rect.height > 0,
      inViewport: rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth,
    };
  })()`);
  assert.equal(settingsAssistantEntry.clicked, true, `settings music assistant entry was not found: ${JSON.stringify(settingsAssistantEntry)}`);
  assert.equal(settingsAssistantEntry.label, '\u6253\u5f00\u97f3\u4e50\u52a9\u624b', 'the settings entry has the expected label');
  assert.equal(settingsAssistantEntry.rendered, true, 'the settings music assistant entry has a rendered box');
  assert.equal(settingsAssistantEntry.inViewport, true, 'the settings music assistant entry can be brought into view');
  await waitFor(
    `Boolean(document.querySelector('.zenix-feature-workbench .zenix-assistant-panel'))`,
    'settings music assistant panel',
  );
  const activeSettingsAssistantTab = await evaluate(`(() => {
    const current = document.querySelector('.zenix-feature-workbench nav button[aria-pressed="true"]');
    return String(current?.textContent || '').replace(/\\s+/g, '');
  })()`);
  assert.equal(activeSettingsAssistantTab, '\u97f3\u4e50\u52a9\u624b', 'the settings music assistant entry opens the assistant tab');

  console.log('MOBILE_ENTRY_POINTS_PASS', JSON.stringify({
    karaokeEntry,
    assistantEntry,
    settingsAssistantEntry,
    activeKaraokeMode,
    activeHomeAssistantTab,
    activeSettingsAssistantTab,
  }));
  window.destroy();
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
