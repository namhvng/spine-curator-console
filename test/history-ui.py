import json, hashlib, time, urllib.request
from playwright.sync_api import sync_playwright

A = json.load(open("/tmp/user_addrs.json"))
VAULT, ME = A["vault"], A["marketE"]
SHIM = open("test/wallet-shim.js").read() % "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
OUT = "/home/claude/shots"
def tglog():
    try: return [json.loads(l) for l in open("/tmp/tg.log")]
    except FileNotFoundError: return []
def shot(page, n): page.screenshot(path=f"{OUT}/{n}.png", full_page=True); print("shot", n)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 1400, "height": 1000})
    ctx.add_init_script(SHIM)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    # Earn lists the listed vault and the one the indexer found
    page.goto("http://localhost:3000/", wait_until="networkidle")
    page.wait_for_function("() => document.querySelectorAll('table.tb tbody tr').length >= 2", timeout=60000)
    print("earn rows:", [r.split("\n")[1:3] for r in page.locator("table.tb tbody tr").all_inner_texts()])

    # Vault page: chart + tabs
    page.goto(f"http://localhost:3000/vault/{VAULT}", wait_until="networkidle")
    page.wait_for_selector("text=Vault performance")
    page.wait_for_selector(".chart svg path", timeout=30000)
    for k in ["Deposits", "Share price", "Utilization", "APY"]:
        page.click(f".ch-h .seg >> text={k}"); page.wait_for_timeout(200)
    print("chart label:", page.locator(".chart .lab").first.inner_text())
    page.click(".tabs >> text=Transactions")
    page.wait_for_selector("text=Deposit >> nth=0", timeout=30000)
    print("transactions:", page.locator("table.tb tbody tr").count())
    page.click(".tabs >> text=Curator activity")
    page.wait_for_selector("text=Cap raised", timeout=30000)
    shot(page, "h1-vault")

    # deposit and see it in "Your activity"
    page.click("header .acctBtn"); page.wait_for_selector("header .acctBtn:has-text('0xf39F')")
    page.fill("aside .amt input", "1234")
    page.click("aside .go")
    page.wait_for_function("() => [...document.querySelectorAll('.steps li')].every(x=>x.classList.contains('done'))", timeout=60000)
    urllib.request.urlopen("http://localhost:3000/api/status").read()  # nudges the indexer
    time.sleep(8)
    page.reload(wait_until="networkidle")
    page.wait_for_selector("text=Your activity", timeout=120000)
    print("your activity:", page.locator(".posc").first.inner_text().split("Your activity")[1].replace("\n", " | ")[:200])

    # Market page: positions, activity, alerts
    page.goto(f"http://localhost:3000/market/{ME}", wait_until="networkidle")
    page.wait_for_selector("text=Positions")
    page.wait_for_selector("table.tb tbody tr >> text=0x3C44", timeout=30000)
    print("borrowers:", page.locator("table.tb tbody").first.inner_text().replace("\n", " | "))
    page.click(".tabs >> text=Suppliers"); page.wait_for_selector("text=vault", timeout=20000)
    print("suppliers:", page.locator("table.tb tbody").first.inner_text().replace("\n", " | "))
    page.click(".tabs >> text=Activity"); page.wait_for_selector("text=Add collateral", timeout=20000)
    page.click(".ch-h .seg >> text=Borrow APY"); page.wait_for_selector(".chart svg path")
    shot(page, "h2-market")

    page.wait_for_selector("text=Liquidation alerts")
    with ctx.expect_page() as pop:
        page.click("text=Get Telegram alerts")
    pop.value.close()
    url = page.locator("a:has-text('Open the bot')").get_attribute("href")
    print("bot link:", url)
    token = url.split("start=")[1]
    secret = hashlib.sha256(b"spine-webhook:123:test").hexdigest()[:48]
    req = urllib.request.Request("http://localhost:3000/api/telegram", method="POST", data=json.dumps({"message": {"chat": {"id": 777}, "text": f"/start {token}"}}).encode(), headers={"content-type": "application/json", "x-telegram-bot-api-secret-token": secret})
    urllib.request.urlopen(req).read()
    print("bot said:", [l["body"].get("text", "")[:60] for l in tglog() if l["method"] == "sendMessage"][-1])
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".posc:has-text('Liquidation alerts') .tag.g", timeout=30000)
    print("alerts card:", page.locator(".posc:has-text('Liquidation alerts')").inner_text().replace("\n", " | ")[:120])

    # a browser error reaches the admin chat
    page.evaluate("setTimeout(() => { throw new Error('ui test boom ' + Date.now().toString().slice(0,6)) })")
    time.sleep(3)
    admin = [l["body"]["text"] for l in tglog() if l["method"] == "sendMessage" and str(l["body"]["chat_id"]) == "999"]
    print("admin alerts:", [a.split("\n")[1][:60] for a in admin][-1:])
    assert any("ui test boom" in a for a in admin)
    print("page errors (expected only the test boom):", errors)
    b.close()
