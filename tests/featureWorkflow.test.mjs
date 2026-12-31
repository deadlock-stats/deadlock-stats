import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

const SOURCE = path.resolve(import.meta.dirname, "../.claude/skills/feature/feature.mjs");
const dirs = [];
let repo;
let script;

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), "feature-test-"));
  dirs.push(repo);
  script = path.join(repo, ".claude/skills/feature/feature.mjs");
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.copyFileSync(SOURCE, script);
});
after(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const run = (args, { session = "s1", input = "" } = {}) =>
  spawnSync(process.execPath, [script, ...args], { encoding: "utf8", input, env: { ...process.env, CLAUDE_CODE_SESSION_ID: session } });
const ok = (...args) => {
  const result = run(args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
const refused = (...args) => assert.equal(run(args).status, 1, args.join(" "));
const hook = (event, session = "s1") => run(["hook"], { input: JSON.stringify({ session_id: session, cwd: repo, ...event }) });
const say = (prompt, session) => hook({ hook_event_name: "UserPromptSubmit", prompt }, session).stdout;
const blocked = (tool_name, tool_input, extra = {}) =>
  hook({ hook_event_name: "PreToolUse", tool_name, tool_input, ...extra }, extra.session).status === 2;
const editBlocked = (file = "src/App.tsx", extra) => blocked("Edit", { file_path: path.join(repo, file) }, extra);
const record = (name) => path.join(repo, ".local/features/FEAT-001", name);
const write = (name, text = name) => fs.writeFileSync(record(name), text);
const state = () => JSON.parse(fs.readFileSync(record("status.json"), "utf8")).state;

function toApproval() {
  ok("new", "Demo");
  write("request.md");
  ok("set", "FEAT-001", "ANALYZING");
  write("proposal.md");
  ok("set", "FEAT-001", "IN_REVIEW");
  write("review.md");
  ok("set", "FEAT-001", "AWAITING_APPROVAL");
}

test("project files stay closed until the user's own message approves", () => {
  toApproval();
  assert.ok(editBlocked());
  assert.ok(!editBlocked(".local/features/FEAT-001/proposal.md"));
  assert.ok(editBlocked(".local/features/FEAT-001/status.json"));
  assert.ok(!editBlocked("src/App.tsx", { session: "other" }));

  refused("set", "FEAT-001", "APPROVED");
  refused("set", "FEAT-001", "IMPLEMENTING");
  for (const text of ["ok", "yes, do it", "approve FEAT-002", "approve FEAT-001 but rename it", "I do not approve"]) say(text);
  say("approve FEAT-001", "other");
  assert.equal(state(), "AWAITING_APPROVAL");

  assert.match(say("Approve FEAT-001"), /version 1/);
  assert.equal(state(), "APPROVED");
  assert.match(fs.readFileSync(record("approved-v1.md"), "utf8"), /proposal\.md/);
  ok("set", "FEAT-001", "IMPLEMENTING");
  assert.ok(!editBlocked());
  assert.ok(editBlocked("src/App.tsx", { agent_type: "feature-reviewer" }));

  write("proposal.md", "something else");
  assert.ok(editBlocked(), "a changed proposal needs a new approval");
  write("proposal.md");

  refused("set", "FEAT-001", "COMPLETED", "tests pass");
  ok("set", "FEAT-001", "VERIFYING");
  refused("set", "FEAT-001", "COMPLETED");
  ok("set", "FEAT-001", "COMPLETED", "tests pass");
  assert.ok(!editBlocked());
});

test("shell commands that change the project are blocked before approval, reading is not", () => {
  ok("new", "Demo");
  const scratch = os.tmpdir().replaceAll("\\", "/");
  for (const command of [
    "echo x > src/a.ts",
    'echo x >> "src/a.ts"',
    "cat > src/a.ts <<'EOF'\nx\nEOF",
    "cd src && sed -i 's/a/b/' a.ts",
    "rm -rf src",
    `cp ${scratch}/x src/a.ts`,
    "git checkout -- src",
    "pnpm add left-pad",
    "Set-Content src/a.ts x",
    "node -e \"fs.writeFileSync('src/a.ts','')\"",
  ]) assert.ok(blocked("Bash", { command }), command);
  for (const command of [
    "git status && git diff --stat",
    "grep -rn 'a => b' src 2>/dev/null | head",
    'rg "x > y; rm z" src 2>&1',
    `cp src/a.ts ${scratch}/a.ts`,
    `ls > ${scratch}/out.txt`,
    "cat > .local/features/FEAT-001/request.md <<'EOF'\na > b\nrm src\nEOF",
    "node .claude/skills/feature/feature.mjs set FEAT-001 ANALYZING",
    "pnpm typecheck",
  ]) assert.ok(!blocked("Bash", { command }), command);
});

test("one automatic correction, and user feedback goes back to design", () => {
  toApproval();
  refused("set", "FEAT-001", "CHANGES_REQUESTED");
  ok("set", "FEAT-001", "CHANGES_REQUESTED", "make it smaller");
  ok("set", "FEAT-001", "DESIGNING");
  ok("set", "FEAT-001", "IN_REVIEW");
  ok("set", "FEAT-001", "REVISION_REQUIRED", "MAJOR 1");
  ok("set", "FEAT-001", "IN_REVIEW");
  refused("set", "FEAT-001", "REVISION_REQUIRED", "MAJOR 2");
  ok("set", "FEAT-001", "AWAITING_APPROVAL");
  ok("set", "FEAT-001", "REJECTED", "not needed");
  refused("set", "FEAT-001", "IMPLEMENTING");
  ok("set", "FEAT-001", "CANCELLED", "user stopped");
});

test("another session resumes with state and feedback, and the gate moves along", () => {
  toApproval();
  ok("set", "FEAT-001", "BLOCKED", "API is down");
  assert.ok(editBlocked());
  assert.match(ok("list"), /FEAT-001 {2}BLOCKED {2}Demo/);
  assert.match(run(["open", "FEAT-001"], { session: "s2" }).stdout, /API is down/);
  assert.ok(editBlocked("src/App.tsx", { session: "s2" }));
  refused("set", "FEAT-001", "IMPLEMENTING");
  ok("set", "FEAT-001", "AWAITING_APPROVAL");
  assert.match(say("approve", "s2"), /version 1/);
});
