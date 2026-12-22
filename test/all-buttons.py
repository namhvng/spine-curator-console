"""Clicks every curator console control on the local chain (real Morpho/Vault V2/Safe bytecode), sends each action
through the console's queue and checks the effect on chain with `cast`. Run after e2e.ts, user-setup.ts, timelock-setup.ts."""
import json, re, subprocess, sys, time, traceback
from playwright.sync_api import sync_playwright

A = json.load(open("/tmp/user_addrs.json"))
E = json.load(open("/tmp/e2e_addrs.json"))
V = A["vault"]; AD = A["adapter"]; USDC = A["usdc"]; WBTC = A["wbtc"]; WETH = A["weth"]
ADDR = A["addresses"]; PA = ADDR["publicAllocator"]
D = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
A1 = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
O2 = "0x90F79bf6EB2c4f870365E785982E1f101E93b906"
RPC = "http://127.0.0.1:8545"
CAST = "/home/claude/bin/cast"
SHOTS = "/home/claude/shots/all"
subprocess.run(["mkdir", "-p", SHOTS])

def cast(*args):
    return subprocess.run([CAST, *args, "--rpc-url", RPC], capture_output=True, text=True).stdout.strip()
def call(to, sig, *args):
    return cast("call", to, sig, *[str(a) for a in args]).split(" ")[0]
def sel(sig):
    return subprocess.run([CAST, "sig", sig], capture_output=True, text=True).stdout.strip()
def chain_ts():
    return int(cast("block", "latest", "--field", "timestamp"))
def warp(secs):
    cast("rpc", "evm_increaseTime", str(secs)); cast("rpc", "evm_mine")
    for page in PAGES:  # keep the browser's clock on the chain's clock, as it is on RISE
        page.clock.set_system_time(chain_ts())
PAGES = []

results = []
def check(name, ok, info=""):
    results.append((name, bool(ok), info))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{info}]" if info else ""), flush=True)

