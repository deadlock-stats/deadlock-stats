// State and approval gate of the /feature workflow. Run without arguments for the commands.
// `hook` is called by .claude/settings.json. Records live in .local/features, which Git ignores.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const root = mainCheckout(checkout);
const home = path.join(root, ".local", "features");

const NEXT = {
  SUBMITTED: ["ANALYZING"],
  ANALYZING: ["IN_REVIEW"],
  DESIGNING: ["IN_REVIEW"],
  IN_REVIEW: ["REVISION_REQUIRED", "AWAITING_APPROVAL"],
  REVISION_REQUIRED: ["IN_REVIEW"],
  AWAITING_APPROVAL: ["CHANGES_REQUESTED", "REJECTED"], // APPROVED: only the user's own message, see onPrompt
  CHANGES_REQUESTED: ["DESIGNING"],
  REJECTED: ["DESIGNING"],
  APPROVED: ["IMPLEMENTING", "CHANGES_REQUESTED"],
  IMPLEMENTING: ["VERIFYING", "CHANGES_REQUESTED"],
  VERIFYING: ["IMPLEMENTING", "COMPLETED", "CHANGES_REQUESTED"],
  COMPLETED: [],
  CANCELLED: [],
  BLOCKED: [], // back to the state it came from
};
const DONE = ["COMPLETED", "CANCELLED"];
const NEEDS_NOTE = ["REVISION_REQUIRED", "CHANGES_REQUESTED", "REJECTED", "BLOCKED", "CANCELLED", "COMPLETED"];
const AGENTS = ["feature-architect", "feature-reviewer"];

// A worktree shares the records of the main checkout.
function mainCheckout(dir) {
  const git = path.join(dir, ".git");
  if (!fs.existsSync(git) || fs.statSync(git).isDirectory()) return dir;
  const gitdir = fs.readFileSync(git, "utf8").match(/^gitdir: (.+)$/m)?.[1] ?? "";
  const main = path.resolve(dir, gitdir).match(/^(.*)[\\/]\.git[\\/]worktrees[\\/]/)?.[1];
  return main ?? dir;
}

function fail(message) {
  throw new Error(message);
}

const fileOf = (id, name) => path.join(home, id, name);

function load(id) {
  if (!/^FEAT-\d{3,}$/.test(id ?? "")) fail("Give an ID like FEAT-001.");
  if (!fs.existsSync(fileOf(id, "status.json"))) fail(`${id} does not exist.`);
  return JSON.parse(fs.readFileSync(fileOf(id, "status.json"), "utf8"));
}

