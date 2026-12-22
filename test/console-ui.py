import json, sys
from playwright.sync_api import sync_playwright

A = json.load(open("/tmp/user_addrs.json"))
VAULT = A["vault"]
OUT = "/home/claude/shots"
ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
SHIM = open("test/wallet-shim.js").read() % ACCOUNT

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    page.add_init_script(SHIM)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append("console: " + m.text))
    page.add_init_script("localStorage.clear()")
    page.goto("http://localhost:3000/", wait_until="networkidle", timeout=120000)
    page.wait_for_selector("table.tb >> text=DACM USDC Prime", timeout=60000)
    page.locator("table.tb tbody tr").first.screenshot(path=f"{OUT}/c0-earn-row.png")
    page.click("text=Connect wallet")
    page.wait_for_selector("text=0xf39F", timeout=30000)
    page.click("header .pills >> text=Curator")
    # vault list: auto-opens the first vault
    page.wait_for_selector("text=Your vaults", timeout=30000)
    page.wait_for_selector(".card >> text=DACM USDC Prime", timeout=60000)
    page.wait_for_selector("text=Total assets", timeout=90000)
    print("vault list:", page.locator(".card:has-text('Your vaults') table tbody tr").first.inner_text().replace("\n", " | "))
    print("tabs:", page.locator(".console-tabs").inner_text().replace("\n", " "))
    page.screenshot(path=f"{OUT}/c1-dashboard.png", full_page=True)
    page.click(".console-tabs >> text=Timelocks")
    page.wait_for_selector("text=Needs approval")
    page.wait_for_timeout(500)
    for t in ["Needs approval", "Waiting for timelock", "History"]:
        print(t, "→", page.locator(f".card:has-text('{t}')").first.inner_text().replace("\n", " | ")[:600])
    page.screenshot(path=f"{OUT}/c2-timelocks.png", full_page=True)
    # Accept the ready change, decline the waiting one
    page.locator(".card:has-text('Needs approval') >> button:has-text('Accept')").first.click()
    page.locator(".card:has-text('Waiting for timelock') >> button:has-text('Decline')").first.click()
    # change a timelock
    page.locator(".card:has-text('Vault timelocks') tr:has-text('Performance fee') >> button:has-text('Change')").first.click()
    page.locator(".card:has-text('Vault timelocks') .field:has-text('Days') input").fill("1")
    page.locator(".card:has-text('Vault timelocks') >> button:has-text('Queue')").first.click()
    print("queue:", page.locator(".queue").inner_text().replace("\n", " | ")[:700])
    page.click(".console-tabs >> text=Allocator")
    page.wait_for_selector("text=Where the money is")
    page.wait_for_timeout(500)
    print("alloc:", page.locator(".card:has-text('Where the money is') table").inner_text().replace("\n", " | ")[:700])
    page.screenshot(path=f"{OUT}/c3-allocator.png", full_page=True)
    # Move funds: pull out of the first market into the other
    page.locator(".card:has-text('Where the money is') >> button:has-text('Pull out')").first.click()
    page.locator(".card:has-text('Move funds') input").fill("1000")
    page.wait_for_timeout(300)
    print("move:", page.locator(".card:has-text('Move funds')").inner_text().replace("\n", " | ")[:600])
    page.locator(".card:has-text('Move funds')").screenshot(path=f"{OUT}/c4-move.png")
    print("ERRORS:", errors)
    b.close()
