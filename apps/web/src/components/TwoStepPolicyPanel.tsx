import { ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { requireTwoStepQuestion, stopRequiringTwoStepQuestion } from "./accountQuestions";
import type { ConfirmQuestion } from "./ConfirmDialog";
import { Panel, Toggle } from "./Primitives";

export type TwoStepPolicy = { required: boolean; generation: number };

type Props = {
  workspaceName: string;
  /** Changing the setting signs out everyone in the workspace. */
  includesYou: boolean;
  ask: (question: ConfirmQuestion) => void;
  load: () => Promise<TwoStepPolicy>;
  save: (required: boolean, generation: number) => Promise<TwoStepPolicy>;
};

const inWords = (required: boolean) => (required ? "on" : "off");

/** The setting as the server has it, and how to change what was just read. */
function useTwoStepPolicy({ includesYou, load, save }: Pick<Props, "includesYou" | "load" | "save">) {
  const [policy, setPolicy] = useState<TwoStepPolicy | null>(null);
  const [failed, setFailed] = useState(false);

  const read = useCallback(async () => {
    try {
      const found = await load();
      setPolicy(found);
      return found;
    } catch {
      setFailed(true);
      return null;
    }
  }, [load]);

  useEffect(() => void read(), [read]);

  async function change(current: TwoStepPolicy) {
    try {
      setPolicy(await save(!current.required, current.generation));
    } catch (error) {
      const found = await read();
      if (found && found.generation !== current.generation) {
        throw new Error(`Someone else changed this setting a moment ago. It is now ${inWords(found.required)}.`);
      }
      throw error;
    }
    // This session has just ended too. Asking again brings up "Please sign in
    // again" now, and not in the middle of the next thing they do.
    if (includesYou) void load().catch(() => {});
  }

  return { policy, failed, read, change };
}

export function TwoStepPolicyPanel({ workspaceName, includesYou, ask, load, save }: Props) {
  const { policy, failed, read, change } = useTwoStepPolicy({ includesYou, load, save });

  function askToChange(current: TwoStepPolicy) {
    const question = current.required ? stopRequiringTwoStepQuestion : requireTwoStepQuestion;
    ask(question(workspaceName, includesYou, () => change(current)));
  }

  return (
    <Panel
      title={<><ShieldCheck size={18} /> Two-step verification</>}
      subtitle="Adds a second step at sign-in using a six-digit code from an authenticator app."
    >
      {policy ? (
        <div className="permission-row policy-toggle-row">
          <span>
            <strong>Require two-step verification</strong>
            <small>
              {policy.required
                ? "Everyone who signs in with a password must use an authenticator app."
                : "People who sign in with a password can choose to use an authenticator app."}{" "}
              People who sign in through your organization's single sign-on (SSO) follow that provider's security rules instead.
            </small>
          </span>
          <Toggle
            checked={policy.required}
            label="Require two-step verification"
            tooltip={policy.required ? "Let people choose for themselves" : "Require it for everyone who uses a password"}
            onChange={() => askToChange(policy)}
          />
        </div>
      ) : (
        <TwoStepPolicyPending failed={failed} onRetry={() => void read()} />
      )}
    </Panel>
  );
}

function TwoStepPolicyPending({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (!failed) return <p className="muted-note" role="status">Loading this setting...</p>;
  return (
    <div className="audit-empty-state" role="alert">
      <span>
        <strong>Couldn't load this setting</strong>
        <small>Nothing was changed. Try again in a moment.</small>
      </span>
      <button className="secondary-button compact" type="button" onClick={onRetry}>Try again</button>
    </div>
  );
}
