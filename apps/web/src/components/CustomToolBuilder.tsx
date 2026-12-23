import { FlaskConical, TerminalSquare, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useModalFocus } from "../lib/useModalFocus";
import { StableLabel } from "./Primitives";
import type {
  AdminToolConfigCreateRequest,
  AdminToolConfigUpdateRequest,
  CustomScriptRunResult,
  Group,
  ToolConfig,
  ToolConfigRecord,
} from "../lib/types";

/* Admin builder for response actions: small scripts that add extra
 * buttons to assistant responses. They run server-side in an isolated
 * subprocess with CPU/memory/time limits and a clean environment, with no
 * platform secrets or provider keys. The remaining container-network limit is
 * stated in the dialog copy, never hidden. */

const DEFAULT_SCRIPT = `import sys

text = sys.stdin.read()

# Transform the assistant response however you need, then print the result.
print(text.upper())
`;

export type CustomToolBuilderApi = {
  createTool: (payload: AdminToolConfigCreateRequest) => Promise<ToolConfigRecord>;
  updateTool: (toolId: string, payload: AdminToolConfigUpdateRequest) => Promise<ToolConfigRecord>;
  previewScript: (payload: { script: string; input: string; timeout_seconds: number }) => Promise<CustomScriptRunResult>;
};

export function CustomToolBuilder({
  tool,
  groups,
  api,
  onClose,
  onSaved,
  brandName,
}: {
  tool: ToolConfig | null; // null = creating a new tool
  groups: Group[];
  api: CustomToolBuilderApi;
  onClose: () => void;
  onSaved: (record: ToolConfigRecord) => void;
  brandName?: string;
}) {
  const titleId = useId();
  const brand = brandName?.trim() || "Aperture Chat";
  const [name, setName] = useState(tool?.name ?? "");
  const [description, setDescription] = useState(tool?.description ?? "");
  const [script, setScript] = useState(tool?.script ?? DEFAULT_SCRIPT);
  const [timeoutSeconds, setTimeoutSeconds] = useState(tool?.timeout_seconds ?? 10);
  const [allowedGroupIds, setAllowedGroupIds] = useState<string[]>(tool?.allowed_group_ids ?? []);
  const [testInput, setTestInput] = useState("");
  const [testResult, setTestResult] = useState<CustomScriptRunResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const closeBuilder = () => { if (!saving) onClose(); };
  useModalFocus(dialogRef, true, closeBuilder);

  const valid = name.trim().length > 0 && script.trim().length > 0;

  function toggleGroup(groupId: string, next: boolean) {
    setAllowedGroupIds((current) =>
      next ? [...current, groupId] : current.filter((id) => id !== groupId),
    );
  }

  async function runTest() {
    setTesting(true);
    setError(null);
    try {
      const result = await api.previewScript({
        script,
        input: testInput,
        timeout_seconds: timeoutSeconds,
      });
      setTestResult(result);
    } catch (testError) {
      setError(testError instanceof Error ? testError.message : "The test run failed.");
      setTestResult(null);
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    const settings = {
      script,
      timeout_seconds: timeoutSeconds,
      description: description.trim(),
      status: "ready",
    };
    try {
      const record = tool
        ? await api.updateTool(tool.id, {
            name: name.trim(),
            allowed_group_ids: allowedGroupIds,
            settings,
          })
        : await api.createTool({
            name: name.trim(),
            tool_type: "custom_script",
            enabled: true,
            approval_required: false,
            allowed_group_ids: allowedGroupIds,
            settings,
          });
      onSaved(record);
      onClose();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Couldn't save the response action. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={closeBuilder}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="modal custom-tool-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <span className="modal-icon">
            <TerminalSquare size={20} />
          </span>
          <div>
            <h2 id={titleId}>{tool ? `Edit ${tool.name}` : "New response action"}</h2>
            <p>
              A response action adds a custom button to assistant messages — ideal for document exports or formatting
              without setting up an external tool server. Your Python script reads the message text from standard input
              and returns a message or downloadable file.
            </p>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="Close response action builder"
            data-tooltip="Close without saving"
            disabled={saving}
            onClick={closeBuilder}
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-body custom-tool-body">
          <div className="custom-tool-meta-grid">
            <label className="auth-field custom-tool-field">
              <span>Action name</span>
              <input
                disabled={saving}
                value={name}
                placeholder="e.g. Export response as PowerPoint"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="auth-field custom-tool-field">
              <span>Timeout (seconds, 1–30)</span>
              <input
                type="number"
                min={1}
                max={30}
                disabled={saving}
                value={timeoutSeconds}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next)) setTimeoutSeconds(Math.max(1, Math.min(30, Math.round(next))));
                }}
              />
            </label>
          </div>
          <label className="auth-field custom-tool-field">
            <span>Description</span>
            <input
              disabled={saving}
              value={description}
              placeholder="Briefly describe what this action does"
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>

          <label className="auth-field custom-tool-field custom-tool-script-field">
            <span>Python script</span>
            <textarea
              className="custom-tool-script"
              disabled={saving}
              value={script}
              rows={8}
              spellCheck={false}
              onChange={(event) => setScript(event.target.value)}
            />
          </label>

          <p className="custom-tool-sandbox-note">
            Response actions run in an isolated environment with CPU, memory, and time limits, a temporary workspace,
            and no access to platform secrets or API keys. Because scripts can still make outbound network requests
            from the server, only grant this action to groups you trust.
          </p>

          <details className="custom-tool-guide">
            <summary>
              <span>
                <strong>How to write scripts for {brand}</strong>
                <small>Input, output, downloadable files, and compatibility</small>
              </span>
            </summary>
            <div className="custom-tool-guide-body">
              <p>
                Response actions are standalone Python programs. Scripts copied from another platform usually need
                small changes before they will work in {brand}.
              </p>
              <ul>
                <li>
                  <strong>Read the response:</strong> Use <code>sys.stdin.read()</code> to receive the selected
                  assistant response as plain text.
                </li>
                <li>
                  <strong>Show a result:</strong> Print a short, user-friendly success message. Avoid logs, raw JSON,
                  or technical details unless the script fails.
                </li>
                <li>
                  <strong>Create downloads:</strong> Write files into the folder named by
                  <code> APERTURE_ARTIFACT_DIR</code>. {brand} supports PPTX, DOCX, XLSX, PDF, CSV, JSON, TXT, ZIP,
                  PNG, and JPG files.
                </li>
                <li>
                  <strong>Use available libraries:</strong> The Python standard library, python-pptx, lxml, Pillow,
                  and pydantic are available. Do not run pip installs inside a response action.
                </li>
                <li>
                  <strong>Adapt scripts from other platforms:</strong> Remove platform-specific imports, event hooks, or browser
                  callbacks (such as Open WebUI APIs). Instead, read from standard input, print a short status message, and save
                  files to the artifact folder.
                </li>
              </ul>
              <div className="custom-tool-guide-example">
                <strong>Minimal downloadable-file example</strong>
                <pre>{`import os
import sys
from pathlib import Path

text = sys.stdin.read()
output = Path(os.environ["APERTURE_ARTIFACT_DIR"]) / "response.txt"
output.write_text(text, encoding="utf-8")
print("Your file is ready.")`}</pre>
              </div>
              <p className="custom-tool-guide-tip">
                Use <strong>Run test</strong> with representative sample text before saving. A response action may
                create up to 8 files, with a 50 MB limit per file and 75 MB total per run.
              </p>
            </div>
          </details>

          {groups.length > 0 && (
            <div className="custom-tool-groups">
              <strong>Who can run this action</strong>
              <small>Leave all groups unchecked to let everyone in this workspace use this action.</small>
              <div className="model-group-check-grid">
                {groups.map((group) => (
                  <label className="model-group-check" key={group.id}>
                    <input
                      type="checkbox"
                      disabled={saving}
                      checked={allowedGroupIds.includes(group.id)}
                      aria-label={`Allow ${group.name} to run this response action`}
                      onChange={(event) => toggleGroup(group.id, event.target.checked)}
                    />
                    <span>
                      <strong>{group.name}</strong>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="custom-tool-test">
            <strong>Test run</strong>
            <textarea
              aria-label="Test input for the script"
              disabled={saving}
              value={testInput}
              rows={2}
              placeholder="Paste a sample assistant response to test this script."
              onChange={(event) => setTestInput(event.target.value)}
            />
            <div className="model-filter-test-actions">
              <button
                className="secondary-button compact"
                type="button"
                disabled={!script.trim() || testing || saving}
                data-tooltip="Test this script on the server using the sample text above"
                onClick={() => void runTest()}
              >
                <FlaskConical size={14} /> {testing ? "Running…" : "Run test"}
              </button>
            </div>
            {testResult && (
              <div
                className={`custom-tool-test-result ${testResult.status === "ok" ? "" : "is-error"}`}
                role="status"
              >
                <p>
                  {testResult.status === "ok"
                    ? `Finished in ${testResult.duration_ms} ms${testResult.truncated ? " (output shortened)" : ""}.`
                    : testResult.status === "timeout"
                      ? "The script ran past its time limit and was stopped."
                      : `The script stopped with an error (exit code ${testResult.exit_code ?? "?"}).`}
                </p>
                {testResult.output && <pre>{testResult.output}</pre>}
                {testResult.error && <pre className="custom-tool-test-stderr">{testResult.error}</pre>}
              </div>
            )}
          </div>

          {error && <p className="connector-config-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button className="secondary-button" type="button" disabled={saving} onClick={closeBuilder}>
              Cancel
            </button>
            <button
              className="primary-button"
              type="button"
              disabled={!valid || saving}
              data-tooltip={tool ? "Save changes to this response action" : "Create this response action for the workspace"}
              onClick={() => void save()}
            >
              <StableLabel
                label={saving ? "Saving…" : tool ? "Save changes" : "Create action"}
                reserve={["Saving…", "Save changes", "Create action"]}
              />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
