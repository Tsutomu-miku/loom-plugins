import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDockerAgent } from "../deploy/nas-docker-agent.mjs";
import { createFiles } from "../deploy/docker-agent/files.mjs";
import { apply } from "../plugins/host-ops/host.mjs";
import { createConnection } from "../plugins/docker-manager/connection.mjs";
import { localDocker } from "../plugins/docker-manager/generated-local.mjs";
import { commandOutput, executeHostCommand, planHostCommand, redactHostOutput } from "../plugins/host-ops/commands.mjs";

test("authenticated native files stay inside the mount and retain hard-link identity", async t => {
  const base = await mkdtemp(join(tmpdir(), "nas-files-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const media = join(base, "media"), work = join(base, "work"), secret = join(work, "nas-hub"), outside = join(base,"outside");
  await Promise.all([mkdir(media),mkdir(secret,{recursive:true})]);
  await writeFile(outside,"unreachable");
  await symlink(base,join(media,"escape"));
  await symlink(outside,join(media,"outside.txt"));
  await writeFile(join(secret,"operational.json"),"{}");
  await mkdir(join(work,".git"));
  for(const name of [".env","secrets.ts","app.db"]) await writeFile(join(work,name),"fixture");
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
  for (const path of [outside,media+"/../outside",join(secret,"operational.json"),join(media,"escape/outside"),join(media,"outside.txt")])
    assert.ok((await call("/files/read",{path})).status>=400,path);
  assert.deepEqual((await call("/files/list",{path:work})).body.items.map(item=>item.name).sort(),
    [".env",".git","app.db","secrets.ts"]);
  for(const name of [".env","secrets.ts","app.db"])
    assert.equal((await call("/files/read",{path:join(work,name)})).body.text,"fixture");
  assert.equal((await call("/files/stat",{path:join(work,".git")})).body.kind,"dir");
  const moves=await Promise.all(["one.tmp","two.tmp"].map(async name=>{
    const from=join(media,name);
    await writeFile(from,name);
    return {from,to:from+".moved"};
  }));
  assert.deepEqual(await Promise.all(moves.map(async move=>(await call("/files/move",move,"POST")).status)),[200,200]);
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

  const searchRoot=join(media,"search fixture");
  await mkdir(searchRoot);
  const matches=Array.from({length:280},(_,i)=>join(searchRoot,"result "+String(i).padStart(3,"0")+".txt"));
  await Promise.all(matches.map(path=>writeFile(path,"fixture")));
  const search=async (limit,offset=0)=>(await call("/files/search",{path:searchRoot,suffix:".txt",limit,offset})).body;
  const first=await search(250), next=await search(250,first.nextOffset);
  assert.equal(first.items.length,250);
  assert.equal(first.nextOffset,250);
  assert.equal(next.nextOffset,null);
  assert.deepEqual([...first.items,...next.items].map(item=>item.path),matches);

  const actions = new Map();
  apply({ config: { fileMode:"agent", agent_url:origin.slice(0,-3), agent_token:token, directories:[{path:media}] },
    kv:new Map(), registerRoute() {}, registerAction(action) { actions.set(action.id,action); } });
  const destructive = actions.get("host_destructive");
  const batch = command => destructive.handler({input:{command}},{});
  assert.equal(destructive.risk,"confirm");
  const files = Array.from({length:15},(_,i)=>join(media,"样本 "+i+".txt"));
  await Promise.all(files.map(path=>writeFile(path,"fixture")));
  const input = paths=>"rm -- "+paths.map(path=>JSON.stringify(path)).join(" ");
  for (const [path,error] of [[media,"file_root_protected"],[outside,"file_path_forbidden"],
    [join(media,"missing.txt"),"file_not_found"]]) {
    const refused=await batch(input([files[0],path]));
    assert.equal(refused.summary,error);
    assert.equal(refused.data.deletedCount,0);
    assert.equal(await readFile(files[0],"utf8"),"fixture");
  }
  const deleted=await batch(input(files));
  assert.equal(deleted.ok,true,deleted.summary);
  assert.equal(deleted.data.deletedCount,15);
  assert.deepEqual(deleted.data.results,files.map(path=>({path,status:"deleted"})));
  await Promise.all(files.map(path=>assert.rejects(readFile(path),{code:"ENOENT"})));
  const directory=join(media,"nonempty");
  await mkdir(directory);
  await writeFile(join(directory,"child.txt"),"fixture");
  assert.equal((await batch("rm -r -- "+JSON.stringify(directory)+" "+JSON.stringify(join(directory,"child.txt")))).summary,
    "overlapping_delete_paths");
  const later=join(media,"ordinary.txt");
  await writeFile(later,"fixture");
  const mixed=await batch(input([directory,later]));
  assert.equal(mixed.ok,false);
  assert.equal(mixed.summary,"file_delete_partial");
  assert.deepEqual(mixed.data,{deletedCount:1,results:[
    {path:directory,status:"failed",error:"directory_not_empty"},{path:later,status:"deleted"},
  ]});
  assert.equal(await readFile(join(directory,"child.txt"),"utf8"),"fixture");
  await assert.rejects(readFile(later),{code:"ENOENT"});
});

test("native file search continues beyond the old 20,000-entry scan boundary", async t => {
  const root=await mkdtemp(join(tmpdir(),"host-search-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(let start=0;start<20_008;start+=128)
    await Promise.all(Array.from({length:Math.min(128,20_008-start)},(_,i)=>
      writeFile(join(root,String(start+i).padStart(5,"0")+".txt"),"")));
  const files=await createFiles([root]);
  const search=(offset,limit)=>files.request("GET","/files/search",new URLSearchParams({path:root,offset,limit}));
  const first=await search(19_995,10), last=await search(first.nextOffset,10);
  assert.equal(first.nextOffset,20_005);
  assert.equal(last.nextOffset,null);
  assert.deepEqual([...first.items,...last.items].map(item=>item.name),
    Array.from({length:13},(_,i)=>String(19_995+i).padStart(5,"0")+".txt"));
  const list = await files.request("GET","/files/list",new URLSearchParams({path:root,offset:20_000,limit:20}));
  assert.equal(list.items.length,8);
  assert.equal(list.total,20_008);
  assert.equal(list.nextOffset,null);
});

test("site totals include all paths and escaped text resumes at the byte boundary", async t=>{
  const root=await mkdtemp(join(tmpdir(),"host-file-results-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const actions=new Map();
  apply({config:{directories:[{path:root}]},kv:new Map(),registerRoute(){},registerAction(action){actions.set(action.id,action);}});
  const run=(id,input)=>actions.get(id).handler({input},{});
  const usage=join(root,"usage");
  await mkdir(usage);
  for(let i=0;i<201;i+=32)await Promise.all(Array.from({length:Math.min(32,201-i)},(_,j)=>
    writeFile(join(usage,"entry"+(i+j)),"x".repeat(4096))));
  const disk=(await run("disk_usage",{path:usage,limit:200})).data;
  assert.equal(disk.items.length,200);
  assert.ok(disk.totalBytes>disk.items.reduce((sum,row)=>sum+row.bytes,0));
  const report=await run("host_read",{command:"du -sh "+usage});
  assert.equal(report.data.truncated,false);
  assert.equal((await run("host_read",{command:"df -h "+usage})).ok,true);
  const source=join(usage,"entry0");
  await link(source,join(usage,"link0"));
  const found=await run("host_read",{command:"find "+usage+" -type f -links +1"});
  assert.deepEqual(found.data.output.trim().split("\n"),[source,join(usage,"link0")]);
  const deep=join(root,"tree"), leaf=join(deep,...Array(66).fill("d"));
  await mkdir(leaf,{recursive:true});
  await writeFile(join(leaf,"temporary"),"fixture");
  assert.equal((await run("delete",{path:deep,recursive:true})).ok,true);
  const path=join(root,"escaped.txt"), text="\\".repeat(192 * 1024)+"补充𝄞";
  await writeFile(path,text);
  const first=await run("read_text",{path,limit:256*1024});
  assert.ok(Buffer.byteLength(JSON.stringify(first))<256*1024);
  assert.equal(first.data.truncated,true);
  const next=await run("read_text",{path,offset:first.data.nextOffset,limit:256*1024});
  assert.equal(first.data.text+next.data.text,text);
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
  assert.deepEqual(planHostCommand("rm -r -- '/media/clip one' '/media/clip two'","confirm"),
    [["@delete","/media/clip one","recursive"],["@delete","/media/clip two","recursive"]]);
  for (const risk of ["read","write"]) assert.throws(()=>planHostCommand("rm -- /media/clip /media/other",risk),/unsupported/);
  for (const command of ["rm -- /media/clip | head","rm -- /media/clip relative","rm -- /media/clip; rm -- /media/other",
    "rm -- "+Array.from({length:33},(_,i)=>"/d/"+i).join(" ")])
    assert.throws(()=>planHostCommand(command,"confirm"),/unsupported/);
  for(const commandMode of ["local","ssh"]){
    const config={commandMode,sshTarget:"dev@host"};
    const output=await executeHostCommand(planHostCommand("ps | grep -E 'PID|worker' | head -n 3","read"),config);
    assert.equal(output.ok,true);assert.match(output.output,/PID/);assert.ok(output.output.trim().split("\n").length<=3);
    const system=await executeHostCommand(planHostCommand("uname -sr","write"),config);
    assert.equal(system.ok,true);assert.match(system.output,/Linux/);
    const distro=await executeHostCommand(planHostCommand("cat /etc/os-release | head -n 2","read"),config);
    assert.equal(distro.ok,true);assert.match(distro.output,/NAME=/);
  }
  assert.doesNotMatch(redactHostOutput("--password private\nBearer test-token\n-----BEGIN OPENSSH PRIVATE KEY-----\nsecret\n"),/private|test-token|secret/);
});

test("local and SSH host previews drain large output and keep the real exit status", async t => {
  const base = await mkdtemp(join(tmpdir(), "host-preview-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  await writeFile(join(base, "ssh"), '#!/bin/sh\nfor command do :; done\nexec /bin/sh -c "$command"\n', { mode: 0o700 });
  const script = join(base, "emit.mjs");
  await writeFile(script, String.raw`
    process.stdout.write("loom_mcp_example-123\n");
    process.stdout.write("x".repeat(256 * 1024));
    process.exitCode = Number(process.argv[2]);
  `);
  for (const [name, exitCode] of [["dmesg", 0], ["uname", 7]]) {
    await writeFile(join(base, name), `#!/bin/sh\nexec "${process.execPath}" "${script}" ${exitCode}\n`, { mode: 0o700 });
  }
  const previousPath = process.env.PATH;
  process.env.PATH = base + ":" + previousPath;
  t.after(() => { process.env.PATH = previousPath; });
  for (const commandMode of ["local", "ssh"]) {
    const settings = { commandMode, sshTarget: "dev@host" };
    for (const [command, exitCode] of [["dmesg", 0], ["uname", 7]]) {
      const result = await executeHostCommand(planHostCommand(command, "read"), settings);
      assert.equal(result.ok, exitCode === 0);
      assert.equal(result.exitCode, exitCode);
      assert.equal(result.truncated, true);
      assert.equal(Buffer.byteLength(result.output), 64 * 1024);
      assert.ok(result.output.startsWith("[REDACTED]\n"));
    }
  }
  const prefix = "x".repeat(64 * 1024 - 1);
  assert.deepEqual(commandOutput({ ok: true, code: 0, stdout: prefix + "测" }),
    { ok: true, exitCode: 0, output: prefix, truncated: true });
});

test("all three file backends share the configured roots and the ordinary confirmation contract", async t => {
  const base=await mkdtemp(join(tmpdir(),"host-ops-"));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const root=join(base,"media with spaces");await mkdir(root);
  await writeFile(join(root,"item.txt"),"sample");
  await writeFile(join(base,"ssh"),"#!/bin/sh\nfor command do :; done\nexport PATH=/usr/bin:/bin\ncommand -v node >/dev/null && exit 86\nexec /bin/sh -c \"$command\"\n",{mode:0o700});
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
    if (fileMode === "agent") continue;
    const directory=join(root,fileMode);
    assert.equal((await run("host_exec",{command:'mkdir "'+directory+'"'})).ok,true);
    const file=join(directory,".env"), linked=join(directory,"item 2"), moved=join(directory,"item 3");
    const large="开始 words\n"+"a".repeat(140_000);
    assert.equal((await run("write_text",{path:file,text:large})).ok,true);
    assert.deepEqual((await run("read_text",{path:file,limit:4})).data,{text:"开",offset:0,nextOffset:3,truncated:true});
    assert.equal((await run("hardlink",{from:file,to:linked})).ok,true);
    assert.equal((await run("stat_path",{path:linked})).data.nlink,2);
    assert.equal((await run("move",{from:linked,to:moved})).ok,true);
    const ls=await run("host_read",{command:'ls -la "'+directory+'" | head -n 5'});
    assert.equal(ls.ok,true,ls.summary);
    assert.match(ls.data.output,/\.env[\s\S]*item 3/);
    assert.equal((await run("search_files",{path:directory,suffix:".env"})).data.items.length,1);
    assert.ok((await run("disk_usage",{path:directory})).data.items[0].bytes>0);
    const du=await run("host_read",{command:'du -sh "'+directory+'"'});
    assert.match(du.data.output,/KiB|MiB/);
    await symlink(base,join(directory,"escape"));
    assert.equal((await run("read_text",{path:join(directory,"escape","ssh")})).ok,false);
    assert.equal((await run("delete",{path:directory,recursive:true})).ok,true);
    if (fileMode === "ssh") {
      const names=Array.from({length:246},(_,i)=>"搜索 "+i+" 'sample'.txt");
      await Promise.all(names.map(name=>writeFile(join(root,name),"fixture")));
      const input={path:root,keyword:"搜索",suffix:".TXT",minSize:4,limit:230};
      const first=await run("search_files",input);
      assert.equal(first.ok,true,first.summary);
      assert.equal(first.data.items.length,230);
      const next=await run("search_files",{...input,offset:first.data.nextOffset});
      assert.equal(next.ok,true,next.summary);
      assert.equal(next.data.nextOffset,null);
      assert.deepEqual([...first.data.items,...next.data.items].map(item=>item.name).sort(),names.sort());
    }
  }
  assert.ok(calls.length);
  const result=await run("delete",{path:join(root,"item.txt")});
  assert.match(result.summary,/item.txt.*42 bytes/);
  assert.equal(calls.at(-1).input.expectedInode,"128");
});

test("Docker Manager uses the Unix socket in local mode and preserves configured Agent fallback", async t=>{
  const base=await mkdtemp(join(tmpdir(),"native-docker-"));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const docker=join(base,"docker binary"),sock=join(base,"docker work.sock");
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
