import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:tls";
import test from "node:test";
import { apply } from "../plugins/mail-source/host.mjs";
import { readMailbox } from "../plugins/mail-source/imap.mjs";
import { parseMail } from "../plugins/mail-source/mime.mjs";
import { parseTriggers, eventInputs } from "../plugins/workflows/triggers.mjs";

const password = "fake-account-app-password-567";
const raw = Buffer.from("Subject: =?UTF-8?B?" + Buffer.from("电影续费发票").toString("base64") +
  "?=\r\nFrom: Billing <fixture@example.invalid>\r\nContent-Type: multipart/alternative; boundary=demo\r\n\r\n" +
  "--demo\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n" +
  "Paid =33=30 CNY. Bearer " + password + "\r\n--demo\r\nContent-Type: text/html\r\n\r\n" +
  "<p>HTML alternative</p>\r\n--demo--\r\n");

async function fixture(t) {
  const dirname = await mkdtemp(join(tmpdir(), "loom-mail-fixture-"));
  const key = join(dirname, "key.pem"), crt = join(dirname, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", crt,
    "-subj", "/CN=mail-fixture", "-addext", "subjectAltName=IP:127.0.0.1", "-days", "2"], { stdio: "ignore" });
  const ca = await readFile(crt), commands = [];
  let count = 1, validity = 17;
  const clients = new Set();
  const server = createServer({ key: await readFile(key), cert: ca }, socket => {
    clients.add(socket);
    socket.on("close", () => clients.delete(socket));
    socket.on("error", () => {});
    socket.write("* OK fixture\r\n");
    let pending = "";
    socket.setEncoding("utf8");
    socket.on("data", chunk => {
      pending += chunk;
      while (pending.includes("\r\n")) {
        const [line, ...rest] = pending.split("\r\n");
        pending = rest.join("\r\n");
        const tag = line.split(" ", 1)[0], command = line.slice(tag.length + 1);
        commands.push(command.startsWith("LOGIN ") ? "LOGIN" : command);
        if (command.startsWith("LOGIN ")) socket.write(tag + " OK authenticated\r\n");
        else if (command === 'EXAMINE "INBOX"') socket.write("* OK [UIDVALIDITY " + validity + "] Prefix\r\n* OK [UIDNEXT " +
          (count + 1) + "] Cursor\r\n" + tag + " OK [READ-ONLY] examined\r\n");
        else if (command.startsWith("UID SEARCH ")) {
          const first = Number(/UID (\d+):\*/.exec(command)?.[1] ?? 1);
          const ids = Array.from({ length: count }, (_, index) => index + 1).filter(uid => uid >= first);
          socket.write("* SEARCH " + ids.join(" ") + "\r\n" + tag + " OK found\r\n");
        } else if (/^UID FETCH [\d,]+ \(UID INTERNALDATE BODY\.PEEK\[\]<0\.65536>\)$/.test(command)) {
          for (const uid of command.split(" ")[2].split(",")) {
            socket.write('* 1 FETCH (UID ' + uid + ' INTERNALDATE "12-Nov-2026 03:30:00 +0000" BODY[]<0> {' + raw.length + "}\r\n");
            socket.write(raw.subarray(0, 20));
            socket.write(raw.subarray(20));
            socket.write(")\r\n");
          }
          socket.write(tag + " OK fetched\r\n");
        } else socket.write(tag + " BAD forbidden\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    for (const socket of clients) socket.destroy();
    await new Promise(resolve => server.close(resolve));
    await rm(dirname, { recursive: true, force: true });
  });
  return { dirname, ca, commands, add() { count++; }, changeUidValidity() { validity++; },
    account: { host: "127.0.0.1", port: server.address().port, username: "fixture@example.invalid", password, folder: "INBOX" } };
}

test("native TLS uses EXAMINE and bounded BODY.PEEK with UIDVALIDITY and incremental UIDs", async t => {
  const f = await fixture(t);
  const now = Date.UTC(2026, 10, 13);
  await assert.rejects(readMailbox(f.account, {}, { testOnly: true }), /mail_connection_failed/);
  assert.deepEqual(f.commands, []);
  const first = await readMailbox(f.account, {}, { ca: f.ca, now });
  assert.equal(first.lastUid, 1);
  const mail = parseMail(first.messages[0].content, first.messages[0].internalDate, now, [password]);
  assert.equal(mail.subject, "电影续费发票");
  assert.match(mail.content, /Paid 30 CNY/);
  assert.doesNotMatch(mail.content, /fake-account|HTML alternative/);
  assert.deepEqual(mail.tags, ["billing"]);
  const modern = parseMail(Buffer.from("Subject: 安全告警\r\n\r\n磁盘已离线"), undefined, now);
  assert.equal(modern.subject, "安全告警");
  assert.equal(modern.content, "磁盘已离线");
  const privateKey = parseMail(Buffer.from("Subject: Sample\r\n\r\n-----BEGIN OPENSSH PRIVATE KEY-----\nfixture-only-key-data\n-----END OPENSSH PRIVATE KEY-----"), undefined, now);
  assert.equal(privateKey.content, "[redacted]");
  f.add();
  const next = await readMailbox(f.account, first, { ca: f.ca, now });
  assert.deepEqual(next.messages.map(message => message.uid), [2]);
  assert.equal(next.lastUid, 2);
  f.changeUidValidity();
  const reset = await readMailbox(f.account, next, { ca: f.ca, now });
  assert.notEqual(reset.uidValidity, next.uidValidity);
  assert.deepEqual(reset.messages.map(message => message.uid), [1, 2]);
  assert.ok(f.commands.some(command => command.startsWith("UID SEARCH SINCE ")));
  assert.ok(f.commands.includes("UID SEARCH UID 2:*"));
  assert.ok(f.commands.every(command => /^(LOGIN|EXAMINE |UID (SEARCH|FETCH) )/.test(command)));
});

test("mail credentials stay encrypted and unavailable memory degrades to redacted summaries", async t => {
  const f = await fixture(t);
  const kv = new Map(), routes = new Map(), actions = new Map(), events = [], notices = [], archived = [];
  const services = new Map();
  const registeredSecrets = new Set();
  const storage = { get: key => structuredClone(kv.get(key)), set: (key, value) => kv.set(key, structuredClone(value)),
    delete: key => kv.delete(key), list: prefix => [...kv].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })) };
  const ctx = { dataDir: f.dirname, kv: storage, events: { emit: (type, payload) => events.push({ type, payload }) },
    registerSecret: value => { registeredSecrets.add(value); return () => registeredSecrets.delete(value); },
    registerRoute: route => routes.set(route.method + " " + route.path, route),
    registerAction: action => actions.set(action.id, action), getService: name => services.get(name),
    onActivate() {}, onDispose() {} };
  apply(ctx, { connectMailbox: (entry, cursor, options) => readMailbox(entry, cursor, { ...options, ca: f.ca }),
    now: () => Date.UTC(2026, 10, 13) });
  const call = (route, body, params = {}, query = {}) => routes.get(route).handler({ body, params, query });
  const response = await call("POST /accounts", { ...f.account, label: "Demo", notify: true });
  const id = response.body.id;
  assert.ok(id);
  assert.equal(response.body.hasPassword, true);
  assert.ok(registeredSecrets.has(password));
  assert.equal(kv.get("imap-credential:" + id), password);
  assert.doesNotMatch(JSON.stringify(kv.get("imap-account:" + id)), /passwordCipher|fake-account-app-password/);
  await assert.rejects(readFile(join(ctx.dataDir,"imap-key.bin")), { code:"ENOENT" });
  assert.doesNotMatch(JSON.stringify(response.body), /passwordCipher|fake-account-app-password/);
  services.set("notify", { send: item => notices.push(item) });
  assert.equal((await call("POST /accounts/:id/test", {}, { id })).body.ok, true);
  const first = await call("POST /accounts/:id/sync", {}, { id });
  assert.equal(first.body.imported, 1);
  assert.equal(first.body.archiveAvailable, false);
  assert.equal(events[0].type, "mail.message.received");
  assert.doesNotMatch(JSON.stringify([events, notices]), /fake-account-app-password/);
  assert.equal(notices.length, 1);
  const filters = await call("GET /messages", undefined, {}, { sender: "billing", tags: "billing" });
  assert.equal(filters.body.items.length, 1);
  services.set("memory", { ingest: (source, rows) => archived.push([source, rows]), purgeSource: () => archived.splice(0) });
  const replay = await call("POST /accounts/:id/sync", {}, { id });
  assert.equal(replay.body.imported, 0);
  assert.equal(archived[0][0], "mail:" + id);
  assert.equal(archived[0][1].length, 1);
  assert.equal(notices.length, 1);
  assert.ok(["list", "search", "sync"].every(name => actions.get(name).risk === "read"));
  assert.equal((await call("DELETE /accounts/:id/archive", {}, { id })).body.cleared, true);
  assert.equal((await call("GET /messages")).body.items.length, 0);
  assert.equal((await call("POST /accounts/:id/sync", {}, { id })).body.imported, 0);
  const key = randomBytes(32), iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(id));
  const encrypted = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  const legacy = [iv, cipher.getAuthTag(), encrypted].map(part => part.toString("base64url")).join(".");
  await writeFile(join(ctx.dataDir, "imap-key.bin"), key, { mode: 0o600, flag: "wx" });
  kv.delete("imap-credential:" + id);
  kv.get("imap-account:" + id).passwordCipher = legacy;
  assert.equal((await call("POST /accounts/:id/test", {}, { id })).body.ok, true);
  assert.equal(kv.get("imap-credential:" + id), password);
  assert.equal(kv.get("imap-account:" + id).passwordCipher, undefined);
  assert.equal(parseTriggers([{ type: "event", event: events[0].type }])[0].event, events[0].type);
  assert.equal(eventInputs(events[0], "workflows").category, "billing");
});

