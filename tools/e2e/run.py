"""End-to-end run against a real API, worker, web app and MongoDB (see tools/e2e/README.md). Test data only."""
import base64, hashlib, hmac, json, os, re, struct, subprocess, sys, time, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
WEB = os.environ.get('WEB', 'http://localhost:3001')
API = os.environ.get('API', 'http://localhost:3000/api/v1')
WEB_TLS = os.environ.get('WEB_TLS', 'https://localhost:3443')
MAIL = os.environ.get('MAIL', 'http://127.0.0.1:8025')
SHOTS = Path(os.environ.get('SHOTS', '/tmp/e2e-shots'))
STATE = Path(os.environ.get('STATE', '/tmp/e2e-state.json'))
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
OWNER = ('owner@kpf.test', 'E2E Owner')
PASSWORD = 'violet lantern harvest 2026 river'

def totp(secret, at=None):
    key = base64.b32decode(secret.replace(' ', '').upper() + '=' * (-len(secret.replace(' ', '')) % 8))
    counter = struct.pack('>Q', int((at or time.time()) // 30))
    d = hmac.new(key, counter, hashlib.sha1).digest()
    o = d[-1] & 15
    return f'{(struct.unpack(">I", d[o:o + 4])[0] & 0x7fffffff) % 1000000:06d}'

def fresh_code(state):
    """A code is accepted once: wait for the next 30 second step when this one was used."""
    while int(time.time() // 30) <= state.get('lastStep', 0):
        time.sleep(1)
    state['lastStep'] = int(time.time() // 30)
    return totp(state['secret'])

class Watch:
    """Collects what a person would call broken: script errors, failed requests, error messages on screen."""
    def __init__(self, page):
        self.problems = []
        page.on('pageerror', lambda e: self.problems.append(f'{page.url}: page error: {e}'))
        page.on('console', lambda m: m.type == 'error' and self.problems.append(f'{page.url}: console: {m.text[:200]}'))
        page.on('response', self.failed)
        self.page = page

    def failed(self, r):
        if r.status >= 400:
            try:
                body = r.text()[:300] if r.status in (409, 422) else ''
            except Exception:
                body = ''
            self.problems.append(f'{self.page.url}: {r.status} {r.request.method} {r.url.replace(WEB, "")} {body}')

    def take(self):
        out, self.problems = self.problems, []
        return out

def first_setup(page, state):
    out = subprocess.run(['node', 'apps/api/scripts/create-bootstrap-claim.js', '--email', OWNER[0], '--name', OWNER[1]],
                         cwd=ROOT, capture_output=True, text=True, check=True).stdout
    token = re.search(r'Super Admin\): (\S+)', out).group(1)
    page.goto(f'{WEB}/setup')
    page.fill('#fs-email', OWNER[0]); page.fill('#fs-token', token)
    page.fill('#fs-password', PASSWORD); page.fill('#fs-confirm', PASSWORD); page.fill('#fs-device', 'e2e')
    page.click('button[type=submit]')
    set_up_authenticator(page, state)

def set_up_authenticator(page, state):
    page.click('text=Show my setup key')
    page.wait_for_selector('[data-testid=setup-key]')
    state['secret'] = page.inner_text('[data-testid=setup-key]').replace(' ', '')
    state['lastStep'] = 0
    page.locator('main input:not([type=checkbox]), form input:not([type=checkbox])').last.fill(fresh_code(state))
    page.click('button[type=submit]')
    page.wait_for_selector('.recovery-codes')
    page.check('label.check input')
    page.click('button:not(.button--quiet):not([disabled]) >> nth=-1')
    page.wait_for_url('**/portal')

def sign_in(page, state, web=None):
    page.goto(f'{web or WEB}/login')
    page.fill('#email', OWNER[0]); page.fill('#password', PASSWORD)
    page.click('button[type=submit]')
    page.wait_for_selector('#code')
    page.fill('#code', fresh_code(state))
    page.click('button[type=submit]')
    page.wait_for_url('**/portal')

LAYOUT_SHIFT = """() => !PerformanceObserver.supportedEntryTypes.includes('layout-shift') ? null : new Promise((done) => {
    let sum = 0;
    new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) sum += e.value; })
        .observe({ type: 'layout-shift', buffered: true });
    setTimeout(() => done(sum), 100);
})"""

LARGEST_PAINT = """() => !PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint') ? null : new Promise((done) => {
    let at = null;
    new PerformanceObserver((list) => { for (const e of list.getEntries()) at = e.startTime; })
        .observe({ type: 'largest-contentful-paint', buffered: true });
    setTimeout(() => done(at), 100);
})"""

def tour(page, watch, lang='en', web=None):
    """Opens every menu entry and reports what looks broken."""
    web = web or WEB
    page.goto(f'{web}/portal')
    page.wait_for_load_state('networkidle')
    hrefs = sorted({a.get_attribute('href') for a in page.query_selector_all('nav a[href^="/portal"]')})
    found = []
    shifts = []
    paints = []
    for href in hrefs:
        watch.take()
        page.goto(f'{web}{href}')
        page.wait_for_load_state('networkidle')
        alerts = [a.inner_text().strip() for a in page.query_selector_all('[role=alert]:not(#__next-route-announcer__)')]
        alerts = [a for a in alerts if a]
        heading = page.query_selector('main h1, h1')
        problems = watch.take()  # what loading the page logged, before this script touches it
        shift = page.evaluate(LAYOUT_SHIFT)  # PRD 22: how much the page jumps while loading (0.1 or less); Chromium only
        if shift is not None and shift > 0.1:
            problems.append(f'the page jumps while loading (layout shift {shift:.2f}, target 0.1)')
        shifts.append(shift or 0)
        # PRD 22: the largest thing on the page is drawn within 2.5 s. Measured with the server on the same machine, so it catches a
        # slow page or a slow request behind it, not what a slow connection adds.
        paint = page.evaluate(LARGEST_PAINT)
        if paint is not None:
            paints.append(paint / 1000)
            if paint > 2500:
                problems.append(f'the page is slow to show (largest paint after {paint / 1000:.1f} s, target 2.5)')
        SHOTS.mkdir(parents=True, exist_ok=True)
        # In Safari's engine the screenshot itself adds a stylesheet, which the content policy refuses and logs.
        page.screenshot(path=str(SHOTS / (href.strip('/').replace('/', '_') + f'-{lang}.png')), full_page=True)
        problems += a11y(page, href)
        if page.viewport_size['width'] < 500 and page.evaluate('document.documentElement.scrollWidth > window.innerWidth'):
            problems.append('the page is wider than the phone screen')
        print(f'{href:34} {heading.inner_text() if heading else "(no heading)"}')
        for p in problems + [f'alert: {a}' for a in alerts]:
            print('    !', p)
            found.append(f'{href}: {p}')
    print(f'largest layout shift on {len(shifts)} pages: {max(shifts, default=0):.3f}')
    if paints:
        print(f'slowest largest paint on {len(paints)} pages: {max(paints):.2f} s')
    return found

AXE = ROOT / 'node_modules' / 'axe-core' / 'axe.min.js'

def a11y(page, label):
    """WCAG 2.2 AA checks on the page as it is shown, in light and dark (PRD 23.1, D-0273). One line per rule that fails."""
    found = []
    for scheme in ('light', 'dark'):
        page.emulate_media(color_scheme=scheme)
        if page.evaluate('() => typeof window.axe') == 'undefined':
            page.evaluate(AXE.read_text())  # run through the browser's debugger, which the page's content policy does not block
        found += [f'{label} ({scheme}): {v}' for v in page.evaluate("""() => window.axe.run(document, {
            runOnly: {type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']}, resultTypes: ['violations'],
        }).then(r => r.violations.map(v => `${v.id} x${v.nodes.length} (${v.help}): ` +
            v.nodes.slice(0, 3).map(n => `${n.target.join(' ')} ${n.html.slice(0, 100)}`).join(' ; ')))""")]
    page.emulate_media(color_scheme='light')
    if os.environ.get('A11Y_SOFT'):  # list everything that fails without stopping, when fixing many at once
        for f in found:
            print('    a11y', f)
        return []
    return found

def settle(page):
    page.wait_for_load_state('networkidle')
    page.wait_for_timeout(400)

def button(page, name):
    page.get_by_role('button', name=name).first.click()
    settle(page)

def expect_clean(page, watch, label):
    alerts = [a.inner_text().strip() for a in page.query_selector_all('[role=alert]:not(#__next-route-announcer__)')]
    problems = [p for p in watch.take() if 'Failed to load resource' not in p] + [f'alert: {a}' for a in alerts if a]
    problems += a11y(page, label)
    print(f'{label}: {"ok" if not problems else problems}')
    if problems:
        page.screenshot(path='/tmp/e2e-fail.png', full_page=True)
        raise SystemExit(f'{label} failed')

def places(page, watch):
    page.goto(f'{WEB}/portal/geography'); settle(page)
    chain = [('MP', 'Madhya Pradesh', 'मध्य प्रदेश'), ('DEWAS', 'Dewas', 'देवास'), ('DEWAS-T', 'Dewas Tehsil', 'देवास तहसील'),
             ('DEWAS-C', 'Dewas City', 'देवास शहर'), ('455001', 'Dewas HO', 'देवास मुख्य')]
    for code, en, hi in chain:
        page.get_by_role('button', name=re.compile(r'^Add')).first.click()
        page.get_by_role('textbox', name='Code', exact=True).fill(code)
        page.get_by_role('textbox', name='Name (English)').fill(en)
        page.get_by_role('textbox', name='Name (Hindi, Devanagari)').fill(hi)
        button(page, 'Save')
        expect_clean(page, watch, f'place {code}')
        if code != '455001':
            button(page, re.compile(re.escape(en) + '$'))

def catalogue(page, watch):
    page.goto(f'{WEB}/portal/units'); settle(page)
    button(page, 'New unit')
    page.fill('#unit-code', 'KG'); page.fill('#unit-precision', '3')
    page.fill('#unit-name-en', 'Kilogram'); page.fill('#unit-name-hi', 'किलोग्राम')
    button(page, 'Save'); expect_clean(page, watch, 'unit')
    page.goto(f'{WEB}/portal/categories'); settle(page)
    button(page, 'New category')
    page.fill('#cat-code', 'EGGS'); page.fill('#cat-order', '1')
    page.fill('#cat-name-en', 'Eggs'); page.fill('#cat-name-hi', 'अंडे')
    button(page, 'Save'); expect_clean(page, watch, 'category')
    button(page, 'Publish'); expect_clean(page, watch, 'category publish')
    page.goto(f'{WEB}/portal/products/new'); settle(page)
    page.fill('#prd-sku', 'EGG-TRAY'); page.select_option('#prd-visibility', index=0)
    page.select_option('#prd-category', label='Eggs'); page.select_option('#prd-unit', index=1)
    page.fill('#prd-name-en', 'Egg tray (30)'); page.fill('#prd-name-hi', 'अंडे की ट्रे (30)')
    for box in ('Trader', 'Restaurant', 'Shop Owner', 'Customer'):
        page.get_by_label(box, exact=True).check()
    page.fill('#prd-tax', '0407'); page.fill('#prd-gst', '0')
    button(page, 'Create product'); expect_clean(page, watch, 'product')
    page.screenshot(path='/tmp/e2e-product.png', full_page=True)

def publish(page, watch):
    page.goto(f'{WEB}/portal/products'); settle(page)
    page.get_by_role('link', name=re.compile('Egg tray')).first.click(); settle(page)
    page.get_by_role('link', name=re.compile('^Edit')).first.click(); settle(page)
    page.get_by_label(re.compile('^455001')).check()
    png = ROOT / 'apps/web/app/icon.png'
    page.set_input_files('#prd-picture', str(png))
    page.wait_for_selector('img.banner-preview')
    button(page, re.compile('^Save'))
    page.wait_for_timeout(500)
    expect_clean(page, watch, 'product pin and picture')
    page.screenshot(path='/tmp/e2e-product.png', full_page=True)
    page.get_by_role('link', name=re.compile('Back')).first.click(); settle(page)
    page.screenshot(path='/tmp/e2e-detail.png', full_page=True)

def go_live(page, watch):
    page.goto(f'{WEB}/portal/products'); settle(page)
    page.get_by_role('link', name=re.compile('Egg tray')).first.click(); settle(page)
    button(page, 'Preview as a customer')
    page.wait_for_selector('#prd-preview img.banner-preview')
    expect_clean(page, watch, 'product preview')
    button(page, 'Hide the preview')
    button(page, 'Publish product')
    if page.get_by_role('button', name=re.compile('Confirm|Yes')).count():
        button(page, re.compile('Confirm|Yes'))
    expect_clean(page, watch, 'product publish')

def look(page, watch, path, opener=None):
    page.goto(f'{WEB}{path}'); settle(page)
    if opener:
        button(page, re.compile(opener))
    for el in page.query_selector_all('main input, main select, main textarea, main button'):
        label = el.evaluate('e => e.labels && e.labels[0] ? e.labels[0].innerText : e.innerText')
        print(el.evaluate('e => e.tagName'), el.get_attribute('id'), el.get_attribute('type'), (label or '').replace('\n', ' ')[:70])
    print(watch.take())

def step_up(page, state):
    """Sensitive actions ask for a fresh authenticator code."""
    page.wait_for_timeout(600)
    box = page.get_by_label('Authenticator or recovery code', exact=True)
    if box.count():
        box.fill(fresh_code(state))
        box.press('Enter')
        settle(page)

def stale_sign_in(page, watch, state):
    """A sensitive save long after signing in asks for a code and then goes through (D-0277), and the Super Admin takes a dashboard
    figure away from a role and gives it back (D-0276)."""
    page.goto(f'{WEB}/portal/settings'); settle(page)
    age = subprocess.run(['node', 'tools/e2e/age-session.mjs'], capture_output=True, text=True, check=True)
    assert int(age.stdout.strip()) > 0, 'no session was aged'
    form = page.locator('form.panel:has(h2:text-is("Low-stock alert"))')
    form.locator('input[inputmode=numeric]').fill('12')
    form.get_by_role('button', name='Save').click()
    page.get_by_label('Authenticator or recovery code', exact=True).wait_for(timeout=15000)
    step_up(page, state)
    page.wait_for_selector('main >> text=Saved.', timeout=15000)
    print('a setting saved after the code prompt: ok')
    table = page.locator('form[aria-labelledby=kv-h]')
    box = table.get_by_role('checkbox', name='Orders placed — General Manager', exact=True)
    for ticked in (False, True):
        box.set_checked(ticked)
        table.get_by_role('button', name='Save').click()
        step_up(page, state)
        page.wait_for_selector('form[aria-labelledby=kv-h] [role=status]:has-text("Saved.")', timeout=15000)
        assert box.is_checked() is ticked, 'the table does not show what was saved'
    print('dashboard figures by role: ok')
    watch.problems = [p for p in watch.problems if '404' not in p and 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 PATCH' not in p]
    expect_clean(page, watch, 'settings after an old sign-in')

def price_and_stock(page, watch, state):
    page.goto(f'{WEB}/portal/prices'); settle(page)
    if page.locator('table tbody td', has_text=re.compile('^(Scheduled|In force)$')).count():
        print('price rule: already published')
        return stock(page, watch, state)
    draft = page.get_by_role('button', name=re.compile('^Edit'))
    if draft.count():
        draft.first.click(); settle(page)
    else:
        button(page, 'New price rule')
        page.select_option('#pr-product', label='EGG-TRAY · Egg tray (30)'); settle(page)
        page.select_option('#pr-type', value='TRADER')
        page.select_option('#pr-pin', label='455001')
    page.get_by_label('One price').check()
    page.fill('#pr-price', '180')
    # A rule cannot be published once its start has passed: start two minutes from now (India time).
    starts = datetime.now(timezone(timedelta(hours=5, minutes=30))) + timedelta(minutes=2)
    page.fill('#pr-from', starts.strftime('%Y-%m-%dT%H:%M'))
    button(page, 'Save'); expect_clean(page, watch, 'price rule')
    state['priceStarts'] = starts.timestamp()
    button(page, re.compile('^Publish'))
    page.locator('form button[type=submit]').last.click(); settle(page)
    step_up(page, state)
    page.wait_for_timeout(800)
    watch.problems = [p for p in watch.problems if '403' not in p]
    expect_clean(page, watch, 'price publish')
    stock(page, watch, state)

def stock(page, watch, state):
    page.goto(f'{WEB}/portal/inventory/opening'); settle(page)
    button(page, 'Enter and confirm the location')
    page.locator('form.panel input[type=text]').first.fill('Test farm (end-to-end)')
    page.locator('form.panel textarea').first.fill('Test address, not a real place')
    page.locator('form.panel button[type=submit]').first.click(); settle(page)
    step_up(page, state)
    watch.problems = [p for p in watch.problems if '403' not in p]
    expect_clean(page, watch, 'farm location')
    page.select_option('main select', label='Egg tray (30) (EGG-TRAY)')
    page.get_by_label(re.compile('^Quantity')).fill('100')
    page.locator('main textarea').last.fill('End-to-end test stock')
    button(page, 'Post opening balance')
    step_up(page, state)
    watch.problems = [p for p in watch.problems if '403' not in p]
    expect_clean(page, watch, 'opening stock')
    page.screenshot(path='/tmp/e2e-stock.png', full_page=True)
    adjustment_with_photo(page, watch, state)
    price_import(page, watch, state)

def adjustment_with_photo(page, watch, state):
    """PRD 11.4 (D-0313): a stock change is asked for with a photograph, and the photograph shows with the request."""
    page.goto(f'{WEB}/portal/inventory/adjustments'); settle(page)
    page.select_option('main form select', label='Egg tray (30) (EGG-TRAY)')
    page.get_by_label(re.compile('^Change in quantity')).fill('-1')
    page.locator('main form textarea').fill('End-to-end: one tray broken')
    page.set_input_files('#sa-evidence', str(ROOT / 'apps/web/app/icon.png'))
    page.wait_for_selector('main form img.ad-thumb')
    button(page, 'Ask for approval')
    page.wait_for_selector('main table img.ad-thumb')
    shown = page.locator('main table img.ad-thumb').first
    page.wait_for_function('el => el.complete && el.naturalWidth > 0', arg=shown.element_handle())
    watch.problems = [p for p in watch.problems if '403' not in p]
    expect_clean(page, watch, 'stock adjustment with a photograph')

def price_import(page, watch, state):
    page.goto(f'{WEB}/portal/data'); settle(page)
    page.get_by_label('What the file holds').select_option('PRICES')
    csv = 'sku,customer_type,pin_code,price\r\nEGG-TRAY,RESTAURANT,455001,175.50\r\n'
    page.set_input_files('main input[type=file]', files=[{'name': 'prices.csv', 'mimeType': 'text/csv', 'buffer': csv.encode()}])
    button(page, 'Upload and check the file')
    page.wait_for_selector('text=1 rows read: 1 can be posted')
    page.get_by_label(re.compile('^I have read the result')).check()
    button(page, 'Post 1 rows')
    step_up(page, state)
    page.wait_for_selector('text=The prices were published.')
    watch.problems = [p for p in watch.problems if '403' not in p]
    expect_clean(page, watch, 'price import')
    product_import(page, watch, state)

def product_import(page, watch, state):
    page.goto(f'{WEB}/portal/data'); settle(page)
    page.get_by_label('What the file holds').select_option('PRODUCTS')
    text = 'sku,name_en,name_hi,category_code,unit_code\r\nEGG-LOOSE,Loose eggs,खुले अंडे,EGGS,KG\r\n'
    page.set_input_files('main input[type=file]', files=[{'name': 'products.csv', 'mimeType': 'text/csv', 'buffer': text.encode()}])
    button(page, 'Upload and check the file')
    page.wait_for_selector('text=1 rows read: 1 can be posted')
    page.get_by_label(re.compile('^I have read the result')).check()
    button(page, 'Post 1 rows')
    step_up(page, state)
    page.wait_for_selector('text=The products were created as drafts.')
    watch.problems = [p for p in watch.problems if '403' not in p]
    expect_clean(page, watch, 'product import')

def drafts(page, watch, state):
    """A change to something published waits: held, published now or at a set time, and an earlier version brought back (D-0275)."""
    page.goto(f'{WEB}/portal/categories'); settle(page)
    button(page, 'Edit')
    page.fill('#cat-desc-en', 'End-to-end category note.'); page.fill('#cat-desc-hi', 'परीक्षण श्रेणी टिप्पणी।')
    button(page, 'Save')
    page.wait_for_selector('text=Saved. The change waits until you publish it.')
    page.wait_for_selector('text=Changes waiting')
    expect_clean(page, watch, 'category change held')
    button(page, 'Changes and versions')
    page.wait_for_selector('text=Changes waiting to be published')
    button(page, 'Publish changes now')
    page.wait_for_selector('text=The changes are published.')
    button(page, 'Show published versions')
    page.wait_for_selector('text=Version')
    button(page, 'Restore 1')
    page.get_by_label(re.compile('^Reason')).fill('End-to-end: try the earlier text.')
    button(page, 'Yes, restore')
    page.wait_for_selector('text=The version is restored.')
    expect_clean(page, watch, 'category restore')
    button(page, 'Discard changes'); button(page, 'Yes, discard')
    page.wait_for_selector('text=The waiting changes are discarded.')
    expect_clean(page, watch, 'category discard')

    open_egg_tray(page)
    page.get_by_role('link', name=re.compile('^Edit')).first.click(); settle(page)
    page.fill('#prd-desc-en', 'End-to-end note.'); page.fill('#prd-desc-hi', 'परीक्षण टिप्पणी।')
    button(page, re.compile('^Save product'))
    page.wait_for_selector('text=Saved. The change waits until you publish it from the product page.')
    expect_clean(page, watch, 'product change held')
    open_egg_tray(page)
    page.wait_for_selector('text=Changes waiting to be published')
    # Two to three minutes ahead in India time (the box takes whole minutes); the worker publishes it, checked by drafts-check later.
    at = datetime.now(IST) + timedelta(minutes=3)
    button(page, 'Publish later')
    page.fill('input[type=datetime-local]', at.strftime('%Y-%m-%dT%H:%M'))
    button(page, 'Set the time')
    page.wait_for_selector('text=Will be published on')
    expect_clean(page, watch, 'product publish later')
    page.screenshot(path='/tmp/e2e-drafts.png', full_page=True)
    state['draftDue'] = at.replace(second=0, microsecond=0).timestamp()

def open_egg_tray(page):
    page.goto(f'{WEB}/portal/products'); settle(page)
    page.get_by_role('link', name=re.compile('Egg tray')).first.click(); settle(page)

def drafts_check(page, watch, state):
    time.sleep(max(0, state.get('draftDue', 0) + 45 - time.time()))  # the worker looks every 30 seconds
    open_egg_tray(page)
    page.wait_for_selector('text=End-to-end note.')
    if page.get_by_text('Changes waiting to be published').count() or page.get_by_text('Will be published on').count():
        raise SystemExit('the timed publication did not happen')
    button(page, 'Show published versions')
    page.wait_for_selector('text=Published at a set time')
    expect_clean(page, watch, 'product published at the set time')

def brand_colours(page, watch, state):
    """The two brand colours are saved, the website shows them under its content security policy, and are taken back (D-0319)."""
    page.goto(f'{WEB}/portal/settings'); settle(page)
    form = page.locator('form[aria-labelledby=bc-h]')
    def shows(colour):
        # read through the debugger: waiting for a function inside the page would need eval, which the page's policy refuses
        for _ in range(60):
            try:
                if page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--kpf-primary')").strip().upper() == colour:
                    return
            except Exception:
                pass  # the page is loading again
            page.wait_for_timeout(250)
        raise SystemExit(f'the website does not show {colour}')
    form.locator('input[name=primary]').fill('#1e3a8a')
    form.locator('button[type=submit]').click()
    step_up(page, state)
    shows('#1E3A8A')
    settle(page)
    watch.problems = [p for p in watch.problems if '404' not in p]  # a setting never saved answers 404
    expect_clean(page, watch, 'settings in the chosen colours')
    form.get_by_role('button', name='Use the built-in colours').click()
    step_up(page, state)
    shows('#1F4D40')
    settle(page)
    watch.problems = [p for p in watch.problems if '404' not in p]  # a setting never saved answers 404
    expect_clean(page, watch, 'brand colours')

def content(page, watch, state):
    """Placeholder Terms, Privacy Notice and contact text, so sign-up can be tried. NOT the business's text."""
    for key in ('terms', 'privacy', 'contact'):
        page.goto(f'{WEB}/portal/content/{key}'); settle(page)
        boxes = page.locator('main textarea')
        boxes.nth(0).fill(f'END-TO-END TEST TEXT for {key}. Not real.')
        boxes.nth(1).fill(f'परीक्षण पाठ ({key}). वास्तविक नहीं।')
        page.get_by_role('button', name='Preview', exact=True).click()
        assert f'END-TO-END TEST TEXT for {key}' in page.locator('#cms-preview').inner_text(), 'preview'
        button(page, re.compile('^Save'))
        button(page, re.compile('^Publish'))
        page.locator('main form button[type=submit]').last.click(); settle(page)
        watch.problems = [p for p in watch.problems if '404' not in p]  # a key that does not exist yet answers 404
        expect_clean(page, watch, f'content {key}')
    page.goto(f'{WEB}/legal/contact'); settle(page)
    if 'END-TO-END TEST TEXT for contact' not in page.locator('body').inner_text():
        raise SystemExit('the published contact text is not on the public page')
    print('public contact page: ok')
    page.goto(f'{WEB}/portal/settings'); settle(page)
    hours = page.locator('form[aria-labelledby=pk-h]')
    hours.locator('input[name=opens]').fill('10:00'); hours.locator('input[name=closes]').fill('18:00')
    hours.locator('button[type=submit]').click(); settle(page)
    page.wait_for_selector('form[aria-labelledby=pk-h] >> text=Saved.')
    print('collection hours setting: ok')
    closed = page.locator('form[aria-labelledby=cl-h]')
    closed.locator('input[type=date]').fill('2099-01-26')
    closed.get_by_role('button', name='Add the day').click()
    closed.get_by_label(re.compile('^Note for customers, in English')).fill('End-to-end test closure')
    closed.locator('button[type=submit]').click(); settle(page)
    page.wait_for_selector('form[aria-labelledby=cl-h] >> text=Saved.')
    print('closed days setting: ok')
    advance = page.locator('form[aria-labelledby=ao-h]')
    advance.get_by_label('Customers may ask for a collection date').check()
    advance.locator('input[type=number]').fill('14')
    advance.locator('button[type=submit]').click(); settle(page)
    page.wait_for_selector('form[aria-labelledby=ao-h] >> text=Saved.')
    print('advance orders setting: ok')
    kinds = page.locator('form[aria-labelledby=ct-h]')
    kinds.locator('textarea').fill('Order issue\nProduct question\nAccount help\nOther')
    kinds.locator('button[type=submit]').click(); settle(page)
    page.wait_for_selector('form[aria-labelledby=ct-h] >> text=Saved.')
    print('support categories setting: ok')
    stages = page.locator('form[aria-labelledby=ts-h]')
    stages.locator('textarea[name=shown]').fill('In progress')
    stages.locator('textarea[name=internal]').fill('Waiting for the store')
    stages.locator('button[type=submit]').click(); settle(page)
    page.wait_for_selector('form[aria-labelledby=ts-h] >> text=Saved.')
    print('support stages setting: ok')
    masking = page.locator('form[aria-labelledby=msk-h]')
    masking.get_by_label('E-mail addresses').check()
    masking.locator('button[type=submit]').click(); settle(page)
    page.wait_for_selector('form[aria-labelledby=msk-h] >> text=Saved.')
    masking.get_by_label('E-mail addresses').uncheck()
    masking.locator('button[type=submit]').click(); settle(page)
    page.wait_for_selector('form[aria-labelledby=msk-h] >> text=Saved.')
    print('assistant manager masking setting: ok')
    watch.problems = [p for p in watch.problems if '404' not in p]  # a setting never saved answers 404
    form = page.locator('form[aria-labelledby=wa-h]')
    form.locator('input[name=number]').fill('98765 43210')
    form.locator('input[name=en]').fill('END-TO-END TEST. Hello.')
    form.locator('button[type=submit]').click(); settle(page)
    watch.problems = [p for p in watch.problems if '404' not in p]  # a setting that was never saved answers 404
    expect_clean(page, watch, 'whatsapp setting')
    shown = json.load(urllib.request.urlopen(f'{API}/contact'))['data']['whatsapp']
    if shown != {'number': '+919876543210', 'message': {'en': 'END-TO-END TEST. Hello.'}}:
        raise SystemExit(f'the app would not get the saved number: {shown}')
    print('public WhatsApp contact: ok')
    watch.take()  # a setting that was never saved answers 404, which the settings page treats as "not set"
    brand_colours(page, watch, state)
    page.goto(f'{WEB}/portal/reports'); settle(page)
    page.get_by_role('button', name='Show the report').click(); settle(page)
    page.wait_for_selector('h2 >> text=By product')
    expect_clean(page, watch, 'sales report')
    print('sales report page: ok')


def notices_on(page, watch, state):
    """D-0296: the Super Admin switches every in-app notice on with the suggested wording, in one step."""
    page.goto(f'{WEB}/portal/notifications'); settle(page)
    button(page, 'Publish the suggested wording and switch notices on')
    page.wait_for_selector('text=In-app notices are on.', timeout=90000)
    page.reload(); settle(page)
    assert page.get_by_role('button', name='Publish the suggested wording and switch notices on').count() == 0
    expect_clean(page, watch, 'notices switched on')

def approve_customer(page, watch, state):
    page.goto(f'{WEB}/portal/onboarding'); settle(page)
    page.locator('main table tbody a, main table tbody button').first.click(); settle(page)
    button(page, re.compile('^Approve'))
    if page.get_by_role('button', name=re.compile('^(Confirm|Yes|Approve)')).count():
        button(page, re.compile('^(Confirm|Yes|Approve)'))
    step_up(page, state)
    expect_clean(page, watch, 'customer approval')
    page.screenshot(path='/tmp/e2e-approval.png', full_page=True)

def account(page, watch, state):
    """PRD 7.5 and 7.2: the Super Admin changes an approved customer's types; staff see where they are signed in."""
    page.goto(f'{WEB}/portal/customers'); settle(page)
    page.locator('main table tbody a').first.click(); settle(page)
    button(page, 'Change allowed types and pricing class')
    form = page.locator('form[aria-labelledby=custd-class-h]')
    form.get_by_role('checkbox', name='Shop Owner').check()
    form.locator('textarea').fill('Also runs a shop')
    page.wait_for_selector('form[aria-labelledby=custd-class-h] button[type=submit]:not([disabled])')
    form.locator('button[type=submit]').click(); settle(page)
    step_up(page, state)
    page.wait_for_selector('text=The types and pricing class were saved.')
    expect_clean(page, watch, 'customer types change')
    offers = page.locator('form[aria-labelledby=cuof-h]')
    offers.locator('select').select_option(index=1)
    offers.locator('button[type=submit]').click(); settle(page)
    page.wait_for_selector('text=The offer was given to this customer.')
    expect_clean(page, watch, 'offer given from the customer profile')
    page.goto(f'{WEB}/portal/reports'); settle(page)
    page.get_by_role('link', name='Support ticket report').click(); settle(page)
    page.get_by_role('button', name='Show the report').click()
    page.wait_for_selector('text=Age of open tickets')
    expect_clean(page, watch, 'support ticket report')
    page.goto(f'{WEB}/portal/tickets'); settle(page)
    page.get_by_role('link', name='New ticket').click()
    page.wait_for_selector('select:not([disabled]) option >> nth=1', state='attached')
    form = page.locator('form[aria-labelledby=newtk-h]')
    form.locator('input[type=text]').fill('Gate was closed')
    form.locator('textarea').fill('The customer found the farm gate closed this morning.')
    form.locator('select').last.select_option(index=1)
    form.locator('input[type=file]').set_input_files(str(ROOT / 'apps/web/app/icon.png'))
    page.wait_for_selector('form[aria-labelledby=newtk-h] >> text=icon.png')
    form.locator('button[type=submit]').click()
    page.wait_for_url(re.compile('/portal/tickets/[0-9a-f]{24}$')); settle(page)
    link = page.get_by_role('link', name='File 1')
    got = page.request.get(WEB + link.get_attribute('href'))
    assert got.status == 200 and got.headers['content-type'] == 'image/png', (got.status, got.headers.get('content-type'))
    expect_clean(page, watch, 'staff ticket with a file')
    page.goto(f'{WEB}/portal/data'); settle(page)
    form = page.locator('form[aria-labelledby=ex-form-h]')
    form.locator('select').first.select_option('AUDIT')
    today = datetime.now(timezone(timedelta(hours=5, minutes=30))).date().isoformat()
    form.locator('input[type=date]').first.fill(today); form.locator('input[type=date]').last.fill(today)
    form.locator('button[type=submit]').click(); settle(page)
    step_up(page, state)
    page.get_by_role('button', name='Save the file').first.click(timeout=30000); settle(page)
    step_up(page, state)
    page.wait_for_selector('text=The file was saved to your device.', timeout=30000)
    expect_clean(page, watch, 'audit log export')
    page.goto(f'{WEB}/portal/tickets'); settle(page)
    language = page.locator('.prefs select').first
    with page.expect_response(lambda r: r.url.endswith('/bff/api/me/language') and r.request.method == 'PUT') as saved:
        language.select_option('hi')
    assert saved.value.status == 200, saved.value.status
    page.wait_for_selector('.shell[lang=hi]')
    with page.expect_response(lambda r: r.url.endswith('/bff/api/me/language') and r.request.method == 'PUT'):
        page.locator('.prefs select').first.select_option('en')
    page.wait_for_selector('.shell[lang=en]')
    expect_clean(page, watch, 'account language')
    page.goto(f'{WEB}/portal/customers'); settle(page)
    name = page.locator('main table tbody tr th a').first.inner_text()
    box = page.locator('form[role=search] input')
    box.fill('zz-no-such-customer'); box.press('Enter'); settle(page)
    page.wait_for_selector('text=Nothing matches that search.')
    box.fill(name[:6]); box.press('Enter'); settle(page)
    page.wait_for_selector(f'main table >> text={name}')
    expect_clean(page, watch, 'customer search')
    page.get_by_role('link', name='Signed-in devices').click()
    page.wait_for_selector('text=This device'); settle(page)
    expect_clean(page, watch, 'signed-in devices')
    staff_delete(page, watch, state)
    ticket_targets(page, watch, state)
    account_details(page, watch, state)

def staff_delete(page, watch, state):
    """PRD 7.6: a staff account is deactivated and then deleted for good."""
    name = 'Temp Person'
    page.goto(f'{WEB}/portal/users/new'); settle(page)
    page.fill('#sf-name', name); page.fill('#sf-email', 'temp.person@kpf.test'); page.fill('#sf-email-again', 'temp.person@kpf.test')
    page.fill('#sf-mobile', '9000011199'); page.select_option('#sf-role', value='ASSISTANT_MANAGER')
    page.locator('main form button[type=submit]').click(); settle(page)
    step_up(page, state)
    page.goto(f'{WEB}/portal/users'); settle(page)
    page.get_by_role('link', name=name).click(); settle(page)
    # D-0268: take one area away from this person and see it saved
    form = page.locator('form[aria-labelledby=ur-h]')
    form.locator('select[name=tickets]').select_option('NONE')
    form.locator('textarea').fill('Does not handle support')
    form.get_by_role('button', name='Save').click()
    step_up(page, state)
    page.wait_for_selector('form[aria-labelledby=ur-h] [role=status]:has-text("Saved.")', timeout=15000)
    page.reload(); settle(page)
    assert page.locator('form[aria-labelledby=ur-h] select[name=tickets]').input_value() == 'NONE'
    button(page, 'Deactivate')
    form = page.locator('form[aria-labelledby=ud-act-h]')
    form.locator('textarea').fill('Added by mistake')
    form.locator('button[type=submit]').click(); settle(page)
    step_up(page, state)
    button(page, 'Delete account')
    form = page.locator('form[aria-labelledby=ud-del-h]')
    form.locator('textarea').fill('Added by mistake')
    form.get_by_role('checkbox').check()
    form.locator('button[type=submit]').click(); settle(page)
    step_up(page, state)
    page.wait_for_selector('text=The account was deleted.')
    page.goto(f'{WEB}/portal/users'); settle(page)
    assert page.get_by_role('link', name=name).count() == 0, 'the deleted account is still listed'
    watch.problems = [p for p in watch.problems if 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 POST' not in p]
    expect_clean(page, watch, 'delete a staff account')

def ticket_targets(page, watch, state):
    """The Super Admin sets a response target; the setting survives a reload and the ticket list still opens (D-0267)."""
    page.goto(f'{WEB}/portal/settings'); settle(page)
    form = page.locator('form[aria-labelledby=tt-h]')
    form.locator('input[name=NORMAL_respondHours]').fill('1')
    form.locator('input[name=NORMAL_resolveHours]').fill('24')
    form.get_by_role('button', name='Save').click()
    page.wait_for_selector('form[aria-labelledby=tt-h] [role=status]:has-text("Saved.")', timeout=15000)
    page.reload(); settle(page)
    assert page.locator('form[aria-labelledby=tt-h] input[name=NORMAL_resolveHours]').input_value() == '24'
    page.goto(f'{WEB}/portal/tickets'); settle(page)
    watch.problems = [p for p in watch.problems if '404 GET /bff/api/admin/settings/' not in p]  # never saved = not set
    expect_clean(page, watch, 'ticket targets')

def account_details(page, watch, state):
    """PRD 7.5: staff change a business name, which the customer cannot do (D-0269)."""
    page.goto(f'{WEB}/portal/customers'); settle(page)
    page.locator('main table tbody a').first.click(); settle(page)
    button(page, 'Change mobile or business name')
    form = page.locator('form[aria-labelledby=cad-h]')
    form.get_by_label('New business name').fill('Renamed Traders')
    form.get_by_label('Reason').fill('Customer showed the new registration')
    form.get_by_role('button', name='Save').click()
    step_up(page, state)
    page.wait_for_selector('main >> text=Renamed Traders', timeout=15000)
    watch.problems = [p for p in watch.problems if 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 POST' not in p]
    expect_clean(page, watch, 'customer account details')

def override_rejected(page, watch, state):
    """PRD 6.6, 7.4: the Super Admin approves a rejected sign-up after all, with a reason and a fresh code (D-0269)."""
    page.goto(f'{WEB}/portal/onboarding'); settle(page)
    page.locator('main table tbody a').first.click(); settle(page)
    button(page, 'Reject customer')
    page.locator('main form textarea').fill('The business name does not match the papers')
    button(page, 'Yes, reject')
    step_up(page, state)
    page.wait_for_selector('text=The registration was rejected.', timeout=15000)
    button(page, 'Approve despite the rejection')
    page.locator('main form textarea').fill('The customer showed the right papers at the counter')
    button(page, 'Yes, approve')
    step_up(page, state)
    page.wait_for_selector('text=The customer was approved.', timeout=15000)
    watch.problems = [p for p in watch.problems if 'status of 403' not in p and '403 POST' not in p]
    expect_clean(page, watch, 'rejected sign-up approved by the Super Admin')

def assisted(browser, page, watch, state):
    """PRD 7.3: staff write a draft, the customer opens the one-time link on their own phone, confirms the email and submits; staff approve."""
    since = len(mails())
    page.goto(f'{WEB}/portal/onboarding/assisted'); settle(page)
    button(page, 'New customer')
    page.fill('#asg-fullName', 'Meena Verma'); page.fill('#asg-businessName', 'Verma Dhaba')
    page.fill('#asg-mobile', '98765 00077'); page.fill('#asg-email', 'walkin@kpf.test'); page.fill('#asg-addressLine1', '4 Station Road')
    page.get_by_role('checkbox', name='Restaurant').check()
    for level in ('stateId', 'districtId', 'talukaId', 'villageCityId', 'pinCodeId'):
        page.wait_for_selector(f'#asg-{level} option >> nth=1', state='attached')
        page.select_option(f'#asg-{level}', index=1)
    button(page, 'Save'); expect_clean(page, watch, 'assisted draft')
    button(page, 'Customer link')
    button(page, 'Make a link'); expect_clean(page, watch, 'assisted link')
    url = page.input_value('#asg-url')

    context = browser.new_context(viewport={'width': 390, 'height': 844})
    customer = context.new_page(); theirs = Watch(customer)
    customer.goto(url); settle(customer)
    customer.locator('main button, body button').filter(has_not_text=re.compile('^(English|हिन्दी)$')).first.click(); settle(customer)
    customer.wait_for_selector('#ho-password')
    mail = context.new_page()
    mail.goto(mail_link('walkin@kpf.test', '/handoff/verify-email', since)); settle(mail)
    if mail.locator('main button, form button').count():
        mail.locator('main button, form button').first.click(); settle(mail)
    mail.close()
    customer.reload(); settle(customer)
    customer.wait_for_selector('#ho-password')
    customer.fill('#ho-password', STAFF_PASSWORD); customer.fill('#ho-confirm', STAFF_PASSWORD)
    customer.check('input[name=accept]')
    customer.locator('#ho-confirm').press('Enter'); settle(customer)
    expect_clean(customer, theirs, 'customer finishes the assisted sign-up')
    print(customer.locator('body').inner_text()[:200].replace('\n', ' | '))
    customer.screenshot(path='/tmp/e2e-handoff.png', full_page=True)
    context.close()
    # Whoever filled the form in may not approve it, not even the Super Admin. The General Manager step decides it.
    page.goto(f'{WEB}/portal/onboarding'); settle(page)
    page.locator('main table tbody a, main table tbody button').first.click(); settle(page)
    button(page, re.compile('^Approve'))
    if page.get_by_role('button', name=re.compile('^(Confirm|Yes|Approve)')).count():
        button(page, re.compile('^(Confirm|Yes|Approve)'))
    step_up(page, state)
    said = page.locator('main').inner_text()
    if 'filled it in yourself' not in said:
        raise SystemExit('the person who filled in the draft was not told why they cannot approve it')
    watch.take()
    print('own draft cannot be approved: ok')
    state['assistedPending'] = True
    customer_import(page, watch, state)

def customer_import(page, watch, state):
    """PRD 19.1: a list of customers becomes drafts that each customer finishes (D-0318)."""
    page.goto(f'{WEB}/portal/data'); settle(page)
    page.get_by_label('What the file holds').select_option('CUSTOMERS')
    text = ('full_name,mobile,email,business_name,customer_types,address_line1,pin_code\r\n'
            'Sample Listed,9876500055,listed@kpf.test,Listed Stores,SHOP_OWNER,9 Market Road,455001\r\n')
    page.set_input_files('main input[type=file]', files=[{'name': 'customers.csv', 'mimeType': 'text/csv', 'buffer': text.encode()}])
    button(page, 'Upload and check the file')
    page.wait_for_selector('text=1 rows read: 1 can be posted')
    expect_clean(page, watch, 'customer import checked')
    page.get_by_label(re.compile('^I have the right to use these details')).check()
    button(page, 'Post 1 rows')
    step_up(page, state)
    page.wait_for_selector('text=The drafts were created.')
    watch.problems = [p for p in watch.problems if '403' not in p]
    expect_clean(page, watch, 'customer import')
    page.goto(f'{WEB}/portal/onboarding/assisted'); settle(page)
    page.wait_for_selector('text=Sample Listed')
    expect_clean(page, watch, 'the imported draft is listed')
    # the batch can be undone while nobody has used what it made (D-0325)
    page.goto(f'{WEB}/portal/data'); settle(page)
    button(page, re.compile('^Undo… '))
    page.get_by_label('Why is it being undone?').fill('End-to-end test of undo')
    page.get_by_label('I understand this cannot be reversed.').check()
    button(page, 'Undo this import')
    step_up(page, state)
    page.wait_for_selector('text=Rows undone: 1. Rows kept: 0.')
    watch.problems = [p for p in watch.problems if '403' not in p]
    expect_clean(page, watch, 'customer import undone')

def approve_order(page, watch, state):
    page.goto(f'{WEB}/portal/orders'); settle(page)
    page.locator('main table tbody a').first.click(); settle(page)
    button(page, re.compile('^Approve'))
    if page.get_by_role('button', name=re.compile('^(Confirm|Yes|Approve)')).count():
        button(page, re.compile('^(Confirm|Yes|Approve)'))
    step_up(page, state)
    # until the Super Admin saves the counter cash switch it answers 404, which the screen treats as "off"
    watch.problems = [p for p in watch.problems if '/admin/settings/COUNTER_CASH' not in p]
    expect_clean(page, watch, 'order approval')
    assert 'Customer asked to collect on' in page.locator('main').inner_text(), 'the date the customer asked for'
    # the farm sets the day to collect (PRD 3.2, D-0323)
    form = page.locator('form[aria-labelledby=cd-h]')
    form.locator('input[type=date]').fill((datetime.now(IST) + timedelta(days=2)).date().isoformat())
    form.get_by_role('button', name='Set date').click()
    page.wait_for_selector('form[aria-labelledby=cd-h] [role=status]:has-text("The collection date was set.")', timeout=15000)
    expect_clean(page, watch, 'collection date set')
    page.screenshot(path='/tmp/e2e-order.png', full_page=True)

def counter_cash(page, watch, state):
    """The Super Admin switches counter cash on and records the money for the approved order (D-0281)."""
    page.goto(f'{WEB}/portal/settings'); settle(page)
    form = page.locator('form[aria-labelledby=cc-h]')
    form.locator('input[name=enabled]').check()
    form.get_by_role('button', name='Save').click()
    step_up(page, state)
    page.wait_for_selector('form[aria-labelledby=cc-h] [role=status]:has-text("Saved.")', timeout=15000)
    page.goto(f'{WEB}/portal/orders'); settle(page)
    page.locator('main table tbody a').first.click(); settle(page)
    page.fill('form[aria-labelledby=cash-h] input[name=receipt]', 'CB-E2E-1')
    button(page, 'Record cash received')
    step_up(page, state)
    page.wait_for_selector('text=The customer now has to confirm it in the app.', timeout=15000)
    watch.problems = [p for p in watch.problems if '404' not in p and 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 P' not in p]
    expect_clean(page, watch, 'counter cash recorded')

def cash_ready(page, watch, state):
    """After the customer confirmed: the order is ready for pickup, and the banked money gets its bank number."""
    page.goto(f'{WEB}/portal/orders'); settle(page)
    page.locator('main table tbody a').first.click(); settle(page)
    button(page, 'Ready for pickup')
    button(page, 'Mark ready')
    step_up(page, state)
    page.goto(f'{WEB}/portal/cash'); settle(page)
    button(page, 'Enter bank number')
    page.fill('main table input[name=text]', 'UTR-E2E-0001')
    button(page, 'Save')
    step_up(page, state)
    page.wait_for_selector('text=Bank transaction number saved.', timeout=15000)
    assert 'UTR-E2E-0001' in page.locator('main table').inner_text()
    watch.problems = [p for p in watch.problems if '404' not in p and 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 P' not in p]
    expect_clean(page, watch, 'order ready and bank number')

def statements(page, watch, state):
    """The customer's statement in the portal shows the sale and the cash, and downloads as an Excel file (D-0285)."""
    page.goto(f'{WEB}/portal/ledgers'); settle(page)
    button(page, 'Open statement')
    page.wait_for_selector('main >> text=Cash received', timeout=15000)
    assert 'Sale' in page.locator('main').inner_text()
    with page.expect_download(timeout=90000) as got:
        page.get_by_role('button', name='Download as Excel').click()
        page.wait_for_timeout(4000)
        step_up(page, state)  # asks only when the last code is too old
    assert got.value.suggested_filename.endswith('.xlsx'), got.value.suggested_filename
    watch.problems = [p for p in watch.problems if '404' not in p and 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 P' not in p]
    # D-0293: the Super Admin switches the combined view on; it is read back as saved.
    page.goto(f'{WEB}/portal/settings'); settle(page)
    combined = page.locator('form[aria-labelledby=cv-h]')
    combined.get_by_label('Show the combined view').check()
    combined.get_by_role('button', name='Save').click()
    step_up(page, state)
    combined.get_by_text('Saved.').wait_for(timeout=15000)
    page.reload(); settle(page)
    assert page.locator('form[aria-labelledby=cv-h]').get_by_label('Show the combined view').is_checked()
    watch.problems = [p for p in watch.problems if '404' not in p and 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 P' not in p]
    expect_clean(page, watch, 'customer statement')

def books(page, watch, state):
    """A bank statement is added with its opening balance, and the cash statement shows the counter cash by itself (D-0290)."""
    page.goto(f'{WEB}/portal/books'); settle(page)
    button(page, 'Add a statement')
    page.get_by_label('Name', exact=True).fill('E2E current account')
    page.get_by_role('button', name='Save').click()
    step_up(page, state)
    page.wait_for_selector('main >> text=Saved.', timeout=15000)
    row = page.get_by_role('row', name=re.compile('E2E current account'))
    row.get_by_role('button', name='Open statement').click(); settle(page)
    button(page, 'Add an entry')
    entry = page.locator('form[aria-labelledby=bk-form-h]')
    entry.locator('select').first.select_option('OPENING_BALANCE')
    entry.get_by_label('Amount').fill('2500')
    entry.get_by_label('Date').fill('2026-04-01')
    entry.get_by_label('What it was for').fill('balance brought forward')
    entry.get_by_role('button', name='Save').click()
    step_up(page, state)
    page.wait_for_selector('main >> text=₹2,500.00 held', timeout=15000)
    page.get_by_role('row', name=re.compile('^Cash')).get_by_role('button', name='Open statement').click()
    page.wait_for_selector('main >> text=Counter cash received', timeout=15000)
    with page.expect_download(timeout=90000) as got:
        page.get_by_role('button', name='Download as Excel').click()
        page.wait_for_timeout(4000)
        step_up(page, state)
    assert got.value.suggested_filename.endswith('.xlsx'), got.value.suggested_filename
    watch.problems = [p for p in watch.problems if '404' not in p and 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 P' not in p]
    expect_clean(page, watch, 'business statements')

def wait_for_price(state):
    """The price rule made by `money` starts a little in the future; an order can be priced only after that."""
    time.sleep(max(0, state.get('priceStarts', 0) + 2 - time.time()))

STAFF = {'gm': ('GENERAL_MANAGER', 'gm@kpf.test', 'E2E Manager', '9811100001'),
         'am': ('ASSISTANT_MANAGER', 'am@kpf.test', 'E2E Assistant', '9811100002'),
         'mk': ('MARKETING', 'mk@kpf.test', 'E2E Field', '9811100003')}
STAFF_PASSWORD = 'quiet orchard bicycle 2026 lantern'
NEW_PASSWORD = 'silver teapot mountain 2026 ribbon'

def mails():
    return json.load(urllib.request.urlopen(MAIL))

def mail_link(to, path, since):
    """The link in a message that arrived after `since` messages: an older mail to the same address is never used."""
    for _ in range(100):
        for m in reversed(mails()[since:]):
            found = re.search(r'https?://\S+' + path + r'\S*', m['text'])
            if to in m['to'] and found:
                return found.group(0)
        time.sleep(0.3)
    raise SystemExit(f'no mail with a {path} link for {to}')

def invite(page, watch, state, who):
    role, email, name, mobile = STAFF[who]
    page.goto(f'{WEB}/portal/users/new'); settle(page)
    page.fill('#sf-name', name); page.fill('#sf-email', email); page.fill('#sf-email-again', email); page.fill('#sf-mobile', mobile)
    page.select_option('#sf-role', value=role)
    if page.locator('#sf-reports').count() and page.locator('#sf-reports option').count() > 1:
        page.select_option('#sf-reports', index=1)
    page.locator('main form button[type=submit]').click(); settle(page)
    step_up(page, state)
    watch.problems = [p for p in watch.problems if 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 POST' not in p]
    expect_clean(page, watch, f'invite {who}')

def staff_joins(browser, who, since, state):
    """The invited person: the link from the mail, a password, the authenticator, then every page their menu shows."""
    role, email, _, _ = STAFF[who]
    context = browser.new_context(viewport={'width': 1280, 'height': 900})
    page = context.new_page(); watch = Watch(page)
    page.goto(mail_link(email, '/activate', since)); settle(page)
    page.fill('#ac-email', email); page.fill('#ac-password', STAFF_PASSWORD); page.fill('#ac-confirm', STAFF_PASSWORD)
    page.locator('main form button[type=submit], form button[type=submit]').first.click(); settle(page)
    expect_clean(page, watch, f'activate {who}')
    mine = {}
    page.goto(f'{WEB}/login')
    page.fill('#email', email); page.fill('#password', STAFF_PASSWORD)
    page.click('button[type=submit]')
    # Two-step sign-in is required for the Super Admin and General Manager; the other two roles go straight in unless it is switched on.
    needs_code = role == 'GENERAL_MANAGER'
    if needs_code:
        set_up_authenticator(page, mine)
    else:
        page.wait_for_url('**/portal')
    watch.take()
    print(f'{role} signed in')
    found = tour(page, watch, who)
    if role == 'MARKETING':
        # field staff work from a phone (PRD 7.3; GAP-08-01): every page of their menu again at phone width
        page.set_viewport_size({'width': 390, 'height': 844})
        found += tour(page, watch, f'{who}-phone')
        page.set_viewport_size({'width': 1280, 'height': 900})
    if who == 'gm' and state.pop('assistedPending', False):
        page.goto(f'{WEB}/portal'); settle(page)
        approve_customer(page, watch, mine)
        watch.take()
    # forgotten password: ask, follow the link, choose a new one, sign in with it
    page.get_by_role('button', name='Sign out').click(); settle(page)
    page.goto(f'{WEB}/forgot-password'); settle(page)
    since = len(mails())
    page.fill('#fp-email', email); page.locator('form button[type=submit]').click(); settle(page)
    page.goto(mail_link(email, '/reset-password', since)); settle(page)
    page.fill('#rp-password', NEW_PASSWORD); page.fill('#rp-confirm', NEW_PASSWORD)
    page.locator('form button[type=submit]').click(); settle(page)
    page.goto(f'{WEB}/login')
    page.fill('#email', email); page.fill('#password', NEW_PASSWORD)
    page.click('button[type=submit]')
    if needs_code:
        page.wait_for_selector('#code')
        page.fill('#code', fresh_code(mine))
        page.click('button[type=submit]')
    page.wait_for_url('**/portal')
    print(f'{role} password reset: ok')
    context.close()
    return found

IST = timezone(timedelta(hours=5, minutes=30))

def soon_and_later():
    now = datetime.now(IST)
    fmt = '%Y-%m-%dT%H:%M'
    return (now + timedelta(minutes=2)).strftime(fmt), (now + timedelta(days=30)).strftime(fmt), (now + timedelta(minutes=2)).timestamp()

def publish_from_list(page, watch, state, label):
    """Publish the draft in a list: the row button, then the confirmation panel."""
    button(page, re.compile('^Publish'))
    page.locator('main form button[type=submit]').last.click(); settle(page)
    step_up(page, state)
    page.wait_for_timeout(600)
    watch.problems = [p for p in watch.problems if '403' not in p]
    expect_clean(page, watch, label)

def offer_and_advert(page, watch, state):
    starts, ends, ready = soon_and_later()
    page.goto(f'{WEB}/portal/offers'); settle(page)
    button(page, 'New offer')
    page.fill('#off-name-en', 'Test ten percent'); page.fill('#off-name-hi', 'परीक्षण दस प्रतिशत')
    page.fill('#off-code', os.environ.get('E2E_CODE', 'TEST10')); page.select_option('#off-type', value='PERCENTAGE'); page.fill('#off-value', '10')
    page.get_by_label('Trader', exact=True).check()
    page.get_by_label(re.compile('^455001')).check()
    page.get_by_label(re.compile('Egg tray')).check()
    page.fill('#off-from', starts); page.fill('#off-until', ends)
    page.fill('#off-total', '100'); page.fill('#off-per', '1'); page.fill('#off-cap', '500'); page.select_option('#off-stack', value='EXCLUSIVE')
    button(page, 'Save'); expect_clean(page, watch, 'offer')
    publish_from_list(page, watch, state, 'offer publish')
    advert(page, watch, state, starts, ends, ready)

def advert(page, watch, state, starts, ends, ready):
    page.goto(f'{WEB}/portal/advertisements'); settle(page)
    button(page, 'Create advert')
    page.set_input_files('#ad-picture', str(ROOT / 'apps/web/app/icon.png'))
    page.wait_for_selector('img.banner-preview')
    page.fill('#ad-title-en', 'Test banner'); page.fill('#ad-title-hi', 'परीक्षण बैनर')
    page.fill('#ad-cta-en', 'See offers'); page.fill('#ad-cta-hi', 'ऑफ़र देखें')
    page.select_option('#ad-dest-type', value='PRODUCT')
    page.get_by_label(re.compile('Egg tray')).last.check()
    page.get_by_label('Trader', exact=True).check()
    page.get_by_label(re.compile('^455001')).check()
    page.fill('#ad-from', starts); page.fill('#ad-until', ends)
    button(page, 'Save'); expect_clean(page, watch, 'advert')
    publish_from_list(page, watch, state, 'advert publish')
    button(page, re.compile('^View'))
    button(page, 'Preview as a customer')
    page.wait_for_selector('#ad-preview img.banner-preview')
    expect_clean(page, watch, 'advert preview')
    state['offerStarts'] = ready

def answer_ticket(page, watch, state):
    page.goto(f'{WEB}/portal/tickets'); settle(page)
    page.locator('main table tbody a').first.click(); settle(page)
    page.get_by_label('Stage').select_option('In progress')
    page.wait_for_selector('text=The stage was saved.')
    expect_clean(page, watch, 'ticket stage')
    page.locator('main form textarea').first.fill('Reply from the end-to-end run.')
    button(page, 'Send reply'); expect_clean(page, watch, 'ticket reply')

def reopen_policy(page, watch, state):
    """The Super Admin lets customers reopen for 7 days and sets an escalation time (D-0278), then resolves the ticket."""
    page.goto(f'{WEB}/portal/settings'); settle(page)
    form = page.locator('form[aria-labelledby=tp-h]')
    form.locator('input[name=NORMAL_L2]').fill('48')
    form.locator('input[name=customerDays]').fill('7')
    form.get_by_role('button', name='Save').click()
    step_up(page, state)
    page.wait_for_selector('form[aria-labelledby=tp-h] [role=status]:has-text("Saved.")', timeout=15000)
    page.reload(); settle(page)
    assert page.locator('form[aria-labelledby=tp-h] input[name=customerDays]').input_value() == '7'
    page.goto(f'{WEB}/portal/tickets'); settle(page)
    page.locator('main table tbody a').first.click(); settle(page)
    button(page, 'Resolve ticket')
    page.locator('main form textarea').last.fill('Resolved in the end-to-end run.')
    button(page, 'Yes, resolve')
    watch.problems = [p for p in watch.problems if '404' not in p and 'MFA_STEP_UP' not in p and 'status of 403' not in p and '403 PATCH' not in p]
    expect_clean(page, watch, 'support policy and resolve')

def open_mail_link(browser, watch_label, path, fill):
    """A customer taps the link in the mail: the public web page, with no sign-in."""
    context = browser.new_context(viewport={'width': 390, 'height': 844})
    page = context.new_page(); watch = Watch(page)
    page.goto(mail_link('buyer', path, 0)); settle(page)
    fill(page)
    page.locator('button[type=submit], main button').first.click(); settle(page)
    expect_clean(page, watch, watch_label)
    print(page.locator('main, body').first.inner_text()[:200].replace('\n', ' | '))
    context.close()

PUBLIC_PAGES = ('/login', '/forgot-password', '/setup', '/activate', '/reset-password', '/account/reset-password',
                '/account/verify-email', '/handoff', '/legal/privacy', '/legal/account-deletion', '/legal/contact', '/no-such-page')

def signed_in_pages(browser, state, engine):
    """PRD 20.3: a full sign-in and every menu page in another engine, over https (D-0321)."""
    context = browser.new_context(viewport={'width': 1280, 'height': 900}, ignore_https_errors=True)
    page = context.new_page(); watch = Watch(page)
    sign_in(page, state, WEB_TLS)
    watch.take()
    found = tour(page, watch, engine, WEB_TLS)
    context.close()
    # A setting that was never saved answers 404, which the screen treats as "not set".
    found = [f for f in found if '404' not in f or ('/admin/settings/' not in f and 'Failed to load' not in f)]
    print(f'signed-in pages in {engine}: {"ok" if not found else f"{len(found)} problems"}')
    return not found

def public_pages(browser, engine='chrome'):
    """Pages a person can open without signing in, on a phone-sized screen: accessibility and no page errors."""
    context = browser.new_context(viewport={'width': 390, 'height': 844})
    page = context.new_page(); watch = Watch(page)
    found = []
    for path in PUBLIC_PAGES:
        watch.take()
        page.goto(f'{WEB}{path}'); settle(page)
        found += [p for p in watch.take() if 'page error' in p] + a11y(page, path)
    context.close()
    for p in found:
        print('    !', p)
    print(f'public pages in {engine}: {"ok" if not found else f"{len(found)} problems"}')
    if found:
        raise SystemExit('public pages have problems')

def engine(playwright, name):
    """'webkit' (Safari's engine), 'firefox', 'msedge' (Microsoft Edge itself) or 'chromium' (the browser the journey uses)."""
    if name == 'msedge':
        return playwright.chromium.launch(channel='msedge')
    if name == 'chromium':
        return playwright.chromium.launch(executable_path=CHROME)
    return getattr(playwright, name).launch()

def main(step):
    if step == 'wait-offer':
        time.sleep(max(0, json.loads(STATE.read_text()).get('offerStarts', 0) + 62 - time.time()))
        return
    if step == 'wait-price':
        return wait_for_price(json.loads(STATE.read_text()))
    state = json.loads(STATE.read_text()) if STATE.exists() else {}
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, args=['--disable-background-networking'])
        cookies = STATE.with_suffix('.cookies.json')
        context = browser.new_context(viewport={'width': 1280, 'height': 900},
                                      storage_state=str(cookies) if step != 'setup' and cookies.exists() else None)
        page = context.new_page()
        watch = Watch(page)
        try:
            if step == 'setup':
                first_setup(page, state)
                print('first set-up: ok; problems:', watch.take())
            elif not cookies.exists():
                sign_in(page, state)
                watch.take()
            if step == 'seed':
                places(page, watch)
                catalogue(page, watch)
            if step == 'publish':
                publish(page, watch)
            if step == 'staff':
                who = sys.argv[2]
                since = len(mails())
                invite(page, watch, state, who)
                found = staff_joins(browser, who, since, state)
                found = [f for f in found if '404 GET /bff/api/admin/settings/' not in f and 'Failed to load' not in f]
                print(f'{len(found)} problems')
                if found:
                    raise SystemExit('pages have problems for this role')
            if step == 'offers':
                offer_and_advert(page, watch, state)
            if step == 'advert':
                advert(page, watch, state, *soon_and_later())
            if step == 'answer-ticket':
                answer_ticket(page, watch, state)
            if step == 'reopen-policy':
                reopen_policy(page, watch, state)
            if step == 'customer-reset':
                def fill(pg):
                    pg.fill('#pr-password', NEW_PASSWORD); pg.fill('#pr-confirm', NEW_PASSWORD)
                open_mail_link(browser, 'customer password reset page', '/account/reset-password', fill)
            if step == 'override-rejected':
                override_rejected(page, watch, state)
            if step == 'public-pages':
                public_pages(browser)
                # PRD 20.3: these are the pages customers open from e-mail links, often on an iPhone. E2E_ENGINES="webkit firefox"
                # opens them in those engines too (they must be installed: `playwright install --with-deps webkit firefox`).
                for name in os.environ.get('E2E_ENGINES', '').split():
                    other = engine(p, name)
                    try:
                        public_pages(other, name)
                    finally:
                        other.close()
            if step == 'other-engines':
                failed = []  # every engine is tried, so one run shows everything that is wrong
                for name in os.environ.get('E2E_ENGINES', '').split():
                    other = engine(p, name)
                    try:
                        if not signed_in_pages(other, state, name):
                            failed.append(name)
                    finally:
                        other.close()
                if failed:
                    raise SystemExit(f'signed-in pages have problems in {", ".join(failed)}')
            if step == 'content':
                content(page, watch, state)
            if step == 'notices-on':
                notices_on(page, watch, state)
            if step == 'approve-customer':
                approve_customer(page, watch, state)
            if step == 'assisted':
                assisted(browser, page, watch, state)
            if step == 'account':
                account(page, watch, state)
            if step == 'approve-order':
                approve_order(page, watch, state)
            if step == 'counter-cash':
                counter_cash(page, watch, state)
            if step == 'cash-ready':
                cash_ready(page, watch, state)
            if step == 'statements':
                statements(page, watch, state)
            if step == 'books':
                books(page, watch, state)
            if step == 'live':
                go_live(page, watch)
            if step == 'money':
                price_and_stock(page, watch, state)
            if step == 'stale-sign-in':
                stale_sign_in(page, watch, state)
            if step == 'drafts':
                drafts(page, watch, state)
            if step == 'drafts-check':
                drafts_check(page, watch, state)
            if step == 'look':
                look(page, watch, *sys.argv[2:])
            if step in ('setup', 'tour'):
                found = tour(page, watch)
                # A setting that was never saved answers 404, which the screen treats as "not set".
                found = [f for f in found if '404' not in f or ('/admin/settings/' not in f and 'Failed to load' not in f)]
                print(f'{len(found)} problems')
                if found:
                    raise SystemExit('pages have problems')
        finally:
            STATE.write_text(json.dumps(state))
            context.storage_state(path=str(cookies))
            try:
                page.screenshot(path='/tmp/e2e-last.png', full_page=True, timeout=10000)
            except Exception:
                pass  # a picture for debugging must never hide the step's own result
            browser.close()

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'setup')
