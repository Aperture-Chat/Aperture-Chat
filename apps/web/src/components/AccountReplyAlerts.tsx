import { BellRing } from "lucide-react";
import { useState } from "react";
import { replyAlertState, setReplyAlerts, type ReplyAlertState } from "../lib/awayNotice";
import { AccountRowBody, useAnnounce } from "./AccountRow";
import { Toggle } from "./Primitives";

const DETAILS: Record<Exclude<ReplyAlertState, "unavailable">, string> = {
  on: "Send a notification on this device when a reply is ready while you're in another tab or app.",
  off: "Get notified on this device when a reply is ready while you're in another tab or app.",
  blocked: "Your browser is blocking notifications from this site. Allow notifications in your browser settings, then return here to turn them on.",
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
        tooltip={state === "on" ? "Turn answer alerts off on this device" : "Turn answer alerts on for this device"}
        onChange={(on) => void change(on)}
      />
    </div>
  );
}
