import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const types = new Map([["image/png","png"],["image/jpeg","jpg"],["image/webp","webp"],["application/pdf","pdf"],["text/plain","txt"],["text/markdown","md"],["text/csv","csv"]]);
export function uploads(rows = []) {
  if (!Array.isArray(rows) || rows.length > 4) return;
  const files = [];
  let total = 0;
  for (const row of rows) {
    const ext = types.get(row?.mime);
    if (!ext || typeof row.data !== "string" || !row.data.length || row.data.length > 8500000) return;
    const data = Buffer.from(row.data, "base64");
    total += data.length;
    if (total > 6*1024*1024 || data.toString("base64") !== row.data) return;
    if (ext==="png" && data.toString("hex",0,8)!=="89504e470d0a1a0a" ||
        ext==="jpg" && data.toString("hex",0,3)!=="ffd8ff" ||
        ext==="webp" && (data.toString("ascii",0,4)!=="RIFF" || data.toString("ascii",8,12)!=="WEBP") ||
        ext==="pdf" && data.toString("ascii",0,5)!=="%PDF-") return;
    files.push({data, mime:row.mime, name:randomUUID()+"."+ext});
  }
  return files;
}

// One authenticated POST owns the turn. A lost connection must never resubmit it.
export function liveTurn(directory, files, run, signal) {
  const encoder = new TextEncoder(), cancel = new AbortController();
  const lifetime=AbortSignal.any([signal,cancel.signal]);
  return new Response(new ReadableStream({
    async start(controller) {
      let temp;
      const emit = event => {
        if (!lifetime.aborted) controller.enqueue(encoder.encode("data: "+JSON.stringify(event)+"\n\n"));
      };
      const heartbeat=setInterval(()=>emit({type:"ping"}),15000);
      try {
        emit({type:"thinking"});
        const attachments=[];
        if(files.length){
          await mkdir(directory,{recursive:true,mode:0o700});
          temp=await mkdtemp(join(directory,"upload-"));
          for(const {name,mime,data} of files){
            const path=join(temp,name);
            await writeFile(path,data,{mode:0o600,flag:"wx"});
            attachments.push({path,name,mime,inline:mime.startsWith("image/")});
          }
        }
        await run(lifetime,{emit,attachments});
        emit({type:"done"});
      } catch { emit({type:"failed"}); }
      finally {
        clearInterval(heartbeat);
        if(temp)await rm(temp,{recursive:true,force:true});
        if(!cancel.signal.aborted)controller.close();
      }
    },
    cancel(){cancel.abort();}
  }),{headers:{"content-type":"text/event-stream; charset=utf-8","cache-control":"no-store, no-transform"}});
}
