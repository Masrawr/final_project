/* Optional DOM integration check: requires Node 24+ and jsdom. See README. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { JSDOM, CookieJar, VirtualConsole } = require('jsdom');

const root = path.resolve(__dirname, '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-ui-test-'));
const python = process.env.F1_PYTHON || path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const server = spawn(python, ['-u', '-c', `
import sys
from app import create_app
from werkzeug.serving import make_server
app = create_app({'DATABASE': sys.argv[1], 'AUTH_LIMIT': 100})
server = make_server('127.0.0.1', 0, app)
print('READY:' + str(server.server_port), flush=True)
server.serve_forever()
`, path.join(temporary, 'test.sqlite3')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
const windows = [];
const errors = [];
let checks = 0;
let serverErrors = '';
server.stderr.on('data', (chunk) => { serverErrors += chunk; });
function check(condition, label) {
  assert.ok(condition, label);
  checks += 1;
  console.log(`PASS ${label}`);
}
async function until(predicate, label) {
  const deadline = Date.now() + 8000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

(async () => {
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${serverErrors}`)), 8000);
    server.once('error', reject);
    server.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${serverErrors}`)); });
    server.stdout.on('data', (chunk) => {
      const match = String(chunk).match(/READY:(\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const jar = new CookieJar();
  async function page(file, cookies = jar, backend = true) {
    const console = new VirtualConsole();
    console.on('jsdomError', (error) => errors.push(error.message));
    const dom = new JSDOM(fs.readFileSync(path.join(root, file), 'utf8'), {
      url: `${base}/${file}`, runScripts: 'outside-only', cookieJar: cookies, virtualConsole: console,
    });
    const win = dom.window;
    // Native fetch requires its own realm's AbortSignal.
    win.AbortController = AbortController;
    windows.push(win);
    win.fetch = async (input, options = {}) => {
      const url = new URL(input, win.location.href);
      if (url.origin !== base) throw new win.TypeError('External standings disabled for deterministic offline test');
      if (!backend) return new Response('<h1>Not found</h1>', { status: 404, headers: { 'Content-Type': 'text/html' } });
      const cookie = await cookies.getCookieString(url.href);
      const response = await fetch(url, { ...options, headers: { ...options.headers, Cookie: cookie } });
      for (const value of response.headers.getSetCookie()) await cookies.setCookie(value, url.href);
      return response;
    };
    for (const script of win.document.querySelectorAll('script[src]')) {
      vm.runInContext(fs.readFileSync(path.join(root, script.getAttribute('src')), 'utf8'), dom.getInternalVMContext());
    }
    await until(() => !win.document.getElementById('account-status').textContent.match(/Connecting|Checking/), 'account loaded');
    return win;
  }
  const account = await page('account.html');
  const doc = account.document;
  const click = (selector) => doc.querySelector(selector).click();
  const value = (id, text) => { doc.getElementById(id).value = text; };
  const submit = () => doc.getElementById('auth-form').dispatchEvent(new account.Event('submit', { bubbles: true, cancelable: true }));
  check(!doc.getElementById('auth-panel').hidden && !doc.getElementById('auth-submit').disabled, `guest sign-in form is ready: ${doc.getElementById('account-status').textContent}`);
  click('[data-auth-mode="register"]');
  value('username', 'frontend_fan'); value('password', 'frontend-password'); value('confirm-password', 'mismatch-password');
  submit();
  check(doc.getElementById('confirm-password').validationMessage === 'Passwords must match.', 'mismatched confirmation rejected');
  value('confirm-password', 'frontend-password');
  doc.getElementById('confirm-password').dispatchEvent(new account.Event('input'));
  submit();
  await until(() => !doc.getElementById('profile-panel').hidden, 'registration');
  check(doc.getElementById('profile-title').textContent === 'frontend_fan', 'registration signs in and shows username');
  check(doc.querySelectorAll('#driver-picker .favorite-button').length === 25, 'database catalog renders 25 driver buttons');
  check(doc.querySelectorAll('#team-picker .favorite-button').length === 11, 'database catalog renders 11 team buttons');
  click('#driver-picker [data-favorite-id="norris"]');
  await until(() => doc.querySelector('#saved-drivers [data-favorite-id="norris"]'), 'save driver');
  click('#team-picker [data-favorite-id="ferrari"]');
  await until(() => doc.querySelector('#saved-teams [data-favorite-id="ferrari"]'), 'save team');
  check(doc.getElementById('favorite-count').textContent === '1 drivers · 1 teams', 'saved lists reflect both database writes');

  const home = await page('index.html');
  check(home.document.querySelectorAll('.favorite-button').length === 10, 'overview includes top-five driver and team favorite controls');
  check(home.document.querySelector('#next-race').textContent.trim().length > 20, 'next-race hero still renders');
  check(home.document.querySelectorAll('#race-grid .race-card').length === 3, 'upcoming race cards still render');
  const season = await page('current-season.html');
  check(season.document.querySelector('[data-favorite-id="norris"]').getAttribute('aria-pressed') === 'true', 'favorites persist into season standings');
  season.document.querySelector('[data-standings="teams"]').click();
  check(season.document.querySelectorAll('.favorite-button').length === 11, 'team switch retains favorite controls');
  check(season.document.querySelector('[data-favorite-id="ferrari"]').getAttribute('aria-pressed') === 'true', 'team selection appears after table rerender');
  season.document.querySelector('[data-favorite-id="ferrari"]').click();
  await until(() => season.document.querySelector('[data-favorite-id="ferrari"]').getAttribute('aria-pressed') === 'false', 'remove team from standings');
  const next = await page('2027-season.html');
  check(next.document.querySelector('[data-favorite-id="norris"]').getAttribute('aria-pressed') === 'true', 'driver favorites apply across seasons');
  next.document.querySelector('[data-favorite-id="rafael_camara"]').click();
  await until(() => next.document.querySelector('[data-favorite-id="rafael_camara"]').getAttribute('aria-pressed') === 'true', 'save 2027 driver');
  check(true, '2027 replacement driver can be saved');

  account.dispatchEvent(new account.Event('focus'));
  await until(() => doc.querySelector('#saved-drivers [data-favorite-id="rafael_camara"]'), 'refresh on focus');
  check(!doc.querySelector('#saved-teams .favorite-button'), 'focus refresh synchronizes favorites changed on another page');
  click('#saved-drivers [data-favorite-id="norris"]');
  await until(() => !doc.querySelector('#saved-drivers [data-favorite-id="norris"]'), 'remove saved driver');
  check(doc.querySelector('#driver-picker [data-favorite-id="norris"]').getAttribute('aria-pressed') === 'false', 'removing saved card updates picker state');
  click('#logout-button');
  await until(() => !doc.getElementById('auth-panel').hidden, 'logout');
  check(doc.getElementById('profile-panel').hidden, 'logout hides private favorites');
  click('[data-auth-mode="login"]');
  value('username', 'frontend_fan'); value('password', 'incorrect-password'); submit();
  await until(() => doc.getElementById('account-status').textContent.includes('Incorrect'), 'login error');
  check(doc.getElementById('account-status').classList.contains('is-error'), 'wrong password shows an error');
  value('password', 'frontend-password'); submit();
  await until(() => !doc.getElementById('profile-panel').hidden, 'login');
  check(Boolean(doc.querySelector('#saved-drivers [data-favorite-id="rafael_camara"]')), 'saved driver returns after sign-in');
  check(!doc.querySelector('#saved-drivers [data-favorite-id="norris"]'), 'removed driver remains removed after sign-in');

  const offline = await page('account.html', new CookieJar(), false);
  check(offline.document.getElementById('account-status').textContent.includes('Python server'), 'static-only hosting shows actionable setup message');
  check(offline.document.getElementById('auth-submit').disabled, 'unavailable backend cannot pretend to register');
  check(errors.length === 0, `no uncaught DOM errors (${errors.join('; ')})`);
  console.log(`\n${checks} frontend checks passed. DOM behavior verified; visual browser layout is not covered.`);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  for (const win of windows) win.close();
  const stopped = new Promise((resolve) => server.once('exit', resolve));
  if (server.exitCode === null) { server.kill(); await stopped; }
  fs.rmSync(temporary, { recursive: true, force: true });
});
