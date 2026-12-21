import json, re, sys, time
from playwright.sync_api import sync_playwright, expect

A = json.load(open("/tmp/user_addrs.json"))
VAULT, ME = A["vault"], A["marketE"]
OUT = "/home/claude/shots"
ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
SHIM = open("test/wallet-shim.js").read() % ACCOUNT

def shot(page, name):
    page.screenshot(path=f"{OUT}/{name}.png", full_page=True)
    print("shot", name)

def run_flow(page, label):
    page.click("aside .go")
    page.wait_for_function("() => { const li=[...document.querySelectorAll('.steps li')]; return li.length && (li.every(x=>x.classList.contains('done')) || li.some(x=>x.classList.contains('fail'))) }", timeout=60000)
    steps = page.locator(".steps li").all_inner_texts()
    err = page.locator("aside .panel .err").all_inner_texts()
    print(label, "steps:", steps, "err:", [e for e in err if e])
    assert all("✓" in s for s in steps), (label, steps, err)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    page = b.new_page(viewport={"width": 1400, "height": 1000})
    page.add_init_script(SHIM)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append("console: " + m.text))

    # Earn
    page.goto("http://localhost:3000/", wait_until="networkidle", timeout=120000)
    page.wait_for_selector("table.tb >> text=DACM USDC Prime", timeout=60000)
    assert page.locator(".demo").count() == 0
    print("earn row:", page.locator("table.tb tbody tr").first.inner_text().replace("\n", " | "))
    shot(page, "u1-earn")

    # Vault page + deposit
    page.click("table.tb >> text=DACM USDC Prime")
    page.wait_for_selector("text=Vault performance", timeout=60000)
    page.wait_for_selector("text=Capital allocation")
    page.click("header .acctBtn")
    page.wait_for_selector("header .acctBtn:has-text('0xf39F')", timeout=20000)
    print("stats:", page.locator(".stats").first.inner_text().replace("\n", " | "))
    print("alloc:", page.locator("table.tb tbody").first.inner_text().replace("\n", " | ")[:400])
    page.fill("aside .amt input", "1000")
    page.wait_for_timeout(500)
    print("impact:", page.locator("aside .panel").inner_text().replace("\n", " | ")[:300])
    shot(page, "u2-vault-before")
    run_flow(page, "deposit")
    page.wait_for_function("() => document.querySelector('.posc').innerText.includes('1,000')", timeout=30000)
    print("position:", page.locator(".posc").inner_text().replace("\n", " | "))
    shot(page, "u3-vault-deposited")

    # capacity error
    page.fill("aside .amt input", "50m")
    page.wait_for_timeout(300)
    print("cap error:", page.locator("aside .err").first.inner_text())
    assert "capacity" in page.locator("aside .err").first.inner_text().lower()

    # withdraw part, then all
    page.click("aside .seg >> text=Withdraw")
    page.fill("aside .amt input", "400")
    run_flow(page, "withdraw 400")
    page.wait_for_function("() => document.querySelector('.posc').innerText.includes('600')", timeout=30000)
    page.click("aside .max")
    page.wait_for_timeout(300)
    print("withdraw max:", page.locator("aside .amt input").input_value())
    run_flow(page, "withdraw all")
    page.wait_for_function("() => document.querySelector('.posc').innerText.includes('No deposits')", timeout=30000)
    print("after withdraw-all:", page.locator(".posc").inner_text().replace("\n", " | "))

    # Borrow list
    page.click("header .pills >> text=Borrow")
    page.wait_for_selector("text=Borrow markets")
    page.wait_for_selector("table.tb tbody tr >> nth=1", timeout=60000)
    print("borrow rows:", [r.replace("\n", " | ") for r in page.locator("table.tb tbody tr").all_inner_texts()])
    shot(page, "u4-borrow")

    # Market page: borrow against WETH
    page.goto(f"http://localhost:3000/market/{ME}", wait_until="networkidle")
    page.wait_for_selector("text=Market performance", timeout=60000)
    page.wait_for_selector("text=Oracle price")
    inputs = page.locator("aside .amt input")
    inputs.nth(0).fill("2")
    inputs.nth(1).fill("6000")
    page.wait_for_timeout(300)
    print("ltv error:", page.locator("aside .err").first.inner_text())
    assert "Max LTV" in page.locator("aside .err").first.inner_text()
    inputs.nth(1).fill("3000")
    page.wait_for_timeout(300)
    print("borrow impact:", page.locator("aside .panel").inner_text().replace("\n", " | ")[:400])
    shot(page, "u5-market-before")
    run_flow(page, "supply+borrow")
    page.wait_for_function("() => document.querySelector('.posc').innerText.includes('Healthy')", timeout=30000)
    print("position:", page.locator(".posc").inner_text().replace("\n", " | "))
    shot(page, "u6-market-borrowed")

    # Repay everything and withdraw all collateral
    page.click("aside .seg >> text=Repay")
    page.locator("aside .amt .max").nth(0).click()
    page.locator("aside .amt .max").nth(1).click()
    page.wait_for_timeout(300)
    print("repay inputs:", [i.input_value() for i in page.locator("aside .amt input").all()])
    run_flow(page, "repay+withdraw")
    page.wait_for_function("() => document.querySelector('.posc').innerText.includes('No position')", timeout=30000)
    print("after repay:", page.locator(".posc").inner_text().replace("\n", " | "))

    # Curator console still works under /curator
    page.click("header .pills >> text=Curator")
    page.fill("input[placeholder='Vault address 0x…']", VAULT)
    page.click(".ctl >> text=Open")
    page.wait_for_selector("text=Total assets", timeout=60000)
    page.wait_for_selector(".ph h1 .tag", timeout=30000)
    print("roles:", page.locator(".ph h1").inner_text().replace("\n", " "))
    shot(page, "u7-curator")

    print("ERRORS:", errors)
    b.close()
