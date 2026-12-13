# Browser check of the first-time Super Admin set-up (/setup): claim, authenticator key, confirm code, recovery codes.
# Uses its own short run against the stand-in API (see README). Output prints at the end.
from playwright.sync_api import sync_playwright
AXE = open('/tmp/axe/node_modules/axe-core/axe.min.js').read()
B = 'http://localhost:3100'
out = []
def axe(page, label):
    page.evaluate(AXE)
    r = page.evaluate("axe.run(document, {runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})")
    v = [(x['id'], x['impact'], len(x['nodes']), x['nodes'][0]['html'][:140]) for x in r['violations']]
    out.append((label, 'axe violations: %d' % len(v), v))
GOOD = 'X' * 40
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 1440, 'height': 900})
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(B + '/setup'); page.wait_for_selector('#fs-email')
    out.append(('claim: heading focus', page.evaluate("document.activeElement.tagName + ':' + document.activeElement.innerText"), []))
    axe(page, 'claim form')
    # empty form: every problem listed, focus on the message
    page.click('button[type=submit]'); page.wait_for_selector('.form-error')
    page.wait_for_timeout(200)
    out.append(('claim: empty form problems', page.eval_on_selector_all('.form-error li', 'els=>els.map(e=>e.innerText)'), ['focus on message: ' + str(page.evaluate("document.activeElement.classList.contains('form-error')"))]))
    axe(page, 'claim with problems')
    # wrong token
    page.fill('#fs-email', 'owner@example.test'); page.fill('#fs-token', 'Y' * 40); page.fill('#fs-password', 'a-long-passphrase-1'); page.fill('#fs-confirm', 'a-long-passphrase-1'); page.fill('#fs-device', 'Test laptop')
    page.click('button[type=submit]'); page.wait_for_function("document.querySelector('.form-error p')")
    out.append(('claim: wrong token', page.inner_text('.form-error'), []))
    out.append(('claim: refused claim sets no session cookie', [c['name'] for c in ctx.cookies()], []))
    # password refused by the server
    page.fill('#fs-token', 'W' * 40); page.click('button[type=submit]'); page.wait_for_function("document.querySelector('.form-error p')?.innerText.includes('too easy')")
    out.append(('claim: password refused', page.inner_text('.form-error'), []))
    # good claim
    page.fill('#fs-token', GOOD); page.click('button[type=submit]'); page.wait_for_selector('text=Show my setup key')
    out.append(('after claim: cookies', {c['name']: c['httpOnly'] for c in ctx.cookies()}, []))
    out.append(('after claim: token not in page', 'SECRETTOKEN' in page.content(), []))
    out.append(('enrol: heading focus', page.evaluate("document.activeElement.innerText"), []))
    axe(page, 'enrol step')
    page.click('text=Show my setup key'); page.wait_for_selector('[data-testid=setup-key]')
    out.append(('confirm: key shown in groups', page.inner_text('[data-testid=setup-key]'), []))
    out.append(('confirm: heading focus', page.evaluate("document.activeElement.innerText"), []))
    axe(page, 'confirm step')
    page.fill('#fs-code', '000000'); page.click('button[type=submit]'); page.wait_for_function("document.querySelector('.form-error p')")
    out.append(('confirm: wrong code', page.inner_text('.form-error'), []))
    page.fill('#fs-code', '123456'); page.click('button[type=submit]'); page.wait_for_selector('ol.recovery-codes')
    out.append(('codes: count', page.locator('ol.recovery-codes li').count(), []))
    out.append(('codes: setup key gone from page', 'JBSW' in page.content(), []))
    out.append(('codes: finish disabled until saved', page.get_by_role('button', name='Continue to the portal').is_disabled(), []))
    axe(page, 'codes step')
    with page.expect_download() as dl:
        page.click('text=Download as a text file')
    out.append(('codes: file name', dl.value.suggested_filename, []))
    page.check('input[type=checkbox]')
    out.append(('codes: finish enabled after tick', page.get_by_role('button', name='Continue to the portal').is_disabled(), []))
    page.get_by_role('button', name='Continue to the portal').click(); page.wait_for_url(B + '/portal')
    out.append(('finish goes to', page.url, []))
    # Hindi, dark, narrow
    ctx.add_cookies([{'name': 'kpf_lang', 'value': 'hi', 'url': B}])
    page.set_viewport_size({'width': 390, 'height': 800})
    page.goto(B + '/setup'); page.wait_for_selector('#fs-email')
    out.append(('hindi claim heading', page.inner_text('h2'), []))
    out.append(('narrow: horizontal overflow', page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"), []))
    axe(page, 'claim hindi narrow')
    # sign-in with an account that has no authenticator yet goes on to the set-up
    ctx.add_cookies([{'name': 'kpf_lang', 'value': 'en', 'url': B}])
    page.goto(B + '/login'); page.fill('#email', 'a@b.test'); page.fill('#password', 'setup'); page.click('button[type=submit]')
    page.wait_for_url(B + '/setup/authenticator')
    page.wait_for_selector('text=Show my setup key')
    out.append(('login with no authenticator goes to', page.url, []))
    out.append(('console errors', errors[:5], []))
    br.close()
for label, val, extra in out:
    print(label, '=>', val)
    for e in extra: print('    ', e)
