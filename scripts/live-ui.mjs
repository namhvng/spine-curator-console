// Live UI test of spine-curator.vercel.app on RISE, run in the sandbox.
// The page gets an injected wallet whose signing happens here in Node with the test key.
import fs from "node:fs";
import { chromium } from "playwright";
import { createWalletClient, createPublicClient, http, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const SITE = "https://spine-curator.vercel.app";
const VAULT = "0x7a93D222DbAa3523dC42dEf7329Bebc115acE010";
const rise = defineChain({ id: 4153, name: "RISE", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["https://rpc.risechain.com"] } } });
const acct = privateKeyToAccount(fs.readFileSync(process.env.HOME + "/w/user_key.txt", "utf8").trim());
const wal = createWalletClient({ chain: rise, account: acct, transport: http() });
const pub = createPublicClient({ chain: rise, transport: http() });
const step = process.argv[2] || "all";
const out = (...a) => console.log(...a);
const shots = process.env.HOME + "/w/shots";
fs.mkdirSync(shots, { recursive: true });

const SHIM = `(() => {
  const account = '${acct.address}';
  const listeners = {};
  window.ethereum = {
    isMetaMask: true,
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account];
      if (method === 'eth_chainId') return '0x1039';
      if (method === 'net_version') return '4153';
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
      if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return [{ parentCapability: 'eth_accounts' }];
      if (method === 'eth_sendTransaction') return window.__spineSend(JSON.stringify(params[0]));
      if (method === 'personal_sign') return window.__spineSign(params[0]);
      const r = await fetch('https://rpc.risechain.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params: params || [] }) });
      const j = await r.json();
      if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; }
      return j.result;
    },
    on: (e, f) => { (listeners[e] = listeners[e] || []).push(f); },
    removeListener: () => {},
  };
  window.dispatchEvent(new Event('ethereum#initialized'));
})();`;

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } });
await ctx.exposeFunction("__spineSend", async (json) => {
  const t = JSON.parse(json);
  const hash = await wal.sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : undefined, account: acct, chain: rise });
  out("  tx", hash);
  return hash;
});
await ctx.exposeFunction("__spineSign", async (msg) => acct.signMessage({ message: { raw: msg } }));
await ctx.addInitScript(SHIM);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text().slice(0, 200)));
const shot = (n) => page.screenshot({ path: `${shots}/${n}.png`, fullPage: true });

async function connect() {
  if (await page.locator("header .acctBtn:has-text('0x583f')").count()) return;
  await page.click("header .acctBtn");
  // Privy modal: pick the browser wallet
  for (const label of ["MetaMask", "Browser wallet", "Continue with a wallet", "Detected"]) {
    const el = page.getByText(label, { exact: false }).first();
    if (await el.isVisible().catch(() => false)) { await el.click(); await page.waitForTimeout(1500); }
    if (await page.locator("header .acctBtn:has-text('0x583f')").count()) break;
  }
  await page.waitForSelector("header .acctBtn:has-text('0x583f')", { timeout: 60000 });
  out("connected");
}

