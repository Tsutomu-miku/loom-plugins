import { access, stat, constants } from "node:fs/promises";
import { homedir } from "node:os";
import { createHash, randomBytes } from "node:crypto";
import { delimiter, isAbsolute, join } from "node:path";
import { createDockerAgent } from "../../deploy/nas-docker-agent.mjs";
import { dockerEngine } from "../../deploy/docker-agent/engine.mjs";
import { captureHost } from "../../deploy/docker-agent/host-probe.mjs";

export function socketPath(value = "", env = process.env.DOCKER_HOST) {
  const input = value || env || "/var/run/docker.sock";
  const path = input.startsWith("unix://") ? input.slice(7) : input;
  if (!isAbsolute(path) || /[\u0000-\u001f\u007f]/.test(path)) throw new Error("invalid_docker_socket");
  return path;
}
async function find(bin) {
  const paths = isAbsolute(bin) ? [bin] : (process.env.PATH ?? "").split(delimiter).filter(isAbsolute).map(path=>join(path,bin));
  for(const path of paths){
    try { await access(path,constants.X_OK); if((await stat(path)).isFile())return path; }
    catch { /* Try the next PATH directory. */ }
  }
  throw new Error("docker_cli_unavailable");
}
export async function localDocker(config, dataDir, { engine: injected, run, capture = captureHost } = {}) {
  if (!dataDir) throw new Error("docker_data_unavailable");
  const socket=socketPath(config.socket_path), dockerBin=await find(config.docker_bin||"docker");
  if (!injected && !(await stat(socket).catch(()=>undefined))?.isSocket()) throw new Error("docker_socket_unavailable");
  const engine=injected??dockerEngine(socket);
  try { await engine("GET","/version"); }
  catch { throw new Error("docker_socket_unavailable"); }
  const token=randomBytes(32).toString("hex");
  const roots=config.compose_roots?.length?config.compose_roots:[homedir()].filter(root=>isAbsolute(root)&&root!=="/");
  const app=await createDockerAgent({token,dockerBin,dockerHost:"unix://"+socket,engine,run,composeRoots:roots,
    stateDir:join(dataDir,"native-docker",createHash("sha256").update(socket).digest("hex").slice(0,16)),
    hostSnapshot:null,captureHost:capture, selfLockContainers: config.self_lock_containers ?? []});
  const handler=app.listeners("request")[0];
  // The native transport shares the tested Agent handlers without creating a listening socket.
  function request(path,{body,method=body===undefined?"GET":"POST",signal}={}) {
    signal?.throwIfAborted();
    return new Promise((resolve,reject)=>{
      let code=200;
      const data=body===undefined?undefined:Buffer.from(JSON.stringify(body));
      const request={method,url:"/v1"+path,signal,headers:{authorization:"Bearer "+token},
        async *[Symbol.asyncIterator](){if(data)yield data;}};
      const response={
        writeHead(status){code=status;},
        end(json){
          try {
            const value=JSON.parse(json);
            if(code>=400){const error=new Error(value.error||"docker_request_failed");error.code=error.message;error.status=code;reject(error);}
            else resolve(value);
          }catch(error){reject(error);}
        },
      };
      Promise.resolve(handler(request,response)).catch(reject);
    });
  }
  return { request, details:{ socket, dockerBin } };
}
