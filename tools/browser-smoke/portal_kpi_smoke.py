# Browser check of the dashboard card chooser (D-0182), against the stand-in API. Output prints at the end.
from playwright.sync_api import sync_playwright
AXE = open('/tmp/axe/node_modules/axe-core/axe.min.js').read()
B = 'http://localhost:3100'
out = []
def axe(page, label):
    page.evaluate(AXE)
    r = page.evaluate("axe.run(document, {runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})")
    v = [(x['id'], x['impact'], len(x['nodes']), x['nodes'][0]['html'][:140]) for x in r['violations']]
    out.append((label, 'axe violations: %d' % len(v), v))
def cards(page):
    page.wait_for_function("[...document.querySelectorAll('.kpi__label')].every(e => !e.innerText.includes('_'))")
    return page.eval_on_selector_all('.kpi .kpi__label', 'els=>els.map(e=>e.innerText)')
def shown(page): return page.eval_on_selector_all('ol.kc-list .kc-name', 'els=>els.map(e=>e.innerText)')
def login(page):
    page.goto(B + '/login'); page.fill('#email', 'a@b.test'); page.fill('#password', 'x'); page.click('button[type=submit]'); page.wait_for_url(B + '/portal')
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 1440, 'height': 900})
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    login(page); page.wait_for_selector('.kpi')
    out.append(('cards before (none saved: all)', cards(page), []))
    page.get_by_role('button', name='Choose cards').click(); page.wait_for_selector('ol.kc-list')
    out.append(('open: focus', page.evaluate("document.activeElement.innerText"), []))
    out.append(('open: shown', shown(page), []))
    axe(page, 'chooser open')
    # move the first card down with the keyboard
    page.get_by_role('button', name='Move Orders placed down').focus(); page.keyboard.press('Enter')
    out.append(('after move: shown', shown(page), [page.inner_text('p[role=status].hint')]))
    out.append(('after move: focus still on the moved card button', page.evaluate("document.activeElement.getAttribute('aria-label')"), []))
    out.append(('first row Up disabled', page.get_by_role('button', name='Move Net order value up').is_disabled(), []))
    # remove one, then add it back and remove another
    page.get_by_role('button', name='Remove Open tickets from the dashboard').click()
    out.append(('after remove: focus', page.evaluate("document.activeElement.innerText"), []))
    out.append(('after remove: not shown list', page.eval_on_selector_all('ul.kc-list .kc-name', 'els=>els.map(e=>e.innerText)'), []))
    axe(page, 'chooser changed')
    page.get_by_role('button', name='Save my cards').click()
    page.wait_for_selector('button:has-text("Choose cards")')
    out.append(('after save: cards', cards(page), []))
    out.append(('after save: focus', page.evaluate("document.activeElement.innerText"), []))
    # reopen: nothing changed so Save is disabled
    page.get_by_role('button', name='Choose cards').click(); page.wait_for_selector('ol.kc-list')
    out.append(('reopen: shown', shown(page), []))
    out.append(('reopen: save disabled until a change', page.get_by_role('button', name='Save my cards').is_disabled(), []))
    # a second tab saves first; this tab then gets the changed-elsewhere message
    p2 = ctx.new_page(); p2.goto(B + '/portal'); p2.wait_for_selector('.kpi')
    p2.get_by_role('button', name='Choose cards').click(); p2.wait_for_selector('ol.kc-list')
    p2.get_by_role('button', name='Remove Net order value from the dashboard').click(); p2.get_by_role('button', name='Save my cards').click(); p2.wait_for_selector('button:has-text("Choose cards")')
    out.append(('second tab saved: cards', cards(p2), []))
    page.get_by_role('button', name='Remove Orders placed from the dashboard').click(); page.get_by_role('button', name='Save my cards').click()
    page.wait_for_selector('.form-error p')
    out.append(('stale save: message', page.inner_text('.form-error'), ['focus on message: ' + str(page.evaluate("document.activeElement.classList.contains('form-error')"))]))
    page.get_by_role('button', name='Cancel').click(); page.wait_for_selector('button:has-text("Choose cards")')
    out.append(('cancel: focus back on the open button', page.evaluate("document.activeElement.innerText"), []))
    # empty choice and Hindi, narrow
    ctx.add_cookies([{'name': 'kpf_lang', 'value': 'hi', 'url': B}])
    page.set_viewport_size({'width': 390, 'height': 800}); page.goto(B + '/portal'); page.wait_for_selector('button:has-text("कार्ड चुनें")')
    page.get_by_role('button', name='कार्ड चुनें').click(); page.wait_for_selector('ol.kc-list')
    out.append(('hindi: title', page.inner_text('#kc-h'), []))
    out.append(('narrow: horizontal overflow', page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"), []))
    axe(page, 'chooser hindi narrow')
    out.append(('console errors (page errors only)', errors[:5], []))
    br.close()
for label, val, extra in out:
    print(label, '=>', val)
    for e in extra: print('    ', e)
