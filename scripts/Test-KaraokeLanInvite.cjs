const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

async function loadInvitationModule(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zenix-lan-invite-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const outfile = path.join(folder, 'invite.cjs');
  await require('esbuild').build({
    entryPoints: ['src/features/karaoke/ui/karaoke-invitation.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'silent',
  });
  return require(outfile);
}

function sampleKey() {
  const bytes = new Uint8Array(65);
  bytes[0] = 4;
  for (let i = 1; i < 65; i += 1) bytes[i] = i;
  return Buffer.from(bytes).toString('base64url');
}

test('formatKaraokeInviteLink and formatKaraokeInviteMessage round-trip cleanly through readKaraokeInviteText', async (t) => {
  const mod = await loadInvitationModule(t);
  const address = `192.168.1.24:45678#${sampleKey()}`;
  const roomCode = '583920';

  const link = mod.formatKaraokeInviteLink(address, roomCode);
  assert.match(link, /^zenix:\/\/karaoke-join\?addr=192\.168\.1\.24%3A45678&key=/);
  assert.match(link, /&code=583920$/);
  assert.deepEqual(mod.readKaraokeInviteText(link), { address, roomCode });

  const message = mod.formatKaraokeInviteMessage(address, roomCode, { hostName: '房主小陈', passwordRequired: true });
  assert.match(message, /房主：房主小陈/);
  assert.match(message, /房号：583920/);
  assert.match(message, /口令/);
  assert.ok(message.includes(link));
  assert.deepEqual(mod.readKaraokeInviteText(message), { address, roomCode });

  const chatWrapped = `快来唱歌！直接复制这条链接进房：${link}，我在房间等你！`;
  assert.deepEqual(mod.readKaraokeInviteText(chatWrapped), { address, roomCode });
});

test('readKaraokeInviteText keeps legacy multi-line text compatibility and rejects unsafe endpoints', async (t) => {
  const mod = await loadInvitationModule(t);
  const address = `10.0.0.8:34567#${sampleKey()}`;
  const roomCode = '102938';

  const legacy = mod.formatKaraokeInviteText(address, roomCode);
  assert.deepEqual(mod.readKaraokeInviteText(legacy), { address, roomCode });

  assert.equal(mod.readKaraokeInviteText(`zenix://karaoke-join?addr=8.8.8.8:45678&key=${sampleKey()}&code=123456`), null);
  assert.equal(mod.readKaraokeInviteText('zenix://karaoke-join?addr=192.168.1.24:45678&key=bad&code=123456'), null);
  assert.equal(mod.readKaraokeInviteText('x'.repeat(5000)), null);
});
