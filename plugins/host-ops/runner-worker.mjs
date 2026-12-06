import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";

const chunks = [[],[]];
const maxBytes = 128*1024;
let saved = 0, truncated = false;
const shell = spawn("/bin/bash",["-s"],{stdio:["inherit","pipe","pipe"]});
for (const [index,pipe] of [shell.stdout,shell.stderr].entries()) {
  pipe.on("data", data => {
    const preview = data.subarray(0,maxBytes-saved);
    if(preview.length) chunks[index].push(preview);
    saved += preview.length;
    truncated ||= preview.length !== data.length;
  });
}
const exitCode = await new Promise(resolve=>{
  shell.on("error",()=>{});
  shell.on("close",resolve);
});
const [stdout,stderr]=chunks.map(stream=>Buffer.concat(stream).toString("utf8"));
const filenames=(await readdir("/workspace",{withFileTypes:true})).filter(entry=>entry.isFile()&&
  /^(?:plan|report)-[^/\u0000-\u001f\u007f]{1,180}\.(?:json|jsonl|txt|csv|tsv|sqlite)$/u.test(entry.name))
  .map(entry=>"/workspace/"+entry.name).sort();
const reports=[];
let listBytes=0;
for(const filename of filenames) {
  listBytes+=Buffer.byteLength(JSON.stringify(filename))+1;
  if(listBytes>32*1024)break;
  reports.push(filename);
}
console.log(JSON.stringify({ok:exitCode===0,exitCode,stdout,stderr,truncated,reports,
  reportFilesTruncated:reports.length<filenames.length}));
