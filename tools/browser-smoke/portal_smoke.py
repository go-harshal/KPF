import json, sys
from playwright.sync_api import sync_playwright
AXE = open('/tmp/axe/node_modules/axe-core/axe.min.js').read()
B = 'http://localhost:3100'
out = []
def axe(page, label):
    page.evaluate(AXE)
    r = page.evaluate("axe.run(document, {runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})")
    v = [(x['id'], x['impact'], len(x['nodes']), x['nodes'][0]['html'][:140]) for x in r['violations']]
    out.append((label, 'axe violations: %d' % len(v), v))
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 1440, 'height': 900})
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(m.text + ' @ ' + m.location.get('url','')) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(B + '/portal'); out.append(('portal signed out redirects to', page.url, []))
    axe(page, 'login light')
    page.screenshot(path='/tmp/shot_login_light.png')
    # wrong password
    page.fill('#email', 'a@b.test'); page.fill('#password', 'bad'); page.click('button[type=submit]')
    page.wait_for_selector('.form-error:not([hidden])')
    page.wait_for_timeout(200)
    out.append(('wrong password message', page.inner_text('.form-error'), ['focus is on the message: ' + str(page.evaluate("document.activeElement.classList.contains('form-error')"))]))
    # mfa
    page.fill('#password', 'mfa'); page.click('button[type=submit]')
    page.wait_for_selector('#code')
    out.append(('mfa step focus', page.evaluate("document.activeElement.id"), []))
    page.fill('#code', '000000'); page.click('button[type=submit]')
    page.wait_for_selector('.form-error:not([hidden])')
    out.append(('wrong code message', page.inner_text('.form-error'), []))
    page.fill('#code', '123456'); page.click('button[type=submit]')
    page.wait_for_url(B + '/portal')
    out.append(('after mfa url', page.url, []))
    cookies = {c['name']: c for c in ctx.cookies()}
    out.append(('cookies', {k: {'httpOnly': v['httpOnly'], 'secure': v['secure'], 'sameSite': v['sameSite']} for k, v in cookies.items()}, []))
    out.append(('js can read session cookie?', page.evaluate("document.cookie.includes('kpf_admin=')"), []))
    out.append(('js can read csrf cookie?', page.evaluate("document.cookie.includes('kpf_csrf=')"), []))
    out.append(('menu', page.eval_on_selector_all('.nav__link', 'els=>els.map(e=>e.innerText.replace(/\\n/g," "))')[:6], []))
    page.wait_for_selector('.kpi')
    out.append(('dashboard cards', page.eval_on_selector_all('.kpi', 'els=>els.map(e=>e.innerText.replace(/\\n/g," = "))'), []))
    out.append(('queue', page.eval_on_selector_all('.queue li', 'els=>els.map(e=>e.innerText.replace(/\\n/g," = "))'), []))
    out.append(('trend bars drawn', page.locator('svg.trend rect').count(), []))
    out.append(('trend svg label', page.get_attribute('svg.trend', 'aria-label'), []))
    page.click('summary')
    out.append(('trend table rows', page.locator('#trend-h ~ details tbody tr').count(), []))
    out.append(('recent orders', page.eval_on_selector_all('#recent-h ~ .table-wrap tbody tr', 'els=>els.map(e=>e.innerText.replace(/\\t/g," | "))'), []))
    out.append(('dashboard period line', page.inner_text('.table-note >> nth=0'), []))
    page.locator('.filters select').select_option('TODAY')
    page.wait_for_function("document.querySelector('.kpis') && document.querySelectorAll('.kpi__value')[1].innerText==='₹0.00'")
    out.append(('range TODAY net value', page.locator('.kpi__value').nth(1).inner_text(), []))
    page.locator('.filters select').select_option('CUSTOM')
    page.fill('input[type=date] >> nth=0', '2024-01-01'); page.fill('input[type=date] >> nth=1', '2026-12-10')
    page.click('text=Apply'); page.wait_for_selector('.form-error:not([hidden])')
    out.append(('custom range over 400 days', page.inner_text('.form-error'), []))
    page.fill('input[type=date] >> nth=0', '2026-12-01'); page.click('text=Apply'); page.wait_for_selector('.kpi')
    out.append(('custom range ok', page.inner_text('.table-note >> nth=0'), []))
    page.locator('.filters select').first.select_option('MONTH'); page.wait_for_selector('.kpi')
    axe(page, 'portal home light')
    page.screenshot(path='/tmp/shot_portal_light.png')
    # users page
    page.click('text=Staff users'); page.wait_for_selector('table')
    out.append(('users rows first page', page.locator('tbody tr').count(), []))
    page.click('text=Load more'); page.wait_for_function("document.querySelectorAll('tbody tr').length>25")
    out.append(('users rows after load more', page.locator('tbody tr').count(), []))
    out.append(('load more still shown?', page.locator('text=Load more').count(), []))
    axe(page, 'users light')
    page.screenshot(path='/tmp/shot_users_light.png', full_page=False)
    page.select_option('select >> nth=2', 'MARKETING') if False else None
    page.locator('.filters select').first.select_option('MARKETING')
    page.wait_for_function("document.querySelector('.table-note').innerText.startsWith('Showing')")
    out.append(('rows for Marketing filter', page.locator('tbody tr').count(), []))
    # dark + hindi
    page.locator('.prefs select').nth(1).select_option('dark')
    page.wait_for_timeout(300)
    axe(page, 'users dark')
    page.screenshot(path='/tmp/shot_users_dark.png')
    page.locator('.prefs select').nth(0).select_option('hi'); page.wait_for_timeout(1200)
    out.append(('hindi heading', page.inner_text('h1'), []))
    axe(page, 'users dark hindi')
    page.screenshot(path='/tmp/shot_users_hi_dark.png')
    # mobile
    m = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    m.add_cookies(ctx.cookies())
    mp = m.new_page(); mp.goto(B + '/portal/users'); mp.wait_for_selector('table')
    out.append(('mobile horizontal page scroll?', mp.evaluate("document.documentElement.scrollWidth>window.innerWidth"), []))
    out.append(('mobile menu collapsed (links visible)?', mp.locator('.nav__link:visible').count(), []))
    mp.click('.menu-toggle'); out.append(('mobile menu open: aria-expanded / visible links', (mp.get_attribute('.menu-toggle','aria-expanded'), mp.locator('.nav__link:visible').count()), []))
    mp.locator('.nav__link').first.click(); mp.wait_for_url(B+'/portal')
    try:
        mp.wait_for_function("[...document.querySelectorAll('.nav__link')].every(e=>e.offsetParent===null)", timeout=3000)
        closed = 'closed'
    except Exception:
        closed = 'STILL OPEN after 3 s'
    out.append(('menu closes after choosing', closed, []))
    mp.goto(B + '/portal/users'); mp.wait_for_selector('table')
    axe(mp, 'users mobile')
    mp.screenshot(path='/tmp/shot_users_mobile.png')
    out.append(('desktop: toggle hidden, menu visible', (page.locator('.menu-toggle').is_visible(), page.locator('.nav__link:visible').count()>5), []))
    # sign out
    page.locator('text=साइन आउट').click(); page.wait_for_url(B + '/login')
    out.append(('after sign out', page.url, []))
    page.goto(B + '/portal'); out.append(('portal after sign out', page.url, []))
    out.append(('console errors', errors[:5], []))
    br.close()
for label, val, extra in out:
    print(label, '=>', val)
    for e in extra: print('    ', e)
