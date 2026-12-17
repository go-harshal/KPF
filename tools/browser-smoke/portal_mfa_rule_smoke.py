# Browser check of the two-step verification switch on the staff account page (D-0190) against the stand-in API. Output prints at the end.
# Signed in as Super Admin (the only role the stand-in can be). What other roles are shown is proven by the unit tests and the database tests.
import urllib.request
from playwright.sync_api import sync_playwright
AXE = open('/tmp/axe/node_modules/axe-core/axe.min.js').read()
B = 'http://localhost:3100'
out = []
def axe(page, label):
    page.evaluate(AXE)
    r = page.evaluate("axe.run(document, {runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})")
    v = [(x['id'], x['impact'], len(x['nodes']), x['nodes'][0]['html'][:100], x['nodes'][0]['any'][0]['message'][:160] if x['nodes'][0]['any'] else '') for x in r['violations']]
    out.append((label, 'axe violations: %d' % len(v), v))
def stepup(page):
    page.wait_for_selector('text=Confirm it is you'); page.get_by_label('Authenticator or recovery code').fill('123 456'); page.get_by_role('button', name='Confirm and continue').click()
def fact(page, label):
    return page.locator('dl.facts .fact:has(dt:text-is("%s")) dd' % label).inner_text()
def buttons(page):
    return page.locator('.actions button').all_inner_texts()
