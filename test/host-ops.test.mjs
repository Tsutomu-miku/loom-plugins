import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createConnection } from "../plugins/docker-manager/connection.mjs";
import { localDocker } from "../plugins/docker-manager/generated-local.mjs";
import { launch, preview } from "../plugins/host-ops/commands.mjs";
import { apply, settingsFor } from "../plugins/host-ops/host.mjs";
import { sandbox } from "../plugins/host-ops/sandbox.mjs";
import { createBackend, executionIdentity, parseIdentity } from "../plugins/host-ops/backends.mjs";
import { bubblewrapArgs } from "../plugins/host-ops/bwrap.mjs";
import { script } from "../plugins/host-ops/sandbox-common.mjs";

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
  assert.equal((await launch(runtime,[],{stdin:"exit 7"})).exitCode,7);
  assert.equal((await readFile(join(workspace,"report-total.txt"),"utf8")).trim(),"6");
});

test("Docker shares one workspace volume across both tiers and only keeps the read container warm",async()=>{
  const calls=[];
  let running=null;
  const transport=async (_config,args,options)=>{
    calls.push([args,options?.stdin]);
    const ok=(stdout="")=>({ok:true,stdout,stderr:"",exitCode:0,truncated:false});
    if(args[0]==="inspect")return running?ok(JSON.stringify(running)):
      {ok:false,stderr:"No such object",exitCode:1};
    if(args[0]==="rm"){running=null;return ok();}
    if(args[0]==="run"&&args.includes("-d")){
      const labels=args.flatMap((item,index)=>item==="--label"?[args[index+1].split("=")]:[]);
      running={State:{Running:true},Config:{Labels:Object.fromEntries(labels)}};
    }
    if(options?.stdin)return ok(JSON.stringify({ok:true,exitCode:0,stdout:"summary",stderr:"",truncated:false,reports:["/workspace/report-total.txt"]}));
    return ok();
  };
  const config=settingsFor({shellEnabled:true,uid:1000,gid:100,directories:[{path:"/media/library"}],excluded:["/media/library/credentials"]});
  const worker=sandbox(config,"test-state",transport);
  const signal=AbortSignal.timeout(2000);
  try{
    assert.deepEqual((await worker.execReadOnly("agent:one",{command:"printf summary",workspace:"media"},signal)).reportFiles,["/workspace/report-total.txt"]);
    await worker.execReadOnly("agent:one",{command:"cat /workspace/report-total.txt",workspace:"media"},signal);
    assert.equal(calls.filter(([args])=>args[0]==="run"&&args.includes("-d")).length,1);
    await worker.execWrite("agent:one",{command:"mkdir /media/library/new",workspace:"media"},signal);
    const [read,write]=calls.filter(([args])=>args[0]==="run").map(([args])=>args);
    assert.ok(read.includes("type=bind,src=/media/library,dst=/media/library,readonly"));
    assert.ok(write.includes("type=bind,src=/media/library,dst=/media/library"));
    assert.ok(write.includes("--rm")&&!write.includes("-d")&&write.includes("1000:100"));
    assert.equal(read.find(arg=>arg.startsWith("type=volume")),write.find(arg=>arg.startsWith("type=volume")));
    assert.ok([read,write].every(args=>args.includes("--read-only")&&args.includes("none")&&
      args.includes("/media/library/credentials:ro,nosuid,nodev,noexec,size=4096")));
    assert.ok(calls.some(([args,stdin])=>args[0]==="run"&&stdin==="mkdir /media/library/new"&&
      args.some(arg=>arg.includes('"write":true')&&arg.includes("NoNewPrivs"))));
    await worker.execReadOnly("agent:two",{command:"printf summary",workspace:"media"},signal);
    const starts=calls.filter(([args])=>args[0]==="run"&&args.includes("-d")).map(([args])=>args);
    assert.notEqual(starts[0].find(arg=>arg.startsWith("type=volume")),starts[1].find(arg=>arg.startsWith("type=volume")));
  }finally{worker.close();}
});