function save(feature) {
  const file = fileOf(feature.id, "status.json");
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(feature, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

function ids() {
  if (!fs.existsSync(home)) return [];
  return fs.readdirSync(home).filter((name) => /^FEAT-\d+$/.test(name) && fs.existsSync(fileOf(name, "status.json")));
}

const all = () => ids().map(load);

// Parses only this session's record, so a damaged one blocks no other session.
function ofSession(session) {
  const id = ids().find((name) => fs.readFileSync(fileOf(name, "status.json"), "utf8").includes(`"session": "${session}"`));
  return id && load(id);
}

function move(feature, state, note) {
  feature.state = state;
  feature.history.push({ at: new Date().toISOString(), state, ...(note ? { note } : {}) });
}

function hash(id) {
  const sum = createHash("sha256");
  for (const name of ["request.md", "proposal.md"]) sum.update(fs.readFileSync(fileOf(id, name)));
  return sum.digest("hex");
}

// One session works on one feature, and one feature belongs to one session.
function bind(feature) {
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  if (!session) fail("CLAUDE_CODE_SESSION_ID is not set, so the approval gate cannot work. Tell the user.");
  for (const other of all()) {
    if (other.id !== feature.id && other.session === session) save({ ...other, session: null });
  }
  feature.session = session;
}

function create(title) {
  if (!title) fail("Give a title.");
  fs.mkdirSync(home, { recursive: true });
  const used = fs.readdirSync(home).map((name) => Number(name.match(/^FEAT-(\d+)$/)?.[1] ?? 0));
  const id = `FEAT-${String(Math.max(0, ...used) + 1).padStart(3, "0")}`;
  const feature = { id, title, state: "SUBMITTED", session: null, corrections: 0, approvals: [], history: [] };
  bind(feature);
  fs.mkdirSync(path.join(home, id)); // fails when another session took the ID
  move(feature, "SUBMITTED");
  save(feature);
  show(feature);
}

function set(id, state, note) {
  const feature = load(id);
  const from = feature.state;
  if (!(state in NEXT)) fail(`Unknown state. Known: ${Object.keys(NEXT).join(", ")}.`);
  if (state === "APPROVED") fail(`Only the user can approve, by sending exactly: approve ${id}`);
  const next = from === "BLOCKED" ? [feature.blockedFrom] : [...NEXT[from]];
  if (!DONE.includes(from)) next.push("CANCELLED", ...(from === "BLOCKED" ? [] : ["BLOCKED"]));
  if (!next.includes(state)) fail(`${id} is ${from}. Possible: ${next.join(", ") || "nothing, it is finished"}.`);
  if (NEEDS_NOTE.includes(state) && !note) fail(`${state} needs a note: the reason, or the user's words.`);
  const needs = { ANALYZING: "request.md", IN_REVIEW: "proposal.md", AWAITING_APPROVAL: "review.md" }[state];
  if (needs && !fs.existsSync(fileOf(id, needs))) fail(`Write ${needs} first.`);
  if (state === "REVISION_REQUIRED") {
    if (feature.corrections >= 1) fail("The one automatic correction is used up. Set AWAITING_APPROVAL and show the user the open findings.");
    feature.corrections += 1;
  }
  if (state === "CHANGES_REQUESTED" || state === "REJECTED") feature.corrections = 0;
  if (state === "BLOCKED") feature.blockedFrom = from;
  move(feature, state, note);
  save(feature);
  console.log(`${id}: ${from} -> ${state}`);
}

function show(feature) {
  const dir = path.join(home, feature.id);
  console.log(`${feature.id} ${feature.state} "${feature.title}"\nFolder: ${dir.replaceAll("\\", "/")}`);
  console.log(`Files: ${fs.readdirSync(dir).filter((name) => name.endsWith(".md")).join(", ") || "none yet"}`);
  if (feature.state === "BLOCKED") console.log(`Blocked from: ${feature.blockedFrom}`);
  for (const step of feature.history.filter((entry) => entry.note).slice(-6)) {
    console.log(`${step.at.slice(0, 16)} ${step.state}: ${step.note}`);
  }
}

function list(everything) {
  const features = all().filter((feature) => everything || !DONE.includes(feature.state));
  for (const { id, state, title } of features) console.log(`${id}  ${state}  ${title}`);
  if (features.length === 0) console.log("No open features.");
}

// ---- Hooks ----

const inside = (dir, file) => {
  const relative = path.relative(dir, file);
  return !relative.startsWith("..") && !path.isAbsolute(relative);
};
const isProject = (file) =>
  [checkout, root].some((dir) => inside(dir, file)) && ![checkout, root].some((dir) => inside(path.join(dir, ".local"), file));

function resolveFile(file, cwd) {
  const windows = process.platform === "win32" ? file.replace(/^\/([a-z])\//i, "$1:/").replace(/^\/tmp(?=\/|$)/, () => os.tmpdir()) : file;
  return path.resolve(cwd, windows);
}

const WRITER =
  /^(?:sudo\s+)?(?:rm|mv|cp|touch|tee|truncate|patch|ln|mkdir|sed\s+(?:.*\s)?(?:-[a-z]*i|--in-place)|perl\s+-\w*i|(?:set|add|clear)-content|out-file|new-item|(?:remove|move|copy|rename)-item)\b/i;
const PROJECT_WRITER =
  /^(?:git\s+(?:apply|am|checkout|switch|restore|reset|stash|merge|rebase|cherry-pick|revert|pull|commit|rm|mv|clean)|pnpm\s+(?:add|remove|install|update|i|contributors)|npm\s+(?:install|i)|cargo\s+(?:add|remove|fmt|fix|update))\b/i;

// Catches the usual ways a shell command changes files. It stops accidents, not intent.
function shellWrites(command, cwd) {
  const isTarget = (word) => {
    const file = word.replace(/^["']|["']$/g, "");
    if (/^(?:\/dev\/|&|\$null$|nul$)/i.test(file)) return false;
    return /[$`]/.test(file) ? !/temp|tmp|scratch/i.test(file) : isProject(resolveFile(file, cwd));
  };
  if (/\b(?:writeFile|appendFile|createWriteStream|write_text|WriteAllText)|\bopen\([^)]*,\s*["'][wa]/.test(command)) return true;
  const code = command.replace(/<<-?\s*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$)/g, "$3");
  const bare = code.replace(/(>\s*)?("[^"]*"|'[^']*')/g, (text, redirect) => (redirect ? text : text.replace(/[>;|&\n]/g, " ")));
  for (const [, target] of bare.matchAll(/>{1,2}\s*("[^"]*"|'[^']*'|&?[^\s;|&<>()]+)/g)) if (isTarget(target)) return true;
  for (const part of bare.split(/&&|\|\||[;|\n]/).map((text) => text.trim())) {
    if (PROJECT_WRITER.test(part)) return true;
    if (!WRITER.test(part)) continue;
    const words = (part.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? []).slice(1).filter((word) => !word.startsWith("-") && !/[<>]/.test(word));
    const targets = /^(?:cp|copy-item|sed|perl|ln)/i.test(part) ? words.slice(-1) : words;
    if (targets.some(isTarget)) return true;
  }
  return false;
}

function onTool(input) {
  const { tool_name: tool, tool_input: args = {}, cwd = checkout } = input;
  const target = args.file_path ?? args.notebook_path;
  const file = target && resolveFile(target, cwd);
  if (file && inside(home, file) && path.basename(file) === "status.json") return "Change the state with feature.mjs, not by hand.";
  if (AGENTS.includes(input.agent_type)) {
    return file && inside(home, file) ? null : "This agent writes only into the feature's folder.";
  }
  const feature = ofSession(input.session_id);
  if (!feature || DONE.includes(feature.state)) return null;
  const writes = file ? isProject(file) : ["Bash", "PowerShell"].includes(tool) && shellWrites(args.command ?? "", cwd);
  if (!writes) return null;
  const { id, state } = feature;
  if (state === "APPROVED") return `${id} is approved. Run "feature.mjs set ${id} IMPLEMENTING" first.`;
  if (state !== "IMPLEMENTING" && state !== "VERIFYING") {
    return `${id} is ${state}: no project changes before the user approves. Continue the workflow. Do not work around this.`;
  }
  if (feature.approvals.at(-1)?.hash !== hash(id)) {
    return `request.md or proposal.md of ${id} changed after the approval. Restore them from the approved copy, or set CHANGES_REQUESTED and ask the user again.`;
  }
  return null;
}

function onPrompt(input) {
  const match = (input.prompt ?? "").trim().match(/^(?:approved?|genehmigt|freigeben)(?:\s+(FEAT-\d+))?[.!]?$/i);
  const feature = match && ofSession(input.session_id);
  if (!feature || feature.state !== "AWAITING_APPROVAL") return;
  if (match[1] && match[1].toUpperCase() !== feature.id) {
    console.log(`Not approved: this session is on ${feature.id}, not ${match[1]}.`);
    return;
  }
  const version = feature.approvals.length + 1;
  const copy = ["request.md", "proposal.md"].map((name) => fs.readFileSync(fileOf(feature.id, name), "utf8")).join("\n\n---\n\n");
  fs.writeFileSync(fileOf(feature.id, `approved-v${version}.md`), copy);
  feature.approvals.push({ version, hash: hash(feature.id) });
  move(feature, "APPROVED", `User: ${input.prompt.trim()} (version ${version})`);
  save(feature);
  console.log(`The user approved ${feature.id}, recorded as version ${version}. Continue with Implementation.`);
}

function hook() {
  if (!fs.existsSync(home)) return;
  let input = {};
  try {
    input = JSON.parse(fs.readFileSync(0, "utf8"));
    if (input.hook_event_name === "UserPromptSubmit") return onPrompt(input);
    const reason = onTool(input);
    if (reason) fail(reason);
  } catch (error) {
    const message = `Feature workflow: ${error.message}`;
    if (input.hook_event_name === "UserPromptSubmit") return console.log(`${message} Nothing was approved.`);
    console.error(message);
    process.exitCode = 2; // blocks the call
  }
}

const [command, id, state, ...rest] = process.argv.slice(2);
try {
  if (command === "hook") hook();
  else if (command === "new") create([id, state, ...rest].filter(Boolean).join(" "));
  else if (command === "list") list(id === "--all");
  else if (command === "open") {
    const feature = load(id);
    bind(feature);
    save(feature);
    show(feature);
  } else if (command === "set") set(id, state, rest[0] === "-" ? fs.readFileSync(0, "utf8").trim() : rest.join(" "));
  else console.log("feature.mjs new <title> | list [--all] | open <ID> | set <ID> <STATE> [note, or - for stdin]");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
