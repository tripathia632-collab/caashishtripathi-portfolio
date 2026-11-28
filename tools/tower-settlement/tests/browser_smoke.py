from playwright.sync_api import sync_playwright
from pathlib import Path
import subprocess, tempfile, threading, functools, http.server, os, sys, json

root = Path(__file__).resolve().parents[1]
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()

with sync_playwright() as p:
  b = p.chromium.launch(**({'executable_path': os.environ['CHROMIUM_PATH']} if os.environ.get('CHROMIUM_PATH') else {}), args=['--no-sandbox'])
  page = b.new_page(viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
  errors = []
  page.on('pageerror', lambda e: errors.append(str(e)))
  page.on('dialog', lambda d: d.accept())
  if '--inject' in sys.argv:
    html = (root / 'index.html').read_text()
    import re
    html = re.sub(r'<script defer src="([^"]+)"></script>', '', html).replace('<link rel="stylesheet" href="styles.css">', '')
    page.set_content(html)
    page.add_style_tag(path=str(root / 'styles.css'))
    [page.add_script_tag(path=str(root / f)) for f in ['vendor/xlsx.full.min.js', 'js/settlement-engine.js', 'js/sap-sample-data.js', 'js/app.js']]
    page.wait_for_selector('#company option', state='attached')
  else:
    page.goto('http://127.0.0.1:' + str(server.server_port) + '/index.html')
    page.wait_for_selector('#company option', state='attached')

  assert page.locator('#process').is_disabled()
  assert 'No processed towers' in page.locator('#output').inner_text()
  assert not page.locator('#uploadDrawer').get_attribute('open')
  assert not page.locator('#savedDrawer').get_attribute('open')

  # Open upload drawer on demand & test Demo quick bar + Demo ZIP
  page.click('#demoInfoBtn')
  assert 'What is inside the Demo Data?' in page.locator('#dialogTitle').inner_text()
  page.click('#closeDialog')

  temp = Path(tempfile.mkdtemp())
  with page.expect_download() as dl:
    page.click('#downloadDemoZip')
  zdl = dl.value
  zpath = temp / zdl.suggested_filename
  zdl.save_as(zpath)
  assert zpath.stat().st_size > 10000

  page.select_option('#mode', 'demo')
  page.click('#uploadSummary')
  page.click('#fillDemo')
  assert '4 of 4' in page.locator('#progressText').inner_text()
  page.click('#process')
  page.locator('#ack').check()
  page.click('#confirmSave')
  assert 'Profit by stream' in page.locator('#output').inner_text()

  page.click('[data-tab=units]')
  page.fill('#unitSearch', 'Demo Buyer')
  assert 'matching units' in page.locator('#output').inner_text()
  page.click('[data-tab=checks]')
  assert '5/5 checks passed' in page.locator('#output').inner_text()

  with page.expect_download() as dl:
    page.click('#exportTower')
  download = dl.value
  out = temp / download.suggested_filename
  download.save_as(out)
  assert out.stat().st_size > 1000

  page.select_option('#tower', 'Tower B')
  assert '0 of 4' in page.locator('#progressText').inner_text()
  page.select_option('#tower', 'Tower A')
  assert '4 of 4' in page.locator('#progressText').inner_text()
  assert page.locator('#exportTower').is_enabled()

  page.click('#savedSummary')
  page.fill('#cutoff', '2026-11-01')
  assert page.locator('#exportTower').is_disabled()
  assert 'Stale' in page.locator('#savedList').inner_text()
  page.click('#process')
  page.locator('#ack').check()
  page.click('#confirmSave')
  assert page.locator('#exportTower').is_enabled()

  files = {}
  for k in ['zsd_unit', 'zsales', 'zsales_other_charges', 'cam']:
    with page.expect_download() as dl:
      page.click(f'[data-download={k}]')
    d = dl.value
    f = temp / d.suggested_filename
    d.save_as(f)
    files[k] = f
  page.click('#reset')
  page.locator('[data-upload=zsd_unit]').set_input_files(files['cam'])
  page.wait_for_function("document.querySelector('#slots').innerText.includes('Invalid')")
  assert page.locator('#process').is_disabled()
  for k, f in files.items():
    page.locator(f'[data-upload={k}]').set_input_files(f)
    page.wait_for_function(f"!document.querySelector('[data-upload={k}]').closest('.slot').innerText.includes('Reading…')")
  assert '4 of 4' in page.locator('#progressText').inner_text()
  page.click('#process')
  page.locator('#ack').check()
  page.click('#confirmSave')

  page.click('#tryDemoBtn')
  assert '12 towers' in page.locator('#output').inner_text()
  page.evaluate('window.scrollTo(0,0)')
  page.screenshot(path=str(temp / 'master-screenshot.png'), full_page=False)

  with page.expect_download() as dl:
    page.click('#exportMaster')
  d = dl.value
  master = temp / d.suggested_filename
  d.save_as(master)
  node = "const X=require(process.argv[1]),fs=require('fs'),w=X.read(fs.readFileSync(process.argv[2]),{type:'buffer'}),g=X.utils.sheet_to_json(w.Sheets[w.SheetNames[0]],{header:1});console.log(JSON.stringify({sheets:w.SheetNames,first:g[0].slice(0,2),rows:g.length,last:g.at(-1).slice(0,2),profit:g.at(-1)[g[0].indexOf('Combined profit')]}));"
  result = subprocess.check_output(['node', '-e', node, str(root / 'vendor/xlsx.full.min.js'), str(master)], text=True)
  print('Master export', result)
  exported = json.loads(result)
  assert exported['first'] == ['Company name', 'Tower']
  assert exported['rows'] == 19
  assert len(exported['sheets']) == 7
  assert abs(exported['profit'] - 16715834) < .005

  page.select_option('#mode', 'production')
  assert 'No processed towers' in page.locator('#output').inner_text()
  page.select_option('#mode', 'demo')
  assert '12 towers' in page.locator('#output').inner_text()
  page.click('#addCompany')
  page.fill('#newName', 'Demo Test Subsidiary')
  page.fill('#newDev', 'Demo Test Developer')
  page.click('#addForm button')
  assert page.locator('#company').input_value() == 'Demo Test Subsidiary'
  page.click('#addTower')
  page.fill('#newName', 'Tower D')
  page.click('#addForm button')
  assert page.locator('#tower').input_value() == 'Tower D'

  page.set_viewport_size({'width': 390, 'height': 844})
  page.screenshot(path=str(temp / 'mobile-screenshot.png'))
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
  assert not errors, errors
  print('Browser smoke: PASS (drawers, demo zip, uploads, wrong slot, scope switch, stale, confirm, search, checks, export, portfolio, mode isolation, custom selectors, mobile overflow).')
  b.close()
