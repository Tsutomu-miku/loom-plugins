import { build } from "esbuild";

// Render authored components, including their JSX runtime, without a simulated DOM.
const {
  outputFiles: [bundle],
} = await build({
  stdin: {
    loader: "tsx",
    resolveDir: process.cwd(),
    contents: `
 import {renderToStaticMarkup} from "react-dom/server"
 import {Switch} from "./packages/plugin-ui"
 export const switchMarkup=label=>renderToStaticMarkup(<Switch disabled aria-label={label}/>)
 import {Canvas,Value} from "./plugins/workflows/src/canvas"
 import {SchemaFields} from "./plugins/workflows/src/inspector"
 import {words} from "./plugins/workflows/src/copy"
 export const view=locale=>({t:k=>words[k]?.[locale==="en"?1:0]??k})
 export const canvas=(steps,actions,{t},opts)=>renderToStaticMarkup(<Canvas {...{steps,actions,t,...opts}}/>)
 export const formatValue=(value,steps,actions,{t})=>renderToStaticMarkup(<Value {...{value,steps,actions,t}}/>)
 export const schemaForm=(schema,input,{t})=>renderToStaticMarkup(<SchemaFields {...{schema,input,t}}/>)
 import {Markdown} from "./packages/plugin-ui/markdown"
 import {Hero,Trends} from "./plugins/nas-dashboard/src/charts"
 import {Services,ServiceIcon,Cloud,Banner} from "./plugins/nas-dashboard/src/services"
 import {Pool} from "./plugins/nas-dashboard/src/storage"
 import {Snapshot} from "./plugins/notification-center/src/snapshot"
 export {chartModel} from "./plugins/nas-dashboard/src/charts"
 export {overviewCards} from "./plugins/nas-dashboard/src/services"
 export const markdown=(text,copyLabel)=>renderToStaticMarkup(<Markdown text={text} copyLabel={copyLabel} copy={()=>{}}/>)
 export const snapshotMarkup=(context,title)=>renderToStaticMarkup(<Snapshot context={context} title={title}/>)
 export const heroView=(t,props)=>({html:renderToStaticMarkup(<Hero t={t} {...props}/>)})
 export const performanceView=(t,data,window,threshold)=>renderToStaticMarkup(<Trends {...{t,data,window,threshold}}/>)
 export const storageOverview=(t,metrics)=>renderToStaticMarkup(<Pool t={t} metrics={metrics}/>)
 export const serviceCards=(t,cards,group)=>renderToStaticMarkup(<Services t={t} cards={cards} group={group}/>)
 export const serviceIcon=props=>renderToStaticMarkup(<ServiceIcon {...props}/>)
 export const trafficBanner=(t,traffic)=>renderToStaticMarkup(<Banner t={t} traffic={traffic}/>)
 export const cloudPanel=(t,traffic,labels)=>renderToStaticMarkup(<Cloud {...{t,traffic,labels}}/>)
 `,
  },
  plugins: [
    {
      name: "node-dependencies",
      setup(builder) {
        builder.onResolve(
          { filter: /^(@tanstack|react|lucide-react|radix-ui|clsx|class-variance-authority|tailwind-merge)/ },
          ({ path }) => ({ path: import.meta.resolve(path), external: true }),
        );
      },
    },
  ],
  bundle: true,
  format: "esm",
  jsx: "automatic",
  write: false,
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
export const {
  switchMarkup,
  canvas,
  formatValue,
  schemaForm,
  view,
  markdown,
  snapshotMarkup,
  heroView,
  performanceView,
  storageOverview,
  serviceCards,
  serviceIcon,
  trafficBanner,
  cloudPanel,
  chartModel,
  overviewCards,
} = await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));
