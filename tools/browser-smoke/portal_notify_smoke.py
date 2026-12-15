# Browser check of the notifications set-up screen (D-0184), against the stand-in API. Output prints at the end.
from playwright.sync_api import sync_playwright
AXE = open('/tmp/axe/node_modules/axe-core/axe.min.js').read()
B = 'http://localhost:3100'
out = []
def axe(page, label):
    page.evaluate(AXE)
    r = page.evaluate("axe.run(document, {runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})")
    v = [(x['id'], x['impact'], len(x['nodes']), x['nodes'][0]['html'][:100], x['nodes'][0]['any'][0]['message'][:200]) for x in r['violations']]
    out.append((label, 'axe violations: %d' % len(v), v))
def msg(page): return page.inner_text('[role=alert] p, .notice p') if page.locator('[role=alert] p, .notice p').count() else ''
def stepup(page):
    page.wait_for_selector('text=Confirm it is you'); page.get_by_label('Authenticator or recovery code').fill('123 456'); page.get_by_role('button', name='Confirm and continue').click()
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 1440, 'height': 900})
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(B + '/login'); page.fill('#email', 'a@b.test'); page.fill('#password', 'x'); page.click('button[type=submit]'); page.wait_for_url(B + '/portal')
    page.goto(B + '/portal/notifications'); page.wait_for_selector('#nt-body')
    out.append(('menu entry', page.locator('nav a[href="/portal/notifications"]').count(), []))
    axe(page, 'screen open')
    out.append(('state before writing', page.locator('strong').nth(1).inner_text(), []))
    # wrong detail is explained before saving
    page.fill('#nt-body', 'Pay {{amount}}'); page.wait_for_timeout(100)
    out.append(('unsafe detail', page.inner_text('.reasons'), []))
    page.get_by_role('button', name='Save draft').click(); page.wait_for_selector('[role=alert] p')
    out.append(('save refused locally', msg(page), []))
    # suggested wording then save and publish, English and Hindi, in-app
    for lang in ['English', 'Hindi']:
        page.get_by_role('combobox', name='Language').last.select_option(label=lang)
        page.get_by_role('combobox', name='Event', exact=True).select_option(label='Account approved')
        page.get_by_role('button', name='Use suggested wording').click()
        page.get_by_role('button', name='Save draft').click(); page.wait_for_function("document.querySelector('.notice p')?.innerText.includes('Draft saved')")
        out.append((lang + ' draft', page.inner_text('.notice p'), [page.locator('strong').nth(1).inner_text()]))
        out.append((lang + ' publish disabled while unsaved edits', page.get_by_role('button', name='Publish').is_disabled(), []))
        page.get_by_role('button', name='Publish').click(); page.wait_for_function("document.querySelector('.notice p')?.innerText.includes('Published')")
        out.append((lang + ' state after publish', page.locator('strong').nth(1).inner_text(), []))
    page.get_by_role('combobox', name='Language').last.select_option(label='English'); out.append(('body shows saved text again', page.input_value('#nt-body')[:30], []))
    axe(page, 'wording saved')
    # routing: switch on an event whose email text is not published -> refused with where
    row = 'Account approved'
    page.get_by_label(row + ': E-mail').check(); page.get_by_label(row + ': On').check()
    page.get_by_role('button', name='Save channels').click(); page.wait_for_function("document.querySelector('.form-error p')")
    out.append(('routing refused', page.inner_text('.form-error'), ['focus on message: ' + str(page.evaluate("document.activeElement.classList.contains('form-error')"))]))
    page.get_by_label(row + ': E-mail').uncheck(); page.get_by_label(row + ': In the app').check()
    page.get_by_role('button', name='Save channels').click(); page.wait_for_function("document.querySelector('.notice p')?.innerText.includes('Channels saved')")
    out.append(('routing saved', page.inner_text('.notice p'), [str(page.get_by_role('button', name='Save channels').is_disabled())]))
    # providers: save sender, switch on refused (no credentials), step-up asked each time
    page.get_by_label('Sender name or reference').first.fill('farm-push')
    page.get_by_role('button', name='Save provider').first.click(); stepup(page)
    page.wait_for_function("document.querySelector('.notice p')?.innerText.includes('Provider saved')")
    out.append(('provider saved after step-up', page.inner_text('.notice p'), []))
    page.get_by_label('Provider is on').first.check(); page.get_by_role('button', name='Save provider').first.click(); stepup(page)
    page.wait_for_function("document.querySelector('.form-error p')?.innerText.includes('credentials')")
    out.append(('provider on refused', page.inner_text('.form-error'), []))
    axe(page, 'all three sections')
    # Hindi narrow
    ctx.add_cookies([{'name': 'kpf_lang', 'value': 'hi', 'url': B}])
    page.set_viewport_size({'width': 390, 'height': 800}); page.goto(B + '/portal/notifications'); page.wait_for_selector('#nt-body')
    out.append(('hindi heading', page.inner_text('h1'), []))
    out.append(('narrow: page overflows sideways', page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"), []))
    axe(page, 'hindi narrow')
    out.append(('page errors', errors[:5], []))
    br.close()
for label, val, extra in out:
    print(label, '=>', val)
    for e in extra: print('    ', e)
