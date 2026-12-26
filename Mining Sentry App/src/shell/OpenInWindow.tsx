// The button of a page that opens it in a window of its own; that window does not show it.

import { AppWindow } from "lucide-react";
import { Button } from "../components/Button";
import { usePending } from "../lib/usePending";
import { useApp } from "../state/store";
import { openPageWindow } from "./actions";
import type { WindowPage } from "./windowParam";

export function OpenInWindow({ page }: { page: WindowPage }) {
  const inPageWindow = useApp((s) => s.windowPage !== null);
  const [pending, run] = usePending<"open">();
  if (inPageWindow) return null;
  return (
    <Button
      variant="quiet"
      className="text-accent!"
      disabled={pending.has("open")}
      onClick={() => void run("open", () => openPageWindow(page))}
    >
      <AppWindow size={16} strokeWidth={1.7} aria-hidden="true" />
      Open in a window
    </Button>
  );
}