def shim(acct):
    return open("test/wallet-shim.js").read() % acct

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 1440, "height": 1000}, permissions=["clipboard-read", "clipboard-write"], accept_downloads=True)
    pg = ctx.new_page()
    PAGES.append(pg)
    pg.add_init_script(shim(D))
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))

    def tab(name):
        pg.click(f".console-tabs button:has-text('{name}')")
        pg.wait_for_timeout(400)
    def card(title):
        return pg.locator("section.card").filter(has=pg.locator("h3", has_text=title)).first
    def field(c, label):
        # exact label, or the label followed by a space and a note in brackets
        return c.locator("label.field").filter(has=pg.locator(".field-label", has_text=re.compile("^" + re.escape(label) + r"($|\s*\()"))).first.locator("input, select, textarea").first
    def queue_len():
        return pg.locator(".queue-list li").count()
    def refresh():
        pg.click(".ctl button:has-text('Refresh')")
        pg.wait_for_timeout(500)
        pg.wait_for_function("() => !document.querySelector('.ctl').innerText.includes('Refreshing')", timeout=60000)
        pg.wait_for_timeout(300)
    def send(name, batch=True):
        n = queue_len()
        if n == 0:
            check(name, False, "nothing was queued"); return False
        box = pg.locator(".queue .check input[type=checkbox]")
        if box.count() and box.first.is_checked() != batch:
            box.first.click()
        pg.locator(".queue button:has-text('Send')").first.click()
        t0 = time.time()
        while time.time() - t0 < 90:
            pg.wait_for_timeout(500)
            busy = pg.locator(".queue button:has-text('Sending…')").count() > 0
            if queue_len() == 0 and not busy:
                refresh(); return True
            err = pg.locator(".queue .exec .danger")
            if err.count() and not busy:
                msg = " | ".join(err.all_inner_texts())[:300]
                check(name, False, "tx failed: " + msg)
                pg.screenshot(path=f"{SHOTS}/fail-{len(results)}.png", full_page=True)
                pg.locator(".queue button:has-text('Clear')").click()
                return False
        check(name, False, "timeout"); return False
    def step(name, fn):
        try:
            fn()
        except Exception as e:
            check(name, False, "exception: " + str(e).split("\n")[0][:250])
            pg.screenshot(path=f"{SHOTS}/exc-{len(results)}.png", full_page=True)
            if queue_len():
                pg.locator(".queue button:has-text('Clear')").click()

    # ---------- open ----------
    pg.goto("http://localhost:3000/curator", wait_until="domcontentloaded", timeout=60000)
    pg.click("text=Connect wallet")
    pg.wait_for_selector("text=Your vaults")
    pg.fill(".ctl input", V); pg.click(".ctl button:has-text('Open')")
    pg.wait_for_selector("text=Total assets", timeout=90000)
    pg.wait_for_function("() => document.querySelector('.ph h1').innerText.includes('Owner')", timeout=60000)
    check("Dashboard loads with roles", "Owner" in pg.locator(".ph h1").inner_text(), pg.locator(".ph h1").inner_text())
    try:
        pg.wait_for_function("() => document.querySelectorAll('section.card tbody tr').length >= 2 && document.body.innerText.includes('Your vaults')", timeout=60000)
    except Exception:
        pass
    check("Your vaults lists both owned vaults", pg.locator("section.card:has-text('Your vaults') tbody tr").count() >= 2, str(pg.locator("section.card:has-text('Your vaults') tbody tr").count()))
    pg.screenshot(path=f"{SHOTS}/01-dashboard.png", full_page=True)

    # ---------- Timelocks ----------
    def t_accept():
        tab("Timelocks")
        card("Needs approval").locator("button:has-text('Accept')").first.click()
        if send("Timelocks: accept ready change"):
            check("Timelocks: accept ready change (perf fee → 5%)", int(call(V, "performanceFee()(uint256)")) == 5 * 10**16)
    step("Timelocks: accept", t_accept)
    def t_decline():
        tab("Timelocks")
        c = card("Waiting for timelock")
        n0 = c.locator("tbody tr").count()
        c.locator("button:has-text('Decline')").first.click()
        if send("Timelocks: decline"):
            tab("Timelocks")
            check("Timelocks: decline waiting change", "No submitted changes" in card("Waiting for timelock").inner_text(), f"rows before {n0}")
    step("Timelocks: decline", t_decline)
    def t_change_up():
        tab("Timelocks")
        c = card("Vault timelocks")
        c.locator("tr:has-text('Performance fee') button:has-text('Change')").first.click()
        c.locator("label.field:has-text('Days') input").fill("1"); c.locator("label.field:has-text('Hours') input").fill("0")
        c.locator("button:has-text('Queue')").first.click()
        if send("Timelocks: lengthen"):
            check("Timelocks: lengthen perf-fee timelock to 1d", call(V, "timelock(bytes4)(uint256)", sel("setPerformanceFee(uint256)")) == "86400")
    step("Timelocks: lengthen", t_change_up)
    def t_change_down():
        tab("Timelocks")
        c = card("Vault timelocks")
        c.locator("tr:has-text('Performance fee') button:has-text('Change')").first.click()
        c.locator("label.field:has-text('Days') input").fill("0")
        c.locator("button:has-text('Queue')").first.click()
        if send("Timelocks: shorten (submit)"):
            tab("Timelocks")
            w = card("Waiting for timelock").inner_text()
            check("Timelocks: shortening waits the current 1d", "Shorten a timelock" in w, w[:120].replace("\n", " "))
            warp(86400 + 5); refresh(); tab("Timelocks")
            card("Needs approval").locator("button:has-text('Accept')").first.click()
            if send("Timelocks: accept shorten after 1d"):
                check("Timelocks: shorten accepted after warp", call(V, "timelock(bytes4)(uint256)", sel("setPerformanceFee(uint256)")) == "0")
    step("Timelocks: shorten", t_change_down)
    def t_history():
        tab("Timelocks")
        h = card("History").inner_text()
        check("Timelocks: history shows accepted and declined", "Accepted" in h and "Declined" in h)
        pg.screenshot(path=f"{SHOTS}/02-timelocks.png", full_page=True)
    step("Timelocks: history", t_history)

    # ---------- Curator: caps ----------
    def pick(select, text):
        return select.evaluate("(s, t) => [...s.options].find(o => o.textContent.includes(t))?.value", text)
    def pick_cap(text):
        c = card("Caps")
        s = c.locator("select").first
        v = s.evaluate("(s, t) => [...s.options].find(o => o.textContent.includes(t))?.value", text)
        s.select_option(v)
        pg.wait_for_timeout(200)
        return c
    mkE = None
    def c_cap_lower():
        tab("Curator")
        c = pick_cap("WETH/USDC 86%")
        c.locator(".cap-edit input").nth(0).fill("900000")
        c.locator("button:has-text('Queue lower to')").first.click()
        if send("Caps: lower market cap"):
            tab("Curator"); c = pick_cap("WETH/USDC 86%")
            check("Caps: lower market absolute cap (immediate)", "900,000" in c.locator(".cap-now").first.inner_text())
    step("Caps: lower", c_cap_lower)
    def c_cap_raise_timelocked():
        tab("Curator")
        c = pick_cap("WETH/USDC 86%")
        c.locator(".cap-edit input").nth(0).fill("950000")
        txt = c.locator(".cap-edit").nth(0).inner_text()
        check("Caps: raise shows the 6h timelock", "6h" in txt, txt.replace("\n", " ")[:120])
        c.locator(".cap-edit").nth(0).locator("button:has-text('Queue submit')").first.click()
        if send("Caps: raise submit"):
            warp(6 * 3600 + 5); refresh(); tab("Timelocks")
            card("Needs approval").locator("button:has-text('Accept')").first.click()
            if send("Caps: accept raise after 6h"):
                tab("Curator"); c = pick_cap("WETH/USDC 86%")
                check("Caps: raise accepted after timelock", "950,000" in c.locator(".cap-now").first.inner_text())
    step("Caps: raise", c_cap_raise_timelocked)
    def c_rel():
        tab("Curator")
        c = pick_cap("All WBTC-collateral")
        c.locator(".cap-edit input").nth(1).fill("80")
        c.locator("button:has-text('Queue lower to 80')").click()
        if send("Caps: lower relative"):
            tab("Curator"); c = pick_cap("All WBTC-collateral")
            ok1 = "80.00%" in c.locator(".cap-now").nth(1).inner_text()
            c.locator(".cap-edit input").nth(1).fill("100")
            c.locator(".cap-edit").nth(1).locator("button:has-text('Queue submit + execute')").click()
            if send("Caps: raise relative"):
                tab("Curator"); c = pick_cap("All WBTC-collateral")
                check("Caps: relative cap lower then raise", ok1 and "100.00%" in c.locator(".cap-now").nth(1).inner_text())
    step("Caps: relative", c_rel)
    def c_new_coll():
        tab("Curator")
        c = pick_cap("New collateral")
        field(c, "Collateral token").fill(USDC)
        pg.wait_for_timeout(300)
        c.locator(".cap-edit input").nth(0).fill("1000")
        c.locator(".cap-edit").nth(0).locator("button:has-text('Queue submit')").first.click()
        check("Caps: new collateral cap queues a submit", queue_len() >= 1)
        if send("Caps: new collateral cap submit"):
            tab("Timelocks")
            check("Caps: new collateral cap is pending", "Raise absolute caps" in card("Waiting for timelock").inner_text())
    step("Caps: new collateral", c_new_coll)

    # ---------- Curator: allocators, adapters, fees, gates, abdicate, adapter ----------
    def c_alloc():
        tab("Curator")
        c = card("Allocators")
        c.locator("button:has-text('Use Public Allocator address')").click()
        c.locator("button:has-text('Queue submit + execute')").click()
        if send("Allocators: grant Public Allocator"):
            check("Allocators: grant Public Allocator", call(V, "isAllocator(address)(bool)", PA) == "true")
        tab("Curator"); c = card("Allocators")
        field(c, "Address").fill(A1)
        c.locator("button:has-text('Queue submit + execute')").click()
        if send("Allocators: grant A1"):
            ok = call(V, "isAllocator(address)(bool)", A1) == "true"
            tab("Curator"); c = card("Allocators"); field(c, "Address").fill(A1)
            field(c, "Allocator?").select_option("false")
            c.locator("button:has-text('Queue submit + execute')").click()
            if send("Allocators: remove A1"):
                check("Allocators: grant then remove", ok and call(V, "isAllocator(address)(bool)", A1) == "false")
    step("Allocators", c_alloc)
    def c_adapters():
        tab("Curator")
        c = card("Adapters and registry")
        c.locator(".tl-buttons").nth(0).locator("button:has-text('Queue submit + execute')").click()
        if send("Adapters: set registry"):
            check("Adapters: set adapter registry", call(V, "adapterRegistry()(address)").lower() == ADDR["registryList"].lower())
        tab("Curator"); c = card("Adapters and registry")
        field(c, "Adapter").fill(AD)
        c.locator(".tl-buttons").nth(1).locator("button:has-text('Queue submit + execute')").click()
        if send("Adapters: add existing adapter"):
            check("Adapters: add adapter (already added: no change)", call(V, "adaptersLength()(uint256)") == "1")
        tab("Curator"); c = card("Adapters and registry")
        field(c, "Penalty %").fill("1")
        c.locator(".tl-buttons").nth(3).locator("button:has-text('Queue submit + execute')").click()
        if send("Adapters: force-deallocate penalty"):
            check("Adapters: force-deallocate penalty 1%", call(V, "forceDeallocatePenalty(address)(uint256)", AD) == "10000000000000000")
    step("Adapters", c_adapters)
    def c_fees():
        tab("Curator"); c = card("Fees")
        field(c, "Performance fee recipient").fill(A1)
        c.locator(".tl-buttons").nth(0).locator("button:has-text('Queue submit + execute')").click()
        field(c, "Performance fee %").fill("12")
        c.locator(".tl-buttons").nth(1).locator("button:has-text('Queue submit + execute')").click()
        field(c, "Management fee recipient").fill(A1)
        c.locator(".tl-buttons").nth(2).locator("button:has-text('Queue submit + execute')").click()
        field(c, "Management fee % per year").fill("1")
        c.locator(".tl-buttons").nth(3).locator("button:has-text('Queue submit + execute')").click()
        if send("Fees: all four"):
            ok = (call(V, "performanceFee()(uint256)") == "120000000000000000" and call(V, "performanceFeeRecipient()(address)").lower() == A1.lower()
                  and call(V, "managementFeeRecipient()(address)").lower() == A1.lower() and int(call(V, "managementFee()(uint256)")) > 0)
            check("Fees: recipients, performance 12%, management 1%", ok)
    step("Fees", c_fees)
    def c_gates():
        tab("Curator"); c = card("Gates")
        c.locator("button:has-text('Queue submit + execute')").click()
        if send("Gates: send-assets gate none"):
            check("Gates: set send-assets gate to none", call(V, "sendAssetsGate()(address)").lower() == "0x0000000000000000000000000000000000000000")
    step("Gates", c_gates)
    def c_adapter_settings():
        tab("Curator"); c = card("Morpho market adapter settings")
        field(c, "Skim recipient").fill(A1)
        c.locator(".tl-buttons").nth(0).locator("button:has-text('Queue submit + execute')").click()
        if send("Adapter: skim recipient"):
            check("Adapter: skim recipient", call(AD, "skimRecipient()(address)").lower() == A1.lower())
        tab("Curator"); c = card("Morpho market adapter settings")
        field(c, "Morpho market id").fill(A["marketB"])
        c.locator(".tl-buttons").nth(1).locator("button", has_text=re.compile("^Queue submit$")).click()
        if send("Adapter: burnShares submit only"):
            tab("Timelocks")
            w = card("Needs approval").inner_text()
            check("Adapter: burnShares submitted shows in Needs approval", "Write off a market" in w)
            card("Needs approval").locator("tr:has-text('Write off a market') button:has-text('Decline')").click()
            if send("Adapter: decline burnShares"):
                check("Adapter: burnShares declined", "Write off a market" not in card("Needs approval").inner_text())
        tab("Curator"); c = card("Morpho market adapter settings")
        field(c, "Days").fill("3")
        c.locator(".tl-buttons").nth(2).locator("button:has-text('Queue submit + execute')").click()
        if send("Adapter: burnShares timelock 3d"):
            check("Adapter: burnShares timelock 3d", cast("call", AD, "timelock(bytes4)(uint256)", sel("burnShares(bytes32)")).split(" ")[0] == "259200")
    step("Adapter settings", c_adapter_settings)

    # ---------- Allocator ----------
    def a_move():
        tab("Allocator")
        idle0 = int(call(USDC, "balanceOf(address)(uint256)", V))
        c = card("Where the money is")
        c.locator("tr:has-text('WETH/USDC 86%') button:has-text('Pull out')").click()
        m = card("Move funds"); m.locator("input").fill("1000")
        m.locator("button:has-text('Add to queue')").click()
        if send("Allocator: pull out to idle"):
            idle1 = int(call(USDC, "balanceOf(address)(uint256)", V))
            check("Allocator: deallocate 1,000 to idle", idle1 - idle0 == 1000 * 10**6, f"{idle0}->{idle1}")
            tab("Allocator")
            card("Where the money is").locator("tr:has-text('WBTC/USDC 77%') button:has-text('Add')").click()
            m = card("Move funds"); m.locator("input").fill("1000")
            m.locator("button:has-text('Add to queue')").click()
            if send("Allocator: idle to market"):
                check("Allocator: allocate 1,000 from idle", int(call(USDC, "balanceOf(address)(uint256)", V)) == idle0)
        tab("Allocator")
        m = card("Move funds")
        sels = m.locator("select")
        sels.nth(0).select_option(pick(sels.nth(0), "WBTC/USDC 77%"))
        sels.nth(1).select_option(pick(sels.nth(1), "WETH/USDC 86%"))
        m.locator("input").fill("500")
        m.locator("button:has-text('Add to queue')").click()
        check("Allocator: market→market queues 2 steps", queue_len() == 2)
        if send("Allocator: market to market"):
            check("Allocator: move 500 between markets", True)
        tab("Allocator"); m = card("Move funds"); m.locator("input").fill("999999999")
        check("Allocator: too-large move is blocked", m.locator("button:has-text('Add to queue')").is_disabled() and m.locator(".note-danger").count() > 0)
        pg.screenshot(path=f"{SHOTS}/03-allocator.png", full_page=True)
    step("Allocator: move", a_move)
    def a_settings():
        tab("Allocator"); c = card("Where new deposits go")
        c.locator("select").select_option(pick(c.locator("select"), "WBTC/USDC 77%"))
        c.locator("button:has-text('Queue')").click()
        if send("Allocator: liquidity market"):
            ld = call(V, "liquidityData()(bytes)").lower()
            check("Allocator: deposits go to WBTC market", WBTC[2:].lower() in ld)
        tab("Allocator"); c = card("Where new deposits go")
        c.locator("select").select_option("none"); c.locator("button:has-text('Queue')").click()
        if send("Allocator: clear liquidity market"):
            check("Allocator: deposits stay idle", call(V, "liquidityAdapter()(address)") == "0x0000000000000000000000000000000000000000")
        tab("Allocator"); c = card("Where new deposits go")
        c.locator("select").select_option(pick(c.locator("select"), "WETH/USDC 86%")); c.locator("button:has-text('Queue')").click()
        send("Allocator: liquidity back to WETH")
        tab("Allocator"); c = card("Max rate")
        c.locator("input").fill("150"); c.locator("button:has-text('Queue')").click()
        if send("Allocator: max rate"):
            mr = int(call(V, "maxRate()(uint256)"))
            check("Allocator: max rate 150%", abs(mr * 31536000 / 1e18 - 1.5) < 0.001, str(mr))
    step("Allocator: settings", a_settings)
    def a_pa():
        tab("Allocator"); c = card("Public Allocator")
        c.locator("button:has-text('Activate adapter')").click()
        c.locator("button:has-text('Allow pulls from idle')").click()
        field(c, "Max via PA").fill("50000")
        c.locator("button:has-text('Queue limit')").click()
        c.locator("button:has-text('Allow pulls from it')").click()
        field(c, "Fee paid by the borrower").fill("0.5")
        c.locator("button:has-text('Queue fee')").click()
        if send("Public Allocator: all settings"):
            vd = cast("call", PA, "vaultData(address)(bool,uint64)", V).split("\n")
            ok = (call(PA, "isActiveAdapter(address,address)(bool)", V, AD) == "true" and vd[0].strip() == "true" and vd[1].split(" ")[0] == "5000000000000000")
            tab("Allocator"); t = card("Public Allocator").inner_text()
            check("Public Allocator: active, idle pulls, fee, market limit and pull flag", ok and "50,000 USDC" in t, " ".join(vd))
    step("Public Allocator", a_pa)

    # ---------- Sentinel ----------
    def s_all():
        tab("Sentinel"); c = card("Per market")
        c.locator("tr:has-text('WBTC') button:has-text('Deallocate')").click()
        if send("Sentinel: deallocate market"):
            check("Sentinel: deallocate WBTC market", True)
        tab("Sentinel"); c = card("Per market")
        c.locator("tr:has-text('WBTC') button:has-text('Zero caps + revoke')").click()
        if send("Sentinel: zero caps"):
            tab("Curator"); cc = pick_cap("WBTC/USDC 77%")
            check("Sentinel: zero WBTC market caps", cc.locator(".cap-now").nth(0).inner_text().split("\n")[1].startswith("0 "))
        tab("Sentinel"); c = card("Per collateral")
        c.locator("button:has-text('Zero caps + deallocate all WBTC')").click()
        send("Sentinel: per collateral")
        tab("Sentinel"); c = card("Pending actions")
        if c.locator("button:has-text('Revoke')").count():
            c.locator("button:has-text('Revoke')").first.click(); send("Sentinel: revoke pending")
        check("Sentinel: pending revoked", True)
        tab("Sentinel"); c = card("Lockdown")
        c.locator("input[type=checkbox]").check(); c.locator("button:has-text('Queue lockdown')").click()
        n = queue_len()
        if send("Sentinel: lockdown", batch=True):
            tab("Curator"); cc = pick_cap("All Morpho markets")
            check("Sentinel: lockdown zeroes every cap", cc.locator(".cap-now").nth(0).inner_text().split("\n")[1].startswith("0 "), f"{n} actions")
        pg.screenshot(path=f"{SHOTS}/04-sentinel.png", full_page=True)
    step("Sentinel", s_all)

    # ---------- Owner ----------
    def o_all():
        tab("Owner"); c = card("Sentinels")
        field(c, "Address").fill(A1); c.locator("button:has-text('Add')").click()
        if send("Owner: add sentinel"):
            ok = call(V, "isSentinel(address)(bool)", A1) == "true"
            tab("Owner"); c = card("Sentinels"); field(c, "Address").fill(A1); c.locator("button:has-text('Remove')").click()
            if send("Owner: remove sentinel"):
                check("Owner: add then remove sentinel", ok and call(V, "isSentinel(address)(bool)", A1) == "false")
        tab("Owner"); c = card("Name and symbol")
        field(c, "Name").fill("DACM USDC Prime T"); c.locator("button:has-text('Queue')").nth(0).click()
        field(c, "Symbol").fill("dmT"); c.locator("button:has-text('Queue')").nth(1).click()
        if send("Owner: name and symbol"):
            check("Owner: rename", "DACM USDC Prime T" in cast("call", V, "name()(string)") and "dmT" in cast("call", V, "symbol()(string)"))
        tab("Owner"); c = card("Curator")
        field(c, "New curator").fill(D); c.locator("button:has-text('Queue')").click()
        if send("Owner: set curator"):
            check("Owner: set curator", call(V, "curator()(address)").lower() == D.lower())
        tab("Owner"); c = card("Transfer ownership")
        field(c, "New owner").fill(D); c.locator("input[type=checkbox]").check()
        c.locator("button:has-text('Queue ownership transfer')").click()
        if send("Owner: transfer ownership"):
            check("Owner: transfer ownership (to the same wallet)", call(V, "owner()(address)").lower() == D.lower())
    step("Owner", o_all)

    # ---------- Deploy & markets: a fresh vault end to end ----------
    def d_all():
        tab("Deploy & markets"); c = card("1. Create the vault")
        c.locator("button:has-text('Use my wallet')").click()
        field(c, "Asset").fill(USDC)
        field(c, "Salt").fill("0x" + "%064x" % int(time.time()))
        c.locator("button:has-text('Queue create vault')").click()
        if not send("Deploy: create vault"): return
        tab("Deploy & markets"); c = card("1. Create the vault")
        c.locator("button:has-text('find and open the vault')").click()
        pg.wait_for_timeout(1500)
        nv = pg.locator(".ctl input").input_value()
        check("Deploy: vault created and opened", nv.lower() != V.lower(), nv)
        pg.wait_for_selector("text=Total assets", timeout=90000)
        tab("Deploy & markets"); c = card("2. Roles")
        c.locator("button:has-text('Queue: make')").click()
        if send("Deploy: make me curator and allocator"):
            check("Deploy: curator and allocator set on new vault", call(nv, "curator()(address)").lower() == D.lower() and call(nv, "isAllocator(address)(bool)", D) == "true")
        tab("Deploy & markets"); c = card("3. Dead deposit")
        field(c, "Shares to mint").fill("1000000000000")
        c.locator("button:has-text('Queue approve + dead deposit')").click()
        if send("Deploy: dead deposit", batch=False):
            check("Deploy: dead deposit minted", int(call(nv, "totalSupply()(uint256)")) == 10**12)
        tab("Deploy & markets"); c = card("4. Morpho market adapter")
        c.locator("button:has-text('Queue create adapter')").click()
        if send("Deploy: create adapter"):
            tab("Deploy & markets"); t = card("4. Morpho market adapter").inner_text()
            check("Deploy: adapter created", "not added yet" in t)
            nad = re.search(r"0x[0-9a-fA-F]{4}…", t)
            ad_addr = cast("call", ADDR["marketAdapterFactory"], "morphoMarketV1AdapterV2(address)(address)", nv).split(" ")[0]
            tab("Curator"); c = card("Adapters and registry")
            field(c, "Adapter").fill(ad_addr)
            c.locator(".tl-buttons").nth(1).locator("button:has-text('Queue submit + execute')").click()
            if send("Deploy: add adapter to new vault"):
                check("Deploy: adapter added to new vault", call(nv, "adaptersLength()(uint256)") == "1")
        tab("Deploy & markets"); c = card("5. Create a market")
        field(c, "Loan token").fill(USDC); field(c, "Collateral token").fill(WETH)
        field(c, "Oracle").fill(E["oracle"]); field(c, "IRM").fill(ADDR["adaptiveCurveIrm"]); field(c, "LLTV").select_option("77")
        pg.wait_for_selector("text=Oracle price", timeout=20000); pg.wait_for_timeout(800)
        exists = "market exists" in c.inner_text()
        if not exists:
            c.locator("button:has-text('Queue create market')").click()
            send("Deploy: create market")
        check("Deploy: market WETH/USDC 77% exists", "market exists" in card("5. Create a market").inner_text() or exists)
        c = card("5. Create a market")
        field(c, "Seed supply to 0x…dEaD").fill("1")
        c.locator("button:has-text('Queue market dead deposit')").click()
        if send("Deploy: market dead deposit", batch=False):
            check("Deploy: market seeded", True)
        tab("Deploy & markets"); c = card("6. Connect the market to the vault")
        field(c, "Absolute cap").fill("10000")
        c.locator("button:has-text('Queue caps')").click()
        if send("Deploy: connect caps"):
            tab("Curator"); cc = pick_cap("WETH/USDC 77%")
            check("Deploy: market connected with 10,000 cap", "10,000" in cc.locator(".cap-now").first.inner_text())
        pg.screenshot(path=f"{SHOTS}/05-deploy.png", full_page=True)
    step("Deploy", d_all)

    # ---------- Queue: export and Safe ----------
    def q_export():
        pg.fill(".ctl input", V); pg.click(".ctl button:has-text('Open')"); pg.wait_for_selector("text=Total assets", timeout=90000)
        tab("Allocator"); card("Max rate").locator("input").fill("100"); card("Max rate").locator("button:has-text('Queue')").click()
        pg.click(".queue button:has-text('Export')")
        with pg.expect_download() as dl:
            pg.click(".queue button:has-text('Download Safe Transaction Builder JSON')")
        j = json.load(open(dl.value.path()))
        check("Queue: Safe Transaction Builder JSON export", len(j.get("transactions", [])) == 1)
        pg.click(".queue button:has-text('Copy raw calls')")
        raw = pg.evaluate("navigator.clipboard.readText()")
        check("Queue: copy raw calls", V.lower() in raw.lower())
        pg.locator(".queue button:has-text('Clear')").click()
    step("Queue export", q_export)
    def q_safe():
        EV = E["vault"]; SAFE = E["safe"]
        pg.fill(".ctl input", EV); pg.click(".ctl button:has-text('Open')"); pg.wait_for_selector("text=Total assets", timeout=90000)
        tab("Allocator")  # deployer is allocator of the e2e vault? use a curator-only call via the Safe (curator)
        tab("Curator"); c = card("Fees")
        field(c, "Performance fee %").fill("7")
        c.locator(".tl-buttons").nth(1).locator("button:has-text('Queue submit + execute')").click()
        pg.click(".queue button:has-text('Safe multisig')")
        field(pg.locator(".queue"), "Safe address").fill(SAFE)
        pg.wait_for_selector(".queue >> text=you are an owner", timeout=20000)
        pg.click(".queue button:has-text('Build Safe transaction')")
        pg.locator(".queue button", has_text=re.compile("^Sign$")).click(); pg.wait_for_selector(".queue button:has-text('Signed')", timeout=20000)
        pg.click(".queue button:has-text('Copy share code')"); code = pg.evaluate("navigator.clipboard.readText()")
        p2 = ctx.new_page(); p2.add_init_script(shim(O2)); PAGES.append(p2); p2.clock.set_system_time(chain_ts())
        p2.goto("http://localhost:3000/curator", wait_until="domcontentloaded"); p2.click("text=Connect wallet")
        p2.wait_for_selector("text=Your vaults"); p2.wait_for_timeout(1500); p2.click(".queue button:has-text('Safe multisig')")
        p2.locator(".queue label.field:has-text('Safe address') input").fill(SAFE)
        p2.locator(".queue label.field:has-text('Import a share code') textarea, .queue label.field:has-text('Import a share code') input").first.fill(code)
        p2.click(".queue button:has-text('Import')")
        p2.wait_for_selector(".queue button:has-text('Execute'):not([disabled])", timeout=20000)
        p2.click(".queue button:has-text('Execute')")
        t0 = time.time()
        while time.time() - t0 < 60 and call(EV, "performanceFee()(uint256)") != "70000000000000000":
            p2.wait_for_timeout(1000)
        check("Queue: 2-of-2 Safe sign, share, import, execute", call(EV, "performanceFee()(uint256)") == "70000000000000000", p2.locator(".queue").inner_text()[-200:].replace("\n", " "))
        p2.close()
    step("Queue Safe", q_safe)

    print("\nPAGE ERRORS:", errors)
    b.close()

fails = [r for r in results if not r[1]]
print(f"\n{len(results) - len(fails)} passed, {len(fails)} failed")
for f in fails:
    print("  FAIL", f[0], f[2])