test("automatic identity, backend fallback, and existing manually saved settings",async()=>{
  assert.deepEqual(parseIdentity("0\n0\n"),[65534,65534]);
  assert.throws(()=>parseIdentity("nonsense"),/sandbox_identity_unavailable/);
  const ssh=settingsFor({commandMode:"ssh",sshTarget:"operator",uid:1234,directories:[{path:"/media/library"}]});
  const remote=async (target,command)=>{
    assert.equal(target,"operator");
    assert.equal(command,"id -u && id -g");
    return {ok:true,stdout:"1000\n100\n"};
  };
  assert.deepEqual(await executionIdentity(ssh,remote),{uid:1234,gid:100});
  const prior=settingsFor({...ssh,gid:44});
  assert.deepEqual(await executionIdentity(prior,()=>{throw Error("no probe needed");}),{uid:1234,gid:44});
  const options=settingsFor({});
  assert.equal(options.commandMode,"auto");
  assert.equal(options.uid,null);
  const inputs=[];
  const make=config=>{inputs.push(config);return {};};
  const drivers={docker:make,bwrap:make,bwrapAvailable:async()=>false};
  assert.equal((await createBackend(options,"fixture",drivers)).kind,"docker");
  assert.equal((await createBackend(options,"fixture",{...drivers,bwrapAvailable:async()=>true})).kind,"bwrap");
  await assert.rejects(createBackend({...options,commandMode:"bwrap"},"fixture",drivers),/bwrap_unavailable/);
  assert.ok(inputs.every(row=>row.uid>0&&row.gid>0));
  const args=bubblewrapArgs({...options,uid:1234,gid:44,directories:[{path:"/media/files"}],excluded:["/media/files/private"]},{
    directory:"/fixture/workspace",mask:"/fixture/empty",cwd:"/workspace",seconds:40,write:true,nodePath:"/usr/bin/node",
  });
  assert.deepEqual(args.slice(args.indexOf("/media/files")-1,args.indexOf("/media/files")+2),["--bind","/media/files","/media/files"]);
  assert.deepEqual(args.slice(args.indexOf("/fixture/empty")-1,args.indexOf("/fixture/empty")+2),
    ["--ro-bind","/fixture/empty","/media/files/private"]);
  assert.ok(args.includes("--unshare-net")&&args.includes("--no-new-privs")&&args.includes("--remount-ro"));
  assert.ok(!args.some((item,index)=>item==="--ro-bind"&&args[index+1]==="/"));
  assert.match(script({...options,uid:1,gid:2},false),/verifySandbox\(/);
});

test("Host Ops registers a zero-prompt query and a strictly human-approved writable tier",async()=>{
  const actions=new Map(), rows=new Map(), calls=[];
  const ctx={dataDir:"test",config:{},kv:{get:key=>rows.get(key),set:(key,value)=>rows.set(key,structuredClone(value))},
    registerAction:value=>actions.set(value.id,value),registerRoute(){},onDispose(){}};
  apply(ctx,async()=>({
    close(){},persistence(){},
    execReadOnly:async(...args)=>{calls.push(["read",...args]); return {ok:true,exitCode:0};},
    execWrite:async(...args)=>{calls.push(["write",...args]); return {ok:true,exitCode:0};},
  }));
  assert.deepEqual([...actions.keys()],["exec","exec_write"]);
  assert.equal(actions.get("exec").risk,"write");
  assert.equal(actions.get("exec_write").risk,"confirm");
  assert.equal(actions.get("exec_write").confirm_always,true);
  assert.deepEqual(actions.get("exec_write").input_schema.required,["command","summary"]);
  const invoke=(id,input)=>actions.get(id).handler({actor:"human:user",input},{signal:AbortSignal.timeout(500)});
  assert.equal((await invoke("exec",{command:"pwd"})).summary,"shell_disabled");
  rows.set("workspace-settings",settingsFor({shellEnabled:true,directories:[{path:"/media/library"}]}));
  assert.equal((await invoke("exec_write",{command:"mkdir /media/library/fixture",summary:"  "})).summary,"write_summary_required");
  assert.equal((await invoke("exec",{command:"pwd",workspace:"media"})).ok,true);
  assert.equal((await invoke("exec_write",{command:"mkdir /media/library/fixture",summary:"Create fixture",workspace:"media"})).ok,true);
  assert.deepEqual(calls.map(([mode,,input])=>[mode,input.workspace]),[["read","media"],["write","media"]]);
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
