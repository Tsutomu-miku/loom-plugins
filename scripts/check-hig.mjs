import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join,basename } from "node:path";
import {checkCss,checkScript} from "./hig.mjs";
const roots=readdirSync("plugins").map(id=>join("plugins",id)).concat(process.argv.slice(2));
const findings={};
for(const root of roots){
  const id=basename(root),ui=join(root,"ui");
  if(!existsSync(ui))throw Error("Missing UI directory "+id);
  for(const required of ["entry.js","style.css"])if(!existsSync(join(ui,required)))findings[id+"/"+required]=["missing file"];
  for(const path of readdirSync(ui,{recursive:true}).filter(p=>/\.(?:css|[cm]?js)$/.test(p))){
    const text=readFileSync(join(ui,path),"utf8");
    const errors=path.endsWith(".css")?checkCss(text,id):checkScript(text,path==="entry.js");
    if(errors.length)findings[id+"/"+path]=errors;
  }
}
for(const [name,issues] of Object.entries(findings)){
  for(const issue of issues){
    console.error(name,issue);process.exitCode=1;
  }
}
console.log("HIG",roots.length,"plugins,",Object.values(findings).flat().length,"findings");
