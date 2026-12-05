import assert from "node:assert/strict";
import { once } from "node:events";
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDockerAgent } from "../deploy/nas-docker-agent.mjs";
import { apply } from "../plugins/nas-ops/host.mjs";
import { createHostSsh, planHostCommand, redactHostOutput } from "../plugins/nas-ops/ssh.mjs";

test("authenticated native files stay inside the mount and retain hard-link identity", async t => {
  const base = await mkdtemp(join(tmpdir(), "nas-files-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const media = join(base, "media"), work = join(base, "work"), secret = join(work, "nas-hub"), outside = join(base,"outside");
  await Promise.all([mkdir(media),mkdir(secret,{recursive:true})]);
  await writeFile(outside,"unreachable");
  await symlink(base,join(media,"escape"));
  await symlink(outside,join(media,"outside.txt"));
  await writeFile(join(secret,"operational.json"),"{}");
  await writeFile(join(work,"bad.db"),"should not be visible");
  const token = "testing-nas-ops-without-a-real-token";
  const app = await createDockerAgent({ token,stateDir:join(base,"state"),fileRoots:[media,work],fileDeniedPaths:[secret] });
  app.listen(0,"127.0.0.1");
  await once(app,"listening");
  t.after(() => { app.closeAllConnections();app.close(); });
  const origin = "http://127.0.0.1:" + app.address().port + "/v1";
  async function call(path, args, method = "GET", auth = true) {
    const response = await fetch(origin+path+(method==="GET"&&args ? "?"+new URLSearchParams(args) : ""), {
      method, headers: auth ? { authorization:"Bearer "+token } : {},
      ...(method!=="GET"&&{body:JSON.stringify(args)}),
    });
    return { status:response.status, body:await response.json() };
  }
  assert.equal((await call("/files/list",{path:media},"GET",false)).status,401);
  const caps = (await call("/capabilities")).body;
  assert.equal(caps.agentVersion,"2.4.0");
  assert.deepEqual(caps.fileRoots.sort(),[media,work].sort());
  for (const path of [outside,media+"/../outside",join(secret,"operational.json"),join(work,"bad.db"),join(media,"escape/outside"),join(media,"outside.txt")])
    assert.ok((await call("/files/read",{path})).status>=400,path);
  const from=join(media,"source.txt"), to=join(media,"linked.txt"), moved=join(media,"moved.txt");
  const text="开始abcdef".repeat(16000);
  assert.equal((await call("/files/write",{path:from,text},"POST")).status,200);
  const partial=(await call("/files/read",{path:from,limit:4})).body;
  assert.deepEqual(partial,{text:"开",offset:0,nextOffset:3,truncated:true});
  assert.equal((await call("/files/read",{path:from,offset:3,limit:5})).body.text,"始ab");
  assert.equal((await call("/files/hardlink",{from,to},"POST")).status,200);
  const before=(await call("/files/stat",{path:from})).body;
  assert.equal(before.nlink,2);
  assert.equal((await call("/files/stat",{path:to})).body.inode,before.inode);
  assert.equal((await call("/files/move",{from,to},"POST")).status,409);
  assert.equal((await call("/files/move",{from,to:moved},"POST")).status,200);
  assert.equal((await call("/files/stat",{path:moved})).body.inode,before.inode);
  assert.equal((await call("/files",{path:media,recursive:true},"DELETE")).status,403);
  assert.equal((await call("/files",{path:moved,expectedInode:"1"},"DELETE")).status,409);
  assert.equal((await call("/files",{path:moved,expectedInode:before.inode},"DELETE")).status,200);
  assert.equal(await readFile(to,"utf8"),text);
  assert.equal((await call("/files/search",{path:media,suffix:".txt",minSize:1000})).body.items.length,1);
  assert.ok((await call("/files/du",{path:media})).body.items.find(item=>item.path===to).bytes>0);
  const dir=join(work,"one","two");
  await call("/files/mkdir",{path:dir,recursive:true},"POST");
  await link(outside,join(dir,"notes.txt"));
  await call("/files",{path:join(work,"one"),recursive:true},"DELETE");
  assert.equal(await readFile(outside,"utf8"),"unreachable");
  assert.equal((await call("/files",{path:join(media,"escape")},"DELETE")).status,200);
  assert.equal(await readFile(outside,"utf8"),"unreachable");
  await writeFile(join(work,"binary.dat"),Buffer.from([1,0,3]));
  assert.equal((await call("/files/read",{path:join(work,"binary.dat")})).status,422);
});

test("host diagnostics use typed SSH plans and redact credentials before returning captured output", async () => {
  const recipes = { restart: {path:"/share/homes/admin/ops/restart-task",risk:"write"},
    wipe_fixture: {path:"/share/homes/admin/ops/purge-fixture",risk:"confirm"} };
  for(const input of ["rm -rf /","mkfs /dev/sda","dd of=/dev/sda","reboot","poweroff","shutdown","cat ~/.ssh/id_rsa",
    "cat /proc/1/environ","cat /run/agent.token","cat /tmp/runs.sqlite","hostname; id","hostname | id","docker exec app sh","run wipe_fixture"])
    for(const risk of ["read","write"]) assert.throws(()=>planHostCommand(input,risk,recipes),/unsupported/);
  assert.deepEqual(planHostCommand("run restart","write",recipes),[recipes.restart.path]);
  assert.throws(()=>planHostCommand("run restart foo","write",recipes));
  assert.deepEqual(planHostCommand("run wipe_fixture","confirm",recipes),[recipes.wipe_fixture.path]);
  let params;
  const host=createHostSsh({host_recipes:recipes},async (tool,args,options)=>{
    params={tool,args,options};
    return {stdout:"--password hidden-one\nAuthorization: Bearer hidden-two\n"+"x".repeat(40000),stderr:""};
  });
  const result=await host.execute("hostname","read");
  assert.equal(result.ok,true);
  assert.equal(result.truncated,true);
  assert.equal(Buffer.byteLength(result.output),32768);
  assert.doesNotMatch(result.output,/hidden/);
  assert.equal(params.args.at(-1),"'hostname'");
  assert.ok(params.args.includes("StrictHostKeyChecking=yes"));
  assert.equal(params.options.timeout,28000);
  assert.equal(redactHostOutput("-----BEGIN OPENSSH PRIVATE KEY-----\nhidden\n"),"[REDACTED]");
});

test("NAS operations use the shared Agent through declarative action risks", async () => {
  const actions=new Map(), calls=[];
  apply({config:{},registerRoute(){},registerAction(action){ actions.set(action.id,action); },
    getService:id=> id==="nas-agent" ? {files(method,path,input){
      calls.push({method,path,input}); return method==="GET" ? {path:"/media/file",inode:"128",kind:"file",size:42} : {ok:true};
    }} : null });
  assert.equal(actions.get("list_dir").risk,"read");
  assert.equal(actions.get("host_read").risk,"read");
  assert.equal(actions.get("write_text").risk,"write");
  assert.equal(actions.get("host_exec").risk,"write");
  for(const id of ["move_overwrite","delete","host_destructive"]){
    assert.equal(actions.get(id).risk,"confirm");
    assert.equal(actions.get(id).confirm_always,undefined);
  }
  const result=await actions.get("delete").handler({input:{path:"/media/file"}},{});
  assert.match(result.summary,/\/media\/file.*42 bytes/);
  assert.equal(calls[1].input.expectedInode,"128");
});
