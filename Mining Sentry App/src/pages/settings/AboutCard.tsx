// What this build is, the engine that draws it and its log.

import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { usePending } from "../../lib/usePending";
import { openFolder } from "../../shell/actions";
import { useApp } from "../../state/store";
import { Fact } from "./Fact";

export function AboutCard() {
  const info = useApp((s) => s.appInfo);
  const [pending, run] = usePending<"log">();
  return (
    <Card id="about" title="About" bodyClassName="gap-0!">
      <Fact name="Version" text={info?.version ?? null} />
      <Fact name="Build" text={info?.build ?? null} />
      <Fact name="WebView2" text={info && (info.webview2_version ?? "not found")} />
      <Fact name="Engine" text={info && (info.engine_bundled ? "bundled" : "from Windows")} />
      <Fact name="Log" text={info?.log_path ?? null}>
        <Button
          aria-label="Open the log"
          disabled={pending.has("log")}
          onClick={() => void run("log", () => openFolder("log"))}
        >
          Open
        </Button>
      </Fact>
    </Card>
  );
}
