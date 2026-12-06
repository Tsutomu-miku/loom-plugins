import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { link, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createConnection } from "../plugins/docker-manager/connection.mjs";
import { localDocker } from "../plugins/docker-manager/generated-local.mjs";
import { launch, preview } from "../plugins/host-ops/commands.mjs";
import { apply, parseOperations, settingsFor } from "../plugins/host-ops/host.mjs";
import { sandbox } from "../plugins/host-ops/sandbox.mjs";
import { createBatch } from "../plugins/host-ops/batch-worker.mjs";

test("the shell accepts composition and exits naturally after exceeding the preview",async t=>{
  const workspace=await mkdtemp(join(tmpdir(),"host-shell-"));
  t.after(()=>rm(workspace,{recursive:true,force:true}));
  const fixture=join(workspace,"executor");
  await writeFile(fixture,'#!/bin/sh\nexec /bin/bash -s\n',{mode:0o700});
  const runtime={docker_bin:fixture,commandMode:"local"};
  const command=`
cd "${workspace}"
for number in 1 2 3; do printf '%s\n' "$number"; done | awk '{n+=$1} END {print n}' > report-total.txt
printf '%s\n' "$(cat report-total.txt)"; printf '%s\n' 'Bearer temporary-token'
head -c 262144 /dev/zero | tr '\\000' x
`;
  const checked=preview(await launch(runtime,[],{stdin:command}));
  assert.equal(checked.ok,true);
  assert.equal(checked.exitCode,0);
  assert.equal(checked.truncated,true);
  assert.equal(Buffer.byteLength(checked.output),65536);
  assert.match(checked.output,/^6\n\[REDACTED\]\n/);
  assert.equal((await launch(runtime,[],{stdin:'exit 7'})).exitCode,7);
  assert.equal((await readFile(join(workspace,"report-total.txt"),"utf8")).trim(),"6");
});

test("the Docker sandbox reuses the current mount and changes volumes across caller workspaces",async()=>{
  const calls=[];
  let running=null;
  const transport=async (_config,args,options)=>{
    calls.push([args,options?.stdin]);
    const success=(stdout="")=>({ok:true,stdout,stderr:"",exitCode:0,truncated:false});
    if(args[0]==="inspect")return running?success(JSON.stringify(running)):
      {ok:false,stderr:"No such object",exitCode:1};
    if(args[0]==="rm"){running=null;return success();}
    if(args[0]==="run"){
      const labels=args.flatMap((item,index)=>item==="--label"?[args[index+1].split("=")]:[]);
      running={State:{Running:true},Config:{Labels:Object.fromEntries(labels)}};
    }
    if(options?.stdin)return success(JSON.stringify({ok:true,exitCode:0,stdout:"summary",stderr:"",truncated:false,reports:["/workspace/report-total.txt"]}));
    return success();
  };
  const config=settingsFor({shellEnabled:true,directories:[{path:"/media/library"}],excluded:["/media/library/credentials"]});
  const worker=sandbox(config,"test-state",transport);
  const signal=AbortSignal.timeout(2000);
  try{
    assert.deepEqual((await worker.run("agent:one",{command:"printf summary",workspace:"media"},signal)).reportFiles,["/workspace/report-total.txt"]);
    await worker.run("agent:one",{command:"cat /workspace/report-total.txt",workspace:"media"},signal);
    assert.equal(calls.filter(([args])=>args[0]==="run").length,1);
    await worker.run("agent:two",{command:"printf summary",workspace:"media"},signal);
    const starts=calls.filter(([args])=>args[0]==="run").map(([args])=>args);
    assert.equal(starts.length,2);
    assert.ok(starts.every(args=>args.includes("--read-only")&&args.includes("none")&&args.includes("type=bind,src=/media/library,dst=/media/library,readonly")));
    assert.ok(starts.every(args=>args.includes("/media/library/credentials:ro,nosuid,nodev,noexec,size=4096")));
    assert.notEqual(starts[0].find(arg=>arg.startsWith("type=volume")),starts[1].find(arg=>arg.startsWith("type=volume")));
    assert.ok(calls.some(([args,stdin])=>args[0]==="exec"&&args.includes("1000:100")&&stdin==="cat /workspace/report-total.txt"));
  }finally{worker.close();}
});

