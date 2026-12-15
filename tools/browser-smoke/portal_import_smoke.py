# Browser check of the opening stock import (D-0186) against the stand-in API. Output prints at the end.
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
CSV = 'SKU,Variant_Code,Qty\r\nEGG-TRAY,,40\r\nCHICKEN,WHOLE,12.5\r\nCHICKEN,,3\r\nNOPE,,1\r\nFEED-BAG,,x\r\nEGG-TRAY,,5\r\n'
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(B + '/login'); page.fill('#email', 'a@b.test'); page.fill('#password', 'x'); page.click('button[type=submit]'); page.wait_for_url(B + '/portal')
    page.goto(B + '/portal/data'); page.wait_for_selector('text=Import opening stock')
    axe(page, 'screen open')
    with page.expect_download() as d:
        page.get_by_role('button', name='Download the CSV template').click()
    path = d.value.path(); out.append(('template', d.value.suggested_filename + ' = ' + repr(open(path).read()), []))
    # wrong ending is refused before anything is sent
    page.get_by_label('CSV file').set_input_files({'name': 'stock.xlsx', 'mimeType': 'application/vnd.ms-excel', 'buffer': b'x'})
    out.append(('xlsx refused', page.inner_text('.form-error'), []))
    page.get_by_label('CSV file').set_input_files({'name': 'stock.csv', 'mimeType': 'application/vnd.ms-excel', 'buffer': CSV.encode()})
    page.wait_for_selector('text=Which column is which')
    out.append(('guessed columns', [page.get_by_label(n).first.input_value() for n in ['Product code (SKU)', 'Variant code (optional)', 'Quantity']], []))
    page.get_by_label('Product code (SKU)').select_option('')
    page.get_by_role('button', name='Upload and check the file').click()
    out.append(('missing column explained', page.inner_text('[role=alert] .reasons'), []))
    page.get_by_label('Product code (SKU)').select_option('SKU')
    page.get_by_role('button', name='Upload and check the file').click()
    page.wait_for_selector('text=Result of the check')
    out.append(('counts', page.inner_text('#im-result + p'), []))
    out.append(('refused rows', [r.inner_text().replace('\n', ' | ') for r in page.locator('[aria-label="Rows that were refused"] tbody tr').all()], []))
    out.append(('post disabled before confirming', page.get_by_role('button', name='Post 2 rows').is_disabled(), []))
    axe(page, 'result shown')
    page.get_by_label('I have read the result').check()
    page.get_by_role('button', name='Post 2 rows').click(); stepup(page)
    page.wait_for_selector('.form-error:has-text("farm location")')
    out.append(('location refusal', page.inner_text('.form-error'), ['focus on message: ' + str(page.evaluate("document.activeElement.classList.contains('form-error')"))]))
    urllib.request.urlopen('http://127.0.0.1:3999/__test/location').read()
    page.get_by_role('button', name='Post 2 rows').click(); stepup(page)
    page.wait_for_selector('text=The rows were posted as opening stock')
    out.append(('posted', page.inner_text('[role=status].table-note'), [page.inner_text('#im-result + p')]))
    out.append(('recent list', [r.inner_text().replace('\n', ' | ')[:80] for r in page.locator('[aria-label="Recent imports"] tbody tr').all()], []))
    axe(page, 'after posting')
    # a second file now meets the already posted rows
    page.get_by_role('button', name='Import another file').click()
    page.get_by_label('CSV file').set_input_files({'name': 'again.csv', 'mimeType': 'text/csv', 'buffer': b'sku,quantity\r\nEGG-TRAY,9\r\n'})
    page.wait_for_selector('text=Which column is which')
    page.get_by_role('button', name='Upload and check the file').click(); page.wait_for_selector('text=Result of the check')
    out.append(('second file', [page.inner_text('#im-result + p')] + [r.inner_text().replace('\n', ' | ') for r in page.locator('[aria-label="Rows that were refused"] tbody tr').all()], []))
    out.append(('post button when no row passed', page.get_by_role('button', name='Post 0 rows').is_disabled(), []))
    # Hindi, narrow
    ctx.add_cookies([{'name': 'kpf_lang', 'value': 'hi', 'url': B}])
    page.set_viewport_size({'width': 390, 'height': 800}); page.goto(B + '/portal/data'); page.wait_for_selector('text=शुरुआती स्टॉक आयात करें')
    out.append(('narrow: page overflows sideways', page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"), []))
    axe(page, 'hindi narrow')
    out.append(('page errors', errors[:5], []))
    br.close()
for label, val, extra in out:
    print(label, '=>', val)
    for e in extra: print('    ', e)
