import {parse} from "espree";
import postcss from "postcss";
import colors from "color-name";

const namedColor = new RegExp("(?<![\\w-])(?:" + Object.keys(colors).join("|") + ")(?![\\w-])", "i");

export function checkCss(source,id){
  const issues=[];
  const root=postcss.parse(source);
  const scoped=new RegExp('^\\(\\[data-loom-plugin=["\']'+id+'["\']\\]\\)$');
  if(!root.nodes.some(n=>n.name==="scope"&&scoped.test(n.params)))issues.push("missing @scope");
  root.walkRules(rule=>{
    let parent=rule.parent;
    while(parent&&!(parent.name==="scope"&&scoped.test(parent.params)))parent=parent.parent;
    if(!parent)issues.push("unscoped "+rule.selector);
  });
  root.walkDecls(({prop,value})=>{
    if(/^(?:font(?:-size)?|border(?:-.*)?-radius)$/i.test(prop)&&/[\d.](?:px|r?em|pt)\b/i.test(value))issues.push(prop+": "+value);
    if(/#[a-f0-9]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\s*\(/i.test(value) || namedColor.test(value))issues.push("color "+value);
  });
  root.walkAtRules("media",({params})=>{
    for(const [,test] of params.matchAll(/\(([^()]*width[^()]*)\)/gi)){
      if(!/^(?:max-width\s*:\s*(?:767|1023)px|min-width\s*:\s*(?:768|1024)px|width\s*(?:<|>=)\s*(?:768|1024)px)$/i.test(test.trim()))issues.push("breakpoint "+test);
    }
  });
  return issues;
}

export function checkScript(source,entry=false){
  const issues=[];
  let styles=false;
  function visit(node){
    if(!node||typeof node!=="object")return;
    if(node.type==="CallExpression"){
      const callee=node.callee;
      if(callee.name==="usePluginStyles")styles=true;
      if(callee.property?.name==="setAttribute"&&node.arguments[0]?.value==="type"&&node.arguments[1]?.value==="checkbox"){
        const name=callee.object.name;
        if(!source.includes(name+".className")&&!source.includes(name+".classList"))issues.push("bare checkbox");
      }
      if(["element","node"].includes(callee.name)&&node.arguments[0]?.value==="button"){
        const label=node.arguments[1], style=node.arguments[2];
        const text=label&&source.slice(label.start,label.end);
        if(/删除|清空|卸载|停止|delete|remove/i.test(text)&&/lm-btn-primary/.test(style?.value))issues.push("unsafe confirmation");
      }
      const global=["window","globalThis","self"].includes(callee.object?.name);
      const name=global?(callee.property.name??callee.property.value):callee.name;
      if(["alert","prompt","confirm"].includes(name))issues.push("native "+name);
    }
    if(node.type==="AssignmentExpression"&&node.left.property?.name==="type"&&node.right.value==="checkbox"){
      const name=node.left.object.name;
      if(!new RegExp(name+'\\.(?:className|classList)[^;]*lm-(?:check|toggle|switch)').test(source))issues.push("checkbox "+name);
    }
    for(const value of Object.values(node))visit(value);
  }
  visit(parse(source,{ecmaVersion:"latest",sourceType:"module"}));
  if(entry&&!styles)issues.push("missing usePluginStyles");
  for(const match of source.matchAll(/<input\b[^<>]*?\btype\s*=\s*["']?checkbox\b[^<>]*/gi)){
    const before=source.slice(0,match.index);
    const wrapper=before.slice(before.lastIndexOf("<label"));
    if(!/\blm-(?:switch|toggle|check)\b/.test(match[0])&&
      !/^<label\b[^>]*\blm-(?:switch|check)\b[^>]*>(?:(?!<\/label>)[\s\S])*$/.test(wrapper))
      issues.push("bare checkbox");
  }
  for(const [tag] of source.matchAll(/<button\b[^>]*>(?:[^<]{0,140})/gi)){
    if(/(?:value=["']confirm|data-confirm\b|data-destructive|type=["']submit["'][^>]*>[^<]*(?:delete|remove|删除|清空|卸载|停止))/i.test(tag)&&!tag.includes("lm-btn-destructive"))issues.push("unsafe confirmation");
  }
  for(const [call] of source.matchAll(/(?:button|btn)\([^;\n]*?(?:删除|remove|delete|clear|unbind)[^;\n]*?(?:data-confirm|["']confirm["'])[^;\n]*/gi))
    if(!call.includes("lm-btn-destructive"))issues.push("destructive button");
  return issues;
}