def overflow(page):
    return 'page overflows sideways: ' + str(page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"))
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 1440, 'height': 900})
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(B + '/login'); page.fill('#email', 'a@b.test'); page.fill('#password', 'x'); page.click('button[type=submit]'); page.wait_for_url(B + '/portal')

    # ---- an Assistant Manager with no rule: the state is shown in words and the switch is offered
    page.goto(B + '/portal/users/u10'); page.wait_for_selector('dl.facts')
    out.append(('AM, no rule: fact', fact(page, 'Two-step verification'), []))
    out.append(('AM, no rule: buttons', buttons(page), []))
    axe(page, 'staff page, rule off')

    # ---- the form asks for a reason, names the problem, and says what will happen
    page.get_by_role('button', name='Require two-step verification').click(); page.wait_for_selector('#ud-act-h')
    out.append(('on: panel', page.inner_text('.panel').replace('\n', ' | '), ['focus on heading: ' + str(page.evaluate("document.activeElement.id=='ud-act-h'"))]))
    page.locator('.panel').get_by_role('button', name='Require two-step verification').click(); page.wait_for_selector('[role=alert] .reasons li')
    out.append(('on: empty reason', page.locator('[role=alert] .reasons li').all_inner_texts(), []))
    axe(page, 'switch-on form with a problem')
    page.get_by_label('Reason').fill('Office policy: staff who see customer data use an authenticator')
    page.locator('.panel').get_by_role('button', name='Require two-step verification').click(); stepup(page)
    page.wait_for_selector('text=is now required for this person')
    out.append(('on: message', page.inner_text('.table-note'), []))
    out.append(('on: fact', fact(page, 'Two-step verification'), []))
    out.append(('on: buttons', buttons(page), []))
    axe(page, 'staff page, rule on, no authenticator yet')

    # ---- the next edit carries the new version (the answer had no ETag header): it must be accepted, not refused as stale
    page.get_by_role('button', name='Edit', exact=True).click(); page.wait_for_selector('#ud-edit-h')
    page.locator('form.panel input[type=text]').first.fill('Staff Person Ten Edited'); page.get_by_role('button', name='Save changes').click()
    page.wait_for_selector('text=The changes were saved')
    out.append(('edit after the switch', page.inner_text('.table-note'), ['fact still there: ' + fact(page, 'Two-step verification')]))

    # ---- the person sets an authenticator up: it is required and set up, so it cannot be switched off until reset
    urllib.request.urlopen('http://127.0.0.1:3999/__test/enroll?id=u10').read()
    page.goto('about:blank'); page.goto(B + '/portal/users/u10'); page.wait_for_selector('dl.facts')
    out.append(('enrolled: fact', fact(page, 'Two-step verification'), []))
    out.append(('enrolled: buttons', buttons(page), []))
    out.append(('enrolled: note', page.locator('p.table-note').all_inner_texts(), []))
    axe(page, 'staff page, rule on and authenticator set up')

    # ---- resetting the authenticator reads the account again, so the page returns to "not set up" and offers the switch
    page.get_by_role('button', name='Reset two-step verification').first.click(); page.wait_for_selector('#ud-act-h')
    page.get_by_label('Reason').fill('Phone replaced'); page.locator('.panel').get_by_role('button', name='Reset two-step verification').click(); stepup(page)
    page.wait_for_selector('text=Two-step verification was reset')
    page.wait_for_function("document.body.innerText.includes('authenticator not set up yet')")
    out.append(('after reset: fact', fact(page, 'Two-step verification'), []))
    out.append(('after reset: buttons', buttons(page), []))

    # ---- switch it off (same page, no reload)
    page.get_by_role('button', name='Stop requiring two-step verification').click(); page.wait_for_selector('#ud-act-h')
    out.append(('off: panel help', page.inner_text('.panel p'), []))
    page.get_by_label('Reason').fill('Decided against it'); page.locator('.panel').get_by_role('button', name='Stop requiring two-step verification').click(); stepup(page)
    page.wait_for_selector('text=is no longer required for this person')
    out.append(('off: message', page.inner_text('.table-note'), []))
    out.append(('off: fact', fact(page, 'Two-step verification'), []))
    out.append(('off: buttons', buttons(page), []))

    # ---- a refusal the page could not know about: the person set an authenticator up after the page was opened
    page.get_by_role('button', name='Require two-step verification').click(); page.wait_for_selector('#ud-act-h')
    page.get_by_label('Reason').fill('Policy again'); page.locator('.panel').get_by_role('button', name='Require two-step verification').click(); stepup(page)
    page.wait_for_selector('text=is now required for this person')
    urllib.request.urlopen('http://127.0.0.1:3999/__test/enroll?id=u10').read()
    page.get_by_role('button', name='Stop requiring two-step verification').click(); page.wait_for_selector('#ud-act-h')
    page.get_by_label('Reason').fill('Trying to switch it off'); page.locator('.panel').get_by_role('button', name='Stop requiring two-step verification').click(); stepup(page)
    page.wait_for_selector('p.form-error:has-text("authenticator set up")')
    out.append(('refused: still enrolled', page.inner_text('p.form-error'), ['role alert: ' + str(page.locator('p.form-error').get_attribute('role'))]))
    axe(page, 'staff page, switch-off refused')

    # ---- people the rule does not apply to, or cannot be changed for
    page.goto(B + '/portal/users/u1'); page.wait_for_selector('dl.facts')
    out.append(('General Manager: fact', fact(page, 'Two-step verification'), ['buttons: ' + str(buttons(page))]))
    page.goto(B + '/portal/users/u0'); page.wait_for_selector('dl.facts')
    out.append(('Super Admin (self): fact', fact(page, 'Two-step verification'), ['buttons: ' + str(buttons(page))]))
    page.goto(B + '/portal/users/u2'); page.wait_for_selector('dl.facts')
    out.append(('suspended AM: fact and buttons', fact(page, 'Two-step verification'), ['status: ' + fact(page, 'Status'), 'buttons: ' + str(buttons(page))]))

    # ---- Hindi, narrow, dark. First an English reset (it needs the authenticator check) so the person is "required, not set up".
    page.goto(B + '/portal/users/u10'); page.wait_for_selector('dl.facts')
    page.get_by_role('button', name='Reset two-step verification').first.click(); page.wait_for_selector('#ud-act-h')
    page.get_by_label('Reason').fill('Phone replaced again'); page.locator('.panel').get_by_role('button', name='Reset two-step verification').click(); stepup(page)
    page.wait_for_function("document.body.innerText.includes('authenticator not set up yet')")
    ctx.add_cookies([{'name': 'kpf_lang', 'value': 'hi', 'url': B}])
    page.set_viewport_size({'width': 390, 'height': 800})
    page.goto('about:blank'); page.goto(B + '/portal/users/u10'); page.wait_for_selector('dl.facts')
    out.append(('hindi: fact (required, not set up)', fact(page, 'दो-चरणीय सत्यापन'), [overflow(page)]))
    out.append(('hindi: buttons', buttons(page), []))
    axe(page, 'staff page hindi narrow, required, not set up')
    page.get_by_role('button', name='दो-चरणीय सत्यापन की ज़रूरत हटाएँ').click(); page.wait_for_selector('#ud-act-h')
    out.append(('hindi: off panel', page.inner_text('.panel').replace('\n', ' | ')[:420], [overflow(page)]))
    page.locator('.panel').get_by_role('button', name='दो-चरणीय सत्यापन की ज़रूरत हटाएँ').click(); page.wait_for_selector('[role=alert] .reasons li')
    out.append(('hindi: empty reason', page.locator('[role=alert] .reasons li').all_inner_texts(), []))
    axe(page, 'switch-off form hindi narrow with a problem')
    page.locator('.prefs select').nth(1).select_option('dark'); page.wait_for_timeout(800)
    axe(page, 'switch-off form hindi narrow dark')
    # the same person once the authenticator is set up: the note that says reset first
    urllib.request.urlopen('http://127.0.0.1:3999/__test/enroll?id=u10').read()
    page.goto('about:blank'); page.goto(B + '/portal/users/u10'); page.wait_for_selector('dl.facts')
    out.append(('hindi: fact (required, set up)', fact(page, 'दो-चरणीय सत्यापन'), [overflow(page)]))
    out.append(('hindi: note', page.locator('p.table-note').all_inner_texts(), []))
    axe(page, 'staff page hindi narrow dark, required and set up')
    out.append(('page errors', errors[:5], []))
    br.close()
for label, val, extra in out:
    print(label, '=>', val)
    for e in extra: print('    ', e)
