# Browser check of staff password recovery (D-0189) against the stand-in API. Output prints at the end.
import re
from playwright.sync_api import sync_playwright
AXE = open('/tmp/axe/node_modules/axe-core/axe.min.js').read()
B = 'http://localhost:3100'
GOOD = 'A' * 43
WEAK = 'W' * 43
PAUSE = 'S' * 43
FAULT = 'N' * 43
out = []
def axe(page, label):
    page.evaluate(AXE)
    r = page.evaluate("axe.run(document, {runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})")
    v = [(x['id'], x['impact'], len(x['nodes']), x['nodes'][0]['html'][:100], x['nodes'][0]['any'][0]['message'][:160] if x['nodes'][0]['any'] else '') for x in r['violations']]
    out.append((label, 'axe violations: %d' % len(v), v))
def focus_role(page): return page.evaluate("document.activeElement.getAttribute('role')")
def overflow(page): return 'page overflows sideways: ' + str(page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"))
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 1440, 'height': 900})
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    # ---- the sign-in page offers the way in, and a keyboard can reach it
    page.goto(B + '/login'); page.wait_for_selector('#email')
    link = page.get_by_role('link', name='Forgot your password?')
    out.append(('sign-in: forgot link', link.get_attribute('href'), []))
    page.fill('#password', 'x'); page.keyboard.press('Tab')
    out.append(('sign-in: tab order password -> sign in -> forgot link', [page.evaluate("document.activeElement.textContent"), (page.keyboard.press('Tab'), page.evaluate("document.activeElement.textContent"))[1]], []))
    axe(page, 'sign-in page')
    link.click(); page.wait_for_selector('#fp-email')
    out.append(('forgot page', page.inner_text('main').replace('\n', ' | '), ['address: ' + page.url]))
    axe(page, 'forgot page')
    # ---- empty and bad addresses are named, with focus on the message
    page.get_by_role('button', name='Send me a reset link').click(); page.wait_for_selector('.reasons')
    out.append(('empty: problems', [li.inner_text() for li in page.locator('.reasons li').all()], ['focus on the message: ' + str(focus_role(page) == 'alert'), 'email marked invalid: ' + str(page.get_by_label('E-mail address of your account').get_attribute('aria-invalid'))]))
    axe(page, 'forgot page with a problem')
    page.get_by_label('E-mail address of your account').fill('not an address'); page.get_by_role('button', name='Send me a reset link').click()
    out.append(('bad address: still a problem', [li.inner_text() for li in page.locator('.reasons li').all()], []))
    page.locator('.reasons a').first.click()
    out.append(('problem link focuses the field', page.evaluate("document.activeElement.id"), []))
    # ---- the three refusals the stand-in can make
    for email, label in [('slow@b.test', 'pause of 42 seconds'), ('many@b.test', 'pause of half an hour'), ('down@b.test', 'server fault')]:
        page.get_by_label('E-mail address of your account').fill(email); page.get_by_role('button', name='Send me a reset link').click()
        page.wait_for_selector('.form-error p')
        out.append(('forgot: ' + label, page.inner_text('.form-error'), ['form still there: ' + str(page.locator('#fp-email').count() == 1), 'focus on the message: ' + str(focus_role(page) == 'alert')]))
    # ---- success: the same words for a stranger and for a real address
    page.get_by_label('E-mail address of your account').fill('  Nobody@B.test  '); page.get_by_role('button', name='Send me a reset link').click()
    page.wait_for_selector('text=Check your e-mail')
    out.append(('forgot: sent', page.inner_text('main').replace('\n', ' | '), ['focus on heading: ' + str(page.evaluate("document.activeElement.tagName=='H2'")), 'cookies: ' + str([c['name'] for c in ctx.cookies()])]))
    axe(page, 'forgot page after sending')
    page.get_by_role('button', name='Use a different address').click(); page.wait_for_selector('#fp-email')
    out.append(('forgot: different address', 'form back; the box is empty: ' + str(page.get_by_label('E-mail address of your account').input_value() == ''), []))
    page.get_by_label('E-mail address of your account').fill('staff1@example.test'); page.get_by_role('button', name='Send me a reset link').click()
    page.wait_for_selector('text=Check your e-mail')
    out.append(('forgot: back to sign in link', page.get_by_role('link', name='Back to sign in').get_attribute('href'), []))
    # ---- the reset page, as a person with no session
    new = ctx.browser.new_context(viewport={'width': 1440, 'height': 900})
    rp = new.new_page(); rp.on('pageerror', lambda e: errors.append('reset page: ' + str(e)))
    rp.goto(B + '/reset-password'); rp.wait_for_selector('text=This page needs the link from your e-mail')
    out.append(('reset: no link', rp.inner_text('main').replace('\n', ' | '), ['ask link: ' + str(rp.get_by_role('link', name='Ask for a new link').get_attribute('href')), 'focus on heading: ' + str(rp.evaluate("document.activeElement.tagName=='H2'"))]))
    axe(rp, 'reset page without a link')
    rp.goto(B + '/reset-password#token=' + GOOD); rp.wait_for_selector('#rp-password')
    out.append(('reset: address bar cleaned of the token', rp.url, ['history length ' + str(rp.evaluate('history.length')), 'no e-mail box: ' + str(rp.get_by_label('E-mail', exact=False).count() == 0)]))
    axe(rp, 'reset form')
    rp.get_by_role('button', name='Save new password').click(); rp.wait_for_selector('.reasons')
    out.append(('reset: empty form', [li.inner_text() for li in rp.locator('.reasons li').all()], ['focus on the message: ' + str(focus_role(rp) == 'alert')]))
    axe(rp, 'reset form with a problem')
    rp.get_by_label('New password', exact=True).fill('a long enough pass phrase'); rp.get_by_label('Type the new password again').fill('a different phrase!!')
    rp.get_by_role('button', name='Save new password').click(); rp.wait_for_selector('.reasons')
    out.append(('reset: passwords differ', [li.inner_text() for li in rp.locator('.reasons li').all()], []))
    rp.locator('.reasons a').first.click()
    out.append(('reset: problem link keeps the form and focuses the field', rp.evaluate("document.activeElement.id"), ['form still there: ' + str(rp.locator('#rp-password').count() == 1)]))
    rp.get_by_label('Type the new password again').fill('a long enough pass phrase')
    rp.get_by_role('button', name='Save new password').click(); rp.wait_for_selector('text=Your password was changed')
    out.append(('reset: done', rp.inner_text('main').replace('\n', ' | '), ['sign-in link: ' + str(rp.get_by_role('link', name='Go to sign in').get_attribute('href')), 'focus on heading: ' + str(rp.evaluate("document.activeElement.tagName=='H2'")), 'cookies: ' + str([c['name'] for c in new.cookies()])]))
    axe(rp, 'reset done')
    # the same link a second time: dead, and a new one is offered
    rp.goto('about:blank'); rp.goto(B + '/reset-password#token=' + GOOD); rp.wait_for_selector('#rp-password')
    rp.get_by_label('New password', exact=True).fill('another long phrase here'); rp.get_by_label('Type the new password again').fill('another long phrase here')
    rp.get_by_role('button', name='Save new password').click(); rp.wait_for_selector('text=This link cannot be used')
    out.append(('reset: link used twice', rp.inner_text('main').replace('\n', ' | '), ['ask link: ' + str(rp.get_by_role('link', name='Ask for a new link').get_attribute('href')), 'focus on heading: ' + str(rp.evaluate("document.activeElement.tagName=='H2'"))]))
    axe(rp, 'reset dead link')
    # a made-up link is refused the same way
    rp.goto('about:blank'); rp.goto(B + '/reset-password#token=' + 'Z' * 43); rp.wait_for_selector('#rp-password')
    rp.get_by_label('New password', exact=True).fill('another long phrase here'); rp.get_by_label('Type the new password again').fill('another long phrase here')
    rp.get_by_role('button', name='Save new password').click(); rp.wait_for_selector('text=This link cannot be used')
    out.append(('reset: made-up link', rp.inner_text('h2'), []))
    # a password the server refuses leaves the form and the link usable
    rp.goto('about:blank'); rp.goto(B + '/reset-password#token=' + WEAK); rp.wait_for_selector('#rp-password')
    rp.get_by_label('New password', exact=True).fill('kunalpoultryfarms'); rp.get_by_label('Type the new password again').fill('kunalpoultryfarms')
    rp.get_by_role('button', name='Save new password').click(); rp.wait_for_selector('.form-error:has-text("too easy to guess")')
    out.append(('reset: weak password', rp.inner_text('.form-error'), ['form still there: ' + str(rp.locator('#rp-password').count() == 1), 'focus on the message: ' + str(focus_role(rp) == 'alert')]))
    rp.get_by_role('button', name='Save new password').click()
    out.append(('reset: weak password, second try goes to the server again', 'still on the form: ' + str(rp.locator('#rp-password').count() == 1), []))
    # a pause and a server fault
    for tok, label in [(PAUSE, 'pause (429)'), (FAULT, 'server fault (500)')]:
        rp.goto('about:blank'); rp.goto(B + '/reset-password#token=' + tok); rp.wait_for_selector('#rp-password')
        rp.get_by_label('New password', exact=True).fill('another long phrase here'); rp.get_by_label('Type the new password again').fill('another long phrase here')
        rp.get_by_role('button', name='Save new password').click(); rp.wait_for_selector('.form-error p')
        out.append(('reset: ' + label, rp.inner_text('.form-error'), ['form still there: ' + str(rp.locator('#rp-password').count() == 1)]))
    # a token that cannot be a token is treated as no link at all
    rp.goto('about:blank'); rp.goto(B + '/reset-password#token=short'); rp.wait_for_selector('text=This page needs the link from your e-mail')
    out.append(('reset: bad token shape', 'treated as no link; address bar: ' + rp.url, []))
    # a link pasted into the tab that already shows the page (only the part after # changes, so nothing reloads)
    rp.goto(B + '/reset-password#token=' + WEAK); rp.wait_for_selector('#rp-password')
    out.append(('reset: link pasted into the open page', 'form shown; address bar: ' + rp.url, []))
    # ---- Hindi, narrow
    new.add_cookies([{'name': 'kpf_lang', 'value': 'hi', 'url': B}])
    rp.set_viewport_size({'width': 390, 'height': 800}); rp.goto('about:blank'); rp.goto(B + '/reset-password#token=' + GOOD); rp.wait_for_selector('#rp-password')
    out.append(('hindi: reset form', rp.inner_text('main').replace('\n', ' | '), [overflow(rp)]))
    axe(rp, 'reset form hindi narrow')
    rp.get_by_role('button', name='नया पासवर्ड सहेजें').click(); rp.wait_for_selector('.reasons')
    out.append(('hindi: reset problems', [li.inner_text() for li in rp.locator('.reasons li').all()], [overflow(rp)]))
    axe(rp, 'reset form with a problem hindi narrow')
    rp.goto('about:blank'); rp.goto(B + '/reset-password'); rp.wait_for_selector('h2')
    out.append(('hindi: reset no link', rp.inner_text('main').replace('\n', ' | '), [overflow(rp)]))
    axe(rp, 'reset no link hindi narrow')
    rp.goto(B + '/forgot-password'); rp.wait_for_selector('#fp-email')
    out.append(('hindi: forgot form', rp.inner_text('main').replace('\n', ' | '), [overflow(rp)]))
    axe(rp, 'forgot form hindi narrow')
    rp.get_by_label('आपके खाते का ईमेल पता').fill('slow@b.test'); rp.get_by_role('button', name='मुझे रीसेट लिंक भेजें').click(); rp.wait_for_selector('.form-error p')
    out.append(('hindi: forgot pause', rp.inner_text('.form-error'), [overflow(rp)]))
    rp.get_by_label('आपके खाते का ईमेल पता').fill('many@b.test'); rp.get_by_role('button', name='मुझे रीसेट लिंक भेजें').click(); page_wait = rp.wait_for_function("document.querySelector('.form-error p') && document.querySelector('.form-error p').textContent.includes('मिनट')")
    out.append(('hindi: forgot long pause', rp.inner_text('.form-error'), []))
    rp.get_by_label('आपके खाते का ईमेल पता').fill('nobody@b.test'); rp.get_by_role('button', name='मुझे रीसेट लिंक भेजें').click(); rp.wait_for_selector('h2:has-text("अपना ईमेल देखें")')
    out.append(('hindi: forgot sent', rp.inner_text('main').replace('\n', ' | '), [overflow(rp)]))
    axe(rp, 'forgot sent hindi narrow')
    ctx.add_cookies([{'name': 'kpf_lang', 'value': 'hi', 'url': B}])
    page.set_viewport_size({'width': 390, 'height': 800}); page.goto(B + '/login'); page.wait_for_selector('#email')
    out.append(('hindi: sign-in link', page.get_by_role('link', name='पासवर्ड भूल गए?').count(), [overflow(page)]))
    axe(page, 'sign-in page hindi narrow')
    out.append(('page errors', errors[:5], []))
    br.close()
for label, val, extra in out:
    print(label, '=>', val)
    for e in extra: print('    ', e)
