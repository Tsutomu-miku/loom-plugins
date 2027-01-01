import { useState } from "react";
import { Inbox, RefreshCw } from "lucide-react";
import { Button, Card, EmptyState, mountPlugin, useSDK, useToast, type SDK } from "@loom/plugin-ui";

function Page() {
  const sdk = useSDK();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setBusy(true);
    try {
      const runs = await sdk.recentRuns();
      toast(`最近有 ${runs.length} 条运行记录`, { tone: "success" });
    } catch {
      toast("读取运行记录失败", { tone: "error" });
    } finally {
      if (!sdk.signal.aborted) setBusy(false);
    }
  }

  return (
    <main className="lm-page">
      <header className="lm-page-head">
        <h1 className="lm-title">__ID__</h1>
        <Button busy={busy} onClick={refresh}>
          {!busy && <RefreshCw />}
          检查运行记录
        </Button>
      </header>
      <Card>
        <EmptyState icon={Inbox} title="暂无内容" description="添加第一条记录后会显示在这里。" />
      </Card>
    </main>
  );
}

export function mountPage(node: HTMLElement, sdk: SDK) {
  return mountPlugin(node, sdk, "__ID__", import.meta.url, <Page />);
}