test("mail keeps more than 100 local summaries within the configured retention period", async t => {
  const dirname=await mkdtemp(join(tmpdir(),"loom-mail-pages-"));
  t.after(()=>rm(dirname,{recursive:true,force:true}));
  const store=new Map(), routes=new Map();
  const now=Date.UTC(2026,11,5);
  apply({ dataDir:dirname,kv:{get:key=>store.get(key),set:(key,value)=>store.set(key,value),delete:key=>store.delete(key),
    list:prefix=>[...store].filter(([key])=>key.startsWith(prefix)).map(([key,value])=>({key,value}))},
    registerSecret(){},registerRoute(route){routes.set(route.method+" "+route.path,route.handler);},
    events:{emit(){}},getService(){},registerAction(){},onActivate(){},onDispose(){}},
  { now:()=>now,connectMailbox:async (_account,previous)=>{
    const from=previous.lastUid??0;
    return {uidValidity:1,lastUid:from+75,messages:Array.from({length:75},(_,index)=>({
      uid:from+index+1,content:Buffer.from("Subject: Test "+(from+index)+"\r\n\r\nContent"),internalDate:new Date(now).toISOString(),
    }))};
  }});
  const call=(route,body,params={},query={})=>routes.get(route)({body,params,query});
  const account=(await call("POST /accounts",{label:"Test",host:"mail.fixture",username:"test",password})).body;
  for(let i=0;i<2;i++)assert.equal((await call("POST /accounts/:id/sync",{}, {id:account.id})).body.imported,75);
  const first=(await call("GET /messages",undefined,{}, {limit:"100"})).body;
  const last=(await call("GET /messages",undefined,{}, {limit:"100",offset:String(first.nextOffset)})).body;
  assert.equal(first.items.length,100);
  assert.equal(last.items.length,50);
  assert.equal(last.nextOffset,null);
  assert.equal(new Set([...first.items,...last.items].map(row=>row.dedupKey)).size,150);
});
