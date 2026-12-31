// Update trusted plugin templates in place. Keyed rows retain identity across insertions.
// Use delegated events or assign on* handlers after patching.
function key(node) {
  if (node.nodeType !== 1) return node.nodeName;
  for (const name of ["data-key","data-workflow","data-notice","data-pick","data-group","data-open","data-job","data-tab","data-command","name","id"]) {
    if (node.hasAttribute(name)) return node.tagName + ":" + name + ":" + node.getAttribute(name);
  }
  return node.tagName + ":" + (node.classList[0] || "");
}
function update(current, fresh) {
  if (current.nodeType !== 1) {
    if (current.nodeValue !== fresh.nodeValue) current.nodeValue = fresh.nodeValue;
    return;
  }
  if (current.matches("dialog[open]") || current === document.activeElement && current.matches("input,textarea,select")) return;
  const expanded = current.matches("details[open]");
  for (const attr of [...current.attributes]) if (!fresh.hasAttribute(attr.name) && !(attr.name==="open" && expanded)) current.removeAttribute(attr.name);
  for (const attr of fresh.attributes) if (current.getAttribute(attr.name)!==attr.value) current.setAttribute(attr.name,attr.value);
  if (current.matches("input,textarea") && current.type !== "file" && current.value !== fresh.value) current.value=fresh.value;
  if (current.matches("input")) current.checked=fresh.checked;
  const selection=current.matches("select") ? fresh.value : undefined;
  reconcile(current, fresh);
  if (selection!==undefined && current.value!==selection) current.value=selection;
}
function reconcile(parent, fresh) {
  const remaining = new Map();
  for (const child of parent.childNodes) {
    const id=key(child);
    if (!remaining.has(id)) remaining.set(id,[]);
    remaining.get(id).push(child);
  }
  let cursor=parent.firstChild;
  for(const candidate of [...fresh.childNodes]) {
    const current=remaining.get(key(candidate))?.shift();
    if (!current) { parent.insertBefore(candidate,cursor); continue; }
    if(current!==cursor)parent.insertBefore(current,cursor);
    update(current,candidate);
    cursor=current.nextSibling;
  }
  while(cursor){const old=cursor;cursor=old.nextSibling;old.remove();}
}
export function patch(root, markup) {
  const template=document.createElement("template");
  template.innerHTML=markup;
  reconcile(root,template.content);
}