test("approved batches create, move, link, write and delete only the frozen state", async t=>{
  const base=await mkdtemp(join(tmpdir(),"host-batch-"));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const root=join(base,"allowed"), outside=join(base,"outside");
  await Promise.all([mkdir(root),mkdir(outside)]);
  const fixture=name=>join(root,name);
  for(const name of [".env","old","delete","victim"])await writeFile(fixture(name),name);
  await mkdir(fixture(".git"));
  await symlink(outside,fixture("escape"));
  const grouped=parseOperations([
    {op:"mkdir",path:fixture("folder")},
    {op:"write",path:fixture(".env"),text:"fixture configuration"},
    {op:"move",from:fixture("old"),to:fixture("new")},
    {op:"hardlink",from:fixture(".env"),to:fixture("link")},
    {op:"delete",path:fixture("delete")},
    {op:"delete",path:fixture("victim")},
  ]);
  // The write intentionally changes an entry another operation references.
  const linkedAndRemoved=grouped.filter(op=>op.op!=="write");
  const worker=await createBatch([root]);
  await assert.rejects(worker.checkOperations([{op:"delete",path:root}]),/file_root_protected/);
  await assert.rejects(worker.checkOperations([{op:"delete",path:join(outside,"file")}]),/file_path_forbidden/);
  await assert.rejects(worker.checkOperations([{op:"write",path:fixture("escape/file"),text:"outside"}]));
  assert.ok(await worker.checkOperations([{op:"mkdir",path:fixture(".git/references")}]));
  const frozen=await worker.checkOperations(linkedAndRemoved);
  await writeFile(fixture("victim"),"changed while awaiting approval");
  const results=await worker.execute(linkedAndRemoved,frozen);
  assert.deepEqual(results.map(row=>row.status),["applied","applied","applied","applied","failed"]);
  assert.equal(results.at(-1).error,"file_changed");
  assert.equal((await stat(fixture("link"))).ino,(await stat(fixture(".env"))).ino);
  assert.equal(await readFile(fixture("new"),"utf8"),"old");
  assert.equal(existsSync(fixture("delete")),false);
  const write=grouped.filter(op=>op.op==="write");
  assert.equal((await worker.execute(write,await worker.checkOperations(write)))[0].status,"applied");
  assert.equal(await readFile(fixture(".env"),"utf8"),"fixture configuration");
});

test("recursive batches can delete over twenty thousand fixture entries", async t=>{
  const root=await mkdtemp(join(tmpdir(),"host-batch-large-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const directory=join(root,"bulk");
  await mkdir(directory);
  const origin=join(root,"source");
  await writeFile(origin,"fixture");
  for(let i=0;i<20001;i+=120)
    await Promise.all(Array.from({length:Math.min(120,20001-i)},(_,offset)=>link(origin,join(directory,String(i+offset)))));
  const worker=await createBatch([root]);
  const operations=[{op:"delete",path:directory,recursive:true}];
  const states=await worker.checkOperations(operations);
  assert.equal((await worker.execute(operations,states))[0].status,"applied");
  assert.equal(existsSync(directory),false);
  assert.equal(await readFile(origin,"utf8"),"fixture");
});

test("Host Ops exposes two standard actions and consumes only sealed plans",async()=>{
  const actions=new Map(), rows=new Map(), actor="agent:plugin:loom-bot";
  let writes=0;
  const ctx={dataDir:"test",config:{},kv:{get:key=>rows.get(key),set:(key,value)=>rows.set(key,structuredClone(value)),delete:key=>rows.delete(key)},
    registerAction:value=>actions.set(value.id,value),registerRoute(){},onDispose(){}};
  apply(ctx,()=>({
    close(){},run:async()=>({ok:true,workspace:"default",reportFiles:["/workspace/plan-example.json"]}),
    reports:async()=>JSON.stringify({operations:[{op:"delete",path:"/media/library/old"}]}),
    trusted:async (_worker,input)=>{
      if(input.states)writes++;
      return {ok:true,stdout:JSON.stringify(input.states?{results:[{status:"applied"}]}:{states:[[{state:["1"],bytes:15}]]})};
    },
  }));
  assert.deepEqual([...actions.keys()],["exec","apply"]);
  assert.equal(actions.get("exec").risk,"write");
  assert.equal(actions.get("apply").risk,"confirm");
  const doAction=(id,input,{dry_run=false,who=actor}={})=>actions.get(id).handler({actor:who,input,dry_run},{signal:AbortSignal.timeout(500)});
  assert.equal((await doAction("exec",{command:"printf tree"})).summary,"shell_disabled");
  rows.set("settings",settingsFor({shellEnabled:true,directories:[{path:"/media/library"}]}));
  const plans=(await doAction("exec",{command:"printf tree"})).data.planFiles;
  const [sealed]=plans;
  assert.match(sealed.approvalSummary,/15 B/);
  assert.equal((await doAction("apply",{planFile:sealed.planFile},{who:"agent:other"})).summary,"invalid_plan_reference");
  assert.equal((await doAction("apply",{planFile:sealed.planFile,summary:"different scope"})).summary,"plan_summary_mismatch");
  const request={planFile:sealed.planFile,summary:sealed.approvalSummary};
  assert.equal((await doAction("apply",request)).ok,true);
  assert.equal((await doAction("apply",request)).summary,"plan_already_used");
  assert.equal(writes,1);
  const operations=[{op:"mkdir",path:"/media/library/new"}];
  assert.equal((await doAction("apply",{operations})).summary,"sealed_plan_required");
  assert.equal((await doAction("apply",{operations},{dry_run:true})).summary,"host_plan_prepared");
  assert.equal(writes,1);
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