try {
  await page.goto(SITE + "/", { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForSelector("table.tb tbody tr", { timeout: 60000 });
  await page.waitForTimeout(3000);
  out("EARN rows:", (await page.locator("table.tb tbody tr").allInnerTexts()).map((r) => r.replace(/\s+/g, " ")));
  out("open-by box shown:", await page.locator(".open-by").count());
  await shot("1-earn");

  await page.goto(SITE + "/borrow", { waitUntil: "networkidle" });
  await page.waitForSelector("table.tb tbody tr", { timeout: 60000 });
  await page.waitForTimeout(3000);
  out("BORROW rows:", (await page.locator("table.tb tbody tr").allInnerTexts()).map((r) => r.replace(/\s+/g, " ")));
  await shot("2-borrow");

  await page.goto(SITE + "/vault/" + VAULT, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Vault performance", { timeout: 60000 });
  await page.waitForTimeout(3000);
  await connect();
  await page.waitForTimeout(3000);
  out("VAULT stats:", (await page.locator(".stats").first().innerText()).replace(/\s+/g, " "));
  if (step === "all" || step === "deposit") {
    await page.fill("aside .amt input", "3");
    await page.waitForTimeout(800);
    out("impact:", (await page.locator("aside .panel").innerText()).replace(/\s+/g, " ").slice(0, 260));
    await page.click("aside .go");
    await page.waitForFunction(() => { const li = [...document.querySelectorAll(".steps li")]; return li.length && (li.every((x) => x.classList.contains("done")) || li.some((x) => x.classList.contains("fail"))); }, null, { timeout: 120000 });
    out("deposit steps:", await page.locator(".steps li").allInnerTexts(), "err:", await page.locator("aside .panel .err").allInnerTexts());
    await page.waitForTimeout(6000);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(5000);
    out("position:", (await page.locator(".posc").first().innerText()).replace(/\s+/g, " "));
    await page.click("aside .seg >> text=Withdraw");
    await page.fill("aside .amt input", "1");
    await page.waitForTimeout(800);
    await page.click("aside .go");
    await page.waitForFunction(() => { const li = [...document.querySelectorAll(".steps li")]; return li.length && (li.every((x) => x.classList.contains("done")) || li.some((x) => x.classList.contains("fail"))); }, null, { timeout: 120000 });
    out("withdraw steps:", await page.locator(".steps li").allInnerTexts(), "err:", await page.locator("aside .panel .err").allInnerTexts());
    await page.waitForTimeout(6000);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(5000);
    out("position after:", (await page.locator(".posc").first().innerText()).replace(/\s+/g, " "));
    out("VAULT stats after:", (await page.locator(".stats").first().innerText()).replace(/\s+/g, " "));
    await shot("3-vault");
  }

  if (step === "all" || step === "curator") {
    await page.goto(SITE + "/curator", { waitUntil: "networkidle" });
    await page.fill("input[placeholder='Vault address 0x…']", VAULT);
    await page.click(".ctl >> text=Open");
    await page.waitForSelector("text=Total assets", { timeout: 120000 });
    await page.waitForTimeout(8000);
    out("roles:", (await page.locator(".ph h1").innerText()).replace(/\s+/g, " "));
    out("dashboard:", (await page.locator(".console-main").innerText()).replace(/\s+/g, " ").slice(0, 1500));
    await shot("4-curator");
    for (const t of ["Curator", "Allocator", "Sentinel", "Owner", "Deploy & markets"]) {
      await page.click(`nav.tabs >> text=${t}`);
      await page.waitForTimeout(1500);
      out(`TAB ${t}:`, (await page.locator(".console-main").innerText()).replace(/\s+/g, " ").slice(0, 700));
      await shot("5-" + t.replace(/\W+/g, ""));
    }
    // execute a harmless allocator action through the queue: set max rate to its current value (200% APR)
    await page.click("nav.tabs >> text=Allocator");
    await page.waitForTimeout(1000);
    const mr = page.locator("label:has-text('Max rate') input").first();
    await mr.fill("200");
    await page.locator("button:has-text('Queue set max rate')").first().click();
    await page.waitForSelector(".queue-list li", { timeout: 10000 });
    out("queued:", await page.locator(".queue-list li").allInnerTexts());
    const sendBtn = page.locator(".queue button:has-text('Send')").first();
    await sendBtn.click();
    await page.waitForTimeout(20000);
    out("queue after send:", (await page.locator(".queue").innerText()).replace(/\s+/g, " ").slice(0, 600));
    await shot("6-queue");
  }
} catch (e) {
  out("TEST ERROR:", e.message.split("\n")[0]);
  await shot("error");
} finally {
  out("PAGE ERRORS:", errors.slice(0, 15));
  await b.close();
}
