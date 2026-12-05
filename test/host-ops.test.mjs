import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDockerAgent } from "../deploy/nas-docker-agent.mjs";
import { apply } from "../plugins/host-ops/host.mjs";
import { createConnection } from "../plugins/docker-manager/connection.mjs";
import { localDocker } from "../plugins/docker-manager/generated-local.mjs";
import { executeHostCommand, planHostCommand, redactHostOutput } from "../plugins/host-ops/commands.mjs";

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
  const token = "testing-host-ops-without-a-real-token";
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


test("safe read pipelines and normal host maintenance work on local and SSH", async t => {
  const base=await mkdtemp(join(tmpdir(),"host-commands-"));
  t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,"ssh"),"#!/bin/sh\nfor command do :; done\nexec /bin/sh -c \"$command\"\n",{mode:0o700});
  await writeFile(join(base,"ps"),"#!/bin/sh\nprintf 'PID COMMAND STAT\\n1 init S\\n2 worker R\\n3 server S\\n'\n",{mode:0o700});
  const previous=process.env.PATH;process.env.PATH=base+":"+previous;t.after(()=>process.env.PATH=previous);
  for(const command of ["rm -rf /","mkfs /dev/sda","dd of=/dev/sda","reboot","shutdown","chmod -R 777 /",
    "cat /proc/1/environ","cat /run/agent.token","cat /tmp/runs.sqlite","hostname; id","ps | tee /tmp/state",
    "uname -sr > file","ps | awk 'BEGIN {system(\"id\")}'","docker exec app sh","systemctl restart sshd"])
    for(const risk of ["read","write"]) assert.throws(()=>planHostCommand(command,risk,{services:["sshd"]}),/unsupported/);
  assert.deepEqual(planHostCommand("systemctl restart demo.service","write",{services:["demo.service"]}),[["systemctl","restart","demo.service"]]);
  assert.throws(()=>planHostCommand("systemctl restart demo.service","write"),/unsupported/);
  assert.deepEqual(planHostCommand("rm -- /media/clip","confirm"),[["@delete","/media/clip"]]);
  for(const commandMode of ["local","ssh"]){
    const config={commandMode,sshTarget:"dev@host"};
    const output=await executeHostCommand(planHostCommand("ps | head -n 3","read"),config);
    assert.equal(output.ok,true);assert.match(output.output,/PID/);assert.ok(output.output.trim().split("\n").length<=3);
    const system=await executeHostCommand(planHostCommand("uname -sr","write"),config);
    assert.equal(system.ok,true);assert.match(system.output,/Linux/);
  }
  assert.doesNotMatch(redactHostOutput("--password private\nBearer test-token\n-----BEGIN OPENSSH PRIVATE KEY-----\nsecret\n"),/private|test-token|secret/);
});

test("all three file backends share the configured roots and the ordinary confirmation contract", async t => {
  const base=await mkdtemp(join(tmpdir(),"host-ops-"));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const root=join(base,"media");await mkdir(root);
  await writeFile(join(root,"item.txt"),"sample");
  await writeFile(join(base,"ssh"),"#!/bin/sh\nfor command do :; done\nexec /bin/sh -c \"$command\"\n",{mode:0o700});
  const previous=process.env.PATH;process.env.PATH=base+":"+previous;t.after(()=>process.env.PATH=previous);
  const actions=new Map(),routes=new Map(),stored=new Map(),calls=[];
  apply({config:{},kv:stored,registerRoute(route){routes.set(route.method+route.path, route.handler);},
    registerAction(action){actions.set(action.id,action);},
    getService:id=>id==="host-agent"?{
      capabilities:async()=>({files:true,fileRoots:[root],agentVersion:"2.4.0"}),
      files(method,path,input){
        calls.push({method,path,input});
        return method==="GET" ? {path:input.path,inode:"128",kind:"file",size:42,items:[]} : {ok:true};
      }}:null});
  const route=(key,body)=>routes.get(key)({body});
  const run=(key,input)=>actions.get(key).handler({input},{});
  for(const key of ["move_overwrite","delete","host_destructive"]){
    assert.equal(actions.get(key).risk,"confirm");assert.equal(actions.get(key).confirm_always,undefined);
  }
  assert.equal((await route("GET/settings")).body.fileMode,"local");
  for(const fileMode of ["local","ssh","agent"]){
    const config={fileMode,directories:[{path:root,label:"Files"}],sshTarget:"fixture"};
    assert.equal((await route("PUT/settings",config)).body.fileMode,fileMode);
    const result=await run("stat_path",{path:join(root,"item.txt")});
    assert.equal(result.ok,true,result.summary);assert.match(result.data.inode,/^\d+$/);
    assert.equal((await run("stat_path",{path:base})).summary,"file_path_forbidden");
    assert.equal((await run("delete",{path:root})).summary,"file_root_protected");
  }
  assert.ok(calls.length);
  const result=await run("delete",{path:join(root,"item.txt")});
  assert.match(result.summary,/item.txt.*42 bytes/);
  assert.equal(calls.at(-1).input.expectedInode,"128");
});

test("Docker Manager uses the Unix socket in local mode and preserves configured Agent fallback", async t=>{
  const base=await mkdtemp(join(tmpdir(),"native-docker-"));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const docker=join(base,"docker"),sock=join(base,"docker.sock");
  await writeFile(docker,"#!/bin/sh\nexit 0\n",{mode:0o700});
  const station=createServer((request,response)=>{
    const result=request.url==="/version"?{Version:"fixture"}:request.url==="/containers/json?all=1"?[]:null;
    response.writeHead(result?200:404,{"content-type":"application/json"});response.end(JSON.stringify(result));
  });
  station.listen(sock);await once(station,"listening");t.after(()=>station.close());
  const native=await localDocker({socket_path:sock,docker_bin:docker},base);
  assert.deepEqual(await native.request("/inventory"),[]);
  assert.equal((await native.request("/capabilities")).management,true);
  let headers;
  const remote=createServer((request,response)=>{
    headers=request.headers;response.end(JSON.stringify({agentVersion:"remote"}));
  });
  remote.listen(0,"127.0.0.1");await once(remote,"listening");t.after(()=>remote.close());
  const config={socket_path:sock,docker_bin:docker,agent_url:"http://127.0.0.1:"+remote.address().port,
    agent_token:"test-private-agent-credential"};
  const connection=createConnection({config,kv:new Map(),dataDir:base});
  const status=await connection.describe();
  assert.equal(status.activeMode,"agent");assert.ok(!JSON.stringify(status).includes(config.agent_token));
  assert.equal(headers.authorization,"Bearer "+config.agent_token);
  assert.equal((await connection.save({connectionMode:"local"})).activeMode,"local");
  assert.deepEqual(await connection.agent("/inventory"),[]);
});
