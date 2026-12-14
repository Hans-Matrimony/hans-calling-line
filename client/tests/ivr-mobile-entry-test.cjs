const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('../../server/node_modules/express');
const { chromium } = require('playwright');
const app = express();
app.use(express.static(path.join(__dirname, '../out')));
const server = app.listen(0, '127.0.0.1');
(async () => {
  await new Promise(resolve => server.listening ? resolve() : server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
  try {
    for (const mobile of [false, true]) for (const role of ['rep', 'admin']) {
      const page = await browser.newPage({ viewport: { width: 320, height: 480 },
        ...(mobile ? { userAgent: 'Mozilla/5.0 Android EazybeIVRExecutive/1' } : {}) });
      const errors = [], requests = [];
      let signedIn = true;
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== base) return route.abort();
        if (!url.pathname.startsWith('/api/')) return route.continue();
        requests.push({ path: url.pathname, method: request.method() });
        let data;
        if (url.pathname === '/api/me') data = signedIn ? { id: 7, email: 'test@example.invalid', role, storage: 'crm' } : null;
        else if (url.pathname === '/api/logout') { signedIn = false; data = { ok: true }; }
        else if (request.method() !== 'GET') throw Error('Unexpected write: ' + url.pathname);
        else if (url.pathname === '/api/crm-reports') data = { calls: [], sessions: [], agents: [], totals: { calls: 0, connected: 0, bill_seconds: 0, cost_usd: '0' }, usdToInr: 80 };
        else if (url.pathname === '/api/calling/leads') data = { leads: [] };
        else return route.abort();
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
      });
      await page.goto(base);
      if (mobile && role === 'admin') {
        await page.getByRole('heading', { name: 'Executive calling', exact: true }).waitFor();
        assert.equal(await page.locator('.crm-workspace').count(), 0);
        assert.equal(requests.some(request => request.path === '/api/crm-reports'), false);
        await page.reload();
        await page.getByRole('button', { name: 'Switch account', exact: true }).click();
        await page.getByLabel('Email', { exact: true }).waitFor();
        assert.equal(requests.filter(request => request.method === 'POST').length, 1);
      } else {
        await page.getByRole('navigation', { name: 'Calling workspace' }).waitFor();
        assert.equal(await page.locator('.crm-workspace').getAttribute('data-admin'), String(role === 'admin'));
        const selected = page.locator('nav [aria-current="page"]');
        assert.equal(await selected.innerText(), role === 'admin' ? 'Overview' : 'Dialer');
        if (role === 'rep') {
          assert.equal(await page.locator('#hans-call-surface').count(), 1);
          assert.equal(/cost|\u20b9|\busd\b/i.test(await page.locator('body').innerText()), false);
        }
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('PASS: mobile executive landing, mobile admin omitted with account switching, reload persistence, unchanged browser admin/executive entry, no real calls.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; server.close(); });
