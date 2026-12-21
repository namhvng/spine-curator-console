// Stand-in for the Telegram Bot API on :8099 (TELEGRAM_API_BASE=http://127.0.0.1:8099). Logs calls to /tmp/tg.log.
import http from "node:http";
import fs from "node:fs";
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const method = req.url.split("/").pop();
    fs.appendFileSync("/tmp/tg.log", JSON.stringify({ method, body: body ? JSON.parse(body) : {} }) + "\n");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true, result: method === "getMe" ? { username: "spine_alerts_bot" } : true }));
  });
}).listen(8099, "127.0.0.1", () => console.log("fake telegram on :8099"));
