# Loom React 插件

共享入口 `@loom/plugin-ui` 由仓库根目录的 `tsconfig.json` 解析。底座使用 React 19、严格 TypeScript、Tailwind CSS v4、Lucide 和按 Loom 主题定制的 [shadcn/ui New York 组件](https://ui.shadcn.com/r/styles/new-york-v4/button.json)。源码随仓库维护，许可见 `LICENSE.md`。

## 创建与验证

在根目录运行以下命令。示例只读取本插件的最近运行记录，使用测试宿主时无需 NAS 凭据。

```sh
npm ci
npm run create:plugin -- sample-page
npm run build
npm run typecheck
npm run lint
npm test
npm run check:sdk -- ../loom
npm run check:styles -- ../loom/web/src
npm run test:browser
```

最后三项需要同级的 Loom 仓库。浏览器用例使用已构建的宿主及其 Playwright Chromium，在临时目录生成示例并验证真实挂载、慢 CSS、双色和移动端，然后运行追番交互回归。脚手架拒绝覆盖已有目录。构建检查清单、入口导出和 CSS，并为同一插件合并前后端许可证。新增代码用 Prettier（110 列）排版。

SDK 类型副本来自宿主 `packages/plugin-sdk/index.d.ts`，改接口时同步该文件。使用 `useSDK()` 获取上下文，`useToast()` 显示宿主提示，确认操作用 `AlertDialog`，空态用 `EmptyState`，加载占位用 `Skeleton`。弹窗、浮层和提示使用 `DialogPortal`、`PopoverPortal`、`TooltipPortal`，菜单、下拉与确认组件内部处理容器。

## 给已有插件添加页面

在 `plugins/example/src/entry.tsx` 导出挂载函数。把 `example` 换成清单中的插件 ID。

```tsx
import { Button, Card, mountPlugin, type SDK } from "@loom/plugin-ui"
import { Check } from "lucide-react"

export function mountPage(node: HTMLElement, sdk: SDK) {
  return mountPlugin(node, sdk, "example", import.meta.url,
    <Card><Button onClick={() => sdk.toast("已就绪")}><Check />检查连接</Button></Card>
  )
}
```

添加 `src/style.css` 存放页面专属样式，构建器自动加上对应插件的 `@scope`。在已有插件清单中使用以下配置。

```yaml
ui:
  mode: module
  dir: dist
  entry: entry.js
  styles: [style.css]
  slots:
    - { slot: page, id: example.page, label: 示例, route: /p/example, export: mountPage }
```

在仓库根目录运行 `npm ci`、`npm run typecheck`、`npm run build`、`npm run lint`、`npm test` 和 `npm run check:styles -- ../loom/web/src`。构建会发现所有 `plugins/*/src/entry.tsx`，打包单文件 ESM，生成 CSS 和第三方许可。连同源码提交 `dist` 和 `THIRD_PARTY_NOTICES.txt`。HIG 检查读取 TSX 源码与产出的完整 CSS。

## 集成约定

- `mountPlugin` 等待宿主样式就绪，独立调试时等待同目录样式表。返回清理函数，宿主卸载时清除主题监听和 React 根。用 `sdk.signal` 取消未完成的请求。
- `theme.css` 继承 Loom 主题，禁止全局 reset。用 `lucide-react` 具名导入，默认 16px、线宽 1.75。扩展 Radix 组件时通过 `usePortalContainer` 把弹层放回本插件。
- Loom 禁用内联样式表。`build.mjs` 提取 Radix 两种视口的静态 CSS，保留滚动事件隔离，将文档滚动条交给宿主管理。升级依赖时检查构建器匹配和 Chromium 控制台。
- 同一页面的网络状态按操作隔离。追番示例为每次挂载创建独立查询缓存，切换筛选复用封面，卸载时释放 Blob URL。账号写操作须保留差异确认和防重复提交。
- 使用已构建的 Loom 运行 `node scripts/check-anime.mjs ../loom`。该回归脚本使用模拟服务，覆盖慢 CSS、CSP、主题、菜单、确认框、搜索竞态、写入与分页。
