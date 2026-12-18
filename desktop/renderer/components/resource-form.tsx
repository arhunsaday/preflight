import { Input } from "./ui/input";
import { NativeSelect } from "./ui/native-select";
import { Textarea } from "./ui/textarea";
import { useRef, useState } from "react";
import { ResourceSchema, ResourceTypeSchema } from "../../../src/schema";
import type { Resource } from "../../../src/schema";
import { buildMcpConfig } from "./mcp-config";
import { Button, Dialog, Notice } from "./ui";
import { readable } from "../workspace";
import { guarded, useDirty } from "../dirty";
export function ResourceForm({
  resource,
  type = "skill",
  onClose,
  onSave,
  defaultScope = "project",
  globalOnly = false,
  adding = false,
  serverError = "",
}: {
  resource?: Resource;
  type?: Resource["type"];
  defaultScope?: "global" | "project";
  globalOnly?: boolean;
  adding?: boolean;
  serverError?: string;
  onClose: () => void;
  onSave: (value: Resource) => Promise<void>;
}) {
  const [value, setValue] = useState({
    name: resource?.name ?? "",
    id: resource?.id ?? "",
    type: resource?.type ?? type,
    description: resource?.description ?? "",
    source: resource?.source ?? "local:owned",
    scope: globalOnly ? "global" : (resource?.scope ?? defaultScope),
    content: resource?.content ?? "",
    config: JSON.stringify(resource?.config ?? {}, null, 2),
    claude: resource?.harnesses.includes("claude-code") ?? true,
    cursor: resource?.harnesses.includes("cursor") ?? false,
    codex: resource?.harnesses.includes("codex") ?? false,
    opencode: resource?.harnesses.includes("opencode") ?? false,
    copilot: resource?.harnesses.includes("copilot") ?? false,
  });
  const [advanced, setAdvanced] = useState(false);
  const [transport, setTransport] = useState(
    resource?.config.url
      ? resource.config.type === "sse"
        ? "sse"
        : "http"
      : "stdio",
  );
  const [url, setUrl] = useState(String(resource?.config.url ?? ""));
  const [command, setCommand] = useState(
    String(resource?.config.command ?? "npx"),
  );
  const [args, setArgs] = useState(
    Array.isArray(resource?.config.args) ? resource.config.args.join("\n") : "",
  );
  const [variables, setVariables] = useState(
    JSON.stringify(resource?.config.env ?? {}, null, 2),
  );
  const [headers, setHeaders] = useState(
    JSON.stringify(resource?.config.headers ?? {}, null, 2),
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const current = JSON.stringify([
    value,
    advanced,
    transport,
    url,
    command,
    args,
    variables,
    headers,
  ]);
  const initial = useRef(current);
  useDirty(current !== initial.current);
  const field = (key: keyof typeof value, text: string | boolean) =>
    setValue((prev) => ({ ...prev, [key]: text }));
  return (
    <Dialog
      open
      onClose={() => guarded(onClose)}
      title={
        adding
          ? "Configure resource before adding"
          : resource
            ? "Edit resource"
            : `Create ${type === "mcp" ? "MCP server" : "resource"}`
      }
      description={
        globalOnly
          ? "This resource will be managed globally and applied for all projects. Review the file paths before confirming."
          : "Choose the target agents and scope, then review the changes before applying."
      }
      wide
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            setSaving(true);
            setError("");
            const config =
              value.type === "mcp" && !advanced
                ? buildMcpConfig(value.config, {
                    transport,
                    url,
                    command,
                    args,
                    variables,
                    headers,
                  })
                : JSON.parse(value.config);
            const parsed = ResourceSchema.parse({
              ...resource,
              id:
                value.id ||
                `${value.type}:${value.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`,
              name: value.name,
              type: value.type,
              description: value.description,
              source: value.source,
              scope: value.scope,
              harnesses: [
                ...(value.claude ? ["claude-code"] : []),
                ...(value.cursor ? ["cursor"] : []),
                ...(value.codex ? ["codex"] : []),
                ...(value.opencode ? ["opencode"] : []),
                ...(value.copilot ? ["copilot"] : []),
              ],
              content: value.content,
              config,
            });
            await onSave(parsed);
          } catch (e) {
            setError(readable(e));
          } finally {
            setSaving(false);
          }
        }}
      >
        <div className="dialog-body form-grid">
          <label>
            Name
            <Input
              required
              value={value.name}
              disabled={!!resource && !adding}
              onChange={(e) => field("name", e.target.value)}
            />
          </label>
          <label>
            Type
            <NativeSelect
              value={value.type}
              disabled={!!resource}
              onChange={(e) => field("type", e.target.value)}
            >
              {ResourceTypeSchema.options.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </NativeSelect>
          </label>
          <label>
            Resource ID
            <Input
              value={value.id}
              disabled={!!resource}
              placeholder={`${value.type}:my-resource`}
              onChange={(e) => field("id", e.target.value)}
            />
          </label>
          <label>
            Scope
            <NativeSelect
              value={value.scope}
              disabled={globalOnly}
              onChange={(e) => field("scope", e.target.value)}
            >
              <option value="project">Project</option>
              <option value="global">Global</option>
            </NativeSelect>
          </label>
          <label className="span-2">
            Description
            <Input
              value={value.description}
              onChange={(e) => field("description", e.target.value)}
            />
          </label>
          <label className="span-2">
            Source
            <Input
              required
              value={value.source}
              onChange={(e) => field("source", e.target.value)}
            />
          </label>
          <fieldset className="span-2">
            <legend>Available in</legend>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={value.claude}
                onChange={(e) => field("claude", e.target.checked)}
              />
              Claude Code
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={value.cursor}
                onChange={(e) => field("cursor", e.target.checked)}
              />
              Cursor
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={value.codex}
                onChange={(e) => field("codex", e.target.checked)}
              />
              Codex
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={value.opencode}
                onChange={(e) => field("opencode", e.target.checked)}
              />
              OpenCode
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={value.copilot}
                onChange={(e) => field("copilot", e.target.checked)}
              />
              Copilot CLI
            </label>
          </fieldset>
          {value.type === "mcp" ? (
            <section className="span-2 mcp-editor">
              <div className="editor-heading">
                <h3>MCP connection</h3>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={advanced}
                    onChange={(e) => {
                      try {
                        if (e.target.checked)
                          field(
                            "config",
                            JSON.stringify(
                              buildMcpConfig(value.config, {
                                transport,
                                url,
                                command,
                                args,
                                variables,
                                headers,
                              }),
                              null,
                              2,
                            ),
                          );
                        else {
                          const config = JSON.parse(value.config);
                          setTransport(
                            config.url
                              ? config.type === "sse"
                                ? "sse"
                                : "http"
                              : "stdio",
                          );
                          setUrl(String(config.url ?? ""));
                          setCommand(String(config.command ?? ""));
                          setArgs(
                            Array.isArray(config.args)
                              ? config.args.join("\n")
                              : "",
                          );
                          setVariables(
                            JSON.stringify(config.env ?? {}, null, 2),
                          );
                          setHeaders(
                            JSON.stringify(config.headers ?? {}, null, 2),
                          );
                        }
                        setAdvanced(e.target.checked);
                        setError("");
                      } catch (e) {
                        setError(readable(e));
                      }
                    }}
                  />
                  Advanced JSON
                </label>
              </div>
              {advanced ? (
                <label>
                  Configuration (JSON)
                  <Textarea
                    rows={9}
                    value={value.config}
                    onChange={(e) => field("config", e.target.value)}
                  />
                </label>
              ) : (
                <>
                  <label>
                    Connection type
                    <NativeSelect
                      value={transport}
                      onChange={(e) => setTransport(e.target.value)}
                    >
                      <option value="stdio">Local command (stdio)</option>
                      <option value="http">Remote server (HTTP)</option>
                      <option value="sse">Remote server (SSE)</option>
                    </NativeSelect>
                  </label>
                  {transport === "stdio" ? (
                    <>
                      <label>
                        Executable
                        <Input
                          value={command}
                          onChange={(e) => setCommand(e.target.value)}
                          placeholder="npx, uvx, node or an absolute executable path"
                          required
                        />
                      </label>
                      <label>
                        Arguments (one per line)
                        <Textarea
                          rows={4}
                          value={args}
                          onChange={(e) => setArgs(e.target.value)}
                          placeholder={
                            "-y\n@modelcontextprotocol/server-filesystem\n/path/to/folder"
                          }
                        />
                      </label>
                      <label>
                        Environment variables (JSON)
                        <Textarea
                          rows={3}
                          value={variables}
                          onChange={(e) => setVariables(e.target.value)}
                          placeholder={'{"API_KEY":"${MY_API_KEY}"}'}
                        />
                      </label>
                    </>
                  ) : (
                    <>
                      <label>
                        Server URL
                        <Input
                          type="url"
                          value={url}
                          onChange={(e) => setUrl(e.target.value)}
                          placeholder="https://example.com/mcp"
                          required
                        />
                      </label>
                      <label>
                        Headers (JSON)
                        <Textarea
                          rows={3}
                          value={headers}
                          onChange={(e) => setHeaders(e.target.value)}
                          placeholder={
                            '{"Authorization":"Bearer ${MY_API_KEY}"}'
                          }
                        />
                      </label>
                    </>
                  )}
                  <p className="muted">
                    Use environment references such as ${"{MY_API_KEY}"} for
                    secrets. Connecting starts the executable or contacts the
                    server only after confirmation.
                  </p>
                </>
              )}
            </section>
          ) : (
            <>
              <label className="span-2">
                {value.type === "skill"
                  ? "Skill instructions (SKILL.md)"
                  : "Content"}
                <Textarea
                  rows={10}
                  value={value.content}
                  onChange={(e) => field("content", e.target.value)}
                  placeholder={
                    value.type === "skill"
                      ? "---\nname: my-skill\ndescription: When to use it\n---\n\nInstructions…"
                      : ""
                  }
                />
              </label>
              <details className="span-2">
                <summary>Advanced configuration</summary>
                <label>
                  Configuration (JSON)
                  <Textarea
                    rows={5}
                    value={value.config}
                    onChange={(e) => field("config", e.target.value)}
                  />
                </label>
              </details>
            </>
          )}
          {(error || serverError) && (
            <div className="span-2">
              <Notice>{error || serverError}</Notice>
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            Preview changes
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
