import { BellRing } from "lucide-react";
import { useState } from "react";
import { replyAlertState, setReplyAlerts, type ReplyAlertState } from "../lib/awayNotice";
import { AccountRowBody, useAnnounce } from "./AccountRow";
import { Toggle } from "./Primitives";

const DETAILS: Record<Exclude<ReplyAlertState, "unavailable">, string> = {
  on: "This computer tells you when an answer is ready and you are looking at something else.",
  off: "Get told on this computer when an answer is ready and you are looking at something else.",
  blocked: "Your browser is blocking alerts from this site. Allow notifications for it in the browser's settings, then come back here.",
};

/** Alerts for finished answers, on this browser only. */
export function AccountReplyAlerts({ userId }: { userId: string }) {
  const [state, setState] = useState(() => replyAlertState(userId));
  const announce = useAnnounce();
  if (state === "unavailable") return null;
  const change = async (on: boolean) => {
    const next = await setReplyAlerts(userId, on);
    setState(next);
    announce(next === "blocked" ? DETAILS.blocked : `Answer alerts are ${next}.`);
  };
  return (
    <div className="account-row">
      <AccountRowBody icon={BellRing} title="Answer alerts" detail={DETAILS[state]} />
      <Toggle
        checked={state === "on"}
        disabled={state === "blocked"}
        label="Answer alerts"
        tooltip={state === "on" ? "Turn alerts off on this computer" : "Turn alerts on for this computer"}
        onChange={(on) => void change(on)}
      />
    </div>
  );
}
