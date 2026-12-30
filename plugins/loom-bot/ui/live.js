export async function readEvents(response, receive) {
  if(!response.body||!response.headers.get("content-type")?.includes("text/event-stream"))throw new Error("stream_failed");
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending="",done=false;
  try{
    for(;;){
      const chunk=await reader.read();
      if(chunk.done)break;
      pending+=chunk.value;
      const blocks=pending.split(/\r?\n\r?\n/);
      pending=blocks.pop();
      for(const block of blocks){
        if(!block.startsWith("data: "))continue;
        const event=JSON.parse(block.slice(6));
        if(event.type==="failed")throw new Error("stream_failed");
        if(event.type==="done")done=true;
        else if(event.type!=="ping")receive(event);
      }
    }
    if(!done)throw new Error("stream_failed");
  }finally{await reader.cancel().catch(()=>{});}
}

export function setupMenu(node) {
  if(!node)return;
  const trigger=node.querySelector("[data-menu]"),menu=node.querySelector("[role=menu]");
  const buttons=()=>[...menu.querySelectorAll("button:enabled")];
  for(const button of menu.querySelectorAll("button"))button.setAttribute("role","menuitem");
  const toggle=open=>{
    menu.hidden=!open;
    trigger.setAttribute("aria-expanded",String(open));
    if(open)buttons()[0]?.focus();
  };
  trigger.onclick=()=>toggle(menu.hidden);
  node.onkeydown=event=>{
    if(event.key==="Escape"){toggle(false);trigger.focus();event.stopPropagation();}
    if(["ArrowDown","ArrowUp"].includes(event.key)){
      event.preventDefault();
      const rows=buttons();
      if(menu.hidden)toggle(true);
      else rows[(rows.indexOf(document.activeElement)+(event.key==="ArrowDown"?1:-1)+rows.length)%rows.length]?.focus();
    }
  };
  node.onfocusout=e=>{if(!node.contains(e.relatedTarget))toggle(false);};
  menu.onclick=()=>toggle(false);
}

export function encodeFile(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve({mime:file.type||"text/plain",data:reader.result.split(",")[1]});
    reader.onerror=()=>reject(new Error("invalid_attachments"));
    reader.readAsDataURL(file);
  });
}