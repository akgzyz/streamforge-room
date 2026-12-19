const { chromium } = require('playwright-core');
const { server } = require('../../../../server.js');
const { once } = require('node:events');

(async () => {
  const browser = await chromium.launch({ channel: process.env.ZYZ_CHANNEL || 'chrome',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen'] });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const page = await browser.newPage();
    const problems = [];
    page.on('pageerror', e => problems.push(String(e)));
    page.on('console', e => {
      if (['error', 'warning'].includes(e.type())) problems.push(e.text());
    });
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.fill('#displayNameInput', 'Desktop');
    await page.press('#displayNameInput', 'Enter');
    await page.click('#createRoomButton');
    await page.waitForFunction(() => document.querySelector('#roomStatus').textContent === 'Conectado à sala');
    await page.click('#shareButton');
    await page.waitForFunction(() => document.querySelector('#stage').videoWidth > 0);
    console.log(await page.inputValue('#inviteLink'));
    await page.waitForFunction(() => document.querySelector('#peerName').textContent === 'Android');
    console.log('Android');
    await once(process.stdin, 'data');
    if (problems.length) throw new Error(problems.join('\n'));
  } finally {
    await browser.close();
    server.close();
    process.stdin.destroy();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
