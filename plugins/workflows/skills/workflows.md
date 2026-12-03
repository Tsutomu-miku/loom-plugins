# Workflows

Use `workflows.list` and `workflows.get` to find a workflow and its input schema. Use `workflows.run` with `{workflowId, inputs}` to start an enabled definition. It returns a run ID immediately. Read that run with `workflows.runs` and `{runId}`. The same action is available in Scheduler, where write permission must be explicit.

Use `workflows.save` with `{definition}` and write access, or include `workflowId` and the current `expectedRevision` to edit. Saving a definition does not approve any confirm steps in a future run. A definition contains `name`, `enabled`, an optional `description` and `inputsSchema`, and ordered `steps`. Set `enabled: false` for a draft. Input schemas support object properties, required fields, primitive types, enums, defaults, arrays, and numeric or length bounds.

- Action steps have `id`, `type: "action"`, `fqn`, optional `nodeId`, `input` and `timeoutSeconds`. A Loom confirm action always opens Loom's existing approval queue.
- A condition uses `op`, `left`, and optionally `right`. On a false result, `onFalse: "stop_ok"` ends the workflow or `"skip_next"` skips the following step.
- A notification uses `type: "notify"`, `title`, `body`, an optional `level` and `category`.
- Any step can have a plain-text `label` of up to 80 characters after trimming. The label appears on the canvas and in run history. Template expressions in labels are displayed literally.
- Use `onError: "continue"` for recoverable failures. A step with an uncertain submission or a child still running after its deadline stops the workflow, so a retry cannot silently duplicate a side effect.

Only `{{inputs.name}}` and `{{steps.stepId.data.field}}` are supported. A full expression retains the value's type. A path through an array can project a field from its rows. Supported pipes are `gb`, `pct`, `len`, `join` and `default`, with optional arguments such as `join: / ` or `default:none`. Run output is redacted and bounded. Templates start disabled. The manual read-only trial runs read actions and skips mutations and notifications.
# Event and webhook triggers

Definitions can include up to eight optional `triggers`. An event rule uses
`{ "type": "event", "event": "core.run.failed" }`. Other supported topics are
`nas.alert.triggered`, `notification.webhook.received`, and `mail.message.received`. A webhook rule uses
`{ "type": "webhook", "hookId": "<id>" }`. Use the non-secret hook ID.

Rules are enabled by default and accept `cooldownSeconds` from 10 to 86400
(default 60). An optional `match` contains `field`, `mode` (`contains` or
`equals`), and `value`. The `text` field searches the event's title/body or failure
summary. For example, `{"field":"eventType","mode":"equals","value":"download"}`.
Matching events supply allowlisted, redacted fields as workflow inputs. Declared
input schemas receive only declared fields. Active runs and the workflow cooldown
suppress duplicate starts. Confirm actions still require Loom approval.
