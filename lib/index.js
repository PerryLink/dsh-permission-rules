import { createRequire } from "node:module";
import { createHash, sign, verify } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import chokidar from "chokidar";
import { isFiberLive, registerSafeEffect } from "@perrylink/dsh-core/runtime/lifecycle";
import z from "@deepseek-ai/schemastery";
import { isMap, isSeq, parse, parseDocument, stringify } from "yaml";
import { fileURLToPath } from "node:url";
import { connect, isIP } from "node:net";
import { createServer, request } from "node:http";
import { request as request$1 } from "node:https";
import { lookup } from "node:dns/promises";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
//#region src/glob.ts
/**
* Strict glob→RegExp compilation and regex-safety validation for rule
* patterns. A conservative, validated glob subset: `*` (within one path
* segment), `**` (any depth, including zero), `?` (one character),
* `[abc]` / `[!abc]` character classes, and `\x` escapes. Unbalanced
* brackets, empty classes, and trailing escapes throw at compile time — a
* bad glob must fail loudly at load, never silently match nothing at
* runtime.
*
* Catastrophic-backtracking defense, tuned per pattern flavor:
* - Glob output is fully machine-generated, so the backtracking degree is
*   exactly the number of star expansions: each `*`/`**` emits exactly one
*   unbounded quantifier and no group is ever emitted. {@link compileGlob}
*   therefore caps that count via `maxStars`.
* - User regexes (patternMode `regex`) are scanned structurally: a
*   quantifier applied to a group containing an unbounded quantifier, and a
*   quantified group whose literal alternation branches overlap, are
*   rejected at load. Chains of independent top-level quantifiers
*   (`\d+\.\d+\.\d+`) stay allowed — a documented, deliberate limitation:
*   regex mode is the escape hatch, glob mode is the guarded default.
* @module dsh-permission-rules/glob
*/
/** Raised by {@link compileGlob} on a syntactically invalid or over-quantified pattern. */
var GlobError = class extends TypeError {
	constructor(message) {
		super(message);
		this.name = "GlobError";
	}
};
/**
* Compile one glob pattern to an anchored regular expression.
* @param pattern - the glob source.
* @param options - segment semantics, case handling, and the star cap.
* @returns a RegExp matching the whole candidate string.
* @throws {@link GlobError} on unbalanced `[`, empty classes, a trailing
*   escape, or more star expansions than `options.maxStars` allows.
*/
function compileGlob(pattern, options) {
	let out = "";
	let stars = 0;
	let i = 0;
	while (i < pattern.length) {
		const ch = pattern[i];
		if (ch === "\\") {
			const next = pattern[i + 1];
			if (next === void 0) throw new GlobError(`glob ${JSON.stringify(pattern)} ends with a dangling escape`);
			out += escapeRegExpChar(next);
			i += 2;
			continue;
		}
		if (ch === "*") {
			if (pattern[i + 1] === "*") {
				out += ".*";
				stars += 1;
				i += 2;
				while (pattern[i] === "*") i += 1;
				if (pattern[i] === "/") i += 1;
				continue;
			}
			out += options.segments ? "[^/]*" : ".*";
			stars += 1;
			i += 1;
			continue;
		}
		if (ch === "?") {
			out += options.segments ? "[^/]" : ".";
			i += 1;
			continue;
		}
		if (ch === "[") {
			const end = pattern.indexOf("]", i + 1);
			if (end < 0) throw new GlobError(`glob ${JSON.stringify(pattern)} has an unbalanced "["`);
			const body = pattern.slice(i + 1, end);
			if (body.length === 0) throw new GlobError(`glob ${JSON.stringify(pattern)} has an empty character class`);
			let content = body;
			let negate = false;
			if (content.startsWith("!")) {
				negate = true;
				content = content.slice(1);
			}
			if (content.length === 0) throw new GlobError(`glob ${JSON.stringify(pattern)} has an empty character class`);
			out += `[${negate ? "^" : ""}${content.replaceAll("\\", "\\\\")}]`;
			i = end + 1;
			continue;
		}
		if (ch === "]") throw new GlobError(`glob ${JSON.stringify(pattern)} has an unbalanced "]"`);
		out += escapeRegExpChar(ch);
		i += 1;
	}
	if (options.maxStars !== void 0 && stars > options.maxStars) throw new GlobError(`glob ${JSON.stringify(pattern)} expands to ${stars} unbounded star quantifiers (max ${options.maxStars}); split it into several patterns`);
	try {
		return new RegExp(`^${out}$`, options.caseInsensitive === true ? "iu" : "u");
	} catch (error) {
		throw new GlobError(`glob ${JSON.stringify(pattern)} compiles to an invalid regular expression: ${String(error)}`);
	}
}
/** Escape one literal character for a RegExp source. */
function escapeRegExpChar(ch) {
	return /[.*+?^${}()|[\]\\/]/.test(ch) ? `\\${ch}` : ch;
}
/**
* Compile one pattern as an unanchored regex, rejecting syntax errors and
* catastrophic-backtracking structures loudly.
* @param pattern - the regex source.
* @returns the compiled RegExp.
* @throws TypeError when the pattern is invalid, nests an unbounded
*   quantifier, or quantifies a group with overlapping literal alternation
*   branches.
*/
function compilePatternRegex(pattern) {
	let compiled;
	try {
		compiled = new RegExp(pattern, "u");
	} catch (error) {
		throw new TypeError(`pattern ${JSON.stringify(pattern)} is not a valid regular expression: ${String(error)}`, { cause: error });
	}
	assertSafeRegexStructure(pattern);
	return compiled;
}
/**
* Structural ReDoS scan. Rejects (a) an unbounded quantifier (`*`, `+`,
* `{m,}`) applied to a group whose body contains an unbounded quantifier,
* and (b) a quantified group whose fully-literal alternation branches
* overlap as prefixes. Everything else — including chains of independent
* top-level quantifiers — compiles untouched.
* @param pattern - the already-syntax-valid regex source.
* @throws TypeError on a rejected structure.
*/
function assertSafeRegexStructure(pattern) {
	const stack = [];
	let i = 0;
	const markUnbounded = () => {
		const top = stack[stack.length - 1];
		if (top !== void 0) top.unbounded = true;
	};
	const reject = (message) => {
		throw new TypeError(`pattern ${JSON.stringify(pattern)} is rejected: ${message} risks catastrophic backtracking; restructure the pattern or use glob mode`);
	};
	while (i < pattern.length) {
		const ch = pattern[i];
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (ch === "[") {
			i += 1;
			while (i < pattern.length && pattern[i] !== "]") {
				if (pattern[i] === "\\") i += 1;
				i += 1;
			}
			i += 1;
			continue;
		}
		if (ch === "(") {
			stack.push({
				start: i,
				unbounded: false
			});
			i += 1;
			continue;
		}
		if (ch === ")") {
			const group = stack.pop();
			if (group === void 0) {
				i += 1;
				continue;
			}
			const quantifier = quantifierAt(pattern, i + 1);
			if (quantifier !== void 0) {
				if (quantifier.unbounded) {
					if (group.unbounded) reject(`quantifier ${quantifier.text} applies to a group containing an unbounded quantifier`);
					if (hasAmbiguousAlternation(pattern, group.start + 1, i)) reject(`quantified group ${JSON.stringify(pattern.slice(group.start, quantifier.end + 1))} has overlapping alternation branches`);
					markUnbounded();
				}
				i = quantifier.end + 1;
				continue;
			}
			if (group.unbounded) markUnbounded();
			i += 1;
			continue;
		}
		if (ch === "*" || ch === "+") {
			markUnbounded();
			i += 1;
			continue;
		}
		if (ch === "{") {
			const parsed = parseBraceQuantifier(pattern, i);
			if (parsed !== void 0) {
				if (parsed.unbounded) markUnbounded();
				i = parsed.end + 1;
				continue;
			}
			i += 1;
			continue;
		}
		i += 1;
	}
}
/** One parsed quantifier token, when the character at `index` starts one. */
function quantifierAt(pattern, index) {
	const ch = pattern[index];
	if (ch === "*" || ch === "+") return {
		text: ch,
		end: index,
		unbounded: true
	};
	if (ch === "?") return {
		text: ch,
		end: index,
		unbounded: false
	};
	if (ch === "{") return parseBraceQuantifier(pattern, index);
}
/** Parse `{m}`, `{m,}`, or `{m,n}` at `start`; other braces are not quantifiers. */
function parseBraceQuantifier(pattern, start) {
	const close = pattern.indexOf("}", start + 1);
	if (close < 0) return void 0;
	const body = pattern.slice(start + 1, close);
	if (!/^\d+(,\d*)?$/.test(body)) return void 0;
	const unbounded = body.includes(",") && body.endsWith(",");
	return {
		text: pattern.slice(start, close + 1),
		end: close,
		unbounded
	};
}
/**
* Whether a group body (between the parens) contains a top-level
* alternation with two fully-literal branches where one is a prefix of the
* other — the `(a|aa)+` ambiguity that makes repetition exponential.
* @param pattern - the full pattern.
* @param start - index just after the group's `(`.
* @param end - index of the group's `)`.
* @returns true when such an overlap exists.
*/
function hasAmbiguousAlternation(pattern, start, end) {
	const branches = [];
	let depth = 0;
	let branchStart = start;
	let hasPipe = false;
	for (let i = start; i < end; i += 1) {
		const ch = pattern[i];
		if (ch === "\\") {
			i += 1;
			continue;
		}
		if (ch === "[") {
			while (i < end && pattern[i] !== "]") {
				if (pattern[i] === "\\") i += 1;
				i += 1;
			}
			continue;
		}
		if (ch === "(") {
			depth += 1;
			continue;
		}
		if (ch === ")") {
			depth -= 1;
			continue;
		}
		if (ch === "|" && depth === 0) {
			hasPipe = true;
			branches.push(pattern.slice(branchStart, i));
			branchStart = i + 1;
		}
	}
	if (!hasPipe) return false;
	branches.push(pattern.slice(branchStart, end));
	for (let a = 0; a < branches.length; a += 1) for (let b = a + 1; b < branches.length; b += 1) if (literalPrefixOf(branches[a], branches[b])) return true;
	return false;
}
/** True when two fully-literal branches share their complete shorter text as a prefix. */
function literalPrefixOf(x, y) {
	const literal = /^[^*+?()|[\]{}^$.\\]+$/;
	if (!literal.test(x) || !literal.test(y)) return false;
	const min = Math.min(x.length, y.length);
	return x.slice(0, min) === y.slice(0, min);
}
//#endregion
//#region src/shell.ts
/** Shells whose `-c` argument is itself a shell program. */
const SHELL_COMMANDS = /* @__PURE__ */ new Set([
	"sh",
	"bash",
	"zsh",
	"dash",
	"ksh",
	"mksh",
	"ash"
]);
/** PowerShell binaries whose `-Command` / `-EncodedCommand` arguments carry nested script text. */
const POWERSHELL_COMMANDS = /* @__PURE__ */ new Set([
	"pwsh",
	"pwsh.exe",
	"powershell",
	"powershell.exe"
]);
/** How many nested `-c` payload levels are expanded (bounds recursive shell nesting). */
const MAX_SHELL_DEPTH = 4;
/**
* How many stacked prefix wrappers one command is unwrapped through. The
* chain only shrinks (each step consumes at least one token), so this is a
* stack-safety cap rather than a semantic limit.
*/
const MAX_WRAPPER_CHAIN = 32;
/**
* The prefix wrappers that execute another command. Each entry lists only
* the options that TAKE A VALUE, because those are the ones whose value
* must not be mistaken for the wrapped command; every other `-`/`--` token
* is skipped as a flag. `command -v/-V` looks a command up instead of
* running it, but treating the looked-up word as the command is the
* fail-closed direction.
*/
const PREFIX_WRAPPERS = {
	sudo: {
		shortValue: "ugpChrtURD",
		longValue: [
			"user",
			"group",
			"prompt",
			"close-from",
			"host",
			"role",
			"type",
			"other-user",
			"chdir",
			"chroot",
			"command-timeout"
		]
	},
	doas: {
		shortValue: "uC",
		longValue: ["user", "config"]
	},
	env: {
		shortValue: "uSC",
		longValue: [
			"unset",
			"chdir",
			"split-string"
		],
		envAssignments: true
	},
	nohup: {},
	nice: {
		shortValue: "n",
		longValue: ["adjustment"]
	},
	ionice: {
		shortValue: "cnpu",
		longValue: [
			"class",
			"classdata",
			"pid",
			"uid"
		]
	},
	time: {
		shortValue: "of",
		longValue: ["output", "format"]
	},
	command: {},
	builtin: {},
	exec: { shortValue: "a" },
	timeout: {
		shortValue: "sk",
		longValue: ["signal", "kill-after"],
		duration: true
	},
	xargs: {
		shortValue: "adEILnPs",
		longValue: [
			"arg-file",
			"delimiter",
			"eof",
			"replace",
			"max-lines",
			"max-args",
			"max-procs",
			"max-chars",
			"process-slot-var"
		]
	}
};
/**
* Decompose one shell command line into its simple commands and, within
* each, its command word, argument tokens, and redirect targets. Empty
* input yields an empty decomposition.
* @param text - the raw command line.
* @returns the decomposition.
*/
function decomposeShellCommand(text) {
	const commands = [];
	let words = [];
	let buffer = "";
	let started = false;
	let redirect = false;
	const flush = () => {
		if (!started) return;
		words.push({
			text: buffer,
			redirect
		});
		buffer = "";
		started = false;
		redirect = false;
	};
	const endCommand = () => {
		flush();
		if (words.length === 0) return;
		const commandIndex = words.findIndex((word) => !word.redirect);
		const command = commandIndex < 0 ? "" : words[commandIndex]?.text ?? "";
		const args = [];
		const redirects = [];
		words.forEach((word, index) => {
			if (index === commandIndex) return;
			if (word.redirect) redirects.push(word.text);
			else args.push(word.text);
		});
		commands.push({
			command,
			args,
			redirects
		});
		words = [];
	};
	const endWordBeforeRedirect = () => {
		if (started && /^\d+$/.test(buffer)) {
			buffer = "";
			started = false;
			return;
		}
		flush();
	};
	let i = 0;
	while (i < text.length) {
		const ch = text[i];
		if (ch === "$" && (text[i + 1] === "'" || text[i + 1] === "\"")) {
			i += 1;
			continue;
		}
		if (ch === "\\") {
			const next = text[i + 1];
			buffer += next ?? "\\";
			started = true;
			i += 2;
			continue;
		}
		if (ch === "'") {
			started = true;
			i += 1;
			while (i < text.length && text[i] !== "'") {
				buffer += text[i];
				i += 1;
			}
			i += 1;
			continue;
		}
		if (ch === "\"") {
			started = true;
			i += 1;
			while (i < text.length && text[i] !== "\"") {
				const next = text[i + 1];
				if (text[i] === "\\" && (next === "\"" || next === "\\" || next === "$" || next === "`")) {
					buffer += next;
					i += 2;
				} else {
					buffer += text[i];
					i += 1;
				}
			}
			i += 1;
			continue;
		}
		if (ch === "\n") {
			flush();
			endCommand();
			i += 1;
			continue;
		}
		if (ch === " " || ch === "	") {
			flush();
			i += 1;
			continue;
		}
		if (ch === "|") {
			flush();
			i += text[i + 1] === "|" ? 2 : 1;
			endCommand();
			continue;
		}
		if (ch === ";") {
			flush();
			endCommand();
			i += 1;
			continue;
		}
		if (ch === "&") {
			flush();
			const next = text[i + 1];
			if (next === "&") {
				i += 2;
				endCommand();
				continue;
			}
			if (next === ">") {
				i += text[i + 2] === ">" ? 3 : 2;
				redirect = true;
				continue;
			}
			i += 1;
			endCommand();
			continue;
		}
		if (ch === ">") {
			endWordBeforeRedirect();
			i += text[i + 1] === ">" ? 2 : 1;
			redirect = true;
			continue;
		}
		if (ch === "<") {
			endWordBeforeRedirect();
			if (text[i + 1] === "<") i += text[i + 2] === "<" ? 3 : 2;
			else i += 1;
			redirect = true;
			continue;
		}
		buffer += ch;
		started = true;
		i += 1;
	}
	endCommand();
	return { commands };
}
/**
* Decompose one shell command line AND expand the wrappers that hide the
* real command: `sh|bash|zsh|dash -c <payload>` is decomposed recursively,
* and a prefix wrapper (`sudo`, `doas`, `env`, `nohup`, `nice`, `ionice`,
* `time`, `command`, `builtin`, `exec`, `timeout`, `xargs`) contributes
* both its own candidate and the wrapped command's candidate. `env -S` /
* `--split-string` payloads are expanded as nested command text too, so the
* split-string form cannot hide the command behind a wrapper. Every
* candidate carries the wrapper-stripped pipeline signature of its level,
* so a pipeline rule (`curl|sh`) still fires when a wrapper sits in the
* chain. Expansion is purely lexical and best-effort: `eval`, command
* substitution, stdin scripts, and script files are not resolved.
* @param text - the raw command line.
* @param maxDepth - nested `-c` payload levels to expand (default {@link MAX_SHELL_DEPTH}).
* @returns every candidate command in textual/expansion order.
*/
function expandShellCommand(text, maxDepth = 4) {
	const expanded = [];
	expandLevel(text, 0, Math.max(0, Math.trunc(maxDepth)), expanded);
	return expanded;
}
/** Decompose one level and visit every simple command at that shell nesting depth. */
function expandLevel(text, depth, maxDepth, out) {
	const { commands } = decomposeShellCommand(text);
	if (commands.length === 0) return;
	const pipeline = commands.map((command) => effectiveCommandWord(command.command, command.args)).join("|");
	for (const command of commands) visitCommand(command.command, command.args, command.redirects, depth, maxDepth, pipeline, out);
}
/**
* Emit one simple command, expand its `-c` payload, then iteratively strip
* prefix wrappers and emit each wrapped command (same pipeline level).
* Iterating rather than recursing keeps a deeply stacked wrapper chain from
* growing the stack; the chain is capped anyway.
*/
function visitCommand(command, args, redirects, depth, maxDepth, pipeline, out) {
	let currentCommand = command;
	let currentArgs = args;
	let currentRedirects = redirects;
	for (let wrapped = 0;; wrapped += 1) {
		out.push({
			command: currentCommand,
			args: currentArgs,
			redirects: currentRedirects,
			pipeline,
			depth
		});
		const zshPathCmd = stripZshEqualsCommand(currentCommand);
		if (zshPathCmd !== void 0) out.push({
			command: zshPathCmd,
			args: currentArgs,
			redirects: currentRedirects,
			pipeline,
			depth
		});
		const payload = shellPayload(currentCommand, currentArgs) ?? powershellPayload(currentCommand, currentArgs);
		if (payload !== void 0 && payload.trim().length > 0 && depth < maxDepth) expandLevel(payload, depth + 1, maxDepth, out);
		if (depth < maxDepth) {
			for (const splitPayload of envSplitPayloads(currentCommand, currentArgs)) if (splitPayload.trim().length > 0) expandLevel(splitPayload, depth + 1, maxDepth, out);
		}
		if (wrapped >= MAX_WRAPPER_CHAIN) return;
		const inner = unwrapPrefix(currentCommand, currentArgs);
		if (inner === void 0) return;
		currentCommand = inner[0];
		currentArgs = inner.slice(1);
		currentRedirects = [];
	}
}
/**
* The command text an `env -S` / `env --split-string` option hands to env's
* own tokenizer. GNU env splits this value into argv (with quote/escape
* handling) and executes the result; treating it as opaque would hide the
* real command from every `argv` rule. Both the separate form (`-S '...'`,
* `--split-string '...'`), clustered short flags containing `S`, and the
* attached forms (`--split-string=...`, `-S...`) are covered.
* @param command - the candidate command word.
* @param args - its argument tokens.
* @returns every split-string payload, in argument order.
*/
function envSplitPayloads(command, args) {
	if (commandBasename(command) !== "env") return [];
	const payloads = [];
	for (let index = 0; index < args.length; index += 1) {
		const token = args[index];
		if (token === "--") break;
		if (token === "-S" || token === "--split-string") {
			const next = args[index + 1];
			if (typeof next === "string") {
				payloads.push(next);
				index += 1;
			}
			continue;
		}
		if (token.startsWith("--split-string=")) {
			payloads.push(token.slice(15));
			continue;
		}
		if (token.startsWith("-") && !token.startsWith("--") && token.length > 1) {
			const flags = token.slice(1);
			const sIndex = flags.indexOf("S");
			if (sIndex < 0) continue;
			const attached = flags.slice(sIndex + 1);
			if (attached.length > 0) payloads.push(attached);
			else {
				const next = args[index + 1];
				if (typeof next === "string") {
					payloads.push(next);
					index += 1;
				}
			}
		}
	}
	return payloads;
}
/** The final path component of a command word (Windows separators accepted). */
function commandBasename(command) {
	const posix = command.replaceAll("\\", "/");
	const slash = posix.lastIndexOf("/");
	return slash < 0 ? posix : posix.slice(slash + 1);
}
/**
* Consume one wrapper option token, returning the index AFTER the option
* and any value it takes. Handles `--opt=value`, `--opt value`, short
* clusters (`-n 5`, `-n5`, `-xvf`), and the `--` terminator.
*/
function consumeWrapperOption(args, index, spec) {
	const token = args[index];
	if (token === "--") return index + 1;
	if (token.startsWith("--")) {
		if (token.includes("=")) return index + 1;
		return (spec.longValue ?? []).includes(token.slice(2)) ? index + 2 : index + 1;
	}
	const flags = token.slice(1);
	for (let offset = 0; offset < flags.length; offset += 1) if (spec.shortValue?.includes(flags[offset]) === true) return offset === flags.length - 1 ? index + 2 : index + 1;
	return index + 1;
}
/**
* Strip one prefix wrapper: return the wrapped argv (command word first),
* or undefined when the command is not a recognized wrapper or names no
* wrapped command. `env VAR=x cmd`, `sudo -u user cmd`, and
* `timeout 5 cmd` take their values correctly.
*/
function unwrapPrefix(command, args) {
	const spec = PREFIX_WRAPPERS[commandBasename(command)];
	if (spec === void 0) return void 0;
	let index = 0;
	while (index < args.length) {
		const token = args[index];
		if (token === "--") {
			index += 1;
			break;
		}
		if (spec.envAssignments === true && /^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
			index += 1;
			continue;
		}
		if (token.startsWith("-") && token !== "-") {
			index = consumeWrapperOption(args, index, spec);
			continue;
		}
		break;
	}
	if (spec.duration === true && index < args.length && isTimeoutDuration(args[index])) index += 1;
	if (index >= args.length) return void 0;
	return args.slice(index);
}
/** Whether one token is a GNU `timeout` DURATION (`5`, `5s`, `1.5m`, `infinity`). */
function isTimeoutDuration(token) {
	return /^(?:\d+(?:\.\d+)?[smhd]?|infinity)$/i.test(token);
}
/**
* The text a shell runs when invoked with `-c` (including a clustered
* `-lc`/`-xc`), or undefined for a shell with no `-c`. `-o`/`-O` take a
* value and are skipped with it; an attached `-cSTRING` form is honored.
*/
function shellPayload(command, args) {
	if (!SHELL_COMMANDS.has(commandBasename(command))) return void 0;
	let index = 0;
	while (index < args.length) {
		const token = args[index];
		if (token === "--") break;
		if (token.startsWith("--")) {
			index += token === "--rcfile" || token === "--init-file" ? 2 : 1;
			continue;
		}
		if (token.startsWith("-") && token !== "-") {
			if (token === "-o" || token === "-O") {
				index += 2;
				continue;
			}
			const flags = token.slice(1);
			const c = flags.indexOf("c");
			if (c >= 0) {
				const attached = flags.slice(c + 1);
				if (attached.length > 0) return attached;
				const payload = args[index + 1];
				return typeof payload === "string" ? payload : void 0;
			}
			index += 1;
			continue;
		}
		break;
	}
}
/** Strip Zsh `=cmd` path-lookup prefix (e.g. `=rm` -> `rm`). */
function stripZshEqualsCommand(command) {
	if (command.length < 2 || !command.startsWith("=")) return void 0;
	const stripped = command.slice(1);
	if (stripped.includes("=") || stripped.includes("/") || stripped.includes("\\")) return void 0;
	return stripped;
}
/** Whether a PowerShell flag matches `-EncodedCommand` (or any unambiguous prefix like `-e`, `-ec`, `-enc`). */
function isPowershellEncodedFlag(token) {
	if (!token.startsWith("-") && !token.startsWith("/")) return false;
	const lower = token.slice(1).toLowerCase();
	if (lower.length === 0) return false;
	if (lower === "ec") return true;
	return "encodedcommand".startsWith(lower);
}
/** Whether a PowerShell flag matches `-Command` (or `-c`). */
function isPowershellCommandFlag(token) {
	if (!token.startsWith("-") && !token.startsWith("/")) return false;
	const lower = token.slice(1).toLowerCase();
	return lower.length > 0 && "command".startsWith(lower);
}
/**
* Decode a PowerShell `-EncodedCommand` UTF-16LE base64 payload.
* Returns `undefined` when the input is not valid base64 or decodes to empty text.
* @param encoded - the raw base64 argument.
* @returns the decoded PowerShell script text, or undefined if malformed.
*/
function decodePowershellEncodedCommand(encoded) {
	const compact = encoded.replace(/\s+/gu, "");
	if (compact.length === 0 || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(compact)) return;
	const bytes = Buffer.from(compact, "base64");
	if (bytes.length < 2 || bytes.length % 2 !== 0) return void 0;
	const decoded = bytes.toString("utf16le").replace(/^\uFEFF/u, "").replaceAll("\0", "").trim();
	return decoded.length > 0 ? decoded : void 0;
}
/** Extract `-Command` or decoded `-EncodedCommand` payload from a PowerShell invocation. */
function powershellPayload(command, args) {
	if (!POWERSHELL_COMMANDS.has(commandBasename(command).toLowerCase())) return void 0;
	for (let index = 0; index < args.length; index += 1) {
		const token = args[index];
		if (isPowershellEncodedFlag(token)) {
			const next = args[index + 1];
			return typeof next === "string" ? decodePowershellEncodedCommand(next) : void 0;
		}
		if (isPowershellCommandFlag(token)) {
			const rest = args.slice(index + 1);
			return rest.length > 0 ? rest.join(" ") : void 0;
		}
	}
}
/**
* Detect shell obfuscation and dynamic-execution constructs that cannot be
* safely evaluated purely lexically (Zsh `zmodload`, malformed PowerShell
* `-EncodedCommand`, backtick-obfuscated PowerShell command words, or `eval`/`iex`).
* @param text - the raw shell command line.
* @returns all obfuscation findings in order.
*/
function detectShellObfuscation(text) {
	const findings = [];
	const expanded = expandShellCommand(text);
	for (const entry of expanded) {
		const base = commandBasename(entry.command).toLowerCase();
		if (base === "zmodload") findings.push({
			kind: "zsh-zmodload",
			token: entry.command,
			detail: "Zsh zmodload loads native modules and can bypass command-level rules"
		});
		if (POWERSHELL_COMMANDS.has(base)) for (let i = 0; i < entry.args.length; i += 1) {
			const arg = entry.args[i];
			if (isPowershellEncodedFlag(arg)) {
				const rawPayload = entry.args[i + 1];
				if (typeof rawPayload !== "string" || decodePowershellEncodedCommand(rawPayload) === void 0) findings.push({
					kind: "pwsh-invalid-encoded-command",
					token: rawPayload ?? arg,
					detail: "PowerShell -EncodedCommand payload could not be decoded cleanly (fail closed)"
				});
			}
		}
		if (/`[A-Za-z]/u.test(entry.command)) findings.push({
			kind: "pwsh-backtick-obfuscation",
			token: entry.command,
			detail: "Backtick character inside command word indicates PowerShell obfuscation"
		});
		if (base === "eval" || base === "iex" || base === "invoke-expression") findings.push({
			kind: "dynamic-eval",
			token: entry.command,
			detail: `Dynamic evaluation (${entry.command}) cannot be statically verified`
		});
	}
	for (const sub of detectCommandSubstitutions(text)) findings.push({
		kind: "command-substitution",
		token: sub,
		detail: "Shell command substitution ($(...) or backticks) can execute arbitrary nested commands"
	});
	return findings;
}
/** Detect unquoted or double-quoted `$(...)` and backtick command substitutions outside single quotes. */
function detectCommandSubstitutions(text) {
	const found = [];
	let inSingle = false;
	let inDouble = false;
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i];
		if (ch === "\\" && !inSingle) {
			i += 1;
			continue;
		}
		if (ch === "'" && !inDouble) {
			inSingle = !inSingle;
			continue;
		}
		if (ch === "\"" && !inSingle) {
			inDouble = !inDouble;
			continue;
		}
		if (inSingle) continue;
		if (ch === "$" && text[i + 1] === "(") {
			const end = text.indexOf(")", i + 2);
			found.push(end !== -1 ? text.slice(i, end + 1) : text.slice(i, i + 16));
			if (end !== -1) i = end;
			continue;
		}
		if (ch === "`") {
			const end = text.indexOf("`", i + 1);
			if (end !== -1) {
				found.push(text.slice(i, end + 1));
				i = end;
			}
		}
	}
	return found;
}
/** One simple command's effective command word: prefix wrappers stripped, basename kept. */
function effectiveCommandWord(command, args) {
	let argv = [command, ...args];
	for (let wrapped = 0; wrapped < MAX_WRAPPER_CHAIN; wrapped += 1) {
		const inner = unwrapPrefix(argv[0], argv.slice(1));
		if (inner === void 0) break;
		argv = inner;
	}
	const raw = argv[0];
	return commandBasename(stripZshEqualsCommand(raw) ?? raw);
}
//#endregion
//#region src/rules.ts
/**
* The rule vocabulary: parsing a `.dsh/rules.yaml` document into a
* validated {@link RulesFileDoc}, compiling patterns, and first-match
* evaluation. Parsing and compilation are pure and replayable; path
* matching is the one filesystem-aware step — it resolves existing
* candidates through the OS (`realpathSync.native`, try/catch) so a
* symlink cannot smuggle a protected path past the patterns, falling back
* to the lexical path whenever the target cannot be resolved.
* @module dsh-permission-rules/rules
*/
/** Closed action list for runtime normalization of untrusted values. */
const RULE_ACTIONS = [
	"allow",
	"deny",
	"ask"
];
/** Closed scheme list for runtime normalization of untrusted values. */
const SCHEMES = ["http", "https"];
/** Hostname characters that make a URL candidate parseable as a network target. */
const URL_CANDIDATE_KEYS = [
	"url",
	"urls",
	"uri",
	"endpoint",
	"base_url",
	"baseUrl",
	"webhook",
	"link",
	"href",
	"origin",
	"remote",
	"repository",
	"repo"
];
/**
* Argument keys whose string values hold shell command or program code text.
* Embedded `http(s)://` substrings are URL-scanned: shell commands
* (`bash`/`pwsh`), `run_code` programs (`code`), and script-like payloads.
*/
const COMMAND_CANDIDATE_KEYS = [
	"command",
	"cmd",
	"script",
	"command_line",
	"commandLine",
	"code"
];
/** Platform names a `when.platform` entry may name (Node `process.platform` values). */
const PLATFORMS = [
	"aix",
	"android",
	"darwin",
	"freebsd",
	"linux",
	"openbsd",
	"sunos",
	"win32"
];
/** Recursion bound for nested argument walks (path candidates and scalar leaves). */
const MAX_ARGUMENT_DEPTH = 8;
/** Display-truncation length for reasons/descriptions in `/rules` output. */
const DISPLAY_TRUNCATE = 120;
/**
* Raised when a rule document cannot be parsed or compiled. The message
* names the failing rule and field; loading code maps it onto the
* `badFilePolicy`.
*/
var RuleError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "RuleError";
	}
};
/**
* Parse one rules file body. Unknown document/rule/match fields, invalid
* actions, missing reasons, and wrong-shaped collections all throw
* {@link RuleError} — a malformed file fails loudly at load, never silently.
* This is the STRICT shape: editor saves use it so a hand edit is refused
* with its error instead of being silently dropped. The loader uses
* {@link parseRulesDocumentIsolated} instead, where one bad rule disables
* only itself.
* @param text - the raw YAML text.
* @returns the validated document.
*/
function parseRulesDocument(text) {
	return { rules: parseRulesSection(text).map((raw, index) => parseRuleEntry(raw, index)) };
}
/**
* Parse one rules file body with per-rule isolation (issue #49): a rule
* whose shape is invalid is skipped and reported in
* {@link RulesFileDoc.issues}, and every other rule still loads. Document
* STRUCTURE errors (invalid YAML, an unknown top-level field, a `rules`
* value that is not a list) are still file-level and throw: they leave no
* rule list to isolate.
* @param text - the raw YAML text.
* @returns the validated document plus the skipped-rule reports.
*/
function parseRulesDocumentIsolated(text) {
	const rules = [];
	const issues = [];
	parseRulesSection(text).forEach((raw, index) => {
		try {
			rules.push(parseRuleEntry(raw, index));
		} catch (error) {
			issues.push({
				index,
				message: ruleErrorMessage(error)
			});
		}
	});
	return issues.length === 0 ? { rules } : {
		rules,
		issues
	};
}
/**
* Parse the document SHELL: validate the YAML, the top-level mapping, and
* the `rules` list, returning the raw rule entries. Everything below this
* level can be isolated per rule.
*/
function parseRulesSection(text) {
	const parsed = parseYaml(normalizeLineEndings(text));
	if (parsed === null || parsed === void 0) return [];
	const root = asRecord(parsed, "rules document root");
	const unknownRoot = Object.keys(root).filter((key) => key !== "rules");
	if (unknownRoot.length > 0) throw new RuleError(`unknown top-level field${unknownRoot.length > 1 ? "s" : ""} ${unknownRoot.map((k) => JSON.stringify(k)).join(", ")} (only "rules" is allowed)`);
	const rawRules = root["rules"];
	if (rawRules === void 0) return [];
	if (!Array.isArray(rawRules)) throw new RuleError("\"rules\" must be a list");
	return rawRules;
}
/** One error's message, for an isolated-rule report. */
function ruleErrorMessage(error) {
	return error instanceof Error ? error.message : String(error);
}
/**
* Compile a parsed document for the hot path STRICTLY: pattern strings
* become RegExps (invalid globs/regexes throw here), and the rule count is
* capped by `maxRules`. Used by editor saves (and the generated allow-host
* rule), so a hand edit never has a rule silently dropped. The loader uses
* {@link compileRulesText} instead.
* @param doc - the parsed document.
* @param options - pattern mode, caps, and case handling.
* @returns the compiled ruleset (every rule attributed to source 0).
*/
function compileRules(doc, options) {
	if (doc.rules.length > options.maxRules) throw new RuleError(`rule count ${doc.rules.length} exceeds maxRules ${options.maxRules}`);
	return mergeCompiledRules([doc.rules.map((entry) => compileRule(entry, 0, options))], options);
}
/**
* Compile one parsed document into per-source compiled rules with
* per-rule isolation (issue #49): a rule whose patterns cannot compile is
* disabled and reported in {@link CompiledSourceRules.issues}, while every
* other rule still loads. The returned rules carry source-local `index`
* values and `sourceIndex` 0 — the cacheable unit a runtime can reuse
* across chains (keyed by source path + content hash). The total-count cap
* is NOT applied here; it bounds the merged chain in
* {@link mergeCompiledRules}.
* @param doc - the parsed document (isolated or strict).
* @param options - compile options.
* @returns the compiled rules of one source plus the disabled-rule reports.
*/
function compileSourceRules(doc, options) {
	const rules = [];
	const issues = [...doc.issues ?? []];
	for (const entry of doc.rules) try {
		rules.push(compileRule(entry, 0, options));
	} catch (error) {
		issues.push({
			index: entry.index,
			message: ruleErrorMessage(error)
		});
	}
	issues.sort((left, right) => left.index - right.index);
	return {
		rules,
		issues
	};
}
/**
* Parse and compile one rule-file text with per-rule isolation — the
* loader-facing entry point for issue #49. A bad rule disables only itself
* (reported with its 0-based document index); the rest of the file stays
* active. A file-level failure still throws, so `badFilePolicy` keeps
* choosing how a whole unreadable/unparseable file is handled.
* @param text - the raw YAML text.
* @param options - compile options.
* @returns the compiled rules plus the disabled-rule reports.
*/
function compileRulesText(text, options) {
	const doc = parseRulesDocumentIsolated(text);
	const total = doc.rules.length + (doc.issues?.length ?? 0);
	if (total > options.maxRules) throw new RuleError(`rule count ${total} exceeds maxRules ${options.maxRules}`);
	return compileSourceRules(doc, options);
}
/**
* Merge per-source compiled rule lists into one chain, assigning the
* global 0-based `index` and per-list `sourceIndex` attribution. The TOTAL
* rule count is capped by `maxRules`.
* @param sources - one compiled rule list per source file, nearest first.
* @param options - compile options (the cap).
* @returns the merged ruleset.
*/
function mergeCompiledRules(sources, options) {
	const merged = [];
	sources.forEach((list, sourceIndex) => {
		for (const rule of list) merged.push({
			...rule,
			index: merged.length,
			sourceIndex
		});
	});
	if (merged.length > options.maxRules) throw new RuleError(`rule count ${merged.length} exceeds maxRules ${options.maxRules}`);
	return {
		rules: merged,
		caseInsensitivePaths: options.caseInsensitivePaths
	};
}
/**
* Parse and compile an ordered source chain (nearest file first) STRICTLY.
* Rules keep per-file order and are evaluated in chain order, so a nearer
* file can override a farther one on first-match semantics; `sourceIndex`
* attributes every rule to its file. The TOTAL rule count is capped by
* `maxRules`. The plugin's loader does not use this helper — it compiles
* each file through {@link compileRulesText} so one bad rule cannot take
* the chain down.
* @param entries - the rule-file texts, nearest file first.
* @param options - compile options.
* @returns the merged ruleset and the source paths it references.
*/
function compileRulesChain(entries, options) {
	const sources = entries.map((entry) => entry.path);
	return {
		ruleset: mergeCompiledRules(entries.map((entry) => parseRulesDocument(entry.text).rules.map((rule) => compileRule(rule, 0, options))), options),
		sources
	};
}
/** Compile one parsed rule into its hot-path form. */
function compileRule(entry, sourceIndex, options) {
	const tools = entry.match.tools.map((pattern) => compileToolPattern(pattern, options.maxGlobStars));
	const agents = entry.match.agents.map((pattern) => compileToolPattern(pattern, options.maxGlobStars));
	const params = /* @__PURE__ */ new Map();
	for (const [key, patterns] of Object.entries(entry.match.params)) params.set(key, compileParamPatterns(key, patterns, options));
	const paths = entry.match.paths.map((pattern) => compilePathPattern(pattern, options));
	const absolutePaths = entry.match.absolutePaths?.map((pattern) => compilePathPattern(pattern, options));
	const effects = entry.match.effects?.map((pattern) => compileToolPattern(pattern, options.maxGlobStars));
	const profiles = entry.match.profiles?.map((pattern) => compileToolPattern(pattern, options.maxGlobStars));
	const env = /* @__PURE__ */ new Map();
	for (const [key, patterns] of Object.entries(entry.match.when.env)) env.set(key, patterns.map((pattern) => compileValuePattern(pattern, options.patternMode, options.maxGlobStars)));
	const argv = entry.match.argv === void 0 ? void 0 : compileArgv(entry.match.argv, options);
	const whenHost = entry.match.when.host?.map((pattern) => compileToolPattern(pattern, options.maxGlobStars));
	return {
		index: entry.index,
		sourceIndex,
		ruleId: entry.id ?? ruleFingerprint(entry),
		action: entry.action,
		reason: entry.reason,
		enabled: entry.enabled,
		...entry.description !== void 0 ? { description: entry.description } : {},
		tags: entry.tags,
		tools,
		agents,
		params,
		paths,
		...absolutePaths === void 0 ? {} : { absolutePaths },
		...effects === void 0 ? {} : { effects },
		...profiles === void 0 ? {} : { profiles },
		absent: entry.match.absent,
		...env.size === 0 && entry.match.when.platform.length === 0 && whenHost === void 0 ? {} : { when: {
			env,
			platform: entry.match.when.platform,
			...whenHost === void 0 ? {} : { host: whenHost }
		} },
		...argv === void 0 ? {} : { argv },
		...entry.match.network === void 0 ? {} : { network: compileNetwork(entry.match.network, options.maxGlobStars) },
		source: entry
	};
}
/** Compile the `argv` block of one rule; pattern errors throw at load. */
function compileArgv(doc, options) {
	return {
		command: doc.command.map((pattern) => compileToolPattern(pattern, options.maxGlobStars)),
		args: compileParamPatterns("argv.args", doc.args, options),
		anyArg: compileParamPatterns("argv.anyArg", doc.anyArg, options),
		pipeline: doc.pipeline.map((pattern) => compileToolPattern(pattern, options.maxGlobStars))
	};
}
/**
* Evaluate rules in order against one pending tool call. First match wins;
* no match returns `undefined` (passthrough). Pure and synchronous — this
* is the `tools/pre-execute` hot path, so it runs no I/O.
* @param ruleset - compiled rules.
* @param toolName - the tool being called.
* @param args - the parsed (JSON) tool arguments; non-object values satisfy
*   only tools/when/absent rules.
* @param cwd - the session's absolute workspace root, for path normalization.
* @param context - host facts for `when` evaluation; defaults resolve at match time.
* @returns the first hit, or undefined when every rule passed.
*/
function matchRules(ruleset, toolName, args, cwd, context = {}) {
	const argRecord = isRecord(args) ? args : void 0;
	const allowRealpath = context.host === void 0 || context.host === "local";
	const pathCache = {
		realRoot: void 0,
		realRootResolved: false,
		realCandidates: /* @__PURE__ */ new Map()
	};
	for (const rule of ruleset.rules) {
		if (!rule.enabled) continue;
		if (!matchTools(rule, toolName)) continue;
		if (!matchAgents(rule, context)) continue;
		if (!matchWhen(rule, context)) continue;
		if (!matchEffects(rule, context)) continue;
		if (!matchProfiles(rule, context)) continue;
		if (rule.params.size > 0 && (argRecord === void 0 || !matchParams(rule, argRecord))) continue;
		if (rule.absent.length > 0 && !matchAbsent(rule, argRecord)) continue;
		if (rule.argv !== void 0 && (argRecord === void 0 || !matchArgv(rule, argRecord, context.commandKeys))) continue;
		if (rule.paths.length > 0 && (argRecord === void 0 || !matchPaths(rule, argRecord, cwd, ruleset.caseInsensitivePaths, allowRealpath, pathCache, context.pathKeys))) continue;
		if (rule.absolutePaths !== void 0 && (argRecord === void 0 || !matchAbsolutePaths(rule, argRecord, cwd, allowRealpath, pathCache, context.pathKeys, context.commandKeys))) continue;
		if (rule.network !== void 0 && (argRecord === void 0 || !matchNetwork(rule, argRecord, context.urlKeys, context.commandKeys))) continue;
		return {
			ruleIndex: rule.index,
			rule
		};
	}
}
/**
* Indices of rules that can never fire: every ENABLED rule after the first
* enabled rule whose every dimension is empty (an unconditional catch-all).
* Disabled rules are excluded from both roles. Conservative on purpose —
* pattern-set inclusion across globs is not analyzed.
* @param ruleset - the compiled rules.
* @returns 0-based indices of unreachable rules.
*/
function findUnreachableRules(ruleset) {
	const unreachable = [];
	let catchAllSeen = false;
	for (const rule of ruleset.rules) {
		if (!rule.enabled) continue;
		if (catchAllSeen) {
			unreachable.push(rule.index);
			continue;
		}
		if (isCatchAll(rule)) catchAllSeen = true;
	}
	return unreachable;
}
/** Whether every match dimension of one rule is empty. */
function isCatchAll(rule) {
	return rule.tools.length === 0 && rule.agents.length === 0 && rule.params.size === 0 && rule.paths.length === 0 && rule.absolutePaths === void 0 && rule.effects === void 0 && rule.profiles === void 0 && rule.absent.length === 0 && rule.when === void 0 && rule.argv === void 0 && rule.network === void 0;
}
/**
* One-line human summary of a compiled rule, for `/rules` output. The
* 1-based number, action, match dimensions, and reason render first; a
* disabled marker, tags, and a truncated description follow. When `source`
* is provided (multi-file chains), the rule's origin file is attributed on
* the line.
* @param rule - the compiled rule.
* @param tokens - dimension-prefix vocabulary for the configured language.
* @param source - display path of the rule's source file, when the listing
*   spans several files.
* @returns a single display line.
*/
function describeRule(rule, tokens, source) {
	const parts = [];
	if (rule.source.match.tools.length > 0) parts.push(`${tokens.tools}:${rule.source.match.tools.join(",")}`);
	if (rule.source.match.agents.length > 0) parts.push(`${tokens.agents}:${rule.source.match.agents.join(",")}`);
	const params = Object.entries(rule.source.match.params).map(([key, patterns]) => `${key}=${patterns.join("|")}`).join(" ");
	if (params.length > 0) parts.push(`${tokens.params}:${params}`);
	if (rule.source.match.paths.length > 0) parts.push(`${tokens.paths}:${rule.source.match.paths.join(",")}`);
	if ((rule.source.match.absolutePaths?.length ?? 0) > 0) parts.push(`${tokens.absolutePaths}:${(rule.source.match.absolutePaths ?? []).join(",")}`);
	if ((rule.source.match.effects?.length ?? 0) > 0) parts.push(`${tokens.effects}:${(rule.source.match.effects ?? []).join(",")}`);
	if ((rule.source.match.profiles?.length ?? 0) > 0) parts.push(`${tokens.profiles}:${(rule.source.match.profiles ?? []).join(",")}`);
	if (rule.source.match.absent.length > 0) parts.push(`${tokens.absent}:${rule.source.match.absent.join(",")}`);
	const argvDoc = rule.source.match.argv;
	if (argvDoc !== void 0) {
		const argvParts = [];
		if (argvDoc.command.length > 0) argvParts.push(`command=${argvDoc.command.join(",")}`);
		if (argvDoc.args.length > 0) argvParts.push(`args=${argvDoc.args.join(",")}`);
		if (argvDoc.anyArg.length > 0) argvParts.push(`anyArg=${argvDoc.anyArg.join(",")}`);
		if (argvDoc.pipeline.length > 0) argvParts.push(`pipeline=${argvDoc.pipeline.join(",")}`);
		parts.push(`${tokens.argv}:${argvParts.join(" ")}`);
	}
	const whenPieces = [
		Object.entries(rule.source.match.when.env).map(([key, patterns]) => `${key}=${patterns.join("|")}`).join(" "),
		rule.source.match.when.platform.length > 0 ? `${tokens.platform}:${rule.source.match.when.platform.join(",")}` : "",
		(rule.source.match.when.host?.length ?? 0) > 0 ? `${tokens.host}:${(rule.source.match.when.host ?? []).join(",")}` : ""
	].filter((piece) => piece.length > 0);
	if (whenPieces.length > 0) parts.push(`${tokens.when}:${whenPieces.join(" ")}`);
	const networkParts = [];
	if (rule.source.match.network !== void 0) {
		if (rule.source.match.network.domains.length > 0) networkParts.push(`${tokens.domains}:${rule.source.match.network.domains.join(",")}`);
		if (rule.source.match.network.ips.length > 0) networkParts.push(`${tokens.ips}:${rule.source.match.network.ips.join(",")}`);
		if (rule.source.match.network.ports.length > 0) networkParts.push(`${tokens.ports}:${rule.source.match.network.ports.join(",")}`);
		if (rule.source.match.network.schemes.length > 0) networkParts.push(`${tokens.schemes}:${rule.source.match.network.schemes.join(",")}`);
	}
	if (networkParts.length > 0) parts.push(`${tokens.network}:${networkParts.join(" ")}`);
	const match = parts.length > 0 ? `[${parts.join(" ")}]` : `[${tokens.allTools}]`;
	const disabled = rule.enabled ? "" : ` (${tokens.disabled})`;
	const sourcePart = source !== void 0 && source.length > 0 ? ` [${tokens.src}:${source}]` : "";
	const description = rule.description !== void 0 ? ` (${truncate(rule.description, DISPLAY_TRUNCATE)})` : "";
	const tags = rule.tags.length > 0 ? ` [${tokens.tags}:${rule.tags.join(",")}]` : "";
	return `${rule.index + 1}. ${rule.action}${disabled} ${match}${sourcePart}: ${truncate(rule.reason, DISPLAY_TRUNCATE)}${description}${tags}`;
}
/** Cut a display string at `limit` characters, marking truncation with `…`. */
function truncate(text, limit) {
	return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
/** Whether a rule's tools dimension selects the tool. */
function matchTools(rule, toolName) {
	if (rule.tools.length === 0) return true;
	return rule.tools.some((regex) => regex.test(toolName));
}
/**
* Whether a rule's agents dimension selects the caller. Any selector glob
* matching any identity candidate satisfies the dimension; unknown
* identity (no agent or no candidates) fails the dimension, so an
* agent-scoped rule can never fire where the caller cannot be identified.
*/
function matchAgents(rule, context) {
	if (rule.agents.length === 0) return true;
	const candidates = context.agents;
	if (candidates === void 0 || candidates.length === 0) return false;
	return rule.agents.some((regex) => candidates.some((candidate) => regex.test(candidate)));
}
/** Whether a rule's params dimension holds: EVERY key present and matching. */
function matchParams(rule, args) {
	for (const [key, { positive, negative }] of rule.params) {
		const value = args[key];
		if (value === void 0) return false;
		const candidates = scalarCandidates(value, 0);
		if (candidates.length === 0) return false;
		if (positive.length > 0 && !candidates.some((candidate) => positive.some((regex) => regex.test(candidate)))) return false;
		if (negative.length > 0 && candidates.some((candidate) => negative.some((regex) => regex.test(candidate)))) return false;
	}
	return true;
}
/** Whether a rule's absent dimension holds: EVERY listed key missing. */
function matchAbsent(rule, argRecord) {
	for (const key of rule.absent) if (argRecord !== void 0 && argRecord[key] !== void 0) return false;
	return true;
}
/**
* Whether a rule's `argv` dimension holds: at least one command-string
* argument must decompose into simple commands satisfying EVERY listed
* field. The decomposition is WRAPPER-AWARE: `bash -c 'rm -rf /'`, `sudo
* rm -rf /`, `env rm -rf /`, `timeout 5 rm -rf /`, and the other prefix
* wrappers yield the wrapped command as its own candidate (see
* {@link expandShellCommand}), so a rule cannot be dodged with one layer
* of indirection. `command` matches any candidate's command word or its
* basename (so `/bin/rm` still reads as `rm`); `pipeline` matches the
* wrapper-stripped command words of each pipeline level joined by `|`
* (e.g. `curl|sh`, including `curl … | sudo sh`); `args` requires every
* positive pattern to match some token and no negative to match any;
* `anyArg` requires some token to match a positive pattern (when one is
* listed) and no negative to match any. Argument tokens include redirect
* targets, so `> /etc/passwd` feeds the same token set as an argument.
* Path-shaped tokens have `.`/`..` collapsed lexically, and `rm`'s
* `--recursive --force` / `-r -f` spellings also produce the canonical
* `-rf` token.
*/
function matchArgv(rule, args, extraKeys = []) {
	const argv = rule.argv;
	if (argv === void 0) return true;
	const commands = normalizeExpandedCommands(extractCommandCandidates(args, extraKeys).flatMap((text) => expandShellCommand(text)));
	if (commands.length === 0) return false;
	return commands.some((command) => {
		if (argv.command.length > 0 && !argv.command.some((regex) => regex.test(command.command) || regex.test(shellCommandBasename(command.command)))) return false;
		if (argv.pipeline.length > 0 && !argv.pipeline.some((regex) => regex.test(command.pipeline))) return false;
		const tokens = [...command.args, ...command.redirects];
		if (argv.args.positive.length > 0) {
			for (const pattern of argv.args.positive) if (!tokens.some((token) => pattern.test(token))) return false;
		}
		if (argv.args.negative.length > 0 && tokens.some((token) => argv.args.negative.some((regex) => regex.test(token)))) return false;
		if (argv.anyArg.positive.length > 0 && !tokens.some((token) => argv.anyArg.positive.some((regex) => regex.test(token)))) return false;
		if (argv.anyArg.negative.length > 0 && tokens.some((token) => argv.anyArg.negative.some((regex) => regex.test(token)))) return false;
		return true;
	});
}
/** The final path component of a command word (Windows separators accepted). */
function shellCommandBasename(command) {
	const posix = toPosix(command);
	const slash = posix.lastIndexOf("/");
	return slash < 0 ? posix : posix.slice(slash + 1);
}
/**
* Apply the two token normalizations the built-in baseline relies on:
* path-shaped arguments get `.`/`..` collapsed lexically (so
* `rm -rf /tmp/../` names `/`), and `rm`'s long/separate flags produce the
* canonical `-rf` token (`--recursive --force`, `-r -f`). Only tokens that
* actually spell a path are rewritten; plain flags, URLs, and tokens with
* whitespace pass through untouched.
*/
function normalizeExpandedCommands(commands) {
	return commands.map((command) => ({
		...command,
		args: canonicalShellArgs(command.command, command.args.map(normalizeShellPathToken)),
		redirects: command.redirects.map(normalizeShellPathToken)
	}));
}
/**
* Collapse `.`/`..` in one shell argument that spells a path. Absolute
* paths are resolved to the filesystem root (`/tmp/../` → `/`); relative
* paths collapse only when they actually contain a `.`/`..` segment, so a
* well-formed `./build` keeps its spelling. `KEY=value` forms (`dd
* of=/dev/sda`) normalize the value and keep the key. URLs, tokens with
* whitespace, and non-path tokens are returned unchanged.
*/
function normalizeShellPathToken(token) {
	if (token.length === 0 || /\s/.test(token) || token.includes("://")) return token;
	const posix = toPosix(token);
	let key = "";
	let value = posix;
	const equals = posix.indexOf("=");
	if (equals > 0 && posix.slice(equals + 1).includes("/")) {
		key = posix.slice(0, equals + 1);
		value = posix.slice(equals + 1);
	}
	const parsed = splitPath(value);
	if (parsed.prefix === "" && !parsed.segments.some((segment) => segment === "." || segment === "..")) return token;
	const collapsed = collapseSegments(parsed.segments);
	if (parsed.prefix === "" && collapsed.length === 0) return token;
	const prefix = parsed.prefix === "//" && process.platform !== "win32" ? "/" : parsed.prefix;
	const rendered = prefix === "" ? collapsed.join("/") : renderPath({
		prefix,
		segments: collapsed
	});
	return `${key}${rendered}`;
}
/**
* Add canonical short-option tokens for long/separate spellings the
* built-in rules match literally: `rm --recursive --force` and `rm -r -f`
* both contribute `-rf`; `chmod` / `chown` contribute `-R` for
* `--recursive` OR a short-option cluster carrying `R` (e.g. `-Rv`), and
* `chmod` also contributes the leading-zero-stripped mode for an octal mode
* (`0777` → `777`). The original tokens are kept so no existing rule (or
* user rule matching the long/cluster form) loses its match.
*/
function canonicalShellArgs(command, args) {
	const head = shellCommandBasename(command);
	if (head === "rm") {
		let recursive = false;
		let force = false;
		for (const token of args) if (token === "--recursive") recursive = true;
		else if (token === "--force") force = true;
		else if (/^-[A-Za-z]+$/.test(token)) {
			if (token.includes("r") || token.includes("R")) recursive = true;
			if (token.includes("f")) force = true;
		}
		return recursive && force ? [...args, "-rf"] : [...args];
	}
	if (head === "chmod" || head === "chown") {
		const extra = [];
		if ((args.includes("--recursive") || args.some((token) => /^-[A-Za-z]+$/.test(token) && token.includes("R"))) && !args.includes("-R")) extra.push("-R");
		if (head === "chmod") {
			for (const token of args) if (/^0[0-7]{3}$/.test(token)) extra.push(token.slice(1));
		}
		return extra.length > 0 ? [...args, ...extra] : [...args];
	}
	return [...args];
}
/** Collect command-string candidates from tool arguments (the documented command keys, any depth). */
/**
* Collect command-shaped string arguments at any nesting depth (capped at
* {@link MAX_ARGUMENT_DEPTH}): the values under the documented command keys.
* Shared with the policy-file self-protection guard so both seams read a
* command with the same extractor.
* @param args - the parsed tool arguments.
* @returns command strings in argument key order (duplicates kept).
*/
function extractCommandCandidates(args, extraKeys = []) {
	const candidates = [];
	const walk = (node, depth) => {
		if (depth > MAX_ARGUMENT_DEPTH) return;
		if (Array.isArray(node)) {
			for (const element of node) walk(element, depth + 1);
			return;
		}
		if (typeof node !== "object" || node === null) return;
		for (const [key, value] of Object.entries(node)) {
			if ((COMMAND_CANDIDATE_KEYS.includes(key) || extraKeys.includes(key)) && typeof value === "string") candidates.push(value);
			walk(value, depth + 1);
		}
	};
	walk(args, 0);
	return candidates;
}
/** Whether a rule's when dimension holds for the host facts. */
function matchWhen(rule, context) {
	const when = rule.when;
	if (when === void 0) return true;
	if (when.platform.length > 0 && !when.platform.includes(context.platform ?? process.platform)) return false;
	if (when.host !== void 0 && when.host.length > 0) {
		const host = context.host ?? "local";
		if (!when.host.some((regex) => regex.test(host))) return false;
	}
	const env = context.env ?? process.env;
	for (const [key, patterns] of when.env) {
		const value = env[key];
		if (value === void 0) return false;
		if (!patterns.some((regex) => regex.test(value))) return false;
	}
	return true;
}
/**
* Whether a rule's paths dimension holds: at least one candidate matches one
* pattern. Every candidate is tested in its lexical form first; only when
* that misses is the same argument resolved through the filesystem and
* tested again, so a symlinked directory or a `sub/../` spelling cannot
* reach a protected target that the literal spelling does not name. The
* realpath probe is skipped entirely when the workspace root itself cannot
* be resolved (a synthetic cwd in `/rules test`, a deleted workspace), and
* a probe failure is not an error — the lexical result stands.
* @param cache - per-evaluation memo so several path rules share one root
*   probe and one realpath probe per distinct candidate.
*/
function matchPaths(rule, args, cwd, caseInsensitive, allowRealpath, cache, extraKeys = []) {
	const candidates = [...new Set(extractPathCandidates(args, extraKeys))];
	if (candidates.length === 0) return false;
	const matches = (candidate) => rule.paths.some((regex) => regex.test(candidate));
	for (const candidate of candidates) {
		const lexical = normalizeWorkspacePath(cwd, candidate, caseInsensitive);
		if (lexical.length > 0 && matches(lexical)) return true;
		if (!cache.realRootResolved) {
			cache.realRoot = realRootOf(cwd);
			cache.realRootResolved = true;
		}
		if (!allowRealpath || cache.realRoot === void 0) continue;
		let real = cache.realCandidates.get(candidate);
		if (real === void 0) {
			real = realRelativePath(cwd, candidate, cache.realRoot, caseInsensitive) ?? "";
			cache.realCandidates.set(candidate, real);
		}
		if (real.length > 0 && real !== lexical && matches(real)) return true;
	}
	return false;
}
/**
* Collect the raw candidates an absolute-path rule evaluates: path-shaped
* argument values plus the command words' arguments and redirects, so
* `cat /etc/shadow`, `rm -rf ~/.ssh`, and `read { path: '/etc/shadow' }`
* all reach the same matcher. This is syntax-level extraction, not shell
* expansion; command substitution and scripts remain outside it.
*/
function absolutePathInputs(args, extraPathKeys = [], extraCommandKeys = []) {
	const inputs = [...extractPathCandidates(args, extraPathKeys)];
	for (const text of extractCommandCandidates(args, extraCommandKeys)) for (const command of expandShellCommand(text)) inputs.push(...command.args, ...command.redirects);
	return inputs;
}
/** Resolve one candidate against the workspace root and render a host absolute path. */
function absoluteOf(cwd, candidate) {
	const root = parseAbsolute(toPosix(cwd));
	if (root === void 0) return void 0;
	const resolved = resolveAgainst(root, toPosix(candidate));
	if (!isHostAbsolute(resolved)) return void 0;
	return renderPath(resolved);
}
/**
* Resolve absolute candidates once per call, adding the real path for local
* files on a best-effort basis. A remote execution host skips the local
* realpath probe: its path namespace is not this host's. The lexical
* absolute spelling still participates, so a remote rule sees the path the
* model named without pretending to know the remote symlink layout.
*/
function absolutePathCandidates(args, cwd, allowRealpath, extraPathKeys = [], extraCommandKeys = []) {
	const out = /* @__PURE__ */ new Set();
	for (const candidate of absolutePathInputs(args, extraPathKeys, extraCommandKeys)) {
		const lexical = absoluteOf(cwd, candidate);
		if (lexical === void 0) continue;
		out.add(lexical);
		if (!allowRealpath) continue;
		const real = realpathOfDeepest(lexical);
		if (real !== void 0) out.add(stripWindowsNamespace(toPosix(real)));
	}
	return [...out];
}
/**
* Whether a rule's absolutePaths dimension holds: at least one resolved host
* path matches. Patterns are anchored path globs/regexes, like `paths`, but
* they see absolute spellings and are not dropped for being outside the
* workspace. Realpath is additive, never a replacement for the lexical
* spelling.
*/
function matchAbsolutePaths(rule, args, cwd, allowRealpath, cache, extraPathKeys = [], extraCommandKeys = []) {
	if (cache.absoluteCandidates === void 0) cache.absoluteCandidates = absolutePathCandidates(args, cwd, allowRealpath, extraPathKeys, extraCommandKeys);
	return cache.absoluteCandidates.some((candidate) => (rule.absolutePaths ?? []).some((regex) => regex.test(candidate)));
}
/** Tool-name patterns are always globs (a tool name is not a path). */
function compileToolPattern(pattern, maxGlobStars) {
	return compileGlob(pattern, {
		segments: false,
		maxStars: maxGlobStars
	});
}
/** Param-value patterns follow the configured mode; `/` is an ordinary character. */
function compileValuePattern(pattern, mode, maxGlobStars) {
	return mode === "regex" ? compilePatternRegex(pattern) : compileGlob(pattern, {
		segments: false,
		maxStars: maxGlobStars
	});
}
/** Path patterns follow the configured mode with path-segment glob semantics. */
function compilePathPattern(pattern, options) {
	return options.patternMode === "regex" ? compilePatternRegex(pattern) : compileGlob(pattern, {
		segments: true,
		maxStars: options.maxGlobStars,
		caseInsensitive: options.caseInsensitivePaths
	});
}
/**
* Split one param key's patterns into positive and negative lists. A
* leading `!` negates: the value must NOT match any negated pattern; a bare
* `!` is a load-time error.
*/
function compileParamPatterns(key, patterns, options) {
	const positive = [];
	const negative = [];
	for (const pattern of patterns) if (pattern.startsWith("!")) {
		const body = pattern.slice(1);
		if (body.length === 0) throw new RuleError(`param key "${key}" has an empty negated pattern`);
		negative.push(compileValuePattern(body, options.patternMode, options.maxGlobStars));
	} else positive.push(compileValuePattern(pattern, options.patternMode, options.maxGlobStars));
	return {
		positive,
		negative
	};
}
/**
* Normalize the line endings of one rule-file body before parsing. A file
* authored or checked out on the Windows side arrives with CRLF, and a lone
* CR — one not paired with an LF — is NOT a line break to the YAML parser in
* every position: it survives into the scalar it terminates, so a pattern
* spelled `domains: [registry.npmjs.org<CR>]`, or a final line ending in a
* bare CR, compiled a pattern that could never match its target (issue #19
* item 4). CRLF becomes LF; a stray CR inside a line is dropped (it is junk
* there — a deliberate CR is written as the YAML escape `\r` and never
* reaches this text); and a CR-only file (classic Mac line endings, no LF
* anywhere) treats every CR as its line separator. Every line-ending style
* therefore parses to the same document.
* @param text - the raw rule-file text.
* @returns the same text with LF line breaks and no stray CR.
*/
function normalizeLineEndings(text) {
	if (!text.includes("\n")) return text.replace(/\r/g, "\n");
	return text.replace(/\r\n/g, "\n").replace(/\r/g, "");
}
/** Parse YAML through the `yaml` dependency, mapping parse failures onto {@link RuleError}. */
function parseYaml(text) {
	try {
		return parse(text);
	} catch (error) {
		throw new RuleError(`invalid YAML: ${String(error)}`);
	}
}
/** Validate one raw rule entry from the YAML document. */
function parseRuleEntry(raw, index) {
	const at = `rule ${index + 1}`;
	const record = asRecord(raw, at);
	const unknownFields = Object.keys(record).filter((key) => key !== "match" && key !== "action" && key !== "reason" && key !== "enabled" && key !== "id" && key !== "description" && key !== "tags");
	if (unknownFields.length > 0) throw new RuleError(`${at}: unknown field${unknownFields.length > 1 ? "s" : ""} ${unknownFields.map((k) => JSON.stringify(k)).join(", ")} (allowed: match, action, reason, enabled, id, description, tags)`);
	const action = record["action"];
	if (typeof action !== "string" || !RULE_ACTIONS.includes(action)) throw new RuleError(`${at}: action must be one of ${RULE_ACTIONS.map((a) => JSON.stringify(a)).join(" | ")}, got ${JSON.stringify(action)}`);
	const reason = record["reason"];
	if (typeof reason !== "string" || reason.trim().length === 0) throw new RuleError(`${at}: reason must be a non-empty string`);
	const enabled = record["enabled"];
	if (enabled !== void 0 && typeof enabled !== "boolean") throw new RuleError(`${at}: enabled must be a boolean, got ${typeof enabled}`);
	const description = record["description"];
	if (description !== void 0 && (typeof description !== "string" || description.trim().length === 0)) throw new RuleError(`${at}: description must be a non-empty string`);
	const id = parseRuleId(record["id"], at);
	const match = parseMatch(record["match"], at);
	return {
		index,
		...id !== void 0 ? { id } : {},
		match,
		action,
		reason,
		enabled: enabled !== false,
		...description !== void 0 ? { description } : {},
		tags: parseStringList(record["tags"], `${at}.tags`)
	};
}
/**
* Validate one rule's optional stable `id` (issue #48). The identity is
* author-chosen, unique per author intent, and must survive file reorders;
* the generated `auto:` namespace is reserved for content fingerprints so
* the two kinds can never be confused in a ledger.
*/
function parseRuleId(raw, at) {
	if (raw === void 0) return void 0;
	if (typeof raw !== "string") throw new RuleError(`${at}: id must be a non-empty string`);
	const id = raw;
	if (id.length === 0) throw new RuleError(`${at}: id must be a non-empty string`);
	if (id.startsWith("auto:")) throw new RuleError(`${at}: id ${JSON.stringify(id)} uses the reserved "auto:" prefix (it is generated for rules without an explicit id)`);
	if (!/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(id)) throw new RuleError(`${at}: id ${JSON.stringify(id)} must be 1-128 characters of [A-Za-z0-9._:@-], starting with a letter or digit`);
	return id;
}
/** Deterministic JSON for fingerprinting: object keys sorted, undefined treated as JSON null. */
function canonicalJson(value) {
	if (value === void 0 || value === null) return "null";
	if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
	if (typeof value === "object") {
		const record = value;
		return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
	}
	return JSON.stringify(value);
}
/**
* The `auto:<16 hex>` identity of a rule without an explicit `id`: a
* SHA-256 over the parsed CONTENT (every field except its position).
* Reformatting the YAML or moving the rule file keeps it; editing the
* rule's match/action/reason changes it. That is the point — the id
* tracks what the rule says, not where it sits (issue #48).
*/
function ruleFingerprint(entry) {
	const content = { ...entry };
	delete content["index"];
	return `auto:${createHash("sha256").update(canonicalJson(content)).digest("hex").slice(0, 16)}`;
}
/** Validate the `match` block of one rule. */
function parseMatch(raw, at) {
	if (raw === void 0) return {
		tools: [],
		agents: [],
		params: {},
		paths: [],
		absent: [],
		when: {
			env: {},
			platform: []
		}
	};
	const record = asRecord(raw, `${at}.match`);
	const unknownFields = Object.keys(record).filter((key) => key !== "tools" && key !== "agents" && key !== "params" && key !== "paths" && key !== "absolutePaths" && key !== "effects" && key !== "profiles" && key !== "absent" && key !== "when" && key !== "argv" && key !== "network");
	if (unknownFields.length > 0) throw new RuleError(`${at}.match: unknown field${unknownFields.length > 1 ? "s" : ""} ${unknownFields.map((k) => JSON.stringify(k)).join(", ")} (allowed: tools, agents, params, paths, absolutePaths, effects, profiles, absent, when, argv, network)`);
	const absolutePaths = record["absolutePaths"];
	const effects = record["effects"];
	const profiles = record["profiles"];
	return {
		tools: parseStringList(record["tools"], `${at}.match.tools`),
		agents: parseStringList(record["agents"], `${at}.match.agents`),
		params: parseParams(record["params"], `${at}.match.params`),
		paths: parseStringList(record["paths"], `${at}.match.paths`),
		...absolutePaths === void 0 ? {} : { absolutePaths: parseStringList(absolutePaths, `${at}.match.absolutePaths`) },
		...effects === void 0 ? {} : { effects: parseStringList(effects, `${at}.match.effects`) },
		...profiles === void 0 ? {} : { profiles: parseStringList(profiles, `${at}.match.profiles`) },
		absent: parseStringList(record["absent"], `${at}.match.absent`),
		when: parseWhen(record["when"], `${at}.match.when`),
		...record["argv"] === void 0 ? {} : { argv: parseArgv(record["argv"], `${at}.match.argv`) },
		...record["network"] === void 0 ? {} : { network: parseNetwork(record["network"], `${at}.match.network`) }
	};
}
/**
* Validate the `argv` block of one rule: closed field vocabulary plus the
* same pattern-shape rules as every other pattern list. A block with every
* field empty is rejected — an `argv` rule must name at least one field.
*/
function parseArgv(raw, at) {
	const record = asRecord(raw, at);
	const unknownFields = Object.keys(record).filter((key) => key !== "command" && key !== "args" && key !== "anyArg" && key !== "pipeline");
	if (unknownFields.length > 0) throw new RuleError(`${at}: unknown field${unknownFields.length > 1 ? "s" : ""} ${unknownFields.map((k) => JSON.stringify(k)).join(", ")} (allowed: command, args, anyArg, pipeline)`);
	const command = parseStringList(record["command"], `${at}.command`);
	const args = parsePatternValues(record["args"], `${at}.args`);
	const anyArg = parsePatternValues(record["anyArg"], `${at}.anyArg`);
	const pipeline = parseStringList(record["pipeline"], `${at}.pipeline`);
	if (command.length === 0 && args.length === 0 && anyArg.length === 0 && pipeline.length === 0) throw new RuleError(`${at}: an argv block must name at least one of command, args, anyArg, pipeline (drop the block for a tool-level rule)`);
	return {
		command,
		args,
		anyArg,
		pipeline
	};
}
/** Validate the params map: non-empty string keys → one pattern or a pattern list. */
function parseParams(raw, at) {
	if (raw === void 0) return {};
	const record = asRecord(raw, at);
	const out = {};
	for (const [key, value] of Object.entries(record)) {
		if (key.length === 0) throw new RuleError(`${at}: param keys must be non-empty strings`);
		const patterns = parsePatternValues(value, `${at}.${key}`);
		if (patterns.length === 0) throw new RuleError(`${at}.${key}: param patterns must be non-empty`);
		out[key] = patterns;
	}
	return out;
}
/** Validate the `when` block: env patterns and a closed platform vocabulary. */
function parseWhen(raw, at) {
	if (raw === void 0) return {
		env: {},
		platform: []
	};
	const record = asRecord(raw, at);
	const unknownFields = Object.keys(record).filter((key) => key !== "env" && key !== "platform" && key !== "host");
	if (unknownFields.length > 0) throw new RuleError(`${at}: unknown field${unknownFields.length > 1 ? "s" : ""} ${unknownFields.map((k) => JSON.stringify(k)).join(", ")} (allowed: env, platform, host)`);
	const env = {};
	const rawEnv = record["env"];
	if (rawEnv !== void 0) {
		const envRecord = asRecord(rawEnv, `${at}.env`);
		for (const [key, value] of Object.entries(envRecord)) {
			if (key.length === 0) throw new RuleError(`${at}.env: env var names must be non-empty strings`);
			const patterns = parsePatternValues(value, `${at}.env.${key}`);
			if (patterns.length === 0) throw new RuleError(`${at}.env.${key}: env patterns must be non-empty`);
			env[key] = patterns;
		}
	}
	const platform = parseStringList(record["platform"], `${at}.platform`);
	for (const name of platform) if (!PLATFORMS.includes(name)) throw new RuleError(`${at}.platform: unknown platform ${JSON.stringify(name)} (allowed: ${PLATFORMS.map((p) => JSON.stringify(p)).join(", ")})`);
	const host = parseStringList(record["host"], `${at}.host`);
	return {
		env,
		platform,
		...record["host"] === void 0 ? {} : { host }
	};
}
/**
* Validate the `network` block of one rule. Every listed pattern is
* shape-validated here (port ranges, CIDR strings, closed scheme
* vocabulary); compilation of globs happens in {@link compileNetwork}.
* Scalar values (YAML numbers like `443` for ports) are stringified like
* every other pattern list, so numeric ports parse as their decimal
* strings. A block with every dimension empty is rejected — a network
* rule must name at least one target dimension.
*/
function parseNetwork(raw, at) {
	const record = asRecord(raw, at);
	const unknownFields = Object.keys(record).filter((key) => key !== "domains" && key !== "ips" && key !== "ports" && key !== "schemes");
	if (unknownFields.length > 0) throw new RuleError(`${at}: unknown field${unknownFields.length > 1 ? "s" : ""} ${unknownFields.map((k) => JSON.stringify(k)).join(", ")} (allowed: domains, ips, ports, schemes)`);
	const domains = parsePatternValues(record["domains"], `${at}.domains`);
	const ips = parsePatternValues(record["ips"], `${at}.ips`);
	for (const pattern of ips) parseIpPattern(pattern, `${at}.ips`);
	const ports = parsePatternValues(record["ports"], `${at}.ports`);
	for (const pattern of ports) parsePortPattern(pattern, `${at}.ports`);
	const schemes = [];
	for (const [index, value] of parsePatternValues(record["schemes"], `${at}.schemes`).entries()) {
		if (!SCHEMES.includes(value)) throw new RuleError(`${at}.schemes[${index}] must be one of ${SCHEMES.map((s) => JSON.stringify(s)).join(" | ")}, got ${JSON.stringify(value)}`);
		schemes.push(value);
	}
	if (domains.length === 0 && ips.length === 0 && ports.length === 0 && schemes.length === 0) throw new RuleError(`${at}: a network block must name at least one of domains, ips, ports, schemes (drop the block for a tool-level rule)`);
	return {
		domains,
		ips,
		ports,
		schemes
	};
}
/**
* Validate one pattern or a pattern list; scalar strings/numbers/booleans
* are single patterns (matching the runtime scalar-stringify semantics).
*/
function parsePatternValues(raw, at) {
	if (typeof raw === "string") return [raw];
	if (typeof raw === "number" || typeof raw === "boolean") return [String(raw)];
	if (raw === void 0) return [];
	if (Array.isArray(raw)) return raw.map((value, index) => {
		if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") throw new RuleError(`${at}[${index}] must be a string, number, or boolean`);
		const pattern = String(value);
		if (pattern.length === 0) throw new RuleError(`${at}[${index}] must be non-empty`);
		return pattern;
	});
	throw new RuleError(`${at} must be a string, number, boolean, or a list of them`);
}
/** Validate a string or string list, absent = empty list. */
function parseStringList(raw, at) {
	if (raw === void 0) return [];
	const values = typeof raw === "string" ? [raw] : raw;
	if (!Array.isArray(values)) throw new RuleError(`${at} must be a string or a list of strings`);
	return values.map((value, index) => {
		if (typeof value !== "string" || value.length === 0) throw new RuleError(`${at}[${index}] must be a non-empty string`);
		return value;
	});
}
/** Narrow an unknown value to a plain record, throwing a {@link RuleError}. */
function asRecord(value, at) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new RuleError(`${at} must be a mapping, got ${Array.isArray(value) ? "a list" : typeof value}`);
	return value;
}
/** Narrow an unknown value to a plain string-keyed record (tool arguments). */
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Top-level argument keys whose string values are path candidates. */
const PATH_CANDIDATE_KEYS = [
	"path",
	"paths",
	"file",
	"files",
	"file_path",
	"dir",
	"directory",
	"directories",
	"cwd",
	"workspace",
	"root",
	"target",
	"targets",
	"output"
];
/**
* Collect path-candidate strings from tool arguments at ANY nesting depth
* (capped at {@link MAX_ARGUMENT_DEPTH}): scalar strings under the
* documented {@link PATH_CANDIDATE_KEYS}, plus string elements of arrays
* under those keys. Nested objects are walked so MCP-style
* `{ arguments: { path } }` shapes still feed path matching. Iterates the
* argument object's own key order, so extraction order is deterministic.
* @param args - the parsed tool arguments.
* @returns candidate strings in argument key order (duplicates kept).
*/
function extractPathCandidates(args, extraKeys = []) {
	const candidates = [];
	const walk = (node, depth) => {
		if (depth > MAX_ARGUMENT_DEPTH) return;
		if (Array.isArray(node)) {
			for (const element of node) walk(element, depth + 1);
			return;
		}
		if (typeof node !== "object" || node === null) return;
		for (const [key, value] of Object.entries(node)) {
			if (PATH_CANDIDATE_KEYS.includes(key) || extraKeys.includes(key)) {
				if (typeof value === "string") candidates.push(value);
				else if (Array.isArray(value)) {
					for (const element of value) if (typeof element === "string") candidates.push(element);
				}
			}
			walk(value, depth + 1);
		}
	};
	walk(args, 0);
	return candidates;
}
/** One regex the command-scan extracts URL substrings with (embedded URLs in shell command text). */
const EMBEDDED_URL = /https?:\/\/[^\s"'<>)\]\\]+/g;
/**
* Whether the tool is a shell tool: its `command` argument is scanned for
* embedded URLs. Every other tool contributes URL candidates only through
* {@link URL_CANDIDATE_KEYS}.
*/
function isShellTool(toolName) {
	return toolName === "bash" || toolName === "pwsh";
}
/**
* Collect URL-candidate strings from tool arguments: values under the
* {@link URL_CANDIDATE_KEYS} at ANY nesting depth (capped like path
* extraction), plus embedded `http(s)://` substrings of command/code-shaped
* arguments (shell command text, `run_code` program text). Deterministic:
* own key order, duplicates kept. Literal URLs only: concatenated or
* runtime-constructed targets are not visible to this extractor.
* @param args - the parsed tool arguments.
* @returns raw candidate strings, each already an http(s) URL or a bare host.
*/
function extractUrlCandidates(args, extraUrlKeys = [], extraCommandKeys = []) {
	const candidates = [];
	const walk = (node, depth) => {
		if (depth > MAX_ARGUMENT_DEPTH) return;
		if (Array.isArray(node)) {
			for (const element of node) walk(element, depth + 1);
			return;
		}
		if (typeof node !== "object" || node === null) return;
		for (const [key, value] of Object.entries(node)) {
			if (URL_CANDIDATE_KEYS.includes(key) || extraUrlKeys.includes(key)) {
				if (typeof value === "string") candidates.push(value);
				else if (Array.isArray(value)) {
					for (const element of value) if (typeof element === "string") candidates.push(element);
				}
			}
			if ((COMMAND_CANDIDATE_KEYS.includes(key) || extraCommandKeys.includes(key)) && typeof value === "string") for (const match of value.matchAll(EMBEDDED_URL)) candidates.push(match[0]);
			walk(value, depth + 1);
		}
	};
	walk(args, 0);
	return candidates;
}
/**
* Parse one raw candidate into a {@link NetworkTarget}. Full `http(s)://`
* URLs parse through WHATWG URL semantics; a bare `host[:port]` candidate
* (no spaces, no slashes) becomes a scheme-less target (the `scheme` key
* is present with value `undefined`). Anything else yields `undefined` —
* a rule simply cannot match a non-target candidate.
* @param raw - the candidate string.
* @returns the parsed target, or undefined.
*/
function parseUrlTarget(raw) {
	const text = raw.trim();
	if (text.length === 0 || /\s/.test(text)) return void 0;
	const parsed = tryParseHttpUrl(text);
	if (parsed !== void 0) return parsed;
	if (!/^[A-Za-z0-9._[\]-]+(?::\d+)?$/.test(text)) return void 0;
	const colon = text.lastIndexOf(":");
	const host = normalizeHost(colon < 0 ? text : text.slice(0, colon));
	if (host.length === 0) return void 0;
	const port = colon < 0 ? void 0 : parsePortNumber(text.slice(colon + 1));
	if (colon >= 0 && port === void 0) return void 0;
	return {
		scheme: void 0,
		host,
		port,
		ips: literalIpOf(host)
	};
}
/** Parse a full http(s) URL, or undefined when it is not one. */
function tryParseHttpUrl(text) {
	let url;
	try {
		url = new URL(text);
	} catch {
		const bare = /^(https?):\/\/([0-9a-fA-F:]+)(?::(\d+))?(\/.*)?$/.exec(text);
		if (bare === null || bare[2] === void 0 || bare[2].split(":").length < 3) return void 0;
		const rewritten = `${bare[1]}://[${bare[2]}]${bare[3] !== void 0 ? `:${bare[3]}` : ""}${bare[4] ?? ""}`;
		try {
			url = new URL(rewritten);
		} catch {
			return;
		}
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return void 0;
	const host = normalizeHost(url.hostname);
	if (host.length === 0) return void 0;
	const port = url.port.length > 0 ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
	return {
		scheme: url.protocol === "https:" ? "https" : "http",
		host,
		port,
		ips: literalIpOf(host)
	};
}
/**
* Lowercase, strip IPv6 brackets, strip one trailing dot.
*
* Exported because the settings-page allow action must normalize a blocked
* host EXACTLY the way target parsing does, or a rule generated from a block
* record could name a different host than the connection that was blocked
* (`Example.COM.` and `example.com` are the same target).
* @param host - a host name or IP literal as it arrived on the wire.
* @returns the canonical spelling.
*/
function normalizeHost(host) {
	let out = host.toLowerCase().replace(/^\[|\]$/g, "");
	while (out.endsWith(".")) out = out.slice(0, -1);
	return out;
}
/**
* Map an IPv4-mapped IPv6 literal (dotted or hex form) back to its dotted IPv4
* quad. Node routes `::ffff:169.254.169.254` and `::ffff:a9fe:a9fe` to the same
* IPv4 destination as `169.254.169.254`, so both spellings must compare as that
* address: without this normalization an `ips` rule written in IPv4 terms never
* matches the mapped spelling and the deny is bypassed.
* @param host - lowercased, unbracketed host or pattern.
* @returns the IPv4 dotted quad when the input is IPv4-mapped, else the input.
*/
function unmapIpv4(host) {
	const lower = host.toLowerCase();
	const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
	if (dotted !== null && dotted[1] !== void 0) return dotted[1];
	const hex = /^(?:(?:0{0,4}:){5}|::)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
	if (hex !== null && hex[1] !== void 0 && hex[2] !== void 0) {
		const high = Number.parseInt(hex[1], 16);
		const low = Number.parseInt(hex[2], 16);
		return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
	}
	return lower;
}
/** The literal IP of a host, or `[]` when the host is a name. Mapped literals normalize to IPv4. */
function literalIpOf(host) {
	return isIpLiteral(host) ? [unmapIpv4(host.toLowerCase())] : [];
}
/** Whether a host string is an IP literal (IPv4 or IPv6). */
function isIpLiteral(host) {
	return /^[0-9.]+$/.test(host) ? /^\d{1,3}(\.\d{1,3}){3}$/.test(host) : host.includes(":");
}
/** Parse `80` or `8000-9000` or `*`; invalid shapes throw at load. */
function parsePortPattern(pattern, at) {
	if (pattern === "*") return;
	const single = /^\d+$/.exec(pattern);
	if (single !== null) {
		if (Number(single[0]) > 65535) throw new RuleError(`${at}: port ${JSON.stringify(pattern)} is out of range (0-65535)`);
		return;
	}
	const range = /^(\d+)-(\d+)$/.exec(pattern);
	if (range === null) throw new RuleError(`${at}: port ${JSON.stringify(pattern)} must be "*", a single port, or a low-high range like "8000-9000"`);
	const low = Number(range[1]);
	const high = Number(range[2]);
	if (low > high || low > 65535 || high > 65535) throw new RuleError(`${at}: port range ${JSON.stringify(pattern)} is invalid (0-65535, low <= high)`);
}
/** Validate one IP pattern shape (exact literal, glob, or IPv4 CIDR). */
function parseIpPattern(pattern, at) {
	if (pattern.length === 0) throw new RuleError(`${at}: IP patterns must be non-empty`);
	const cidr = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(pattern);
	if (cidr !== null) {
		if (cidr.slice(1, 5).map(Number).some((octet) => octet > 255) || Number(cidr[5]) > 32) throw new RuleError(`${at}: CIDR ${JSON.stringify(pattern)} is invalid (octets 0-255, prefix 0-32)`);
	}
}
/** Parse one port pattern into its compiled range; shape-validated at parse time. */
function compilePortPattern(pattern) {
	if (pattern === "*") return {
		min: 0,
		max: Infinity
	};
	const single = /^\d+$/.exec(pattern);
	if (single !== null) {
		const port = Number(single[0]);
		return {
			min: port,
			max: port
		};
	}
	const range = /^(\d+)-(\d+)$/.exec(pattern);
	return {
		min: Number(range?.[1] ?? 0),
		max: Number(range?.[2] ?? 0)
	};
}
/**
* Normalize an IP pattern's spelling: a mapped literal becomes its IPv4 quad,
* and a mapped glob keeps its IPv4 remainder (`::ffff:10.0.*.*` → `10.0.*.*`),
* so IPv4 patterns cover mapped spellings too.
* @param pattern - the raw pattern.
* @returns the normalized, lowercased pattern.
*/
function unmapIpv4Pattern(pattern) {
	const lower = pattern.toLowerCase();
	const mapped = unmapIpv4(lower);
	if (mapped !== lower) return mapped;
	const dottedPrefix = /^::ffff:(.+)$/.exec(lower);
	if (dottedPrefix !== null && dottedPrefix[1] !== void 0) return dottedPrefix[1];
	return lower;
}
/** Compile one IP pattern: CIDR first, then glob; exact literals glob-compile to themselves. */
function compileIpPattern(pattern, maxGlobStars) {
	const normalized = unmapIpv4Pattern(pattern);
	const cidr = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(normalized);
	if (cidr !== null) {
		const octets = cidr.slice(1, 5).map(Number);
		const prefix = Number(cidr[5]);
		return { cidr: {
			network: (octets[0] << 24 | octets[1] << 16 | octets[2] << 8 | octets[3]) >>> 0,
			prefix
		} };
	}
	if (!/[[*?]/.test(normalized) && !normalized.includes(":")) return { literal: normalized };
	return { regex: compileGlob(normalized, {
		segments: false,
		maxStars: maxGlobStars,
		caseInsensitive: true
	}) };
}
/**
* Compile one domain pattern. A pattern without glob metacharacters is
* subdomain-inclusive (Codex semantics: `example.com` also matches
* `api.example.com`); anything with `*`/`?`/`[` compiles as a
* case-insensitive glob (so `*.example.com` matches subdomains only).
*/
function compileDomainPattern(pattern, maxGlobStars) {
	const normalized = normalizeHost(pattern);
	if (normalized.length === 0) throw new RuleError(`network domain patterns must be non-empty, got ${JSON.stringify(pattern)}`);
	if (/[*?[\]\\]/.test(normalized)) return compileGlob(normalized, {
		segments: false,
		maxStars: maxGlobStars,
		caseInsensitive: true
	});
	const literal = normalized.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
	return new RegExp(`^(?:[A-Za-z0-9_-]+\\.)*${literal}$`, "iu");
}
/** Compile the network block of one rule; pattern errors throw at load. */
function compileNetwork(doc, maxGlobStars) {
	return {
		domains: doc.domains.map((pattern) => compileDomainPattern(pattern, maxGlobStars)),
		ips: doc.ips.map((pattern) => compileIpPattern(pattern, maxGlobStars)),
		ports: doc.ports.map(compilePortPattern),
		schemes: doc.schemes
	};
}
/**
* Whether a rule's network dimension holds for a tool call: at least one
* URL candidate must parse into a target satisfying EVERY listed
* dimension. Calls without any URL candidate can never satisfy a
* network-scoped rule (like the paths dimension).
*/
function matchNetwork(rule, args, extraUrlKeys = [], extraCommandKeys = []) {
	const network = rule.network;
	if (network === void 0) return true;
	return extractUrlCandidates(args, extraUrlKeys, extraCommandKeys).map(parseUrlTarget).filter((target) => target !== void 0).some((target) => targetMatchesNetwork(target, network));
}
/** Whether a rule's semantic effect dimension matches the pending tool. */
function matchEffects(rule, context) {
	if (rule.effects === void 0) return true;
	const effects = context.effects ?? [];
	return rule.effects.some((pattern) => effects.some((effect) => pattern.test(effect)));
}
/** Whether a rule's optional profile scope contains the active session profile. */
function matchProfiles(rule, context) {
	if (rule.profiles === void 0) return true;
	if (context.profile === void 0) return false;
	return rule.profiles.some((pattern) => pattern.test(context.profile));
}
/**
* Evaluate one target against one compiled network block (pure; shared by
* the pre-execute path and the proxy layer). Domain patterns are tested
* against the host string as-is — including literal-IP hosts, so a
* catch-all glob like `*` matches `127.0.0.1` too (Codex parity keeps
* loopback reachable only via the `loopback` short-circuit, never by
* name matching). Literal-IP hosts are tested against `ips` patterns
* directly; `target.ips` may carry additional resolved addresses
* supplied by the proxy.
* @param target - the parsed target.
* @param network - the compiled network dimensions.
* @returns true when EVERY listed dimension holds.
*/
function targetMatchesNetwork(target, network) {
	if (network.domains.length > 0) {
		if (!network.domains.some((regex) => regex.test(target.host))) return false;
	}
	if (network.ips.length > 0) {
		const candidates = [...target.ips];
		if (!network.ips.some((pattern) => candidates.some((candidate) => ipMatches(pattern, candidate)))) return false;
	}
	if (network.ports.length > 0) {
		const port = target.port;
		if (port === void 0 || !network.ports.some((range) => port >= range.min && port <= range.max)) return false;
	}
	if (network.schemes.length > 0 && target.tunnel !== true) {
		if (target.scheme === void 0 || !network.schemes.includes(target.scheme)) return false;
	}
	return true;
}
/** Whether one compiled IP pattern matches one candidate address (lowercased, unbracketed, mapped IPv4 unmapped). */
function ipMatches(pattern, candidate) {
	const normalized = unmapIpv4(normalizeHost(candidate));
	if (pattern.cidr !== void 0) {
		const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(normalized);
		if (parts === null) return false;
		const octets = parts.slice(1, 5).map(Number);
		if (octets.some((octet) => octet > 255)) return false;
		const value = (octets[0] << 24 | octets[1] << 16 | octets[2] << 8 | octets[3]) >>> 0;
		const mask = pattern.cidr.prefix === 0 ? 0 : 4294967295 << 32 - pattern.cidr.prefix >>> 0;
		return (value & mask) === (pattern.cidr.network & mask);
	}
	if (pattern.literal !== void 0) return normalized === pattern.literal;
	return pattern.regex?.test(normalized) ?? false;
}
/** Parse one explicit port number, or undefined when out of range. */
function parsePortNumber(text) {
	if (!/^\d+$/.test(text)) return void 0;
	const port = Number(text);
	return port <= 65535 ? port : void 0;
}
/** A Windows drive prefix (only at the start, and only when followed by `/` or the end). */
const DRIVE_PREFIX = /^([A-Za-z]):(?=\/|$)/;
/**
* How many not-yet-existing trailing segments the realpath fallback walks
* upward. A write target such as `link/new` has no resolvable leaf, but the
* directory it lands in does; the bound keeps a pathological argument from
* turning one match into an unbounded syscall loop.
*/
const MAX_REALPATH_TAIL = 8;
/** Split one posix-spelled path into its prefix and raw (uncollapsed) segments. */
function splitPath(path) {
	const drive = DRIVE_PREFIX.exec(path);
	if (drive !== null) return {
		prefix: `${(drive[1] ?? "").toUpperCase()}:`,
		segments: path.slice(2).split("/")
	};
	if (path.startsWith("//")) return {
		prefix: "//",
		segments: path.slice(2).split("/")
	};
	if (path.startsWith("/")) return {
		prefix: "/",
		segments: path.slice(1).split("/")
	};
	return {
		prefix: "",
		segments: path.split("/")
	};
}
/** Resolve `.` and `..` segments; a `..` above the filesystem/drive root is clamped away. */
function collapseSegments(segments) {
	const collapsed = [];
	for (const segment of segments) {
		if (segment.length === 0 || segment === ".") continue;
		if (segment === "..") {
			collapsed.pop();
			continue;
		}
		collapsed.push(segment);
	}
	return collapsed;
}
/** Parse an ABSOLUTE path (posix, UNC, or drive); undefined for a relative one. */
function parseAbsolute(path) {
	const parsed = splitPath(path);
	if (parsed.prefix.length === 0) return void 0;
	return {
		prefix: parsed.prefix,
		segments: collapseSegments(parsed.segments)
	};
}
/**
* Resolve one raw candidate against a root, collapsing `.`/`..` all the way
* to the filesystem root. A relative `..` is therefore allowed to climb
* ABOVE the workspace and come back — `../<host-basename>/secrets` names the
* same file as `secrets` and must normalize to it, or it would be a trivial
* bypass of every path pattern. Whether the result is still inside the
* workspace is decided afterwards by {@link normalizeWorkspacePath}.
*/
function resolveAgainst(root, raw) {
	const parsed = splitPath(raw);
	if (parsed.prefix.length > 0) return {
		prefix: parsed.prefix === "//" && root.prefix === "/" ? "/" : parsed.prefix,
		segments: collapseSegments(parsed.segments)
	};
	return {
		prefix: root.prefix,
		segments: collapseSegments([...root.segments, ...parsed.segments])
	};
}
/** Whether two absolute prefixes name the same namespace (drive letters ignore ASCII case). */
function samePrefix(left, right) {
	if (left.endsWith(":") && right.endsWith(":")) return left.toLowerCase() === right.toLowerCase();
	return left === right;
}
/** Render one parsed path back to a host path with posix separators. */
function renderPath(path) {
	if (path.prefix === "/" || path.prefix === "//") return `${path.prefix}${path.segments.join("/")}`;
	return `${path.prefix}/${path.segments.join("/")}`;
}
/**
* Normalize one candidate path against the workspace root: separators become
* `/`, `.` and `..` collapse, and in-root paths become workspace-relative.
* A candidate whose collapsed result is OUTSIDE the root — absolute or
* relative, including `../shared/x` — yields `''`: path patterns address
* workspace-relative paths only, and a still-relative `../…` can no longer
* name a file outside the workspace. When `caseInsensitive` is set (Windows
* default), root-segment and drive-letter comparisons ignore ASCII case,
* matching the case-insensitive filesystem; the returned relative part keeps
* the candidate's own spelling, so a stricter `patternMode` still sees it.
* @param cwd - the session's absolute workspace root (any separator).
* @param candidate - the raw candidate path.
* @param caseInsensitive - compare root segments without ASCII case.
* @returns the workspace-relative posix path, or `''` to drop the candidate.
*/
function normalizeWorkspacePath(cwd, candidate, caseInsensitive = false) {
	const root = parseAbsolute(toPosix(cwd));
	const raw = toPosix(candidate);
	if (root === void 0 || raw.length === 0) return "";
	const resolved = resolveAgainst(root, raw);
	if (!samePrefix(root.prefix, resolved.prefix)) return "";
	if (resolved.segments.length <= root.segments.length) return "";
	for (let index = 0; index < root.segments.length; index += 1) {
		const rootSegment = root.segments[index] ?? "";
		const candidateSegment = resolved.segments[index] ?? "";
		if (caseInsensitive ? rootSegment.toLowerCase() !== candidateSegment.toLowerCase() : rootSegment !== candidateSegment) return "";
	}
	return resolved.segments.slice(root.segments.length).join("/");
}
/** Convert a path to posix separators. */
function toPosix(path) {
	return path.replaceAll("\\", "/");
}
/**
* Whether one parsed path can be handed to the RUNNING host's filesystem.
* On Windows a leading `/` is rooted on the process's current drive (not a
* different namespace), so the realpath probe — never the lexical matcher —
* decides whether it names the workspace; a drive or UNC prefix is absolute
* only there. On POSIX only `/` is.
*/
function isHostAbsolute(path) {
	if (path.prefix === "/") return true;
	return process.platform === "win32" && (path.prefix === "//" || path.prefix.endsWith(":"));
}
/** Resolve one host path through the OS; `undefined` when it cannot be resolved (never throws). */
function realpathOf(path) {
	try {
		return realpathSync.native(path);
	} catch {
		return;
	}
}
/** Strip a Windows `\\?\` / `\\?\UNC\` namespace prefix from a realpath result. */
function stripWindowsNamespace(path) {
	if (path.startsWith("//?/UNC/") || path.startsWith("//?/unc/")) return `//${path.slice(8)}`;
	if (path.startsWith("//?/") || path.startsWith("//./")) return path.slice(4);
	return path;
}
/**
* Resolve the deepest existing ancestor of one host path and re-append the
* missing tail lexically. A not-yet-created write target (`link/new` where
* `link` is a symlink to `secrets`) has no resolvable leaf, yet the write
* lands in the resolved directory; probing only the full path would leave
* that symlink bypass open for writes and edits.
*/
function realpathOfDeepest(path) {
	const direct = realpathOf(path);
	if (direct !== void 0) return direct;
	const parsed = parseAbsolute(toPosix(path));
	if (parsed === void 0) return void 0;
	const tail = [];
	const segments = [...parsed.segments];
	for (let depth = 0; depth < MAX_REALPATH_TAIL; depth += 1) {
		const leaf = segments.pop();
		if (leaf === void 0) return void 0;
		tail.unshift(leaf);
		const real = realpathOf(renderPath({
			prefix: parsed.prefix,
			segments
		}));
		if (real !== void 0) return `${real.replace(/[\\/]+$/, "")}/${tail.join("/")}`;
	}
}
/** The workspace root's real path, or undefined when the root itself cannot be resolved. */
function realRootOf(cwd) {
	const root = parseAbsolute(toPosix(cwd));
	if (root === void 0 || !isHostAbsolute(root)) return void 0;
	const real = realpathOf(renderPath(root));
	return real === void 0 ? void 0 : stripWindowsNamespace(toPosix(real));
}
/**
* One candidate's real path, expressed workspace-relative; `undefined` when
* it cannot be resolved or resolves outside the workspace. The lexical
* candidate is still tested separately, so this only ever ADDS a stricter
* reading of the same argument.
* @param cwd - the session's absolute workspace root.
* @param candidate - the raw candidate path.
* @param realRoot - the workspace root's resolved path.
* @param caseInsensitive - compare root segments without ASCII case.
*/
function realRelativePath(cwd, candidate, realRoot, caseInsensitive) {
	const root = parseAbsolute(toPosix(cwd));
	if (root === void 0) return void 0;
	const absolute = resolveAgainst(root, toPosix(candidate));
	if (!isHostAbsolute(absolute)) return void 0;
	const real = realpathOfDeepest(renderPath(absolute));
	if (real === void 0) return void 0;
	const normalized = normalizeWorkspacePath(realRoot, stripWindowsNamespace(toPosix(real)), caseInsensitive);
	return normalized.length > 0 ? normalized : void 0;
}
/** Collect scalar candidate strings from one param value, recursing into arrays and objects. */
function scalarCandidates(value, depth) {
	if (depth > MAX_ARGUMENT_DEPTH) return [];
	if (typeof value === "string") return [value];
	if (typeof value === "number" || typeof value === "boolean") return [String(value)];
	if (Array.isArray(value)) return value.flatMap((element) => scalarCandidates(element, depth + 1));
	if (typeof value === "object" && value !== null) return Object.values(value).flatMap((child) => scalarCandidates(child, depth + 1));
	return [];
}
//#endregion
//#region src/network.ts
/** Closed mode list for runtime normalization of untrusted values. */
const NETWORK_MODES = [
	"deny-all",
	"whitelist",
	"allow-all"
];
/**
* Map one official sandbox preset onto its network mode, Codex-style:
* `read-only` defaults to no network (whitelist only), `workspace-write`
* keeps a whitelist with ask/deny for unlisted targets, and
* `danger-full-access` opens everything (rules can still narrow it). Any
* other value falls back to `fallback` — hosts without the sandbox-policy
* service therefore stay permissive, preserving pre-network behavior.
* @param sandbox - the resolved sandbox mode, or undefined.
* @param fallback - the mode used when the preset is unknown/absent.
* @returns the effective network mode.
*/
function networkModeForSandbox(sandbox, fallback) {
	if (sandbox === "read-only") return "deny-all";
	if (sandbox === "workspace-write") return "whitelist";
	if (sandbox === "danger-full-access") return "allow-all";
	return fallback;
}
/** The default decision a mode yields for a target no rule matched. */
function defaultDecision(mode, unlisted) {
	switch (mode) {
		case "deny-all": return {
			action: "deny",
			matched: false,
			mode
		};
		case "whitelist": return {
			action: unlisted,
			matched: false,
			mode
		};
		case "allow-all": return {
			action: "allow",
			matched: false,
			mode
		};
	}
}
/**
* Evaluate the network policy for one target across the loaded rule
* chains (nearest workspace first, first match wins). Proxy-layer tool
* attribution: a shell subprocess connection counts as `bash`/`pwsh`
* candidates, so a rule scoped to either shell tool can fire and one
* scoped to web tools never does. Agent identity is unknown at the proxy,
* so agent-scoped network rules fail closed there (the pre-execute path
* is where agents are known). Loopback targets short-circuit before any
* rule when `loopback: 'allow'` (Codex parity: local dev servers stay
* reachable in the read-only default).
* @param chains - the loaded chains, insertion (nearest) order first.
* @param target - the parsed connection/URL target.
* @param options - mode, unlisted handling, loopback policy, host facts.
* @returns the decision.
*/
function decideNetworkTarget(chains, target, options) {
	if (options.loopback === "allow" && isLoopbackTarget(target)) return {
		action: "allow",
		matched: false,
		mode: options.mode
	};
	const context = options.context ?? {};
	for (const chain of chains) for (const rule of chain.ruleset.rules) {
		if (!rule.enabled) continue;
		if (rule.network === void 0) continue;
		if (!matchToolsProxy(rule)) continue;
		if (rule.when !== void 0 && !matchWhen(rule, context)) continue;
		if (target.tunnel === true && rule.action === "allow" && rule.network.schemes.length > 0) continue;
		if (!targetMatchesNetwork(target, rule.network)) continue;
		return {
			action: rule.action,
			matched: true,
			mode: options.mode,
			ruleIndex: rule.index,
			rule,
			source: chain.sources[rule.sourceIndex] ?? ""
		};
	}
	return defaultDecision(options.mode, options.unlisted);
}
/**
* Tool-scope check for proxy traffic: shell subprocess connections carry
* the `bash`/`pwsh` identity candidates (ANY match satisfies, like the
* agents dimension); rules scoped to other tools never fire here.
*/
function matchToolsProxy(rule) {
	if (rule.tools.length === 0) return true;
	return matchTools(rule, "bash") || matchTools(rule, "pwsh");
}
/** Whether a target addresses the loopback range (IPv4, IPv6, and IPv4-mapped IPv6). */
function isLoopbackTarget(target) {
	const host = target.host.trim().toLowerCase().replace(/^\[|\]$/g, "");
	if (host === "localhost" || host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
	if (host.startsWith("::ffff:") || host.startsWith("0:0:0:0:0:ffff:")) {
		const tail = host.slice(host.lastIndexOf("ffff:") + 5);
		const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail);
		if (v4 !== null) return v4.slice(1).every((octet) => Number(octet) <= 255) && v4[1] === "127";
		const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
		if (hex !== null) return (Number.parseInt(hex[1], 16) >> 8 & 255) === 127;
		return false;
	}
	const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (parts === null) return false;
	return parts.slice(1).every((octet) => Number(octet) <= 255) && parts[1] === "127";
}
/**
* The short structured message a blocked proxy connection receives (403
* body for plain HTTP, CONNECT error body for tunnels). Clients such as
* curl print it verbatim, so the model sees the reason through the shell
* tool output. An `ask` at the proxy layer is worded as a pending-approval
* block because the proxy has no session context for the interactive
* approval seam.
* @param decision - the decision that blocked the connection.
* @returns a short text/plain message.
*/
function blockMessage(decision) {
	const reason = decision.reason ?? decision.rule?.reason ?? "";
	if (decision.matched) {
		const rulePart = decision.ruleIndex !== void 0 ? ` by rule ${decision.ruleIndex + 1}` : "";
		if (decision.action === "ask") return `[network: blocked pending approval${rulePart}] ${reason}\n(subprocess connections cannot ride the interactive approval seam — ask your user or add an allow rule for this target)`;
		return `[network: denied${rulePart}] ${reason}`;
	}
	switch (decision.mode) {
		case "deny-all": return "[network: denied] network mode deny-all (read-only sandbox preset): only whitelisted targets are reachable";
		case "whitelist": return decision.action === "ask" ? "[network: blocked pending approval] whitelist mode: the target is not matched by an allow rule" : "[network: denied] whitelist mode: the target is not matched by an allow rule";
		case "allow-all": return "[network: denied]";
	}
}
//#endregion
//#region src/builtin-rules.ts
/**
* The shipped high-risk permission baseline: the absolute path of the
* bundled `rules/builtin-high-risk.yaml` data file and the resolution of a
* possibly-custom builtin path. The shipped path is computed relative to
* THIS module so it resolves identically from the source plane (tests,
* where this file lives under `src/`) and the bundled plane (where it is
* inlined into `lib/index.js`, one directory below the package root).
* @module dsh-permission-rules/builtin-rules
*/
/** File name of the bundled baseline, under the package's `rules/` directory. */
const BUILTIN_RULES_FILE = "builtin-high-risk.yaml";
/**
* Absolute path of the shipped baseline. Not existence-checked here — a
* missing file is a mount-time failure in {@link PermissionRulesRuntime},
* never a silent skip.
*/
const SHIPPED_BUILTIN_RULES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "rules", BUILTIN_RULES_FILE);
/**
* Resolve the builtin ruleset path: an explicit `builtin.path` (absolute
* as-is, relative against `process.cwd()` — mirroring `fallbackPath`), else
* the shipped file.
* @param custom - the optional `builtin.path` config value.
* @returns the absolute builtin ruleset path.
*/
function resolveBuiltinRulesPath(custom) {
	if (custom === void 0) return SHIPPED_BUILTIN_RULES;
	return isAbsolute(custom) ? custom : resolve(custom);
}
//#endregion
//#region src/quotas.ts
/**
* Per-tool-call quotas: optional, default-off admission limits on the
* `tools/pre-execute` path. A quota selects tools by tool-name glob and
* (optionally) agents by the same identity selectors rules use, then caps
* the number of policy-admitted calls per session — either for the session
* lifetime (`windowMs: 0`) or inside a sliding window.
*
* Quota state itself lives in the runtime (in memory only, per session);
* this module is pure: validation/compilation of the configured list, the
* selector match, the window arithmetic, and the model-visible reason.
* Tool/agent patterns compile through the same strict glob compiler and
* options as rule tool-name patterns (`segments: false`, shared
* `maxGlobStars`), so a quota selector is exactly a rule selector.
* @module dsh-permission-rules/quotas
*/
/** The fields a quota entry may carry (unknown keys fail loudly). */
const QUOTA_KEYS = /* @__PURE__ */ new Set([
	"id",
	"tools",
	"agents",
	"maxCalls",
	"windowMs"
]);
/**
* Validate and compile the optional `quotas` list. Absent or empty means no
* quotas (the historical behavior). Invalid values, duplicate ids, empty
* tool lists, and invalid globs throw at config resolution, so a plain-JS
* mount fails loud exactly like the rest of the config.
* @param raw - the configured `quotas` value (may be undefined).
* @param maxGlobStars - the shared glob star cap from `maxGlobStars`.
* @returns the compiled quota list, in configuration order.
*/
function resolveQuotas(raw, maxGlobStars) {
	if (raw === void 0) return [];
	if (!Array.isArray(raw)) throw new TypeError(`quotas must be a list of quota entries, got ${typeof raw}`);
	const quotas = [];
	const seen = /* @__PURE__ */ new Set();
	raw.forEach((entry, index) => {
		const at = `quotas[${index}]`;
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new TypeError(`${at} must be a mapping`);
		const record = entry;
		const unknown = Object.keys(record).filter((key) => !QUOTA_KEYS.has(key));
		if (unknown.length > 0) throw new TypeError(`${at}: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.map((key) => JSON.stringify(key)).join(", ")} (allowed: id, tools, agents, maxCalls, windowMs)`);
		const id = record.id;
		if (typeof id !== "string" || id.length === 0) throw new TypeError(`${at}.id must be a non-empty string, got ${JSON.stringify(id)}`);
		if (seen.has(id)) throw new TypeError(`${at}.id duplicates quota id ${JSON.stringify(id)}`);
		seen.add(id);
		const tools = quotaPatterns(record.tools, `${at}.tools`, true);
		const agents = quotaPatterns(record.agents, `${at}.agents`, false);
		const maxCalls = record.maxCalls;
		if (typeof maxCalls !== "number" || !Number.isSafeInteger(maxCalls) || maxCalls <= 0) throw new TypeError(`${at}.maxCalls must be a positive safe integer, got ${JSON.stringify(maxCalls)}`);
		const windowMs = record.windowMs ?? 0;
		if (typeof windowMs !== "number" || !Number.isSafeInteger(windowMs) || windowMs < 0) throw new TypeError(`${at}.windowMs must be a non-negative safe integer, got ${JSON.stringify(windowMs)}`);
		quotas.push({
			id,
			tools,
			agents,
			maxCalls,
			windowMs,
			compiledTools: compileQuotaPatterns(tools, `${at}.tools`, maxGlobStars),
			compiledAgents: compileQuotaPatterns(agents, `${at}.agents`, maxGlobStars)
		});
	});
	return quotas;
}
/**
* Validate a `tools`/`agents` list. Both are string lists (the shape the
* config schema accepts); a missing `tools` or an empty one is rejected.
*/
function quotaPatterns(raw, at, required) {
	if (raw === void 0) {
		if (required) throw new TypeError(`${at} is required and must contain at least one pattern`);
		return [];
	}
	if (!Array.isArray(raw)) throw new TypeError(`${at} must be a list of strings, got ${typeof raw}`);
	const values = raw;
	if (required && values.length === 0) throw new TypeError(`${at} must contain at least one pattern`);
	return values.map((value, index) => {
		if (typeof value !== "string" || value.length === 0) throw new TypeError(`${at}[${index}] must be a non-empty string, got ${JSON.stringify(value)}`);
		return value;
	});
}
/** Compile quota selectors with the rule tool-name glob options, naming the entry on failure. */
function compileQuotaPatterns(patterns, at, maxGlobStars) {
	return patterns.map((pattern, index) => {
		try {
			return compileGlob(pattern, {
				segments: false,
				maxStars: maxGlobStars
			});
		} catch (error) {
			throw new TypeError(`${at}[${index}] is not a valid glob (${error instanceof Error ? error.message : String(error)})`, { cause: error });
		}
	});
}
/**
* Whether a quota applies to one call: the tool name must match any tool
* selector, and the agent dimension (when present) must match any caller
* identity candidate. An agent-scoped quota never matches an unidentified
* caller (no candidates), mirroring rule `agents` semantics.
* @param quota - the compiled quota.
* @param toolName - the pending tool's name.
* @param agents - identity candidates (`main` / `subagent` / `preset:*`).
* @returns true when this call is subject to the quota.
*/
function quotaMatches(quota, toolName, agents) {
	if (!quota.compiledTools.some((pattern) => pattern.test(toolName))) return false;
	if (quota.compiledAgents.length === 0) return true;
	if (agents.length === 0) return false;
	return quota.compiledAgents.some((pattern) => agents.some((candidate) => pattern.test(candidate)));
}
/**
* Number of admitted calls inside the quota's window at `now`. A lifetime
* quota (`windowMs: 0`) counts every retained timestamp; a sliding window
* counts timestamps strictly newer than `now - windowMs` (a call at the
* exact boundary has left the window).
* @param timestamps - admitted call timestamps in ascending order.
* @param now - the current time in milliseconds.
* @param windowMs - the quota's window (`0` = session lifetime).
* @returns the active usage count.
*/
function activeQuotaCalls(timestamps, now, windowMs) {
	if (windowMs <= 0) return timestamps.length;
	const cutoff = now - windowMs;
	let index = 0;
	while (index < timestamps.length && timestamps[index] <= cutoff) index += 1;
	return timestamps.length - index;
}
/** Drop timestamps that have left a sliding window, in place. Lifetime quotas keep every entry. */
function pruneQuotaCalls(timestamps, now, windowMs) {
	if (windowMs <= 0) return;
	const cutoff = now - windowMs;
	let index = 0;
	while (index < timestamps.length && timestamps[index] <= cutoff) index += 1;
	if (index > 0) timestamps.splice(0, index);
}
/**
* The model-visible denial reason. It names the quota id, the usage at the
* moment of denial, and the quota's window (session lifetime or a sliding
* millisecond window).
* @param id - the quota id.
* @param usage - calls counted in the window (at least `maxCalls`).
* @param maxCalls - the configured limit.
* @param windowMs - the quota's window (`0` = session lifetime).
* @returns the readable denial reason.
*/
function quotaDenialReason(id, usage, maxCalls, windowMs) {
	const window = windowMs === 0 ? "session lifetime" : `${windowMs}ms sliding window`;
	return `[quota: denied] quota ${JSON.stringify(id)} exceeded: ${usage}/${maxCalls} calls in the ${window}`;
}
//#endregion
//#region src/config.ts
/**
* Config schema and resolution for `dsh-permission-rules`. Every tunable is
* a validated {@link Config} field changeable from cordis.yml; the
* resolution step validates the numeric bounds and compiles nothing — rule
* files are external documents resolved per session cwd at load time.
*
* Since the `0.1.7-alpha` settings contract every field is declared
* `.volatile()`, so the Loader hands `apply` a live reference per field
* ({@link LiveConfig}) and the settings surface edits them in place. The
* numeric bounds live in the SCHEMA (`min`/`max`/`step`) as well as in
* {@link resolveConfig}: the config editor resolves the merged config
* against this schema before it persists anything, so an out-of-range value
* is still refused at write time — the tradeoff the removed
* `settings.register(..., { validate })` callback used to carry.
* @module dsh-permission-rules/config
*/
/**
* Mark one schema field as a live reference, where the host can.
*
* `.volatile()` first appeared in `@deepseek-ai/schemastery` 3.18.3, and this
* schema is built while the plugin module is evaluated — an unguarded call
* would turn every host line the package's peer ranges still advertise
* (`0.1.2-rc`, `0.1.5-alpha`, `0.1.6-0`) into a hard mount crash. Probed
* instead: on a Schemastery without the method the field stays an ordinary
* value, the Loader hands `apply` a plain config ({@link plainConfig} passes
* it straight through), and the plugin runs exactly as it did before live
* forms existed — only the settings form is unavailable there, which is the
* same degradation as a host that composes no settings service at all.
* @param schema - the field schema.
* @returns the same field schema, live where supported.
*/
function live(schema) {
	const builder = schema;
	return typeof builder.volatile === "function" ? builder.volatile() : schema;
}
/** One quota entry as the schema/editor sees it; validated deeply in `resolveConfig`. */
const QuotaEntrySchema = z.object({
	id: z.string().required(),
	tools: z.array(z.string()).required(),
	agents: z.array(z.string()).default([]),
	maxCalls: z.number().step(1).min(1).required(),
	windowMs: z.number().step(1).min(0).default(0)
});
/**
* Schemastery schema: the loader validates and fills defaults before
* `apply`. Every field is live (see {@link live}), so on a `0.1.7-alpha`
* host the Loader hands `apply` a reference per field and the settings
* surface can edit each one in place. `network` and `builtin` are marked
* live as WHOLE objects — Schemastery refuses a volatile inside a volatile,
* and the only supported shape is a fixed object path.
*
* The numeric bounds are declared here (not only in {@link resolveConfig})
* because the config editor resolves the merged config against THIS schema
* before persisting it: an out-of-range edit is refused at write time
* instead of disabling the plugin on the next read.
*/
const Config = z.object({
	rulesFile: live(z.string().default(".dsh/rules.yaml")),
	fallbackPath: live(z.string()),
	badFilePolicy: live(z.union(["fail", "ignore-with-warning"]).default("fail")),
	maxRules: live(z.number().step(1).min(1).default(256)),
	maxCachedWorkspaces: live(z.number().step(1).min(1).default(512)),
	patternMode: live(z.union(["glob", "regex"]).default("glob")),
	watch: live(z.boolean().default(true)),
	watchStabilityThresholdMs: live(z.number().step(1).min(0).default(200)),
	language: live(z.union([
		"en",
		"zh",
		"es",
		"pt",
		"hi"
	]).default("en")),
	caseInsensitivePaths: live(z.boolean().default(process.platform === "win32")),
	audit: live(z.union(["all", "hits"]).default("all")),
	searchUp: live(z.boolean().default(false)),
	maxGlobStars: live(z.number().step(1).min(1).default(2)),
	enforce: live(z.boolean().default(true)),
	allowUnmarkedAudit: live(z.boolean().default(false)),
	network: live(z.object({
		enabled: z.boolean().default(true),
		mode: z.union(["auto", ...NETWORK_MODES]).default("auto"),
		autoFallback: z.union(NETWORK_MODES).default("deny-all"),
		unlisted: z.union(["ask", "deny"]).default("ask"),
		proxyBind: z.string().default("127.0.0.1"),
		proxyPort: z.number().step(1).min(0).max(65535).default(0),
		proxyMaxRecent: z.number().step(1).min(1).default(100),
		loopback: z.union(["allow", "policy"]).default("allow"),
		injectEnv: z.boolean().default(true),
		noProxy: z.union(["clear", "preserve"]).default("clear"),
		upstreamProxy: z.string().default("off"),
		allowHostAction: z.boolean().default(true)
	})),
	builtin: live(z.object({
		enabled: z.boolean().default(true),
		immutable: z.boolean().default(true),
		path: z.string()
	})),
	protectPolicyFiles: live(z.boolean().default(true)),
	projectRules: live(z.union(["trusted", "restrict-only"]).default("restrict-only")),
	trustedProjectRoots: live(z.array(z.string()).default([])),
	defaultAction: live(z.union([
		"allow",
		"deny",
		"ask"
	]).default("allow")),
	onMissingPolicy: live(z.union([
		"allow",
		"deny",
		"ask"
	]).default("allow")),
	quotas: live(z.array(QuotaEntrySchema).default([])),
	auditLedgerPath: live(z.string()),
	defaultProfile: live(z.string()),
	statePath: live(z.string())
});
/**
* Whether `value` is the Loader's live config rather than a plain one.
* `rulesFile` is the discriminator: it always has a schema default, so the
* Loader always materializes its reference, plain or absent.
* @param value - a raw or live config.
* @returns true when the fields are live references.
*/
function isLiveConfig(value) {
	return typeof value.rulesFile?.get === "function";
}
/**
* Unwrap the Loader's live references into the plain config
* {@link resolveConfig} validates. Reading each reference HERE is what keeps
* a caller's config source lazy: call it inside the closure, never at
* closure-construction time, or a live edit stops being visible.
* @param config - the raw config, or the Loader's live one.
* @returns the plain raw config (the input itself when it was already plain).
*/
function plainConfig(config) {
	if (!isLiveConfig(config)) return config;
	return {
		rulesFile: config.rulesFile.get(),
		fallbackPath: config.fallbackPath.get(),
		badFilePolicy: config.badFilePolicy.get(),
		maxRules: config.maxRules.get(),
		maxCachedWorkspaces: config.maxCachedWorkspaces.get(),
		patternMode: config.patternMode.get(),
		watch: config.watch.get(),
		watchStabilityThresholdMs: config.watchStabilityThresholdMs.get(),
		language: config.language.get(),
		caseInsensitivePaths: config.caseInsensitivePaths.get(),
		audit: config.audit.get(),
		searchUp: config.searchUp.get(),
		maxGlobStars: config.maxGlobStars.get(),
		enforce: config.enforce.get(),
		allowUnmarkedAudit: config.allowUnmarkedAudit.get(),
		network: config.network.get(),
		builtin: config.builtin.get(),
		protectPolicyFiles: config.protectPolicyFiles.get(),
		projectRules: config.projectRules.get(),
		trustedProjectRoots: Array.from(config.trustedProjectRoots.get()),
		defaultAction: config.defaultAction.get(),
		onMissingPolicy: config.onMissingPolicy.get(),
		quotas: Array.from(config.quotas.get()),
		auditLedgerPath: config.auditLedgerPath.get(),
		defaultProfile: config.defaultProfile.get(),
		statePath: config.statePath.get()
	};
}
/**
* Validate raw values and fill explicit defaults. A `maxRules`,
* `maxCachedWorkspaces`, or `maxGlobStars` that is not a positive safe
* integer, a non-positive stability window, `searchUp` combined with an
* absolute `rulesFile`, a value outside a closed enum, or a non-boolean
* flag throws here — misconfiguration fails loud at mount even when the
* plugin is mounted without the Schemastery loader.
*
* Accepts the Loader's live config directly and unwraps it through
* {@link plainConfig}, so a caller can keep this call inside its config
* source and see every live edit on the next read.
* @param input - raw (possibly partial) plugin config, or the Loader's live one.
* @returns the fully resolved config.
*/
function resolveConfig(input = {}) {
	const config = plainConfig(input);
	const rulesFile = config.rulesFile ?? ".dsh/rules.yaml";
	const searchUp = config.searchUp ?? false;
	if (searchUp && isAbsolute(rulesFile)) throw new TypeError(`searchUp cannot be combined with an absolute rulesFile (${JSON.stringify(rulesFile)}): parent-directory walking needs a relative file name`);
	const maxRules = config.maxRules ?? 256;
	if (!Number.isSafeInteger(maxRules) || maxRules <= 0) throw new TypeError(`maxRules must be a positive safe integer, got ${String(config.maxRules)}`);
	const watchStabilityThresholdMs = config.watchStabilityThresholdMs ?? 200;
	if (!Number.isSafeInteger(watchStabilityThresholdMs) || watchStabilityThresholdMs < 0) throw new TypeError(`watchStabilityThresholdMs must be a non-negative safe integer, got ${String(config.watchStabilityThresholdMs)}`);
	const maxCachedWorkspaces = config.maxCachedWorkspaces ?? 512;
	if (!Number.isSafeInteger(maxCachedWorkspaces) || maxCachedWorkspaces <= 0) throw new TypeError(`maxCachedWorkspaces must be a positive safe integer, got ${String(config.maxCachedWorkspaces)}`);
	const maxGlobStars = config.maxGlobStars ?? 2;
	if (!Number.isSafeInteger(maxGlobStars) || maxGlobStars <= 0) throw new TypeError(`maxGlobStars must be a positive safe integer, got ${String(config.maxGlobStars)}`);
	assertEnum("badFilePolicy", config.badFilePolicy ?? "fail", ["fail", "ignore-with-warning"]);
	assertEnum("patternMode", config.patternMode ?? "glob", ["glob", "regex"]);
	assertEnum("language", config.language ?? "en", [
		"en",
		"zh",
		"es",
		"pt",
		"hi"
	]);
	assertEnum("audit", config.audit ?? "all", ["all", "hits"]);
	assertBoolean("watch", config.watch ?? true);
	assertBoolean("searchUp", searchUp);
	assertBoolean("caseInsensitivePaths", config.caseInsensitivePaths ?? process.platform === "win32");
	assertBoolean("enforce", config.enforce ?? true);
	assertBoolean("allowUnmarkedAudit", config.allowUnmarkedAudit ?? false);
	const network = resolveNetworkConfig(config.network);
	const builtin = resolveBuiltinConfig(config.builtin);
	assertBoolean("protectPolicyFiles", config.protectPolicyFiles ?? true);
	const projectRules = config.projectRules ?? "restrict-only";
	assertEnum("projectRules", projectRules, ["trusted", "restrict-only"]);
	const trustedProjectRoots = (config.trustedProjectRoots === void 0 ? [] : Array.from(config.trustedProjectRoots)).map((root, index) => {
		if (typeof root !== "string" || root.trim().length === 0) throw new TypeError(`trustedProjectRoots[${index}] must be a non-empty string, got ${JSON.stringify(root)}`);
		return resolve(root.trim());
	});
	const defaultAction = config.defaultAction ?? "allow";
	assertEnum("defaultAction", defaultAction, [
		"allow",
		"deny",
		"ask"
	]);
	const onMissingPolicy = config.onMissingPolicy ?? "allow";
	assertEnum("onMissingPolicy", onMissingPolicy, [
		"allow",
		"deny",
		"ask"
	]);
	const quotas = resolveQuotas(config.quotas, maxGlobStars);
	if (config.auditLedgerPath !== void 0 && config.auditLedgerPath.trim().length === 0) throw new TypeError("auditLedgerPath must be a non-empty path when set");
	const auditLedgerPath = config.auditLedgerPath === void 0 ? void 0 : resolve(config.auditLedgerPath.trim());
	const defaultProfile = config.defaultProfile?.trim();
	if (defaultProfile !== void 0 && defaultProfile.length === 0) throw new TypeError("defaultProfile must be a non-empty profile name when set");
	if (config.statePath !== void 0 && config.statePath.trim().length === 0) throw new TypeError("statePath must be a non-empty path when set");
	const statePath = config.statePath === void 0 ? void 0 : resolve(config.statePath.trim());
	return {
		rulesFile,
		fallbackPath: config.fallbackPath,
		badFilePolicy: config.badFilePolicy ?? "fail",
		maxRules,
		maxCachedWorkspaces,
		patternMode: config.patternMode ?? "glob",
		watch: config.watch ?? true,
		watchStabilityThresholdMs,
		language: config.language ?? "en",
		caseInsensitivePaths: config.caseInsensitivePaths ?? process.platform === "win32",
		audit: config.audit ?? "all",
		searchUp,
		maxGlobStars,
		enforce: config.enforce ?? true,
		allowUnmarkedAudit: config.allowUnmarkedAudit ?? false,
		network,
		builtin,
		protectPolicyFiles: config.protectPolicyFiles ?? true,
		projectRules,
		trustedProjectRoots,
		defaultAction,
		onMissingPolicy,
		quotas,
		auditLedgerPath,
		defaultProfile,
		statePath
	};
}
/** Validate and default the optional `builtin` block; bad values fail the mount loudly. */
function resolveBuiltinConfig(raw) {
	assertBoolean("builtin.enabled", raw?.enabled ?? true);
	assertBoolean("builtin.immutable", raw?.immutable ?? true);
	const path = resolveBuiltinRulesPath(raw?.path);
	return {
		enabled: raw?.enabled ?? true,
		immutable: raw?.immutable ?? true,
		path
	};
}
/** Validate and default the optional `network` block; bad values fail the mount loudly. */
function resolveNetworkConfig(raw) {
	const mode = raw?.mode ?? "auto";
	if (mode !== "auto") assertEnum("network.mode", mode, NETWORK_MODES);
	const autoFallback = raw?.autoFallback ?? "deny-all";
	assertEnum("network.autoFallback", autoFallback, NETWORK_MODES);
	const unlisted = raw?.unlisted ?? "ask";
	assertEnum("network.unlisted", unlisted, ["ask", "deny"]);
	const loopback = raw?.loopback ?? "allow";
	assertEnum("network.loopback", loopback, ["allow", "policy"]);
	const noProxy = raw?.noProxy ?? "clear";
	assertEnum("network.noProxy", noProxy, ["clear", "preserve"]);
	assertBoolean("network.enabled", raw?.enabled ?? true);
	assertBoolean("network.injectEnv", raw?.injectEnv ?? true);
	assertBoolean("network.allowHostAction", raw?.allowHostAction ?? true);
	const proxyBind = raw?.proxyBind ?? "127.0.0.1";
	if (typeof proxyBind !== "string" || proxyBind.trim().length === 0) throw new TypeError(`network.proxyBind must be a non-empty string, got ${typeof proxyBind}`);
	const proxyPort = raw?.proxyPort ?? 0;
	if (!Number.isSafeInteger(proxyPort) || proxyPort < 0 || proxyPort > 65535) throw new TypeError(`network.proxyPort must be an integer 0-65535, got ${String(raw?.proxyPort)}`);
	const proxyMaxRecent = raw?.proxyMaxRecent ?? 100;
	if (!Number.isSafeInteger(proxyMaxRecent) || proxyMaxRecent <= 0) throw new TypeError(`network.proxyMaxRecent must be a positive safe integer, got ${String(raw?.proxyMaxRecent)}`);
	const upstreamProxy = raw?.upstreamProxy ?? "off";
	assertUpstreamProxy(upstreamProxy);
	return {
		enabled: raw?.enabled ?? true,
		mode,
		autoFallback,
		unlisted,
		proxyBind: proxyBind.trim(),
		proxyPort,
		proxyMaxRecent,
		loopback,
		injectEnv: raw?.injectEnv ?? true,
		noProxy,
		upstreamProxy,
		allowHostAction: raw?.allowHostAction ?? true
	};
}
/**
* Throw unless `value` is `off`, `inherit`, or a usable http(s) proxy URL.
*
* Node has no SOCKS client, and the harness's own policy refuses a proxy URL it
* cannot express for a scheme, so a SOCKS value is rejected at the mount with an
* actionable message instead of failing at connect time. `''` is rejected too:
* an empty string reads as "no upstream" but silently disables chaining.
*/
function assertUpstreamProxy(value) {
	const invalid = (detail) => /* @__PURE__ */ new TypeError(`network.upstreamProxy must be "off" | "inherit" | an http(s) proxy URL, got ${JSON.stringify(value)}${detail}`);
	if (value === "off" || value === "inherit") return;
	if (typeof value !== "string" || value.trim().length === 0) throw invalid("");
	let parsed;
	try {
		parsed = new URL(value);
	} catch {
		parsed = void 0;
	}
	if (parsed === void 0) throw invalid("");
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw invalid(` (${parsed.protocol}// is not supported: Node has no SOCKS client, so give an http:// or https:// proxy)`);
	if (parsed.hostname.length === 0) throw invalid(" (it must name a host)");
}
/** Throw unless `key` is one of `allowed` (TypeScript's closed enums are not runtime checks). */
function assertEnum(key, value, allowed) {
	if (!allowed.includes(value)) throw new TypeError(`${key} must be one of ${allowed.map((item) => JSON.stringify(item)).join(" | ")}, got ${JSON.stringify(value)}`);
}
/** Throw unless `key` is a boolean (plain-JS mounts bypass the Schemastery coercion). */
function assertBoolean(key, value) {
	if (typeof value !== "boolean") throw new TypeError(`${key} must be a boolean, got ${typeof value}`);
}
//#endregion
//#region src/allow-host.ts
/**
* The settings-page "allow this host" action, host-only half: normalizing
* and validating a blocked host, inserting ONE minimal
* `match.network.domains` allow rule at the HEAD of a rule document, and
* choosing which rule file the rule belongs in.
*
* The workspace choices (`allowHostWorkspaces`) and the notice mapping
* (`allowHostNotice`) live in `./allow-host-notice.ts`: the settings page
* imports them from the BROWSER bundle, whose bundler inlines every value
* import — keeping them next to the `node:path`/`node:net`/`yaml` code here
* emitted `require("process")`/`require("buffer")` calls the shell's frozen
* module table cannot answer, failing the whole plugin load. They are
* re-exported below so existing host-side imports keep working.
*
* Three invariants hold here and are asserted by `test/allow-host.spec.ts`:
*
* 1. the rule is inserted at index 0 — rules are first-match-wins, so a rule
*    appended after an existing `deny` would be dead text;
* 2. a document the yaml parser reports an error for, or whose `rules` is not
*    a list, is REFUSED (a {@link RuleError}) — the caller never overwrites a
*    file it could not read; and
* 3. the insertion goes through the yaml Document API (`parseDocument` +
*    `createNode` + `items.unshift` + `String(doc)`), so comments and the
*    existing formatting of the untouched rules survive.
*
* Nothing here reads the filesystem or the process cwd: the runtime injects
* `exists`, `processCwd`, and the source lists it already computed, which is
* what makes the target choice testable without touching a real host.
* @module dsh-permission-rules/allow-host
*/
/**
* Why a generated rule may legitimately live in a rule file the parser would
* reject: it is not one — every write goes back through the same
* `parseRulesDocument` + `compileRules` gate as a hand edit.
*/
const RULE_REASON_SUFFIX = "(added from the settings page)";
/**
* A DNS-ish host: dot-separated labels of ASCII letters/digits/`-`/`_`, each
* starting and ending with an alphanumeric. Deliberately narrow — the action
* writes an EXACT host, so glob metacharacters (`*`), whitespace, `#`, `:`,
* `[`, quotes and anything else that could make the generated scalar mean
* something other than "this one host" are refused instead of escaped.
*/
const HOSTNAME_SHAPE = /^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?)*$/;
/** Longest a host name (or an IP literal) may be; also bounds the generated rule. */
const MAX_HOST_LENGTH = 253;
/**
* Canonical spelling of a host for the allow action, matching target parsing
* exactly (see `normalizeHost`): lowercase, IPv6 brackets stripped, one
* trailing dot stripped.
* @param host - the host as the block record reported it.
* @returns the canonical spelling.
*/
function normalizeAllowHost(host) {
	return normalizeHost(host);
}
/**
* Whether a normalized host may be written into a rule: a host name or an IP
* literal, nothing else. This is the syntactic half of the action's safety —
* a newline, a `rules:` fragment, a glob, a URL, or a `host:port` authority is
* refused here rather than relying on the YAML emitter to quote it. The IP
* check is `node:net`'s `isIP`, so a `host:port` string (which merely contains
* a colon) is not mistaken for an IPv6 literal.
* @param host - the normalized host.
* @returns true when the host may be allowed.
*/
function isWritableHost(host) {
	if (host.length === 0 || host.length > MAX_HOST_LENGTH) return false;
	if (isIP(host) !== 0) return true;
	return HOSTNAME_SHAPE.test(host);
}
/**
* The `reason` carried by every generated rule. English on purpose: rule
* `reason`s are never translated (they are quoted verbatim in denial messages
* and in the session audit), so a localized reason would make one rule read
* differently per UI language.
* @param host - the allowed host.
* @returns the reason line.
*/
function allowHostReason(host) {
	return `Allow ${host} ${RULE_REASON_SUFFIX}`;
}
/**
* Insert the minimal allow rule for `host` at the HEAD of a rule document.
*
* `inserted: false` (with the input text returned unchanged) means the first
* rule of the file is ALREADY this exact allow — first-match semantics make a
* second copy do nothing, so the caller must not rewrite the file (repeated
* clicks would otherwise pile up duplicate lines in the user's git diff).
*
* @param text - the current file text (empty for a file to be created).
* @param host - the normalized, validated host.
* @returns the text to write plus whether anything was added.
* @throws RuleError when the document cannot be parsed or has no `rules` list.
*/
function insertAllowRule(text, host) {
	const normalized = normalizeAllowHost(host);
	const doc = parseDocument(text);
	if (doc.errors.length > 0) throw new RuleError(`cannot edit the rule file: ${doc.errors[0]?.message ?? "invalid YAML"}`);
	const rule = {
		match: { network: { domains: [normalized] } },
		action: "allow",
		reason: allowHostReason(normalized)
	};
	if (doc.contents === null) {
		doc.set("rules", doc.createNode([rule]));
		return {
			text: String(doc),
			inserted: true
		};
	}
	if (!isMap(doc.contents)) throw new RuleError("cannot edit the rule file: the document root must be a mapping with a \"rules\" list");
	if (!doc.has("rules")) throw new RuleError("cannot edit the rule file: the document has no \"rules\" list");
	const rules = doc.get("rules");
	if (!isSeq(rules)) throw new RuleError("cannot edit the rule file: \"rules\" must be a list");
	if (headAllowHost(rules) === normalized) return {
		text,
		inserted: false
	};
	rules.items.unshift(doc.createNode(rule));
	return {
		text: String(doc),
		inserted: true
	};
}
/**
* The host of the first rule, when that rule is exactly the allow rule this
* action generates: `action: allow`, enabled, and a `match` whose only
* dimension is a single `network.domains` entry. Anything else — a different
* action, a disabled rule, or a rule narrowed by ports/schemes/tools/agents —
* returns undefined, so an existing narrower rule can never make the action
* skip the write that would actually unblock the connection.
* @param rules - the parsed `rules` sequence.
* @returns the normalized head host, or undefined.
*/
function headAllowHost(rules) {
	const first = rules.items[0];
	if (!isMap(first)) return void 0;
	const record = first.toJSON();
	if (typeof record !== "object" || record === null || Array.isArray(record)) return void 0;
	const rule = record;
	if (rule["action"] !== "allow" || rule["enabled"] === false) return void 0;
	const match = rule["match"];
	if (typeof match !== "object" || match === null || Array.isArray(match)) return void 0;
	const dimensions = Object.keys(match);
	if (dimensions.length !== 1 || dimensions[0] !== "network") return void 0;
	const network = match["network"];
	if (typeof network !== "object" || network === null || Array.isArray(network)) return void 0;
	const scopes = Object.keys(network);
	if (scopes.length !== 1 || scopes[0] !== "domains") return void 0;
	const domains = network["domains"];
	if (!Array.isArray(domains) || domains.length !== 1) return void 0;
	const only = domains[0];
	return typeof only === "string" ? normalizeAllowHost(only) : void 0;
}
/**
* The one rule file this action may write for a request: the nearest file of
* the chain that will actually judge the connection.
*
* With a workspace cwd the target is that workspace's project file (the
* absolute `rulesFile` when one is configured), and the cwd must be a
* workspace whose chain is loaded — an unknown cwd is refused instead of being
* turned into a path.
*
* Without one, the order mirrors `resolveUserSources(process.cwd())` exactly,
* so the file written is the file the host chain reads: the absolute
* `rulesFile`, else `<processCwd>/<rulesFile>` when it already exists, else
* the configured fallback, else `<processCwd>/<rulesFile>` (created — the
* host chain picks it up on the next load).
*
* The result must be a known rule source and must never be the built-in
* baseline.
*
* @param input - the injected config, cwd, and source state.
* @returns the absolute path to write.
* @throws RuleError when the request names an unknown workspace or resolves to
*   a path outside the writable set.
*/
function resolveAllowHostTarget(input) {
	const target = input.cwd === null ? hostTarget(input) : workspaceTarget(input, input.cwd);
	if (input.builtinPath !== void 0 && samePath(target, input.builtinPath)) throw new RuleError(`refusing to write ${target}: the built-in ruleset is read-only`);
	if (!input.knownSources.some((source) => samePath(source, target))) throw new RuleError(`refusing to write ${target}: not a known rule source`);
	return target;
}
/** The project file of one workspace (the absolute `rulesFile` when one is configured). */
function projectFile(rulesFile, cwd) {
	return isAbsolute(rulesFile) ? rulesFile : join(cwd, rulesFile);
}
/** The target for a request that named a workspace. */
function workspaceTarget(input, cwd) {
	const owner = input.loadedCwds.find((loaded) => samePath(loaded, cwd));
	if (owner === void 0) throw new RuleError(`refusing to allow for ${JSON.stringify(cwd)}: not a workspace whose rules are loaded`);
	return projectFile(input.rulesFile, owner);
}
/** The target for a host-level (session-less) request — the same order the host chain resolves in. */
function hostTarget(input) {
	if (isAbsolute(input.rulesFile)) return input.rulesFile;
	const project = join(input.processCwd, input.rulesFile);
	if (input.exists(project)) return project;
	const fallback = input.fallbackPath;
	if (fallback === void 0) return project;
	return isAbsolute(fallback) ? fallback : resolve(fallback);
}
/** Path equality as the per-workspace cache key treats it: resolved, and case-folded on Windows. */
function samePath(a, b) {
	const left = resolve(a);
	const right = resolve(b);
	return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}
//#endregion
//#region src/prose.ts
/** Truncate long reasons/descriptions in one-line displays. */
function short(text, limit = 120) {
	return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
const EN = {
	rulesHeader: (count, sources, cwd) => `Permission rules: ${count} rule(s) from ${sources.join(", ")} (workspace ${cwd}).`,
	noRules: (cwd, fallbackNote) => `No permission rules active: no rule file found for workspace ${cwd}${fallbackNote}; the empty rule set passes everything through.`,
	fallbackMissing: " (and the configured fallback path is missing)",
	reloaded: (count, source) => `Reloaded ${count} rule(s) from ${source}.`,
	reloadFailed: (error) => `Reload failed: ${error}. The previous rules are still active.`,
	lastReloadWarning: (error) => `Warning: the last reload failed (${error}); the rules listed above are the previous ones.`,
	degradedRules: (disabled, active) => `Warning: ${disabled} rule(s) could not be loaded and are disabled; the other ${active} rule(s) stay active:`,
	ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : "(unknown file)"}: rule ${index + 1} (disabled): ${message}`,
	reloadDegraded: (active, source, disabled) => `Reloaded ${active} rule(s) from ${source}; ${disabled} rule(s) are disabled by load errors — fix the entries below and run /rules reload:`,
	dryRunNotice: "Dry-run mode (enforce: false): deny/ask hits are audit-logged only — every call is passed through.",
	unknownArg: (arg) => `Unknown /rules argument "${arg}". ${EN.usage}`,
	usage: "Usage: /rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <tool> <json-args>]",
	decisionsHeader: (shown, total) => `Last ${shown} of ${total} permission decision(s) for this session:`,
	noDecisions: "No permission decisions recorded in this session yet.",
	auditDisabledNotice: "Session-log audit is disabled on this host: it cannot safely persist ignorable-marked audit events, which would make sessions unresumable elsewhere (set allowUnmarkedAudit: true to opt back in).",
	doctorHeader: "Permission-rules enforcement status:",
	quotaHeader: "Per-tool call quotas for this session (first matching quota applies):",
	noQuotas: "No quotas configured.",
	profileHeader: "Permission-rules profile for this session:",
	invalidProfile: (name) => `Invalid profile name "${name}": use 1-64 characters from [A-Za-z0-9._-], starting with a letter or digit.`,
	grantHeader: "Permission-rules grants for this session:",
	grantError: (detail) => `Grant failed: ${detail}`,
	invalidDecisionsCount: (arg) => `Invalid decisions count "${arg}": give a positive integer (default 10).`,
	decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
		return `- #${seq} ${action} ${toolName}${ruleIndex === void 0 ? "" : ` (rule ${ruleIndex + 1})`}${dryRun ? outcome === void 0 ? " (dry-run)" : ` (dry-run → ${outcome})` : ""}${reason === void 0 ? "" : `: ${short(reason)}`}`;
	},
	testHit: (tool, ruleIndex, action, reason) => `"${tool}" matches rule ${ruleIndex + 1} (${action}): ${short(reason)}`,
	testNoMatch: (tool) => `"${tool}" matches no rule — the call passes through.`,
	testBadJson: (text) => `Invalid JSON arguments "${text}": the arguments must parse as JSON.`,
	testUnknownFlag: (flag) => `Unknown /rules test flag "${flag}". ${EN.testUsage}`,
	testBadFlag: (flag) => `Invalid /rules test flag "${flag}": expected a value. ${EN.testUsage}`,
	testBadPlatform: (value) => `Unknown platform "${value}" in --platform: expected one of aix, android, darwin, freebsd, linux, openbsd, sunos, win32. ${EN.testUsage}`,
	testUsage: "Usage: /rules test [--cwd <dir>] [--env KEY=VALUE]... [--agent <selector>]... [--platform <name>] <tool> <json-args>, e.g. /rules test bash {\"command\":\"git push origin main\"}",
	unreachableWarning: (numbers) => `Warning: rule${numbers.length > 1 ? "s" : ""} ${numbers.join(", ")} ${numbers.length > 1 ? "are" : "is"} unreachable (shadowed by an earlier catch-all rule).`,
	emptySource: "(no rule file — empty rule set)",
	networkDisabled: "Network policy disabled (network.enabled: false): no proxy, no web-tool mode defaults.",
	networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `Network policy: mode ${mode}${sandboxMode === void 0 ? "" : ` (sandbox preset ${sandboxMode})`}${configuredMode === "auto" ? "" : ` (configured ${configuredMode})`}; proxy ${proxyActive ? `active on 127.0.0.1:${proxyPort}` : "INACTIVE (bind failed — shell network policy is not enforced)"}.`,
	networkBindError: (error) => `Proxy bind failed: ${error}. Shell network access is denied in a restricting mode until the proxy binds; fix network.proxyBind/network.proxyPort (or free the port) and save the network settings to retry.`,
	networkCounters: (denied, askBlocked) => `Blocks: ${denied} denied, ${askBlocked} ask-blocked.`,
	networkUpstream: (mode, http, https, active, chained) => `Upstream: ${mode}${http === null ? "" : ` http ${http}`}${https === null ? "" : ` https ${https}`}${active ? "" : " (inactive)"}, ${chained} chained.`,
	noNetworkBlocks: "No network blocks recorded yet.",
	networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
		return `- ${new Date(time).toISOString()} ${action} ${`${tool}${attributed ? "" : " (unattributed)"}`} → ${`${scheme ?? "?"}://${domain}${port === void 0 ? "" : `:${port}`}`}${matched ? ruleIndex === void 0 ? "" : ` (rule ${ruleIndex + 1})` : " (mode default)"}${reason === void 0 ? "" : `: ${short(reason)}`}`;
	}
};
const ZH = {
	rulesHeader: (count, sources, cwd) => `权限规则：共 ${count} 条，来自 ${sources.join("、")}（工作区 ${cwd}）。`,
	noRules: (cwd, fallbackNote) => `当前没有生效的权限规则：工作区 ${cwd} 未找到规则文件${fallbackNote}；空规则集全部放行。`,
	fallbackMissing: "（且配置的回退路径不存在）",
	reloaded: (count, source) => `已重载 ${count} 条规则，来自 ${source}。`,
	reloadFailed: (error) => `重载失败：${error}。之前的规则仍然生效。`,
	lastReloadWarning: (error) => `警告：上次重载失败（${error}）；以上列出的是之前的规则。`,
	degradedRules: (disabled, active) => `警告：${disabled} 条规则无法加载，已禁用；其余 ${active} 条仍然生效：`,
	ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : "（未知文件）"}：第 ${index + 1} 条（已禁用）：${message}`,
	reloadDegraded: (active, source, disabled) => `已重载 ${active} 条规则，来自 ${source}；另有 ${disabled} 条因加载错误被禁用——请修正下列条目后执行 /rules reload：`,
	dryRunNotice: "干跑模式（enforce: false）：deny/ask 命中仅写入审计日志——所有调用照常透传。",
	unknownArg: (arg) => `未知的 /rules 参数 "${arg}"。${ZH.usage}`,
	usage: "用法：/rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <工具名> <json-参数>]",
	decisionsHeader: (shown, total) => `本会话最近 ${shown}/${total} 条权限裁决：`,
	noDecisions: "本会话还没有记录任何权限裁决。",
	auditDisabledNotice: "本宿主上会话日志审计已停用：其无法安全持久化 ignorable 标记的审计事件，会令会话在其他宿主上无法恢复（设 allowUnmarkedAudit: true 可重新开启）。",
	doctorHeader: "permission-rules 强制执行状态：",
	quotaHeader: "本会话的逐工具调用配额（首个匹配的配额生效）：",
	noQuotas: "未配置任何配额。",
	profileHeader: "本会话的 permission-rules 配置档：",
	invalidProfile: (name) => `配置档名 "${name}" 无效：请使用 1-64 个 [A-Za-z0-9._-] 字符，并以字母或数字开头。`,
	grantHeader: "本会话的 permission-rules 授权：",
	grantError: (detail) => `授权失败：${detail}`,
	invalidDecisionsCount: (arg) => `无效的裁决条数 "${arg}"：请给正整数（默认 10）。`,
	decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
		return `- #${seq} ${action} ${toolName}${ruleIndex === void 0 ? "" : `（规则 ${ruleIndex + 1}）`}${dryRun ? outcome === void 0 ? "（干跑）" : `（干跑 → ${outcome}）` : ""}${reason === void 0 ? "" : `：${short(reason)}`}`;
	},
	testHit: (tool, ruleIndex, action, reason) => `"${tool}" 命中规则 ${ruleIndex + 1}（${action}）：${short(reason)}`,
	testNoMatch: (tool) => `"${tool}" 未命中任何规则——该调用将透传。`,
	testBadJson: (text) => `无效的 JSON 参数 "${text}"：参数必须能被解析为 JSON。`,
	testUnknownFlag: (flag) => `未知的 /rules test 标志 "${flag}"。${ZH.testUsage}`,
	testBadFlag: (flag) => `无效的 /rules test 标志 "${flag}"：缺少取值。${ZH.testUsage}`,
	testBadPlatform: (value) => `未知的平台 "${value}"（--platform）：应为 aix、android、darwin、freebsd、linux、openbsd、sunos、win32 之一。${ZH.testUsage}`,
	testUsage: "用法：/rules test [--cwd <目录>] [--env 键=值]... [--agent <选择器>]... [--platform <平台名>] <工具名> <json-参数>，例如 /rules test bash {\"command\":\"git push origin main\"}",
	unreachableWarning: (numbers) => `警告：规则 ${numbers.join("、")} 不可达（被前面的通配规则遮蔽）。`,
	emptySource: "（无规则文件——空规则集）",
	networkDisabled: "网络策略已停用（network.enabled: false）：无代理、无 web 工具模式默认裁决。",
	networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `网络策略：模式 ${mode}${sandboxMode === void 0 ? "" : `（沙箱预设 ${sandboxMode}）`}${configuredMode === "auto" ? "" : `（显式配置 ${configuredMode}）`}；代理${proxyActive ? `运行于 127.0.0.1:${proxyPort}` : "未激活（绑定失败——shell 网络策略未生效）"}。`,
	networkBindError: (error) => `代理绑定失败：${error}。在限制性模式下，代理恢复前 shell 网络访问一律拒绝；请修正 network.proxyBind/network.proxyPort（或释放端口）后保存网络设置以重试。`,
	networkCounters: (denied, askBlocked) => `拦截：拒绝 ${denied} 次，待审批阻断 ${askBlocked} 次。`,
	networkUpstream: (mode, http, https, active, chained) => `上游：${mode}${http === null ? "" : ` http ${http}`}${https === null ? "" : ` https ${https}`}${active ? "" : "（未生效）"}，已链式 ${chained} 条。`,
	noNetworkBlocks: "尚未记录任何网络拦截。",
	networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
		return `- ${new Date(time).toISOString()} ${action} ${`${tool}${attributed ? "" : "（未归属）"}`} → ${`${scheme ?? "?"}://${domain}${port === void 0 ? "" : `:${port}`}`}${matched ? ruleIndex === void 0 ? "" : `（规则 ${ruleIndex + 1}）` : "（模式默认）"}${reason === void 0 ? "" : `：${short(reason)}`}`;
	}
};
const ES = {
	rulesHeader: (count, sources, cwd) => `Reglas de permiso: ${count} regla(s) desde ${sources.join(", ")} (espacio de trabajo ${cwd}).`,
	noRules: (cwd, fallbackNote) => `No hay reglas de permiso activas: no se encontró archivo de reglas para el espacio de trabajo ${cwd}${fallbackNote}; el conjunto vacío lo permite todo.`,
	fallbackMissing: " (y la ruta de respaldo configurada no existe)",
	reloaded: (count, source) => `Recargadas ${count} regla(s) desde ${source}.`,
	reloadFailed: (error) => `Error de recarga: ${error}. Las reglas anteriores siguen activas.`,
	lastReloadWarning: (error) => `Aviso: la última recarga falló (${error}); las reglas mostradas son las anteriores.`,
	degradedRules: (disabled, active) => `Aviso: ${disabled} regla(s) no se pudieron cargar y están deshabilitadas; las otras ${active} siguen activas:`,
	ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : "(archivo desconocido)"}: regla ${index + 1} (deshabilitada): ${message}`,
	reloadDegraded: (active, source, disabled) => `Recargadas ${active} regla(s) desde ${source}; ${disabled} regla(s) están deshabilitadas por errores de carga — corrige las entradas siguientes y ejecuta /rules reload:`,
	dryRunNotice: "Modo simulación (enforce: false): los aciertos deny/ask solo se registran en auditoría — todas las llamadas pasan.",
	unknownArg: (arg) => `Argumento de /rules desconocido "${arg}". ${ES.usage}`,
	usage: "Uso: /rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <herramienta> <json-args>]",
	decisionsHeader: (shown, total) => `Últimas ${shown} de ${total} decisión(es) de permiso de esta sesión:`,
	noDecisions: "Esta sesión aún no registra decisiones de permiso.",
	auditDisabledNotice: "La auditoría del registro de sesión está desactivada en este host: no puede persistir de forma segura eventos de auditoría marcados como ignorable, lo que haría las sesiones irrecuperables en otros hosts (establece allowUnmarkedAudit: true para reactivarla).",
	doctorHeader: "Estado de aplicación de permission-rules:",
	quotaHeader: "Cuotas por llamada de herramienta para esta sesión (se aplica la primera cuota que coincida):",
	noQuotas: "No hay cuotas configuradas.",
	profileHeader: "Perfil de permission-rules para esta sesión:",
	invalidProfile: (name) => `Nombre de perfil no válido "${name}": usa 1-64 caracteres de [A-Za-z0-9._-], empezando por letra o dígito.`,
	grantHeader: "Concesiones de permission-rules para esta sesión:",
	grantError: (detail) => `No se pudo conceder: ${detail}`,
	invalidDecisionsCount: (arg) => `Cantidad de decisiones inválida "${arg}": indique un entero positivo (por defecto 10).`,
	decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
		return `- #${seq} ${action} ${toolName}${ruleIndex === void 0 ? "" : ` (regla ${ruleIndex + 1})`}${dryRun ? outcome === void 0 ? " (simulación)" : ` (simulación → ${outcome})` : ""}${reason === void 0 ? "" : `: ${short(reason)}`}`;
	},
	testHit: (tool, ruleIndex, action, reason) => `"${tool}" coincide con la regla ${ruleIndex + 1} (${action}): ${short(reason)}`,
	testNoMatch: (tool) => `"${tool}" no coincide con ninguna regla — la llamada pasa sin restricciones.`,
	testBadJson: (text) => `Argumentos JSON inválidos "${text}": los argumentos deben poderse analizar como JSON.`,
	testUnknownFlag: (flag) => `Bandera de /rules test desconocida "${flag}". ${ES.testUsage}`,
	testBadFlag: (flag) => `Bandera de /rules test inválida "${flag}": falta un valor. ${ES.testUsage}`,
	testBadPlatform: (value) => `Plataforma desconocida "${value}" en --platform: se esperaba una de aix, android, darwin, freebsd, linux, openbsd, sunos, win32. ${ES.testUsage}`,
	testUsage: "Uso: /rules test [--cwd <dir>] [--env CLAVE=VALOR]... [--agent <selector>]... [--platform <nombre>] <herramienta> <json-args>, p. ej. /rules test bash {\"command\":\"git push origin main\"}",
	unreachableWarning: (numbers) => `Aviso: ${numbers.length > 1 ? "las reglas" : "la regla"} ${numbers.join(", ")} ${numbers.length > 1 ? "son inalcanzables" : "es inalcanzable"} (tapada por una regla general anterior).`,
	emptySource: "(sin archivo de reglas — conjunto vacío)",
	networkDisabled: "Política de red desactivada (network.enabled: false): sin proxy, sin valores predeterminados de modo para herramientas web.",
	networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `Política de red: modo ${mode}${sandboxMode === void 0 ? "" : ` (preset sandbox ${sandboxMode})`}${configuredMode === "auto" ? "" : ` (configurado ${configuredMode})`}; proxy ${proxyActive ? `activo en 127.0.0.1:${proxyPort}` : "INACTIVO (fallo de bind — la política de red de shell no se aplica)"}.`,
	networkBindError: (error) => `Fallo de bind del proxy: ${error}. En un modo restrictivo el acceso de red del shell se deniega hasta que el proxy se vincule; corrige network.proxyBind/network.proxyPort (o libera el puerto) y guarda la configuración de red para reintentar.`,
	networkCounters: (denied, askBlocked) => `Bloqueos: ${denied} denegados, ${askBlocked} bloqueados por aprobación.`,
	networkUpstream: (mode, http, https, active, chained) => `Upstream: ${mode}${http === null ? "" : ` http ${http}`}${https === null ? "" : ` https ${https}`}${active ? "" : " (inactivo)"}, ${chained} encadenadas.`,
	noNetworkBlocks: "Aún no se han registrado bloqueos de red.",
	networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
		return `- ${new Date(time).toISOString()} ${action} ${`${tool}${attributed ? "" : " (sin atribuir)"}`} → ${`${scheme ?? "?"}://${domain}${port === void 0 ? "" : `:${port}`}`}${matched ? ruleIndex === void 0 ? "" : ` (regla ${ruleIndex + 1})` : " (modo predeterminado)"}${reason === void 0 ? "" : `: ${short(reason)}`}`;
	}
};
const PT = {
	rulesHeader: (count, sources, cwd) => `Regras de permissão: ${count} regra(s) de ${sources.join(", ")} (workspace ${cwd}).`,
	noRules: (cwd, fallbackNote) => `Nenhuma regra de permissão ativa: nenhum arquivo de regras encontrado para o workspace ${cwd}${fallbackNote}; o conjunto vazio permite tudo.`,
	fallbackMissing: " (e o caminho de fallback configurado não existe)",
	reloaded: (count, source) => `Recarregadas ${count} regra(s) de ${source}.`,
	reloadFailed: (error) => `Falha ao recarregar: ${error}. As regras anteriores continuam ativas.`,
	lastReloadWarning: (error) => `Aviso: a última recarga falhou (${error}); as regras listadas são as anteriores.`,
	degradedRules: (disabled, active) => `Aviso: ${disabled} regra(s) não puderam ser carregadas e estão desativadas; as outras ${active} continuam ativas:`,
	ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : "(arquivo desconhecido)"}: regra ${index + 1} (desativada): ${message}`,
	reloadDegraded: (active, source, disabled) => `Recarregadas ${active} regra(s) de ${source}; ${disabled} regra(s) estão desativadas por erros de carregamento — corrija as entradas abaixo e execute /rules reload:`,
	dryRunNotice: "Modo simulação (enforce: false): acertos deny/ask são apenas registrados na auditoria — todas as chamadas passam.",
	unknownArg: (arg) => `Argumento de /rules desconhecido "${arg}". ${PT.usage}`,
	usage: "Uso: /rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <ferramenta> <json-args>]",
	decisionsHeader: (shown, total) => `Últimas ${shown} de ${total} decisão(ões) de permissão desta sessão:`,
	noDecisions: "Esta sessão ainda não registrou decisões de permissão.",
	auditDisabledNotice: "A auditoria do registro da sessão está desativada neste host: ele não consegue persistir com segurança eventos de auditoria marcados como ignorable, o que tornaria as sessões irrecuperáveis em outros hosts (defina allowUnmarkedAudit: true para reativar).",
	doctorHeader: "Estado de aplicação do permission-rules:",
	quotaHeader: "Cotas por chamada de ferramenta nesta sessão (a primeira cota que corresponder é aplicada):",
	noQuotas: "Nenhuma cota configurada.",
	profileHeader: "Perfil do permission-rules para esta sessão:",
	invalidProfile: (name) => `Nome de perfil inválido "${name}": use 1-64 caracteres de [A-Za-z0-9._-], começando por letra ou dígito.`,
	grantHeader: "Concessões de permission-rules para esta sessão:",
	grantError: (detail) => `Falha ao conceder: ${detail}`,
	invalidDecisionsCount: (arg) => `Quantidade de decisões inválida "${arg}": informe um inteiro positivo (padrão 10).`,
	decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
		return `- #${seq} ${action} ${toolName}${ruleIndex === void 0 ? "" : ` (regra ${ruleIndex + 1})`}${dryRun ? outcome === void 0 ? " (simulação)" : ` (simulação → ${outcome})` : ""}${reason === void 0 ? "" : `: ${short(reason)}`}`;
	},
	testHit: (tool, ruleIndex, action, reason) => `"${tool}" corresponde à regra ${ruleIndex + 1} (${action}): ${short(reason)}`,
	testNoMatch: (tool) => `"${tool}" não corresponde a nenhuma regra — a chamada passa livremente.`,
	testBadJson: (text) => `Argumentos JSON inválidos "${text}": os argumentos precisam ser JSON analisável.`,
	testUnknownFlag: (flag) => `Sinalizador de /rules test desconhecido "${flag}". ${PT.testUsage}`,
	testBadFlag: (flag) => `Sinalizador de /rules test inválido "${flag}": falta um valor. ${PT.testUsage}`,
	testBadPlatform: (value) => `Plataforma desconhecida "${value}" em --platform: esperava-se uma de aix, android, darwin, freebsd, linux, openbsd, sunos, win32. ${PT.testUsage}`,
	testUsage: "Uso: /rules test [--cwd <dir>] [--env CHAVE=VALOR]... [--agent <seletor>]... [--platform <nome>] <ferramenta> <json-args>, ex.: /rules test bash {\"command\":\"git push origin main\"}",
	unreachableWarning: (numbers) => `Aviso: ${numbers.length > 1 ? "as regras" : "a regra"} ${numbers.join(", ")} ${numbers.length > 1 ? "são inalcançáveis" : "é inalcançável"} (encoberta por uma regra geral anterior).`,
	emptySource: "(sem arquivo de regras — conjunto vazio)",
	networkDisabled: "Política de rede desativada (network.enabled: false): sem proxy, sem padrões de modo para ferramentas web.",
	networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `Política de rede: modo ${mode}${sandboxMode === void 0 ? "" : ` (preset sandbox ${sandboxMode})`}${configuredMode === "auto" ? "" : ` (configurado ${configuredMode})`}; proxy ${proxyActive ? `ativo em 127.0.0.1:${proxyPort}` : "INATIVO (falha de bind — a política de rede do shell não está ativa)"}.`,
	networkBindError: (error) => `Falha de bind do proxy: ${error}. Em um modo restritivo, o acesso de rede do shell é negado até o proxy vincular; corrija network.proxyBind/network.proxyPort (ou libere a porta) e salve as configurações de rede para tentar novamente.`,
	networkCounters: (denied, askBlocked) => `Bloqueios: ${denied} negados, ${askBlocked} bloqueados por aprovação.`,
	networkUpstream: (mode, http, https, active, chained) => `Upstream: ${mode}${http === null ? "" : ` http ${http}`}${https === null ? "" : ` https ${https}`}${active ? "" : " (inativo)"}, ${chained} encadeadas.`,
	noNetworkBlocks: "Nenhum bloqueio de rede registrado ainda.",
	networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
		return `- ${new Date(time).toISOString()} ${action} ${`${tool}${attributed ? "" : " (não atribuído)"}`} → ${`${scheme ?? "?"}://${domain}${port === void 0 ? "" : `:${port}`}`}${matched ? ruleIndex === void 0 ? "" : ` (regra ${ruleIndex + 1})` : " (modo padrão)"}${reason === void 0 ? "" : `: ${short(reason)}`}`;
	}
};
const HI = {
	rulesHeader: (count, sources, cwd) => `अनुमति नियम: ${count} नियम, स्रोत ${sources.join(", ")} (कार्यक्षेत्र ${cwd})।`,
	noRules: (cwd, fallbackNote) => `कोई अनुमति नियम सक्रिय नहीं: कार्यक्षेत्र ${cwd} के लिए नियम फ़ाइल नहीं मिली${fallbackNote}; खाली नियम-समूह सब कुछ पास कर देता है।`,
	fallbackMissing: " (और कॉन्फ़िगर किया गया फ़ॉलबैक पथ मौजूद नहीं है)",
	reloaded: (count, source) => `${count} नियम पुनः लोड किए गए, स्रोत ${source}।`,
	reloadFailed: (error) => `पुनः लोड विफल: ${error}। पिछले नियम अब भी सक्रिय हैं।`,
	lastReloadWarning: (error) => `चेतावनी: अंतिम पुनः लोड विफल रहा (${error}); ऊपर सूचीबद्ध नियम पिछले वाले हैं।`,
	degradedRules: (disabled, active) => `चेतावनी: ${disabled} नियम लोड नहीं हो सके और अक्षम हैं; शेष ${active} नियम सक्रिय रहते हैं:`,
	ruleIssueLine: (source, index, message) => `- ${source.length > 0 ? source : "(अज्ञात फ़ाइल)"}: नियम ${index + 1} (अक्षम): ${message}`,
	reloadDegraded: (active, source, disabled) => `${source} से ${active} नियम पुनः लोड हुए; ${disabled} नियम लोड त्रुटियों से अक्षम हैं — नीचे दी प्रविष्टियाँ ठीक करें और /rules reload चलाएँ:`,
	dryRunNotice: "ड्राई-रन मोड (enforce: false): deny/ask हिट केवल ऑडिट में दर्ज होते हैं — हर कॉल पास हो जाती है।",
	unknownArg: (arg) => `अज्ञात /rules तर्क "${arg}"। ${HI.usage}`,
	usage: "उपयोग: /rules [list | reload | profile [name|none] | grants | grant <id> | revoke <id> | doctor | quotas | network | decisions [n] | test <टूल> <json-args>]",
	decisionsHeader: (shown, total) => `इस सत्र के अंतिम ${shown}/${total} अनुमति निर्णय:`,
	noDecisions: "इस सत्र में अभी कोई अनुमति निर्णय दर्ज नहीं है।",
	auditDisabledNotice: "इस होस्ट पर सत्र-लॉग ऑडिट अक्षम है: यह ignorable-चिह्नित ऑडिट इवेंट को सुरक्षित रूप से सहेज नहीं सकता, जिससे सत्र अन्य होस्ट पर अप्राप्य हो जाते (पुनः चालू करने के लिए allowUnmarkedAudit: true सेट करें)।",
	doctorHeader: "permission-rules प्रवर्तन स्थिति:",
	quotaHeader: "इस सत्र के लिए प्रति-टूल कॉल कोटा (पहला मेल खाने वाला कोटा लागू होता है):",
	noQuotas: "कोई कोटा कॉन्फ़िगर नहीं है।",
	profileHeader: "इस सत्र के लिए permission-rules प्रोफ़ाइल:",
	invalidProfile: (name) => `अमान्य प्रोफ़ाइल नाम "${name}": [A-Za-z0-9._-] से 1-64 वर्ण उपयोग करें, जो अक्षर या अंक से शुरू हो।`,
	grantHeader: "इस सत्र के permission-rules अनुदान:",
	grantError: (detail) => `अनुदान विफल: ${detail}`,
	invalidDecisionsCount: (arg) => `अमान्य निर्णय-संख्या "${arg}": एक धनात्मक पूर्णांक दें (डिफ़ॉल्ट 10)।`,
	decisionLine: (seq, action, toolName, ruleIndex, reason, dryRun, outcome) => {
		return `- #${seq} ${action} ${toolName}${ruleIndex === void 0 ? "" : ` (नियम ${ruleIndex + 1})`}${dryRun ? outcome === void 0 ? " (ड्राई-रन)" : ` (ड्राई-रन → ${outcome})` : ""}${reason === void 0 ? "" : `: ${short(reason)}`}`;
	},
	testHit: (tool, ruleIndex, action, reason) => `"${tool}" नियम ${ruleIndex + 1} से मेल खाता है (${action}): ${short(reason)}`,
	testNoMatch: (tool) => `"${tool}" किसी नियम से मेल नहीं खाता — कॉल बिना रोक पास होगी।`,
	testBadJson: (text) => `अमान्य JSON तर्क "${text}": तर्क JSON के रूप में पार्स होने चाहिए।`,
	testUnknownFlag: (flag) => `अज्ञात /rules test फ़्लैग "${flag}"। ${HI.testUsage}`,
	testBadFlag: (flag) => `अमान्य /rules test फ़्लैग "${flag}": मान गायब है। ${HI.testUsage}`,
	testBadPlatform: (value) => `अज्ञात प्लेटफ़ॉर्म "${value}" (--platform): aix, android, darwin, freebsd, linux, openbsd, sunos, win32 में से एक अपेक्षित। ${HI.testUsage}`,
	testUsage: "उपयोग: /rules test [--cwd <dir>] [--env KEY=मान]... [--agent <चयनकर्ता>]... [--platform <नाम>] <टूल> <json-args>, जैसे /rules test bash {\"command\":\"git push origin main\"}",
	unreachableWarning: (numbers) => `चेतावनी: नियम ${numbers.join(", ")} अप्राप्य हैं (पहले वाले सर्व-मिलान नियम से ढके हुए)।`,
	emptySource: "(कोई नियम फ़ाइल नहीं — खाली नियम-समूह)",
	networkDisabled: "नेटवर्क नीति अक्षम (network.enabled: false): कोई प्रॉक्सी नहीं, कोई वेब-टूल मोड डिफ़ॉल्ट नहीं।",
	networkHeader: (mode, sandboxMode, configuredMode, proxyActive, proxyPort) => `नेटवर्क नीति: मोड ${mode}${sandboxMode === void 0 ? "" : ` (सैंडबॉक्स प्रीसेट ${sandboxMode})`}${configuredMode === "auto" ? "" : ` (कॉन्फ़िगर किया ${configuredMode})`}; प्रॉक्सी ${proxyActive ? `सक्रिय 127.0.0.1:${proxyPort} पर` : "निष्क्रिय (बाइंड विफल — शेल नेटवर्क नीति लागू नहीं)"}।`,
	networkBindError: (error) => `प्रॉक्सी बाइंड विफल: ${error}. प्रतिबंधक मोड में प्रॉक्सी बाइंड होने तक शेल नेटवर्क पहुँच अस्वीकृत रहती है; network.proxyBind/network.proxyPort ठीक करें (या पोर्ट खाली करें) और पुनः प्रयास के लिए नेटवर्क सेटिंग्स सहेजें।`,
	networkCounters: (denied, askBlocked) => `ब्लॉक: ${denied} अस्वीकृत, ${askBlocked} अनुमोदन-ब्लॉक।`,
	networkUpstream: (mode, http, https, active, chained) => `Upstream: ${mode}${http === null ? "" : ` http ${http}`}${https === null ? "" : ` https ${https}`}${active ? "" : " (निष्क्रिय)"}, ${chained} श्रृंखलित।`,
	noNetworkBlocks: "अभी तक कोई नेटवर्क ब्लॉक दर्ज नहीं हुआ।",
	networkBlockLine: (time, tool, attributed, domain, scheme, port, action, matched, ruleIndex, reason) => {
		return `- ${new Date(time).toISOString()} ${action} ${`${tool}${attributed ? "" : " (असाइन नहीं)"}`} → ${`${scheme ?? "?"}://${domain}${port === void 0 ? "" : `:${port}`}`}${matched ? ruleIndex === void 0 ? "" : ` (नियम ${ruleIndex + 1})` : " (मोड डिफ़ॉल्ट)"}${reason === void 0 ? "" : `: ${short(reason)}`}`;
	}
};
/** The localized prose tables by language. */
const UI_PROSE = {
	en: EN,
	zh: ZH,
	es: ES,
	pt: PT,
	hi: HI
};
/** `describeRule` match-dimension tokens by language. */
const DESCRIBE_TOKENS = {
	en: {
		allTools: "all tools",
		tools: "tools",
		agents: "agents",
		params: "params",
		paths: "paths",
		absolutePaths: "absolute paths",
		effects: "effects",
		profiles: "profiles",
		absent: "absent",
		when: "when",
		platform: "platform",
		host: "host",
		argv: "argv",
		network: "network",
		domains: "domains",
		ips: "ips",
		ports: "ports",
		schemes: "schemes",
		disabled: "disabled",
		tags: "tags",
		src: "src"
	},
	zh: {
		allTools: "全部工具",
		tools: "工具",
		agents: "代理",
		params: "参数",
		paths: "路径",
		absolutePaths: "绝对路径",
		effects: "效果",
		profiles: "配置档",
		absent: "缺省键",
		when: "条件",
		platform: "平台",
		host: "主机",
		argv: "命令",
		network: "网络",
		domains: "域名",
		ips: "IP",
		ports: "端口",
		schemes: "协议",
		disabled: "已禁用",
		tags: "标签",
		src: "来源"
	},
	es: {
		allTools: "todas las herramientas",
		tools: "herramientas",
		agents: "agentes",
		params: "parámetros",
		paths: "rutas",
		absolutePaths: "rutas absolutas",
		effects: "efectos",
		profiles: "perfiles",
		absent: "ausentes",
		when: "cuándo",
		platform: "plataforma",
		host: "host",
		argv: "comando",
		network: "red",
		domains: "dominios",
		ips: "IP",
		ports: "puertos",
		schemes: "esquemas",
		disabled: "deshabilitada",
		tags: "etiquetas",
		src: "origen"
	},
	pt: {
		allTools: "todas as ferramentas",
		tools: "ferramentas",
		agents: "agentes",
		params: "parâmetros",
		paths: "caminhos",
		absolutePaths: "caminhos absolutos",
		effects: "efeitos",
		profiles: "perfis",
		absent: "ausentes",
		when: "quando",
		platform: "plataforma",
		host: "host",
		argv: "comando",
		network: "rede",
		domains: "domínios",
		ips: "IP",
		ports: "portas",
		schemes: "esquemas",
		disabled: "desativada",
		tags: "etiquetas",
		src: "origem"
	},
	hi: {
		allTools: "सभी टूल",
		tools: "टूल",
		agents: "एजेंट",
		params: "पैरामीटर",
		paths: "पथ",
		absolutePaths: "निरपेक्ष पथ",
		effects: "प्रभाव",
		profiles: "प्रोफ़ाइल",
		absent: "अनुपस्थित",
		when: "शर्त",
		platform: "प्लेटफ़ॉर्म",
		host: "होस्ट",
		argv: "कमांड",
		network: "नेटवर्क",
		domains: "डोमेन",
		ips: "IP",
		ports: "पोर्ट",
		schemes: "स्कीम",
		disabled: "अक्षम",
		tags: "टैग",
		src: "स्रोत"
	}
};
//#endregion
//#region src/proxy.ts
/**
* The plugin's built-in local HTTP/CONNECT proxy: the process-level
* network gate for shell subprocess traffic. Bash/pwsh children inherit
* `HTTP(S)_PROXY`/`ALL_PROXY` environment variables pointing here, and the
* proxy adjudicates EVERY connection target against the loaded network
* rules and the active policy mode — the domain decision lives in the
* proxy layer, not in per-command wrappers.
*
* Boundaries (documented in the README): DSH's official `ctx.sandbox`
* enforces FILE effects only, so network interception is entirely this
* plugin's job; the proxy has no session context, so an `ask` decision at
* the proxy layer cannot ride the interactive approval seam — it blocks
* the connection with a structured message and is audit-logged instead
* (web tools get the real approval seam at `tools/pre-execute`).
* @module dsh-permission-rules/proxy
*/
/** Proxy environment variable names the injector sets/restores (uppercase + lowercase for mixed-ecosystem CLIs). */
const PROXY_ENV_NAMES = [
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"ALL_PROXY",
	"http_proxy",
	"https_proxy",
	"all_proxy"
];
/** NO_PROXY names cleared (or preserved) by the injector. */
const NO_PROXY_ENV_NAMES = ["NO_PROXY", "no_proxy"];
/**
* Node's opt-in for its built-in proxy environment support (`fetch`,
* `node:http`, `node:https`). Spawned children inherit it at launch, so
* setting it alongside the proxy names lets a `node` child route through
* this proxy without extra flags. The already-running host process is not
* retroactively affected.
*/
const NODE_ENV_PROXY_NAME = "NODE_USE_ENV_PROXY";
/** How long a chained CONNECT waits for the upstream to answer before it gives up. */
const UPSTREAM_CONNECT_TIMEOUT_MS = 1e4;
/**
* Resolve ambient upstream candidates the way the harness's own proxy policy
* does: the scheme-specific name (lowercase first, blank treated as unset),
* then `ALL_PROXY`, then — for https only — the http name. A value that is not
* a parseable `http(s)://` URL is dropped here; the runtime reports those once.
* @param lookup - reads one environment name (the launch snapshot, or `process.env`).
* @returns the usable candidates, each absent when it is unusable.
*/
function readAmbientProxy(lookup) {
	const pick = (names) => {
		for (const name of names) {
			const value = lookup(name);
			if (value !== void 0 && value.trim().length > 0) return value.trim();
		}
	};
	const usable = (value) => {
		if (value === void 0) return void 0;
		try {
			const parsed = new URL(value);
			return parsed.protocol === "http:" || parsed.protocol === "https:" ? value : void 0;
		} catch {
			return;
		}
	};
	const all = usable(pick(["ALL_PROXY", "all_proxy"]));
	const http = usable(pick(["http_proxy", "HTTP_PROXY"])) ?? all;
	const https = usable(pick(["https_proxy", "HTTPS_PROXY"])) ?? all ?? http;
	return {
		...http === void 0 ? {} : { http },
		...https === void 0 ? {} : { https }
	};
}
/**
* The loggable form of a proxy URL: the password is replaced, everything else
* is kept verbatim. An upstream URL may carry credentials, and a proxy URL is
* printed in warnings, `/rules network` and the settings snapshot, so it must
* never be emitted raw.
* @param value - the configured upstream URL.
* @returns the same URL with its password masked, or the input when unparseable.
*/
function redactProxyUrl(value) {
	try {
		const parsed = new URL(value);
		if (parsed.username === "" && parsed.password === "") return value;
		const user = parsed.username;
		const auth = parsed.password === "" ? `${user}@` : `${user}:***@`;
		return `${parsed.protocol}//${auth}${parsed.host}`;
	} catch {
		return value;
	}
}
/** The `Proxy-Authorization` value for an upstream URL carrying userinfo. */
function proxyAuthorization(url) {
	if (url.username === "" && url.password === "") return void 0;
	const credentials = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
	return `Basic ${Buffer.from(credentials).toString("base64")}`;
}
/**
* The local HTTP/CONNECT policy proxy. Binds on demand (the plugin calls
* {@link start} inside an effect and {@link close} from its disposer);
* every live tunnel socket is tracked and destroyed on close so updates
* and uninstalls leave no orphaned connections.
*/
var NetworkProxy = class {
	options;
	server;
	sockets = /* @__PURE__ */ new Set();
	recent = [];
	stats = {
		denied: 0,
		askBlocked: 0
	};
	actualPort = 0;
	chained = 0;
	constructor(options) {
		this.options = options;
	}
	/** Connections dispatched through the configured upstream since mount. */
	chainedConnections() {
		return this.chained;
	}
	/** The bound port (valid after {@link start} resolves). */
	get port() {
		return this.actualPort;
	}
	/** Deny/ask blocks recorded since mount, newest first (settings-page list). */
	recentBlocks() {
		return this.recent;
	}
	/** Cumulative block counters. */
	blockStats() {
		return { ...this.stats };
	}
	/** Bind the server and return the actual port. */
	start() {
		const server = createServer((req, res) => {
			this.handleRequest(req, res);
		});
		server.on("connect", (req, socket, head) => {
			this.handleConnect(req, socket, head);
		});
		server.on("error", (error) => {
			this.options.logger.warn(`permission-rules: proxy server error: ${String(error)}`);
		});
		this.server = server;
		return new Promise((resolve, reject) => {
			const onError = (error) => {
				server.off("listening", onListening);
				reject(error);
			};
			const onListening = () => {
				server.off("error", onError);
				const address = server.address();
				this.actualPort = address.port;
				resolve(address.port);
			};
			server.once("error", onError);
			server.once("listening", onListening);
			server.listen(this.options.port, this.options.bind);
		});
	}
	/** Stop the server and destroy every tunnel; resolves when sockets are closed. */
	close() {
		const server = this.server;
		this.server = void 0;
		for (const socket of this.sockets) socket.destroy();
		this.sockets.clear();
		if (server === void 0) return Promise.resolve();
		return new Promise((resolve) => {
			server.close(() => resolve());
		});
	}
	/**
	* The upstream one ALLOWED connection may be chained through, or undefined to
	* dial directly. Three vetoes, in order:
	*
	* 1. a loopback target never chains — a proxy outside this host cannot route
	*    its loopback, and the harness's own policy bypasses loopback for the same
	*    reason;
	* 2. an `ips`-scoped decision never chains — chaining hands the hostname to
	*    the upstream, so "the connection lands on an address the rules saw"
	*    (the issue #21 invariant) would stop holding exactly where the rules
	*    cared about the address;
	* 3. no usable upstream for the target's scheme.
	*
	* A blocked connection never reaches this method: it is called only on the
	* `allow` branch, after the decision is final.
	* @param target - the adjudicated target.
	* @param decision - the decision that allowed it.
	* @returns the upstream URL to chain through, or undefined.
	*/
	upstreamRouteFor(target, decision) {
		const ambient = this.options.upstream?.();
		if (ambient === void 0) return void 0;
		if (isLoopbackTarget(target)) return void 0;
		const ipsScope = decision.rule?.source.match.network?.ips;
		if (ipsScope !== void 0 && ipsScope.length > 0) return void 0;
		return (target.scheme ?? "http") === "https" ? ambient.https : ambient.http;
	}
	/**
	* Open a tunnel by asking the upstream for one, and hand back the socket it
	* established. The upstream's own hostname is resolved by the system: it is
	* operator configuration, not agent input, so it takes no part in rule
	* adjudication and is outside the adjudicated-address invariant.
	* @param upstream - the upstream proxy URL.
	* @param authority - the `host:port` to ask for (IPv6 already bracketed).
	* @returns the established tunnel socket.
	*/
	connectViaUpstream(upstream, authority) {
		return new Promise((resolve, reject) => {
			const via = new URL(upstream);
			const send = via.protocol === "https:" ? request$1 : request;
			const headers = { host: authority };
			const auth = proxyAuthorization(via);
			if (auth !== void 0) headers["proxy-authorization"] = auth;
			const req = send({
				host: via.hostname,
				port: via.port === "" ? via.protocol === "https:" ? 443 : 80 : Number(via.port),
				method: "CONNECT",
				path: authority,
				headers
			});
			req.setTimeout(UPSTREAM_CONNECT_TIMEOUT_MS, () => {
				req.destroy(/* @__PURE__ */ new Error("upstream CONNECT timed out"));
			});
			req.on("connect", (response, socket) => {
				const status = response.statusCode ?? 0;
				if (status >= 200 && status < 300) resolve(socket);
				else {
					socket.destroy();
					reject(/* @__PURE__ */ new Error(`upstream answered ${String(status)}`));
				}
			});
			req.on("response", (response) => {
				response.resume();
				reject(/* @__PURE__ */ new Error(`upstream answered ${String(response.statusCode ?? 0)}`));
			});
			req.on("error", reject);
			req.end();
		});
	}
	/** Plain-HTTP proxying: absolute-form requests are adjudicated and forwarded (or blocked with a structured 403). */
	async handleRequest(req, res) {
		const target = parseUrlTarget(req.url ?? "");
		if (target === void 0 || target.scheme === void 0) {
			res.writeHead(404, { "content-type": "text/plain" });
			res.end("permission-rules proxy: only absolute-form proxy requests are served here\n");
			return;
		}
		const { decision, target: adjudicated } = await this.decideWithResolution(target);
		if (decision.action !== "allow") {
			this.recordBlock(decision, target);
			const body = blockMessage(decision);
			res.writeHead(403, {
				"content-type": "text/plain; charset=utf-8",
				"content-length": Buffer.byteLength(body)
			});
			res.end(body);
			return;
		}
		const upstream = new URL(req.url);
		const onResponse = (proxyRes) => {
			res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
			proxyRes.pipe(res);
		};
		const chained = this.upstreamRouteFor(adjudicated, decision);
		let proxyReq;
		if (chained === void 0) {
			const pinned = pinnedAddresses(adjudicated);
			if (pinned.length === 0) {
				this.options.logger.warn(`permission-rules: plain-HTTP upstream refused: no adjudicated address for ${adjudicated.host}`);
				res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
				res.end(`[network: upstream error] no adjudicated address for ${adjudicated.host}\n`);
				return;
			}
			const options = {
				method: req.method,
				headers: req.headers,
				lookup: pinnedLookup(pinned)
			};
			proxyReq = (upstream.protocol === "https:" ? request$1 : request)(upstream, options, onResponse);
		} else {
			const via = new URL(chained);
			const headers = { ...req.headers };
			const auth = proxyAuthorization(via);
			if (auth !== void 0) headers["proxy-authorization"] = auth;
			proxyReq = (via.protocol === "https:" ? request$1 : request)({
				host: via.hostname,
				port: via.port === "" ? via.protocol === "https:" ? 443 : 80 : Number(via.port),
				method: req.method,
				path: req.url,
				headers
			}, onResponse);
			this.chained += 1;
		}
		proxyReq.on("error", (error) => {
			if (!res.headersSent) {
				res.writeHead(502, { "content-type": "text/plain" });
				res.end(`[network: upstream error] ${String(error)}\n`);
			} else res.destroy();
		});
		req.pipe(proxyReq);
	}
	/**
	* Connect to the first adjudicated address that accepts, so the tunnel lands
	* on an address the decision approved. Each candidate is tried in order so a
	* multi-address host does not lose its fallback.
	*
	* A target whose adjudication resolved no address FAILS here instead of
	* dialing the hostname (issue #21): dialing the name would be a second DNS
	* resolution — the answer could differ from the one the rules were evaluated
	* against — and it is the one remaining path where Node's happy-eyeballs
	* race applies, with its 250 ms `autoSelectFamilyAttemptTimeout` default
	* that kills any endpoint further away than that. Dialing an already-
	* resolved literal skips that algorithm entirely (net.js connects an IP
	* without a lookup), so the tunnel only ever reaches an adjudicated
	* address; the client's retry resolves and adjudicates again.
	*/
	async connectUpstream(target, port) {
		const pinned = pinnedAddresses(target);
		if (pinned.length === 0) throw new Error(`no adjudicated address for ${target.host}`);
		let lastError;
		for (const address of pinned) try {
			return await new Promise((resolve, reject) => {
				const socket = connect(port, address);
				socket.once("connect", () => resolve(socket));
				socket.once("error", (error) => {
					socket.destroy();
					reject(error instanceof Error ? error : new Error(String(error)));
				});
			});
		} catch (error) {
			lastError = error;
		}
		throw lastError instanceof Error ? lastError : /* @__PURE__ */ new Error("no adjudicated address accepted the connection");
	}
	/** CONNECT tunneling (HTTPS and friends): adjudicate, then either 403 or an established TCP tunnel. */
	async handleConnect(req, socket, head) {
		const tunnelHolder = {};
		socket.on("error", (error) => {
			this.options.logger.warn(`permission-rules: CONNECT socket error: ${String(error)}`);
			tunnelHolder.tunnel?.destroy();
			socket.destroy();
		});
		const target = connectTarget(req.url ?? "");
		if (target === void 0) {
			socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
			return;
		}
		const { decision, target: adjudicated } = await this.decideWithResolution(target);
		if (decision.action !== "allow") {
			this.recordBlock(decision, target);
			const body = blockMessage(decision);
			socket.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
			return;
		}
		let tunnel;
		const chained = this.upstreamRouteFor(adjudicated, decision);
		try {
			tunnel = chained === void 0 ? await this.connectUpstream(adjudicated, target.port ?? 443) : await this.connectViaUpstream(chained, target.host.includes(":") ? `[${target.host}]:${String(target.port ?? 443)}` : `${target.host}:${String(target.port ?? 443)}`);
			if (chained !== void 0) this.chained += 1;
		} catch (error) {
			this.options.logger.warn(`permission-rules: upstream connect failed for ${target.host}: ${String(error)}${chained === void 0 ? "" : ` (via ${redactProxyUrl(chained)})`}`);
			socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
			return;
		}
		tunnelHolder.tunnel = tunnel;
		this.sockets.add(socket);
		this.sockets.add(tunnel);
		const cleanup = () => {
			this.sockets.delete(socket);
			this.sockets.delete(tunnel);
		};
		socket.on("close", cleanup);
		tunnel.on("close", cleanup);
		tunnel.on("error", () => socket.destroy());
		socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
		if (head.length > 0) tunnel.write(head);
		tunnel.pipe(socket);
		socket.pipe(tunnel);
	}
	/** Resolve a hostname once so `ips`-scoped rules see the real addresses, then decide. */
	async decideWithResolution(target) {
		if (!isIpLiteral(target.host)) try {
			const resolved = (await lookup(target.host, {
				all: true,
				verbatim: true
			})).map((entry) => entry.address);
			if (resolved.length > 0) {
				const effective = {
					...target,
					ips: [...target.ips, ...resolved]
				};
				return {
					decision: await this.options.decide(effective),
					target: effective
				};
			}
		} catch {}
		return {
			decision: await this.options.decide(target),
			target
		};
	}
	/** Record a block: counters, recent ring, and the runtime hook (logger + session audit). */
	recordBlock(decision, target) {
		const attribution = this.options.attribution?.();
		const cwd = attribution?.agent?.session.header.cwd;
		const record = {
			time: Date.now(),
			tool: attribution?.tool ?? "subprocess",
			attributed: attribution !== void 0,
			...attribution?.callId !== void 0 ? { callId: attribution.callId } : {},
			domain: target.host,
			...target.scheme !== void 0 ? { scheme: target.scheme } : {},
			...target.port !== void 0 ? { port: target.port } : {},
			action: decision.action === "ask" ? "ask" : "deny",
			mode: decision.mode,
			matched: decision.matched,
			source: decision.source ?? "",
			...decision.ruleIndex !== void 0 ? { ruleIndex: decision.ruleIndex } : {},
			...decision.reason !== void 0 ? { reason: decision.reason } : decision.rule !== void 0 ? { reason: decision.rule.reason } : {},
			...cwd !== void 0 ? { cwd } : {},
			...attribution?.toolName !== void 0 ? { toolName: attribution.toolName } : {},
			...attribution?.toolArgs !== void 0 ? { toolArgs: attribution.toolArgs } : {},
			...attribution?.sessionTitle !== void 0 ? { sessionTitle: attribution.sessionTitle } : {}
		};
		if (record.action === "deny") this.stats.denied += 1;
		else this.stats.askBlocked += 1;
		this.recent.unshift(record);
		if (this.recent.length > this.options.maxRecent) this.recent.length = this.options.maxRecent;
		this.options.logger.warn(`permission-rules: network ${record.action === "deny" ? "denied" : "ask-blocked"} ${target.scheme ?? "?"}://${target.host}${target.port !== void 0 ? `:${target.port}` : ""} (mode ${decision.mode}${decision.matched ? `, rule ${(decision.ruleIndex ?? 0) + 1}` : ", mode default"})`);
		try {
			this.options.onBlock?.(record, attribution);
		} catch (error) {
			this.options.logger.warn(`permission-rules: network block hook failed: ${String(error)}`);
		}
	}
};
/** Parse a CONNECT authority (`host:port`) into an https target with an explicit port. */
function connectTarget(authority) {
	const colon = authority.lastIndexOf(":");
	if (colon <= 0) return void 0;
	const host = authority.slice(0, colon).replace(/^\[|\]$/g, "").toLowerCase().replace(/\.+$/, "");
	const port = Number(authority.slice(colon + 1));
	if (host.length === 0 || !Number.isInteger(port) || port < 1 || port > 65535) return void 0;
	return {
		scheme: "https",
		host,
		port,
		ips: isIpLiteral(host) ? [host] : [],
		tunnel: true
	};
}
/**
* The literal addresses a connection may use — everything the decision was
* made on. Returning them keeps the connection on an adjudicated address
* instead of letting a second DNS lookup pick a different one.
* @param target - the adjudicated target.
* @returns the adjudicated literal addresses, in decision order.
*/
function pinnedAddresses(target) {
	return target.ips.filter((candidate) => isIpLiteral(candidate));
}
/**
* A `lookup` that answers from the adjudicated address list without a second
* DNS query. Node's happy-eyeballs path asks with `all: true` and tries the
* returned addresses in order, so a multi-address host keeps its fallbacks.
* @param addresses - the adjudicated literal addresses.
* @returns the lookup function handed to `http(s).request`.
*/
function pinnedLookup(addresses) {
	const resolved = addresses.map((address) => ({
		address,
		family: address.includes(":") ? 6 : 4
	}));
	return (_hostname, options, callback) => {
		if (options.all === true) callback(null, resolved);
		else callback(null, resolved[0].address, resolved[0].family);
	};
}
/**
* Inject the proxy environment variables for subprocesses and return a
* disposer restoring every previous value exactly (so updates and
* uninstalls leave the host environment untouched). `noProxy: 'clear'`
* empties NO_PROXY so the policy cannot be bypassed through ambient
* exclusions; `preserve` keeps ambient values.
*
* The snapshot pass covers EVERY name BEFORE any write: on Windows
* `process.env` is case-insensitive, so the uppercase/lowercase spellings
* share one variable — writing `HTTP_PROXY` mid-loop would otherwise
* poison the later snapshot of `http_proxy` and make the restore write
* the proxy address back over the original.
* @param port - the bound proxy port.
* @param noProxy - the configured NO_PROXY handling.
* @returns the restore disposer.
*/
function injectProxyEnv(port, noProxy) {
	const previous = /* @__PURE__ */ new Map();
	const previousNodeUseEnvProxy = process.env[NODE_ENV_PROXY_NAME];
	const value = `http://127.0.0.1:${port}`;
	for (const name of PROXY_ENV_NAMES) previous.set(name, process.env[name]);
	if (noProxy === "clear") for (const name of NO_PROXY_ENV_NAMES) previous.set(name, process.env[name]);
	for (const name of PROXY_ENV_NAMES) process.env[name] = value;
	process.env[NODE_ENV_PROXY_NAME] = "1";
	if (noProxy === "clear") for (const name of NO_PROXY_ENV_NAMES) process.env[name] = "";
	return () => {
		for (const name of PROXY_ENV_NAMES) {
			const old = previous.get(name);
			if (old === void 0) delete process.env[name];
			else process.env[name] = old;
		}
		if (previousNodeUseEnvProxy === void 0) delete process.env[NODE_ENV_PROXY_NAME];
		else process.env[NODE_ENV_PROXY_NAME] = previousNodeUseEnvProxy;
		if (noProxy === "clear") for (const name of NO_PROXY_ENV_NAMES) {
			const old = previous.get(name);
			if (old === void 0) delete process.env[name];
			else process.env[name] = old;
		}
	};
}
//#endregion
//#region src/remote-service.ts
/**
* The settings-page Remote service: exposes the `permissionRules` Typert
* namespace (network snapshot + rule-file read/save/reload) to the
* browser half. All state lives in the {@link PermissionRulesRuntime}
* this service delegates to; the service itself only bridges the wire
* vocabulary. The rule editor only ever touches KNOWN rule sources —
* arbitrary paths are refused by the runtime.
* @module dsh-permission-rules/remote-service
*/
/**
* The Typert Remote service behind the settings page. Registered through
* `ctx.plugin(PermissionRulesRemoteService, { runtime })` in
* {@link apply}; the typert gateway binds its public methods to the
* invocation descriptors in `./wire.ts`.
*/
var PermissionRulesRemoteService = class extends TypertRemoteService {
	config;
	static inject = [];
	constructor(ctx, config) {
		super(ctx, "permissionRules");
		this.config = config;
	}
	/** The settings-page snapshot: mode mapping, proxy liveness, counters, recent blocks, editable rule sources. */
	networkStatus() {
		const snapshot = this.config.runtime.networkSnapshot();
		const sources = this.config.runtime.knownRuleSources().map((path) => {
			const owner = this.config.runtime.sourceOwner(path);
			return {
				path,
				exists: existsSync(path),
				cwd: owner ?? null
			};
		});
		return {
			enabled: snapshot.enabled,
			mode: snapshot.mode,
			configuredMode: snapshot.configuredMode,
			sandboxMode: snapshot.sandboxMode ?? null,
			proxyPort: snapshot.proxyPort,
			proxyActive: snapshot.proxyActive,
			proxyError: snapshot.proxyError ?? null,
			denied: snapshot.denied,
			askBlocked: snapshot.askBlocked,
			recent: snapshot.recent.map((block) => ({
				time: block.time,
				tool: block.tool,
				attributed: block.attributed,
				domain: block.domain,
				scheme: block.scheme ?? null,
				port: block.port ?? null,
				action: block.action,
				mode: block.mode,
				matched: block.matched,
				source: block.source,
				ruleIndex: block.ruleIndex ?? null,
				reason: block.reason ?? null,
				cwd: block.cwd ?? null
			})),
			sources,
			allowHostAction: snapshot.allowHostAction,
			upstream: {
				mode: snapshot.upstream.mode,
				http: snapshot.upstream.http,
				https: snapshot.upstream.https,
				active: snapshot.upstream.active,
				chained: snapshot.upstream.chained
			}
		};
	}
	/** Read one known rule file for the editor. */
	rulesRead(path) {
		const result = this.config.runtime.readRuleFile(path);
		return {
			path: result.path,
			exists: result.exists,
			text: result.text,
			error: result.error ?? null
		};
	}
	/** Validate and write one known rule file; invalid edits are rejected before anything touches disk. */
	rulesSave(path, text) {
		const result = this.config.runtime.saveRuleFile(path, text);
		return {
			ok: result.ok,
			error: result.error ?? null,
			reloaded: result.reloaded ?? null
		};
	}
	/** Re-read every cached workspace chain (after an external edit). */
	reload() {
		try {
			this.config.runtime.reloadAll();
			return {
				ok: true,
				error: null
			};
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : String(error)
			};
		}
	}
	/**
	* Write one minimal allow rule for a blocked host into the nearest
	* effective rule file (the settings page's per-block action). The runtime
	* owns the whole decision — which file, index 0, the validation gate, the
	* reload — and never throws; the try/catch is the same containment
	* `reload()` uses so the page always receives a well-formed result.
	*/
	allowHost(request) {
		try {
			return this.config.runtime.allowHost(request);
		} catch (error) {
			return {
				ok: false,
				path: null,
				created: false,
				reloaded: 0,
				outcome: null,
				alreadyAllowed: false,
				error: error instanceof Error ? error.message : String(error)
			};
		}
	}
};
//#endregion
//#region src/settings.ts
/**
* Point the runtime's live config source at the Loader's references and
* register this instance's settings-page policy.
* @param ctx - the plugin context.
* @param runtime - the runtime whose config source follows the references.
* @param config - the Loader-delivered live config (references to the entry's values).
*/
function attachSettingsSection(ctx, runtime, config) {
	ctx.inject(["settings"], (scope) => {
		if (!isFiberLive(ctx) || !isFiberLive(scope)) return;
		const settings = scope.get("settings");
		if (settings?.configure === void 0) return;
		registerSafeEffect(scope, () => settings.configure({ auto: false }, ctx.fiber));
	});
	runtime.setConfigSource(() => resolveConfig(config));
	let previous = resolveConfig(config);
	ctx.on("loader/volatile-update", () => {
		if (!isFiberLive(ctx)) return;
		let next;
		try {
			next = resolveConfig(config);
		} catch (error) {
			ctx.logger.warn(`permission-rules: live config update is not usable: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
		const rebind = next.network.proxyPort !== previous.network.proxyPort || next.network.proxyBind !== previous.network.proxyBind || next.network.injectEnv !== previous.network.injectEnv || next.network.noProxy !== previous.network.noProxy;
		previous = next;
		if (rebind) runtime.onNetworkConfigChanged();
	});
}
//#endregion
//#region src/events.ts
/**
* Whether an `append` call actually honored the `ignorable` marker: the
* logged event returned by the host carries `ignorable === true` on
* marker-aware builds and nothing on pre-marker builds. `false` (or any
* non-event return) means the host dropped the marker and the event landed
* unmarked — the runtime then degrades instead of polluting further logs.
* @param result - the return value of the audit append.
* @returns true only when the marker is present on the returned envelope.
*/
function isMarkedAuditEvent(result) {
	return typeof result === "object" && result !== null && result.ignorable === true;
}
//#endregion
//#region src/plugin-record.ts
/**
* 0.3.x audit bridge: write audit rows as ignorable plugin records.
*
* On 0.3.x prereleases the legacy `Session.append(type, data, { ignorable })`
* surface drops the options bag, so audit rows would land unmarked and make
* the session unresumable on strict readers. DSH 0.3.x exports
* `appendPluginRecord(session, 'plugin:<scope>/<name>', data)` from
* `@deepseek-ai/dsh-session-store`; the host marks the committed record
* `ignorable: true` and accepts the `plugin:` namespace.
*
* This bridge is used only on hosts whose session version is at least
* `0.3.0-rc.2` (the line verified against this API). Older hosts keep the
* legacy append path and its existing capability detection.
* @module dsh-permission-rules/plugin-record
*/
/** Plugin-record prefix owned by this package. */
const PLUGIN_RECORD_PREFIX = "plugin:dsh-permission-rules/";
let cached;
/**
* Resolve the host's `appendPluginRecord` once. The peer may be hoisted next
* to the plugin or resolvable from the running entrypoint; try both, and
* prefer `@deepseek-ai/dsh-session-store` (0.3.x) before the older
* `@deepseek-ai/dsh-session` location.
*/
function loadAppendPluginRecord() {
	if (cached !== void 0) return cached;
	cached = null;
	const candidates = [import.meta.url];
	const entry = process.argv[1];
	if (entry !== void 0) candidates.push(entry);
	for (const candidate of candidates) for (const specifier of ["@deepseek-ai/dsh-session-store", "@deepseek-ai/dsh-session"]) try {
		const mod = createRequire(candidate)(specifier);
		if (typeof mod.appendPluginRecord === "function") {
			cached = mod.appendPluginRecord;
			return cached;
		}
	} catch {}
	return cached;
}
function parseVersion(version) {
	const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version);
	if (match === null) return null;
	const prerelease = match[4] === void 0 ? [] : match[4].split(".").map((part) => /^\d+$/.test(part) ? Number(part) : part);
	return {
		major: Number(match[1]),
		minor: Number(match[2]),
		patch: Number(match[3]),
		prerelease
	};
}
function comparePrerelease(a, b) {
	if (a.length === 0 && b.length === 0) return 0;
	if (a.length === 0) return 1;
	if (b.length === 0) return -1;
	const length = Math.max(a.length, b.length);
	for (let index = 0; index < length; index += 1) {
		const left = a[index];
		const right = b[index];
		if (left === void 0) return -1;
		if (right === void 0) return 1;
		if (left === right) continue;
		if (typeof left === "number" && typeof right === "number") return left < right ? -1 : 1;
		if (typeof left === "number") return -1;
		if (typeof right === "number") return 1;
		return left < right ? -1 : 1;
	}
	return 0;
}
/** Compare two dotted numeric versions (with optional semver prerelease). */
function compareVersions(a, b) {
	const left = parseVersion(a);
	const right = parseVersion(b);
	if (left === null || right === null) return null;
	for (const key of [
		"major",
		"minor",
		"patch"
	]) if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
	return comparePrerelease(left.prerelease, right.prerelease);
}
/**
* Whether a host session version is known to expose and accept the
* 0.3.x plugin-record audit path. `null` (unresolvable peer) is false so the
* existing capability detection remains authoritative.
*/
function supportsPluginRecordAudit(version) {
	if (version === null) return false;
	const comparison = compareVersions(version, "0.3.0-rc.2");
	return comparison !== null && comparison >= 0;
}
//#endregion
//#region src/policy-files.ts
/**
* Self-protection for the permission policy's own files.
*
* An agent must not be able to widen its own policy by editing the rules
* that govern it. This module is the tool-layer half of that invariant: it
* checks whether a pending call targets a known rule file, the immediate
* directory that would have to be removed to delete it, or a command that
* names one of those paths. It is deliberately conservative and lexical —
* the plugin is not a kernel and cannot see a same-user process that
* constructs a path without naming it — but it closes the direct write,
* edit, patch, delete, and shell-command paths an agent actually uses.
*
* The read-only tool names are allowed so an agent may inspect the policy;
* the settings RPC is a user surface and never passes through this check.
* @module dsh-permission-rules/policy-files
*/
/** Built-in tools whose only effect on a path is reading it. */
const READ_ONLY_TOOLS = /* @__PURE__ */ new Set([
	"read",
	"read_image",
	"glob",
	"grep"
]);
/** Tools whose string arguments are raw code or patch text, not just path fields. */
const RAW_PATH_TOOLS = /* @__PURE__ */ new Set([
	"bash",
	"pwsh",
	"apply_patch"
]);
/** Canonical spelling used for path comparisons (symlinks resolved when present). */
function canonicalPath(path) {
	const resolved = resolve(path);
	try {
		const real = realpathSync.native(resolved);
		return process.platform === "win32" ? real.toLowerCase() : real;
	} catch {
		return process.platform === "win32" ? resolved.toLowerCase() : resolved;
	}
}
/** Strip trailing separators from a comparison key. */
function trimKey(path) {
	const trimmed = path.replace(/[\\/]+$/u, "");
	return trimmed.length === 0 ? path : trimmed;
}
/** Normalize a display spelling for a raw substring check. */
function displayPath(path) {
	return path.replaceAll("\\", "/").replace(/\/+/gu, "/");
}
/** Recursively collect string values from tool arguments (depth-bounded). */
function collectStrings(value, out, depth = 0) {
	if (depth > 12) return;
	if (typeof value === "string") {
		out.push(value);
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) collectStrings(item, out, depth + 1);
		return;
	}
	if (typeof value === "object" && value !== null) for (const item of Object.values(value)) collectStrings(item, out, depth + 1);
}
/** Resolve one argument token to the host path it names, or undefined for a non-path token. */
function targetPath(cwd, token) {
	if (token.length === 0 || token.includes("\0")) return void 0;
	const equals = token.indexOf("=");
	const value = equals > 0 && !token.slice(0, equals).includes("/") ? token.slice(equals + 1) : token;
	if (value.length === 0) return void 0;
	try {
		return canonicalPath(isAbsolute(value) ? value : resolve(cwd, value));
	} catch {
		return;
	}
}
/**
* Whether one pending tool call names or mutates a protected policy file.
* @param toolName - the pending tool's name.
* @param args - the pending parsed arguments.
* @param cwd - the calling session's workspace root.
* @param protectedPaths - absolute policy-file paths known to the runtime.
* @returns true when the call must be refused for policy self-protection.
*/
function touchesProtectedPolicyFile(toolName, args, cwd, protectedPaths) {
	if (READ_ONLY_TOOLS.has(toolName) || protectedPaths.length === 0) return false;
	const protectedFiles = [...new Set(protectedPaths.map((path) => canonicalPath(path)))];
	if (protectedFiles.length === 0) return false;
	const protectedTargets = /* @__PURE__ */ new Set();
	for (const file of protectedFiles) {
		protectedTargets.add(trimKey(file));
		const parent = canonicalPath(dirname(file));
		if (basename(parent).startsWith(".") && trimKey(parent) !== trimKey(canonicalPath(cwd))) protectedTargets.add(trimKey(parent));
	}
	const record = typeof args === "object" && args !== null && !Array.isArray(args) ? args : void 0;
	const tokens = [];
	if (record !== void 0) {
		tokens.push(...extractPathCandidates(record));
		for (const text of extractCommandCandidates(record)) for (const command of expandShellCommand(text)) tokens.push(...command.args, ...command.redirects);
	}
	for (const token of tokens) {
		const target = targetPath(cwd, token);
		if (target !== void 0 && protectedTargets.has(trimKey(target))) return true;
	}
	if (RAW_PATH_TOOLS.has(toolName) || isShellTool(toolName)) {
		const strings = [];
		collectStrings(args, strings);
		const protectedDisplays = [];
		for (const file of protectedFiles) {
			protectedDisplays.push(displayPath(file));
			const rel = relative(cwd, file);
			if (rel.length > 0) protectedDisplays.push(displayPath(rel));
			const parent = dirname(file);
			if (basename(parent).startsWith(".") && trimKey(parent) !== trimKey(canonicalPath(cwd))) {
				protectedDisplays.push(displayPath(parent));
				const parentRel = relative(cwd, parent);
				if (parentRel.length > 0) protectedDisplays.push(displayPath(parentRel));
			}
		}
		const needles = [...new Set(protectedDisplays.filter((path) => path.length > 0 && path !== "."))];
		for (const text of strings) {
			const normalized = displayPath(text);
			for (const needle of needles) if (normalized.includes(needle)) return true;
		}
	}
	return false;
}
//#endregion
//#region src/policy-lint.ts
/** Nested-quantifier heuristic for catastrophic backtracking risk (e.g. `(a+)+`, `(.*)*`). */
const NESTED_QUANTIFIER_RE = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/u;
/** Whether a compiled rule has no narrowing match constraints (matches every tool call). */
function isUnrestrictedRule(rule) {
	const m = rule.source.match;
	return (m.tools.length === 0 || m.tools.every((tool) => tool === "*" || tool === "**")) && Object.keys(m.params).length === 0 && m.paths.length === 0 && (m.absolutePaths === void 0 || m.absolutePaths.length === 0) && (m.effects === void 0 || m.effects.length === 0) && (m.profiles === void 0 || m.profiles.length === 0) && m.absent.length === 0 && m.agents.length === 0 && Object.keys(m.when.env).length === 0 && (m.when.platform === void 0 || m.when.platform.length === 0) && rule.network === void 0 && rule.argv === void 0;
}
/** Extract raw pattern strings from a compiled rule to scan for ReDoS-prone regexes. */
function collectRegexPatterns(rule) {
	const m = rule.source.match;
	const patterns = [];
	for (const list of Object.values(m.params)) for (const pattern of list) patterns.push(pattern);
	for (const pattern of m.paths) patterns.push(pattern);
	for (const pattern of m.absolutePaths ?? []) patterns.push(pattern);
	return patterns;
}
/**
* Statically lint an ordered list of compiled permission rules.
* @param rules - the active compiled rules in evaluation order.
* @returns all warnings and errors found.
*/
function lintRules(rules) {
	const findings = [];
	const seenIds = /* @__PURE__ */ new Map();
	let firstUnrestrictedNumber;
	for (let index = 0; index < rules.length; index += 1) {
		const rule = rules[index];
		const ruleNumber = index + 1;
		if (!rule.enabled) continue;
		const previousNumber = seenIds.get(rule.ruleId);
		if (previousNumber !== void 0) findings.push({
			severity: "error",
			code: "duplicate-id",
			ruleNumber,
			ruleId: rule.ruleId,
			message: `Rule #${ruleNumber} shares duplicate id "${rule.ruleId}" with rule #${previousNumber}.`
		});
		else seenIds.set(rule.ruleId, ruleNumber);
		if (firstUnrestrictedNumber !== void 0) findings.push({
			severity: "warning",
			code: "shadowed-rule",
			ruleNumber,
			ruleId: rule.ruleId,
			message: `Rule #${ruleNumber} (${rule.action}) is shadowed by unrestricted earlier rule #${firstUnrestrictedNumber}.`
		});
		if (isUnrestrictedRule(rule)) {
			if (firstUnrestrictedNumber === void 0) firstUnrestrictedNumber = ruleNumber;
			if (rule.action === "allow") findings.push({
				severity: "warning",
				code: "broad-allow",
				ruleNumber,
				ruleId: rule.ruleId,
				message: `Rule #${ruleNumber} is an unrestricted wildcard allow rule; narrow tools, paths, or params.`
			});
		}
		for (const pattern of collectRegexPatterns(rule)) {
			const stripped = pattern.startsWith("!") ? pattern.slice(1) : pattern;
			if (NESTED_QUANTIFIER_RE.test(stripped)) findings.push({
				severity: "warning",
				code: "redos-risk",
				ruleNumber,
				ruleId: rule.ruleId,
				message: `Rule #${ruleNumber} contains a nested-quantifier pattern (${JSON.stringify(pattern)}) that may suffer ReDoS backtracking.`
			});
		}
	}
	return findings;
}
/**
* Format lint findings into a concise human-readable `/rules lint` summary.
* @param findings - findings returned by {@link lintRules}.
* @param ruleCount - total number of active rules inspected.
* @returns formatted report text.
*/
function formatRuleLintReport(findings, ruleCount) {
	if (findings.length === 0) return `Lint OK: ${ruleCount} rule(s) inspected, 0 issues found.`;
	const errors = findings.filter((item) => item.severity === "error").length;
	const warnings = findings.length - errors;
	return [`Lint found ${findings.length} issue(s) across ${ruleCount} rule(s) (${errors} error(s), ${warnings} warning(s)):`, ...findings.map((item) => `- [${item.severity.toUpperCase()}][${item.code}] #${item.ruleNumber}: ${item.message}`)].join("\n");
}
//#endregion
//#region src/redaction.ts
/**
* Best-effort secret redaction for operator-facing command excerpts.
*
* The network block ring and settings page are useful precisely because
* they show the command that caused a block. They must not become a second
* leak of the credential the command carried. This is deliberately
* pattern-based and not a data-loss-prevention engine.
* @module dsh-permission-rules/redaction
*/
const PATTERNS = [
	{
		re: /\b(https?:\/\/[^\s/:@]+):([^\s/@]+)@/gi,
		replacement: "$1:***@"
	},
	{
		re: /\b(Authorization\s*:\s*(?:Bearer|Basic))\s+[^\s"']+/gi,
		replacement: "$1 ***"
	},
	{
		re: /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
		replacement: "$1 ***"
	},
	{
		re: /\b(Basic)\s+[A-Za-z0-9+/=]{8,}/gi,
		replacement: "$1 ***"
	},
	{
		re: /\b[A-Za-z0-9_-]*bearer-[A-Za-z0-9._~+/-]{6,}/gi,
		replacement: "***"
	},
	{
		re: /(\b[\w-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret)\b["']?)(\s*[=:]\s*)(["'][^"']*["']|[^\s;&,}]+)/gi,
		replacement: "$1$2***"
	},
	{
		re: /\bAKIA[0-9A-Z]{16}\b/g,
		replacement: "AKIA***"
	},
	{
		re: /\b(?:gh[pousr]_[A-Za-z0-9_]{12,})\b/g,
		replacement: "gh***"
	},
	{
		re: /\bsk-[A-Za-z0-9_-]{12,}\b/g,
		replacement: "sk-***"
	},
	{
		re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
		replacement: "xox***"
	}
];
/**
* Mask common credential spellings in a command excerpt.
* @param text - the raw command or argument excerpt.
* @returns the same text with recognized credential values replaced by `***`.
*/
function redactSecrets(text) {
	let out = text;
	for (const { re, replacement } of PATTERNS) out = out.replace(re, replacement);
	return out;
}
//#endregion
//#region src/import-claude-settings.ts
/**
* Compile Claude Code `.claude/settings.json` declarative permission entries
* (`permissions.deny`, `permissions.ask`, `permissions.allow`) into a valid
* `dsh-permission-rules` `.dsh/rules.yaml` document.
*
* Key invariants:
* - Brace globs (`{a,b}`) are expanded into separate conservative globs before
*   emission because {@link compileGlob} intentionally treats `{`/`}` as
*   literals to prevent ReDoS.
* - Precedence is preserved strictly as `deny` -> `ask` -> `allow`.
* - Policy file writes are strictly user-initiated (dry-run by default) so the
*   agent-facing self-protection invariant in `policy-files.ts` stays intact.
* @module dsh-permission-rules/import-claude-settings
*/
/** Maximum number of brace-glob expansions allowed per pattern. */
const DEFAULT_MAX_BRACE_EXPANSIONS = 32;
/** Conservative star cap enforced on compiled globs. */
const COMPILED_GLOB_MAX_STARS = 8;
/**
* Expand brace alternation patterns like `**\/*.{env,pem}` into separate globs.
* Supports nested braces up to `maxExpansions` total outputs.
*/
function expandBraceGlob(pattern, maxExpansions = DEFAULT_MAX_BRACE_EXPANSIONS) {
	const open = findTopLevelOpenBrace(pattern);
	if (open < 0) {
		if (hasUnescapedCloseBrace(pattern)) throw new TypeError(`pattern ${JSON.stringify(pattern)} has an unbalanced "}"`);
		return [pattern];
	}
	let depth = 0;
	let close = -1;
	const parts = [];
	let partStart = open + 1;
	for (let i = open; i < pattern.length; i += 1) {
		const ch = pattern[i];
		if (ch === "\\") {
			i += 1;
			continue;
		}
		if (ch === "{") {
			depth += 1;
			continue;
		}
		if (ch === "}") {
			depth -= 1;
			if (depth === 0) {
				parts.push(pattern.slice(partStart, i));
				close = i;
				break;
			}
			continue;
		}
		if (ch === "," && depth === 1) {
			parts.push(pattern.slice(partStart, i));
			partStart = i + 1;
		}
	}
	if (close < 0) throw new TypeError(`pattern ${JSON.stringify(pattern)} has an unbalanced "{"`);
	const prefix = pattern.slice(0, open);
	const suffixExpanded = expandBraceGlob(pattern.slice(close + 1), maxExpansions);
	const results = [];
	for (const branch of parts) {
		const branchExpanded = expandBraceGlob(branch, maxExpansions);
		for (const b of branchExpanded) for (const s of suffixExpanded) {
			results.push(`${prefix}${b}${s}`);
			if (results.length > maxExpansions) throw new TypeError(`pattern ${JSON.stringify(pattern)} exceeds max brace expansions (${maxExpansions})`);
		}
	}
	return results;
}
function findTopLevelOpenBrace(pattern) {
	for (let i = 0; i < pattern.length; i += 1) {
		const ch = pattern[i];
		if (ch === "\\") {
			i += 1;
			continue;
		}
		if (ch === "{") return i;
	}
	return -1;
}
function hasUnescapedCloseBrace(pattern) {
	for (let i = 0; i < pattern.length; i += 1) {
		const ch = pattern[i];
		if (ch === "\\") {
			i += 1;
			continue;
		}
		if (ch === "}") return true;
	}
	return false;
}
function mapClaudeToolName(foreignTool) {
	switch (foreignTool) {
		case "Bash":
		case "Shell":
		case "Terminal": return ["bash", "pwsh"];
		case "Read":
		case "View": return ["read"];
		case "Edit":
		case "MultiEdit": return ["edit", "apply_patch"];
		case "Write": return ["write", "apply_patch"];
		case "Glob": return ["glob"];
		case "Grep": return ["grep"];
		case "WebFetch": return ["web_fetch"];
		case "WebSearch": return ["web_search"];
		default:
			if (foreignTool.startsWith("mcp__")) return [foreignTool];
			return null;
	}
}
function parseClaudeEntrySyntax(raw) {
	const trimmed = raw.trim();
	const open = trimmed.indexOf("(");
	if (open > 0 && trimmed.endsWith(")")) return {
		tool: trimmed.slice(0, open).trim(),
		specifier: trimmed.slice(open + 1, -1).trim()
	};
	return { tool: trimmed };
}
/**
* Compile one Claude Code permission entry (e.g. `Bash(git push *)`, `Read(**\/*.{env,pem})`,
* `WebFetch(domain:example.com)`) into validated DSH YAML rule entries.
*/
function compileClaudePermissionEntry(rawEntry, action) {
	const trimmed = rawEntry.trim();
	if (trimmed.length === 0) return {
		rules: [],
		warnings: []
	};
	const { tool, specifier } = parseClaudeEntrySyntax(trimmed);
	const dshTools = mapClaudeToolName(tool);
	if (dshTools === null) return {
		rules: [],
		warnings: [{
			entry: trimmed,
			action,
			message: `Unrecognized Claude tool "${tool}"; skipped during compilation.`
		}]
	};
	const reason = `Imported from Claude settings (${action}: ${trimmed})`;
	const tags = ["imported", "claude-settings"];
	if (specifier === void 0 || specifier.length === 0 || specifier === "*") return {
		rules: [{
			match: { tools: dshTools },
			action,
			reason,
			tags
		}],
		warnings: []
	};
	if (tool === "WebFetch" && specifier.toLowerCase().startsWith("domain:")) {
		const domain = specifier.slice(7).trim().toLowerCase();
		if (domain.length === 0) return {
			rules: [],
			warnings: [{
				entry: trimmed,
				action,
				message: "Empty WebFetch domain specifier."
			}]
		};
		return {
			rules: [{
				match: {
					tools: ["web_fetch"],
					network: { domains: [domain] }
				},
				action,
				reason,
				tags
			}],
			warnings: []
		};
	}
	let expanded;
	try {
		expanded = expandBraceGlob(specifier);
	} catch (err) {
		return {
			rules: [],
			warnings: [{
				entry: trimmed,
				action,
				message: `Invalid brace glob in "${trimmed}": ${err instanceof Error ? err.message : String(err)}`
			}]
		};
	}
	const isShell = tool === "Bash" || tool === "Shell" || tool === "Terminal";
	const rules = [];
	const warnings = [];
	for (const pat of expanded) {
		const normalized = isShell ? pat.replace(/:\*$/u, " *").replace(/\s+/gu, " ").trim() : pat;
		try {
			compileGlob(normalized, {
				segments: !isShell,
				maxStars: COMPILED_GLOB_MAX_STARS
			});
		} catch (err) {
			warnings.push({
				entry: trimmed,
				action,
				message: `Pattern "${normalized}" failed DSH glob validation: ${err instanceof Error ? err.message : String(err)}`
			});
			continue;
		}
		if (isShell) rules.push({
			match: {
				tools: dshTools,
				params: { command: [normalized] }
			},
			action,
			reason,
			tags
		});
		else rules.push({
			match: {
				tools: dshTools,
				paths: [normalized]
			},
			action,
			reason,
			tags
		});
	}
	return {
		rules,
		warnings
	};
}
/**
* Compile a Claude Code `.claude/settings.json` payload into a complete `.dsh/rules.yaml`
* string while preserving `deny > ask > allow` evaluation order and extracting `hooks`
* for downstream bridging by `dsh-agent-graft`.
*/
function compileClaudeSettingsToDshYaml(settings) {
	const root = typeof settings === "object" && settings !== null && !Array.isArray(settings) ? settings : {};
	const perms = typeof root["permissions"] === "object" && root["permissions"] !== null && !Array.isArray(root["permissions"]) ? root["permissions"] : {};
	const rules = [];
	const warnings = [];
	const orderedBuckets = [
		["deny", perms["deny"]],
		["ask", perms["ask"]],
		["allow", perms["allow"]]
	];
	for (const [action, list] of orderedBuckets) {
		if (!Array.isArray(list)) continue;
		for (const entry of list) {
			if (typeof entry !== "string") continue;
			const compiled = compileClaudePermissionEntry(entry, action);
			rules.push(...compiled.rules);
			warnings.push(...compiled.warnings);
		}
	}
	const unmappedHooks = [];
	const rawHooks = root["hooks"];
	if (typeof rawHooks === "object" && rawHooks !== null && !Array.isArray(rawHooks)) {
		for (const [eventName, entries] of Object.entries(rawHooks)) if (Array.isArray(entries)) {
			for (const item of entries) if (typeof item === "object" && item !== null) unmappedHooks.push({
				event: eventName,
				...item
			});
		}
	}
	return {
		rules,
		yamlText: `${[
			"# Compiled from Claude Code settings.json by dsh-permission-rules",
			"# Order: deny -> ask -> allow (brace globs expanded for ReDoS-safe compileGlob)",
			""
		].join("\n")}${stringify({ rules })}`,
		warnings,
		unmappedHooks
	};
}
/**
* User-initiated surface (CLI / Settings RPC only) to preview or apply compiled rules
* to `.dsh/rules.yaml`. Defaults to dry-run (`apply: false`); creates a timestamped
* backup before overwriting when `apply: true`.
*/
function applyCompiledRulesFile(targetPath, yamlText, options = {}) {
	const absTarget = resolve(targetPath);
	const existedBefore = existsSync(absTarget);
	if (options.apply !== true) return {
		targetPath: absTarget,
		applied: false,
		existedBefore,
		yamlText
	};
	mkdirSync(dirname(absTarget), { recursive: true });
	let backupPath;
	if (existedBefore) {
		backupPath = `${absTarget}.bak.${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/gu, "-")}`;
		copyFileSync(absTarget, backupPath);
	}
	const tmpPath = `${absTarget}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(tmpPath, yamlText, "utf8");
	renameSync(tmpPath, absTarget);
	return backupPath !== void 0 ? {
		targetPath: absTarget,
		applied: true,
		existedBefore,
		backupPath,
		yamlText
	} : {
		targetPath: absTarget,
		applied: true,
		existedBefore,
		yamlText
	};
}
//#endregion
//#region src/import-claude-command.ts
/**
* Interactive `/rules import-claude` command helper for `dsh-permission-rules`.
* Parses CLI/slash arguments (`--source <path>`, `--target <path>`, `--apply`),
* compiles Claude Code `.claude/settings.json` into `.dsh/rules.yaml`, and defaults
* strictly to dry-run preview unless `--apply` is explicitly passed.
*
* @module dsh-permission-rules/import-claude-command
*/
/**
* Parses `/rules import-claude [--source <path>] [--target <path>] [--apply]`.
*/
function parseImportClaudeArgs(rawArgs, cwd = process.cwd()) {
	const tokens = rawArgs.trim() ? rawArgs.trim().split(/\s+/u) : [];
	let sourcePath = join(cwd, ".claude", "settings.json");
	let targetPath = join(cwd, ".dsh", "rules.yaml");
	let apply = false;
	for (let i = 0; i < tokens.length; i += 1) {
		const tok = tokens[i];
		if (tok === "--apply") apply = true;
		else if (tok === "--dry-run") apply = false;
		else if ((tok === "--source" || tok === "-s") && tokens[i + 1]) {
			sourcePath = resolve(cwd, tokens[i + 1]);
			i += 1;
		} else if ((tok === "--target" || tok === "-t") && tokens[i + 1]) {
			targetPath = resolve(cwd, tokens[i + 1]);
			i += 1;
		}
	}
	return {
		sourcePath: resolve(sourcePath),
		targetPath: resolve(targetPath),
		apply
	};
}
/**
* Executes `/rules import-claude` safely (dry-run by default; backup-first atomic write when `--apply`).
*/
function runImportClaudeCommand(rawArgs, cwd = process.cwd()) {
	const opts = parseImportClaudeArgs(rawArgs, cwd);
	if (!existsSync(opts.sourcePath)) return {
		ok: false,
		error: `Source file not found: ${opts.sourcePath}`,
		summary: `Import failed: Claude settings file not found at ${opts.sourcePath}`
	};
	let parsedJson;
	try {
		parsedJson = JSON.parse(readFileSync(opts.sourcePath, "utf8"));
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return {
			ok: false,
			error: `Invalid JSON in ${opts.sourcePath}: ${msg}`,
			summary: `Import failed: invalid JSON in ${opts.sourcePath}`
		};
	}
	const compileResult = compileClaudeSettingsToDshYaml(parsedJson);
	const writeResult = applyCompiledRulesFile(opts.targetPath, compileResult.yamlText, { apply: opts.apply });
	const lines = [
		`[/rules import-claude — ${writeResult.applied ? "APPLIED" : "DRY-RUN"}]`,
		`Source: ${opts.sourcePath}`,
		`Target: ${writeResult.targetPath}`,
		`Compiled rules: ${compileResult.rules.length} (warnings: ${compileResult.warnings.length}, hooks handed off: ${compileResult.unmappedHooks.length})`
	];
	if (writeResult.backupPath) lines.push(`Backup: ${writeResult.backupPath}`);
	if (!writeResult.applied) lines.push("Pass --apply to write rules to disk with automatic backup.");
	return {
		ok: true,
		summary: lines.join("\n"),
		compileResult,
		writeResult
	};
}
//#endregion
//#region src/tool-capabilities.ts
/** Effect label for a tool with no registered or built-in descriptor. */
const UNKNOWN_TOOL_EFFECT = "unknown";
/** Built-in effect labels for the shipped tools. */
const BUILTIN_EFFECTS = {
	read: ["fs.read"],
	read_image: ["fs.read"],
	glob: ["fs.read"],
	grep: ["fs.read"],
	write: ["fs.write"],
	edit: ["fs.write"],
	str_replace_editor: ["fs.write"],
	apply_patch: ["fs.write", "fs.delete"],
	bash: ["exec.shell"],
	pwsh: ["exec.shell"],
	web_fetch: ["web.fetch", "net.egress"],
	web_search: ["web.fetch", "net.egress"],
	run_code: [
		"code.execute",
		"fs.read",
		"fs.write",
		"net.egress"
	]
};
/**
* The built-in descriptor for a tool name, when one exists. MCP tools are
* recognised by their reserved namespace and carry `mcp.tool` plus
* `unknown`: the MCP annotations that would let a policy classify them are
* not propagated by the harness yet, so policy must not pretend they are
* known-safe.
*/
function builtinToolDescriptor(name) {
	const effects = BUILTIN_EFFECTS[name];
	if (effects !== void 0) return { effects };
	if (name.startsWith("mcp__")) return { effects: ["mcp.tool", UNKNOWN_TOOL_EFFECT] };
}
/** Validate one untrusted descriptor before it enters the registry. */
function validateToolDescriptor(name, descriptor) {
	if (name.trim().length === 0) throw new TypeError("tool descriptor name must be a non-empty string");
	const stringList = (value, field) => {
		if (value === void 0) return [];
		if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim().length === 0)) throw new TypeError(`${name}.${field} must be an array of non-empty strings`);
		return value;
	};
	const effects = stringList(descriptor.effects, "effects");
	const pathKeys = stringList(descriptor.pathKeys, "pathKeys");
	const commandKeys = stringList(descriptor.commandKeys, "commandKeys");
	const urlKeys = stringList(descriptor.urlKeys, "urlKeys");
	return {
		...effects.length > 0 ? { effects } : {},
		...pathKeys.length > 0 ? { pathKeys } : {},
		...commandKeys.length > 0 ? { commandKeys } : {},
		...urlKeys.length > 0 ? { urlKeys } : {}
	};
}
/**
* Resolve the semantic descriptor for a tool. A caller-registered descriptor
* wins over the built-in one, so an MCP adapter can refine an
* `mcp__server__*` entry or a future tool can replace a built-in label.
*/
function descriptorFor(name, registered) {
	return registered.get(name) ?? builtinToolDescriptor(name);
}
/** The effect labels for a tool; unknown tools get the explicit `unknown` label. */
function effectsFor(name, registered) {
	return descriptorFor(name, registered)?.effects ?? ["unknown"];
}
//#endregion
//#region src/runtime.ts
/**
* Runtime of `dsh-permission-rules`: per-workspace rule loading (project
* file chain by session cwd → fallback path → empty set), the
* `tools/pre-execute` listener that turns a first-match hit into a
* deny/ask decision (and NEVER short-circuits on allow or passthrough),
* the `permissionRules/decision` audit event, the `/rules` session command
* (`list | reload | decisions [n] | test [flags] <tool> <json>`), and
* Chokidar-driven reloads (effective rule files plus candidate watches on
* expected-but-absent files, so mid-session creation is adopted). Every
* registration is an effect.
* @module dsh-permission-rules/runtime
*/
/** Session events with an old-host fallback: alpha.5 renamed the getter to snapshotEvents(). */
function readSessionEvents(session) {
	if (typeof session.snapshotEvents === "function") return session.snapshotEvents();
	return session.events ?? [];
}
/** The network-capable tools whose unlisted calls fall back to the mode default at `tools/pre-execute`. */
const WEB_TOOLS = ["web_fetch", "web_search"];
/** Quota bucket shared by calls with no session (process lifetime; per-host, never persisted). */
const HOST_QUOTA_BUCKET = "host";
/** Stale in-flight entries are dropped after this many milliseconds (attribution is best-effort). */
const IN_FLIGHT_TTL_MS = 6e5;
/**
* Cap on the recorded key-argument text. A block record is kept in the proxy's
* recent-block ring and handed to the `onBlock` bridge; a whole shell command
* line or a serialized argument bag must not ride along unbounded.
*/
const TOOL_ARGS_LIMIT = 200;
/**
* Chokidar polling interval used when the watched path lives on a filesystem
* whose change events are unreliable (WSL drvfs/9p mounts): polling costs a
* stat per interval, which is negligible for a rule file and far cheaper than
* a rule edit that silently never hot-reloads.
*/
const POLLING_WATCH_INTERVAL_MS = 300;
/**
* Whether one watched path lies under a WSL drvfs mount (`/mnt/<drive>/…`),
* where inotify-style change events are known to be unreliable — chokidar
* then has to poll (issue #19 item 1). The separator is normalized first so
* the check also recognizes the path as the Windows side spells it; a
* Windows drive path (`D:\…`) never matches.
* @param path - the watched file or directory path.
* @returns true when the path addresses a drvfs mount.
*/
function isDvrfsPath(path) {
	return /^\/mnt\/[a-z](?:\/|$)/i.test(path.replace(/\\/g, "/"));
}
/**
* Whether the running kernel is WSL's, as `/proc/version` reports it. Every
* WSL kernel string carries `microsoft` (`…-microsoft-standard-WSL2`), which
* is what the issue asks the detection to key on; a non-WSL Linux kernel
* never does, and hosts without `/proc/version` (Windows, macOS) answer
* false.
* @param procVersion - the `/proc/version` text, or an empty string when it cannot be read.
* @returns true when the kernel is Microsoft's.
*/
function isWslKernel(procVersion) {
	return procVersion.toLowerCase().includes("microsoft");
}
/** `/proc/version` is immutable for the process lifetime: read it at most once. */
let procVersionText;
/** Read `/proc/version`, or an empty string wherever the file is absent (Windows, macOS). */
function readProcVersion() {
	if (procVersionText === void 0) try {
		procVersionText = readFileSync("/proc/version", "utf8");
	} catch {
		procVersionText = "";
	}
	return procVersionText;
}
/** Chokidar options that switch one watch to polling (drvfs mount or WSL host). */
const POLLING_WATCH_OPTIONS = {
	usePolling: true,
	interval: POLLING_WATCH_INTERVAL_MS
};
/**
* State and behavior. One instance per plugin mount; disposals are owned by
* the watcher/timer/proxy effects registered in {@link apply}.
*/
/**
* Whether a configured upstream addresses this proxy's own bind address and
* port, which would make every chained connection recurse into this proxy.
*/
function isSelfUpstream(value, bind, port) {
	try {
		const parsed = new URL(value);
		const bindIsLocal = bind === "127.0.0.1" || bind === "localhost" || bind === "::1" || bind === "0.0.0.0";
		const host = parsed.hostname;
		const valueIsLocal = host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
		const valuePort = parsed.port === "" ? parsed.protocol === "https:" ? 443 : 80 : Number(parsed.port);
		return bindIsLocal && valueIsLocal && valuePort === port;
	} catch {
		return false;
	}
}
var PermissionRulesRuntime = class {
	ctx;
	/** Loaded (or failed) rules per workspace cwd, least-recently-used first for eviction. */
	byCwd = /* @__PURE__ */ new Map();
	/** Compiled per-source rules keyed by absolute path, with the content hash they were compiled from (LRU-refreshed). */
	compileCache = /* @__PURE__ */ new Map();
	/** Live watchers per watched path (rule file or candidate ancestor directory), with the cwds each serves. */
	watchers = /* @__PURE__ */ new Map();
	/** The configured chain session-less proxy connections are judged against (see {@link hostChain}); never a `byCwd` member. */
	hostLoaded;
	/** Whether the one-time "configured chain unusable" warning was already logged. */
	hostChainWarned = false;
	/** Debounce timers per rule-file path. */
	timers = /* @__PURE__ */ new Map();
	/** Whether the host honors the audit envelope's `ignorable` marker: unknown until the first decision (or peer-version check). */
	auditSupport = "unknown";
	/** In-flight bash/pwsh executions (insertion order = start order), for proxy-block attribution. */
	inFlight = /* @__PURE__ */ new Map();
	/** Caller-registered semantic tool descriptors, keyed by exact tool name. */
	toolDescriptors = /* @__PURE__ */ new Map();
	/** The network proxy, when the policy is enabled and mounted. */
	networkProxy;
	/** Why the last proxy bind failed; undefined after a successful bind (drives the fail-closed shell guard). */
	proxyError;
	/** Ambient upstream candidates, captured ONCE before this plugin injects its own (see {@link captureAmbientUpstream}). */
	ambientUpstream;
	ambientCaptured = false;
	upstreamWarned = false;
	selfLoopWarned = false;
	/** Restores the injected proxy environment (set after a successful bind). */
	envRestore;
	/** One-time warning for a failing optional audit-ledger write. */
	ledgerWarned = false;
	/** Whether a monotonic `ctx.tools.guard()` was successfully registered. */
	guardRegistered = false;
	/** Per-session active policy profiles, backed by the optional state file. */
	sessionProfiles = /* @__PURE__ */ new Map();
	/** Per-session grants, keyed by session id then stable rule id. */
	sessionGrants = /* @__PURE__ */ new Map();
	/** In-memory quota state: bucket key (session or host) → quota id → admitted call timestamps. */
	quotaCalls = /* @__PURE__ */ new Map();
	stateLoaded = false;
	stateWarned = false;
	/** The authoritative config source: the composition entry, replaced by the settings scope while attached. */
	configSource;
	constructor(ctx, config) {
		this.ctx = ctx;
		this.configSource = () => config;
	}
	/** The currently authoritative config (settings scope or composition entry). */
	get config() {
		return this.configSource();
	}
	/**
	* Register semantic capabilities for one tool. Intended for tool-plugin
	* authors: call it from an effect and dispose the returned function with
	* that effect. A later registration for the same name replaces the
	* previous one. Descriptors only add matching information; they never
	* permit a call by themselves.
	* @param name - exact registered tool name.
	* @param descriptor - effect labels and non-standard argument keys.
	* @returns a disposer that restores the previous descriptor, if any.
	*/
	describeTool(name, descriptor) {
		const validated = validateToolDescriptor(name, descriptor);
		const previous = this.toolDescriptors.get(name);
		this.toolDescriptors.set(name, validated);
		let disposed = false;
		return () => {
			if (disposed) return;
			disposed = true;
			if (previous === void 0) this.toolDescriptors.delete(name);
			else this.toolDescriptors.set(name, previous);
		};
	}
	/** Semantic effect labels for a tool, including `unknown` for unclassified tools. */
	effectsOfTool(name) {
		return effectsFor(name, this.toolDescriptors);
	}
	/** The descriptor's extra argument keys, when a descriptor is registered. */
	toolArgumentKeys(name) {
		const descriptor = descriptorFor(name, this.toolDescriptors);
		return {
			...descriptor?.pathKeys === void 0 ? {} : { pathKeys: descriptor.pathKeys },
			...descriptor?.commandKeys === void 0 ? {} : { commandKeys: descriptor.commandKeys },
			...descriptor?.urlKeys === void 0 ? {} : { urlKeys: descriptor.urlKeys }
		};
	}
	/** The semantic portion of a MatchContext for one tool name. */
	toolMatchContext(name) {
		return {
			effects: this.effectsOfTool(name),
			...this.toolArgumentKeys(name)
		};
	}
	/** Where per-session profile choices are persisted. */
	profileStatePath() {
		return this.config.statePath ?? join(process.env.DSH_HOME ?? join(homedir(), ".dsh"), "permission-rules", "state.json");
	}
	/** Load persisted profile choices once, tolerating a missing or corrupt file. */
	loadProfileState() {
		if (this.stateLoaded) return;
		this.stateLoaded = true;
		const path = this.profileStatePath();
		if (!existsSync(path)) return;
		try {
			const parsed = JSON.parse(readFileSync(path, "utf8"));
			if (parsed.version !== 1 || typeof parsed.profiles !== "object" || parsed.profiles === null) throw new Error("unsupported state shape");
			for (const [sessionId, profile] of Object.entries(parsed.profiles)) if (typeof profile === "string" && profile.length > 0) this.sessionProfiles.set(sessionId, profile);
			if (parsed.grants !== void 0) {
				if (typeof parsed.grants !== "object" || parsed.grants === null) throw new Error("unsupported grants shape");
				for (const [sessionId, ids] of Object.entries(parsed.grants)) {
					if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) throw new Error("unsupported grant entry");
					this.sessionGrants.set(sessionId, new Set(ids));
				}
			}
		} catch (error) {
			if (!this.stateWarned) {
				this.stateWarned = true;
				this.ctx.logger.warn(`permission-rules: profile state at ${path} is unreadable (${error instanceof Error ? error.message : String(error)}); using in-memory/default profiles`);
			}
		}
	}
	/** Persist the current session-profile table after a user command. */
	saveProfileState() {
		const path = this.profileStatePath();
		const body = JSON.stringify({
			version: 1,
			profiles: Object.fromEntries(this.sessionProfiles),
			grants: Object.fromEntries([...this.sessionGrants].map(([sessionId, ids]) => [sessionId, [...ids]]))
		}, null, 2);
		try {
			mkdirSync(dirname(path), {
				recursive: true,
				mode: 448
			});
			const temp = `${path}.${process.pid}.tmp`;
			writeFileSync(temp, `${body}\n`, {
				encoding: "utf8",
				mode: 384
			});
			renameSync(temp, path);
		} catch (error) {
			if (!this.stateWarned) {
				this.stateWarned = true;
				this.ctx.logger.warn(`permission-rules: could not persist profile state at ${path}: ${error instanceof Error ? error.message : String(error)}; the selection remains in memory`);
			}
		}
	}
	/** The active profile for a session (or the configured default when none is stored). */
	profileOfSession(sessionId) {
		if (sessionId !== void 0) {
			this.loadProfileState();
			const selected = this.sessionProfiles.get(sessionId);
			if (selected !== void 0) return selected;
		}
		return this.config.defaultProfile;
	}
	/**
	* Set or clear one session's profile. The name is a small identifier
	* rather than a path or expression; rule files match it with the
	* `match.profiles` patterns. Returns false for an invalid name.
	*/
	setSessionProfile(sessionId, profile) {
		const value = profile?.trim();
		if (value !== void 0 && value !== "" && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(value)) return false;
		this.loadProfileState();
		if (value === void 0 || value === "") this.sessionProfiles.delete(sessionId);
		else this.sessionProfiles.set(sessionId, value);
		this.saveProfileState();
		return true;
	}
	/** The profile names/patterns declared by the active chain, for `/rules profile`. */
	availableProfiles(loaded) {
		const names = /* @__PURE__ */ new Set();
		for (const rule of loaded.compiled.rules) for (const profile of rule.source.match.profiles ?? []) names.add(profile);
		return [...names].sort();
	}
	/** Whether a user-issued session grant satisfies one rule's ask. */
	hasGrant(sessionId, ruleId) {
		if (sessionId === void 0) return false;
		this.loadProfileState();
		return this.sessionGrants.get(sessionId)?.has(ruleId) === true;
	}
	/** Grant one rule id for this session (the caller validated it is an ask rule). */
	grantRule(sessionId, ruleId) {
		this.loadProfileState();
		const set = this.sessionGrants.get(sessionId) ?? /* @__PURE__ */ new Set();
		set.add(ruleId);
		this.sessionGrants.set(sessionId, set);
		this.saveProfileState();
	}
	/** Revoke one rule id for this session. */
	revokeRule(sessionId, ruleId) {
		this.loadProfileState();
		const set = this.sessionGrants.get(sessionId);
		if (set === void 0) return;
		set.delete(ruleId);
		if (set.size === 0) this.sessionGrants.delete(sessionId);
		this.saveProfileState();
	}
	/** The rule ids currently granted in one session. */
	activeGrants(sessionId) {
		this.loadProfileState();
		return [...this.sessionGrants.get(sessionId) ?? []].sort();
	}
	/** Rebind the config source (the settings section hooks call this on attach/detach/change). */
	setConfigSource(source) {
		this.configSource = source;
	}
	/** The shared compile options derived from config. */
	compileOptions() {
		const config = this.configSource();
		return {
			patternMode: config.patternMode,
			maxRules: config.maxRules,
			maxGlobStars: config.maxGlobStars,
			caseInsensitivePaths: config.caseInsensitivePaths
		};
	}
	/**
	* Resolve which files serve a workspace, nearest first: the USER rule
	* files (project file under the session cwd — or an absolute `rulesFile`
	* — with `searchUp` also merging every parent directory's file on the
	* way to the root, else the configured fallback, else `[]`), followed by
	* the built-in high-risk baseline when enabled. By default the baseline is
	* an IMMUTABLE FLOOR and sits FIRST, so no project or user rule can
	* override a shipped deny/ask; `builtin.immutable: false` restores the
	* historical order with the baseline last and user rules taking
	* precedence. Nearer files evaluate first, so a child can override a
	* parent rule within the same trust band.
	* @param cwd - the session's absolute workspace root.
	* @returns the absolute rule-file paths in effect, nearest first.
	*/
	resolveSources(cwd) {
		const user = this.resolveUserSources(cwd);
		const builtin = this.builtinSource();
		if (builtin !== void 0 && this.config.builtin.immutable) return [builtin, ...user];
		return builtin === void 0 ? user : [...user, builtin];
	}
	/** The built-in baseline path when enabled, else `undefined`. */
	builtinSource() {
		return this.config.builtin.enabled ? this.config.builtin.path : void 0;
	}
	/** The project-local rule files found for a workspace (no fallback), nearest first. */
	resolveProjectSources(cwd) {
		if (this.config.searchUp) {
			const sources = [];
			let dir = cwd;
			for (;;) {
				const candidate = join(dir, this.config.rulesFile);
				if (existsSync(candidate)) sources.push(candidate);
				const parent = dirname(dir);
				if (parent === dir) break;
				dir = parent;
			}
			return sources;
		}
		const projectPath = isAbsolute(this.config.rulesFile) ? this.config.rulesFile : join(cwd, this.config.rulesFile);
		return existsSync(projectPath) ? [projectPath] : [];
	}
	/** The user rule files serving a workspace (project chain → fallback → empty), nearest first. */
	resolveUserSources(cwd) {
		const project = this.resolveProjectSources(cwd);
		return project.length === 0 ? this.resolveFallback() : project;
	}
	/** Whether a project-local source is allowed to contribute allow rules. */
	isTrustedProjectSource(source) {
		if (this.config.projectRules === "trusted") return true;
		const candidate = this.canonicalPath(source);
		return this.config.trustedProjectRoots.some((root) => {
			const canonicalRoot = this.canonicalPath(root);
			const rel = relative(canonicalRoot, candidate);
			return rel === "" || rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
		});
	}
	/**
	* Whether a write target is a project-local rule source whose allow rule
	* will be ignored under `projectRules: restrict-only`. Used by the
	* settings-page Allow action so it refuses instead of writing a file the
	* runtime then discards.
	*/
	isUntrustedProjectPolicy(path, cwd) {
		if (this.config.projectRules === "trusted" || isAbsolute(this.config.rulesFile)) return false;
		if (path === join(cwd, this.config.rulesFile)) return !this.isTrustedProjectSource(path);
		return this.resolveProjectSources(cwd).includes(path) && !this.isTrustedProjectSource(path);
	}
	/** Resolve an existing path on the host, falling back to the lexical spelling. */
	canonicalPath(path) {
		const resolved = resolve(path);
		try {
			const real = realpathSync.native(resolved);
			return process.platform === "win32" ? real.toLowerCase() : real;
		} catch {
			return process.platform === "win32" ? resolved.toLowerCase() : resolved;
		}
	}
	/** The configured fallback file when it exists, else `[]`. */
	resolveFallback() {
		const fallback = this.config.fallbackPath;
		if (fallback !== void 0) {
			const fallbackPath = isAbsolute(fallback) ? fallback : resolve(fallback);
			if (existsSync(fallbackPath)) return [fallbackPath];
		}
		return [];
	}
	/**
	* Read, parse, and compile the rule-file chain serving `cwd`.
	*
	* Per-rule failures (a bad glob/regex, an unknown field or action, a
	* missing reason) no longer fail the whole load: that rule is disabled,
	* reported with its 0-based document index and source file, and every
	* other rule — in that file and in every other file of the chain — stays
	* active (issue #49). FILE-level failures (unreadable file, invalid YAML,
	* unknown top-level field, `rules` not a list, or a total over
	* `maxRules`) still follow `badFilePolicy`: `'ignore-with-warning'`
	* degrades to an empty rule set with a warning and keeps the source paths
	* (so a later fix is watched and adopted); `'fail'` throws.
	* @param cwd - the workspace root.
	* @returns the loaded state.
	*/
	load(cwd) {
		const sources = this.resolveSources(cwd);
		if (sources.length === 0) return {
			cwd,
			sources: [],
			compiled: {
				rules: [],
				caseInsensitivePaths: this.config.caseInsensitivePaths
			}
		};
		try {
			const compiledSources = [];
			const issues = [];
			const untrusted = new Set(this.config.projectRules === "trusted" || isAbsolute(this.config.rulesFile) ? [] : this.resolveProjectSources(cwd).filter((source) => !this.isTrustedProjectSource(source)));
			for (const path of sources) {
				const source = this.compileSourceFile(path);
				for (const issue of source.issues) issues.push({
					source: path,
					index: issue.index,
					message: issue.message
				});
				if (untrusted.has(path)) {
					const effective = source.rules.map((rule) => {
						if (rule.action !== "allow") return rule;
						if (rule.enabled) issues.push({
							source: path,
							index: rule.index,
							message: "allow ignored: project policy is restrict-only (set projectRules: trusted or list this workspace in trustedProjectRoots)"
						});
						return {
							...rule,
							enabled: false
						};
					});
					compiledSources.push(effective);
				} else compiledSources.push([...source.rules]);
			}
			return {
				cwd,
				sources,
				compiled: mergeCompiledRules(compiledSources, this.compileOptions()),
				...issues.length === 0 ? {} : { issues }
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (this.config.badFilePolicy === "ignore-with-warning") {
				this.ctx.logger.warn(`permission-rules: ignoring ${sources.join(", ")}: ${message} (empty rule set)`);
				return {
					cwd,
					sources,
					compiled: {
						rules: [],
						caseInsensitivePaths: this.config.caseInsensitivePaths
					},
					lastError: message
				};
			}
			throw error instanceof RuleError ? error : new RuleError(`cannot load ${sources.join(", ")}: ${message}`);
		}
	}
	/**
	* Compile one source file, reusing the cached compiled rules when the
	* file's content hash is unchanged. The cache key is the source path plus
	* the content hash, so the same file read by many workspaces (the
	* built-in baseline and any shared fallback/absolute `rulesFile`) is
	* parsed and compiled ONCE, not once per cwd. Per-rule failures are
	* isolated by {@link compileRulesText}; they are logged here (once per
	* recompiled content, at `error` under `badFilePolicy: 'fail'` and at
	* `warn` under `'ignore-with-warning'`) instead of being thrown.
	* @param path - the absolute source path.
	* @returns that source's compiled rules (source-local index, sourceIndex 0) and disabled-rule reports.
	*/
	compileSourceFile(path) {
		const text = readFileSync(path, "utf8");
		const hash = createHash("sha256").update(text).digest("hex");
		const cached = this.compileCache.get(path);
		if (cached !== void 0 && cached.hash === hash) {
			this.compileCache.delete(path);
			this.compileCache.set(path, cached);
			return cached;
		}
		const { rules, issues } = compileRulesText(text, this.compileOptions());
		this.compileCache.set(path, {
			hash,
			rules,
			issues
		});
		this.evictCompileCache();
		this.reportRuleIssues(path, issues);
		return {
			rules,
			issues
		};
	}
	/**
	* Report the rules an isolated load disabled. The file still loads, so
	* this is not a file-level failure: `badFilePolicy: 'fail'` reports each
	* disabled rule at `error` level and `'ignore-with-warning'` at `warn`,
	* both naming the file and the 1-based rule position the author can find in
	* the document (the `RuleIssue.index` itself is 0-based). The same errors stay queryable through `/rules`.
	* @param path - the rule file the rules came from.
	* @param issues - the disabled-rule reports for that file.
	*/
	reportRuleIssues(path, issues) {
		if (issues.length === 0) return;
		const log = this.config.badFilePolicy === "fail" ? this.ctx.logger.error.bind(this.ctx.logger) : this.ctx.logger.warn.bind(this.ctx.logger);
		const shown = issues.slice(0, 5);
		for (const issue of shown) log(`permission-rules: ${path}: rule ${issue.index + 1} disabled by a load error: ${issue.message}`);
		if (issues.length > shown.length) log(`permission-rules: ${path}: ${issues.length - shown.length} more rule(s) disabled by load errors (run /rules for the full list)`);
	}
	/**
	* ONE process's startup check: load the chain for `cwd` eagerly and, when
	* it is degraded, emit a single prominent warning instead of waiting for
	* the first dangerous tool call. The per-rule errors themselves are logged
	* by {@link compileSourceFile}; this adds the summary that makes the state
	* impossible to miss in the host log, and `/rules` stays the
	* session-visible surface with the detailed list. Never throws: a startup
	* check must not take the plugin down (issue #49).
	* @param cwd - the workspace to check (the host cwd at mount, the session cwd on creation).
	*/
	startupNotice(cwd = process.cwd()) {
		let loaded;
		try {
			loaded = this.load(cwd);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.ctx.logger.error(`permission-rules: STARTUP: cannot load the rule chain for ${cwd}: ${message} — tool calls in this workspace will fail until the file is fixed (run /rules reload after fixing it)`);
			return;
		}
		const issues = loaded.issues ?? [];
		if (issues.length > 0) this.ctx.logger.error(`permission-rules: STARTUP: ${issues.length} rule(s) could not be loaded and are disabled; ${loaded.compiled.rules.length} rule(s) from ${loaded.sources.join(", ")} stay active. Run /rules for the per-rule errors, then fix the named entries.`);
		if (loaded.lastError !== void 0) this.ctx.logger.error(`permission-rules: STARTUP: the rule chain for ${cwd} is degraded (${loaded.lastError}); the previous/empty rule set is in effect. Run /rules for details.`);
	}
	/** Bound the compile cache: drop the least-recently-used source beyond the workspace cap (compile results are cheap to rebuild). */
	evictCompileCache() {
		const cap = this.config.maxCachedWorkspaces;
		while (this.compileCache.size > cap) {
			const oldest = this.compileCache.keys().next().value;
			if (oldest === void 0) return;
			this.compileCache.delete(oldest);
		}
	}
	/**
	* Canonical per-workspace cache key: the resolved root, case-folded on
	* Windows so differently-spelled paths to the same workspace share one
	* cache entry and one watcher set instead of doubling both.
	* @param cwd - the session's absolute workspace root.
	* @returns the canonical key.
	*/
	cacheKey(cwd) {
		const resolved = resolve(cwd);
		return process.platform === "win32" ? resolved.toLowerCase() : resolved;
	}
	/**
	* The rules in effect for one cwd, loading on first use. Under
	* `badFilePolicy: 'fail'` a bad initial load throws on EVERY use (the
	* pending tool call errors loudly) while the watcher keeps observing the
	* files so a fix reloads into active rules. Cache hits refresh the
	* least-recently-used position, so eviction drops the workspace that
	* went longest without a decision.
	* @param cwd - the workspace root.
	* @returns the loaded rules.
	*/
	rulesFor(cwd) {
		const key = this.cacheKey(cwd);
		const existing = this.byCwd.get(key);
		if (existing !== void 0) {
			if (existing.failed === true) throw new RuleError(existing.lastError ?? `rule load failed for ${cwd}`);
			this.byCwd.delete(key);
			this.byCwd.set(key, existing);
			return existing;
		}
		this.evictIfFull(key);
		try {
			const loaded = this.load(cwd);
			this.byCwd.set(key, loaded);
			this.reconcileWatch(key, loaded.sources);
			return loaded;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const sources = this.resolveSources(cwd);
			this.byCwd.set(key, {
				cwd,
				sources,
				compiled: {
					rules: [],
					caseInsensitivePaths: this.config.caseInsensitivePaths
				},
				lastError: message,
				failed: true
			});
			this.reconcileWatch(key, sources);
			throw error;
		}
	}
	/**
	* Re-read the rule-file chain for one cwd (watch-driven or
	* `/rules reload`). A bad file NEVER crashes the process: the previous
	* rules stay active, the error is logged and reported on the next
	* `/rules` output.
	*
	* A previously effective rule file that has disappeared from disk (an
	* unlink during a delete/recreate save, transient mount loss, a renamed
	* file) is TEMPORARY absence, not an empty policy: when no user rule source
	* replaces it (no fallback and no `searchUp` file takes over), the previous
	* compiled chain stays active with a warning and a degraded `lastError` — an
	* HMR reload can never widen an allow-by-default policy to "no rules". An
	* explicitly empty file (`rules: []`, or an empty/comment-only document)
	* still loads as an intentional empty rule set because the source exists and
	* resolves. Watchers for a missing source stay attached, and when the
	* source's parent directory vanished too, a candidate watch on its deepest
	* existing ancestor adopts the recreated file.
	* @param cwd - the workspace root.
	*/
	reload(cwd) {
		const key = this.cacheKey(cwd);
		const previous = this.byCwd.get(key);
		const missing = this.missingSources(previous);
		if (previous !== void 0 && missing.length > 0) {
			const nextUserSources = this.resolveUserSources(cwd);
			if (nextUserSources.length === 0) {
				this.retainTemporarilyMissing(key, cwd, previous, missing);
				return;
			}
			this.ctx.logger.warn(`permission-rules: rule source(s) missing for ${cwd}: ${missing.join(", ")}; loading the replacement chain ${nextUserSources.join(", ")}`);
		}
		try {
			const loaded = this.load(cwd);
			if (loaded.lastError !== void 0 && previous !== void 0 && (previous.compiled.rules.length > 0 || previous.failed === true)) {
				this.ctx.logger.warn(`permission-rules: reload failed for ${cwd}: ${loaded.lastError} (keeping previous rules)`);
				this.byCwd.set(key, {
					...previous,
					lastError: loaded.lastError
				});
				this.reconcileWatch(key, [.../* @__PURE__ */ new Set([...previous.sources, ...loaded.sources])]);
				return;
			}
			const vanished = this.missingSources(previous);
			if (previous !== void 0 && vanished.length > 0 && this.resolveUserSources(cwd).length === 0) {
				this.retainTemporarilyMissing(key, cwd, previous, vanished);
				return;
			}
			this.byCwd.set(key, loaded);
			this.reconcileWatch(key, loaded.sources);
			this.ctx.logger.info(`permission-rules: reloaded ${loaded.compiled.rules.length} rule(s) from ${loaded.sources.join(", ") || "(empty rule set)"} for ${cwd}`);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.ctx.logger.warn(`permission-rules: reload failed for ${cwd}: ${message} (keeping previous rules)`);
			if (previous !== void 0) {
				this.byCwd.set(key, {
					...previous,
					lastError: message
				});
				this.reconcileWatch(key, [.../* @__PURE__ */ new Set([...previous.sources, ...this.resolveSources(cwd)])]);
			} else {
				const sources = this.resolveSources(cwd);
				this.byCwd.set(key, {
					cwd,
					sources,
					compiled: {
						rules: [],
						caseInsensitivePaths: this.config.caseInsensitivePaths
					},
					lastError: message,
					failed: true
				});
				this.reconcileWatch(key, sources);
			}
		}
	}
	/** Sources of `previous` that are no longer on disk (temporary absence). */
	missingSources(previous) {
		return previous === void 0 ? [] : previous.sources.filter((source) => !existsSync(source));
	}
	/**
	* Keep the previous compiled chain active because one of its sources is
	* temporarily missing and no user rule source replaces it. The degraded
	* state is recorded (`lastError` + warning) and every retained watcher keeps
	* observing the source so a recreated file hot-reloads it.
	*/
	retainTemporarilyMissing(key, cwd, previous, missing) {
		const message = `rule file temporarily missing: ${missing.join(", ")} (keeping the previous ${previous.compiled.rules.length} rule(s) active)`;
		this.ctx.logger.warn(`permission-rules: reload for ${cwd} degraded: ${message}`);
		this.byCwd.set(key, {
			...previous,
			lastError: message
		});
		this.reconcileWatch(key, previous.sources);
		this.watchMissingSources(key, missing);
	}
	/**
	* Keep a temporarily missing source's recreation observable. While its
	* parent directory exists, Chokidar's file watcher re-emits `add`/`change`
	* when the file returns (probed on chokidar v5: unlink → recreate still
	* yields `change` + `add`). When the parent directory vanished too, that
	* watcher is dead; drop it and put a candidate watch on the deepest existing
	* ancestor so the recreated file is adopted through the normal upgrade path.
	*/
	watchMissingSources(cwd, missing) {
		for (const source of missing) {
			if (existsSync(dirname(source))) continue;
			this.dropWatcher(source);
			this.attachCandidateWatch(cwd, source);
		}
	}
	/**
	* The match context `when`/`agents` conditions evaluate against: host
	* facts plus the caller's agent-identity candidates derived from the
	* session header (`main` for top-level sessions, `subagent` for
	* subagent children, `preset:<name>` when a preset composed the agent).
	* @param exec - the pending call whose caller supplies the identity.
	*/
	matchContext(exec) {
		const profile = this.profileOfSession(exec?.agent?.session.id);
		return {
			platform: process.platform,
			env: process.env,
			agents: agentCandidates(exec?.agent),
			host: exec?.host?.id ?? "local",
			...profile === void 0 ? {} : { profile },
			...exec === void 0 ? {} : this.toolMatchContext(exec.name)
		};
	}
	/**
	* The policy's own files for a workspace plus every other loaded source.
	* The shipped baseline, an absolute rulesFile, the configured fallback,
	* every watched project file, and the not-yet-created default project
	* path are all protected: otherwise an agent could create the first rule
	* file in a workspace and self-grant an allow.
	*/
	protectedPolicyPaths(cwd) {
		const cfg = this.config;
		const set = new Set(this.knownRuleSources());
		if (cfg.builtin.enabled) set.add(cfg.builtin.path);
		if (isAbsolute(cfg.rulesFile)) set.add(cfg.rulesFile);
		else set.add(join(cwd, cfg.rulesFile));
		if (cfg.fallbackPath !== void 0) set.add(isAbsolute(cfg.fallbackPath) ? cfg.fallbackPath : resolve(cfg.fallbackPath));
		if (cfg.statePath !== void 0) set.add(cfg.statePath);
		else set.add(this.profileStatePath());
		if (cfg.auditLedgerPath !== void 0) set.add(cfg.auditLedgerPath);
		for (const source of this.resolveUserSources(cwd)) set.add(source);
		return [...set];
	}
	/**
	* A hard pre-rule refusal when an agent tool call targets the permission
	* policy itself. `protectPolicyFiles: false` opts out for deployments
	* whose policy is owned by another editor channel. The settings RPC is
	* not a tool call and never reaches this check.
	*/
	policyProtectionReason(exec) {
		if (!this.config.protectPolicyFiles) return void 0;
		const cwd = exec.agent?.session.header.cwd ?? process.cwd();
		if (!touchesProtectedPolicyFile(exec.name, exec.arguments, cwd, this.protectedPolicyPaths(cwd))) return void 0;
		return "permission policy files are read-only to agents; use /rules or the settings page instead";
	}
	/**
	* The monotonic guard registered on `ctx.tools` when the host provides
	* one. `tools/pre-execute` is a cooperative waterfall: an earlier
	* listener can claim the call and never reach this plugin. The guard runs
	* after every pre-execute listener and approval, so a deny rule (or policy
	* self-protection) cannot be turned back into permission by ordering.
	* Only deny is monotonic by design; ask still has to remain in the
	* waterfall because a guard has no approval outcome.
	* @param exec - the prepared execution, after pre-execute and approval.
	* @returns a denial reason, or undefined when no monotonic refusal applies.
	*/
	guard(exec) {
		if (!this.config.enforce) return void 0;
		const cwd = exec.agent?.session.header.cwd ?? process.cwd();
		const mutable = exec;
		let loaded;
		try {
			loaded = this.rulesFor(cwd);
		} catch (error) {
			return `permission policy unavailable: ${error instanceof Error ? error.message : String(error)}`;
		}
		const deny = (reason) => {
			this.audit(mutable, loaded, void 0, "deny", false, "deny", reason);
			return reason;
		};
		const protection = this.policyProtectionReason(exec);
		if (protection !== void 0) return deny(protection);
		const inactive = this.proxyInactiveReason(mutable);
		if (inactive !== void 0) return deny(inactive);
		const remote = this.remoteHostNetworkReason(mutable);
		if (remote !== void 0) return deny(remote);
		if (this.missingPolicyApplies(cwd) && this.config.onMissingPolicy === "deny") return deny(this.missingPolicyReason("deny"));
		const hit = matchRules(loaded.compiled, exec.name, exec.arguments, cwd, this.matchContext(exec));
		if (hit !== void 0 && hit.rule.action === "deny") {
			this.audit(mutable, loaded, hit, "deny");
			return hit.rule.reason;
		}
		if (hit === void 0 && this.webToolFallback(mutable) === "deny") return deny(blockMessage(defaultDecision(this.resolveNetworkMode(exec.agent?.session).mode, this.config.network.unlisted)));
		if (hit === void 0 && this.config.defaultAction === "deny") return deny(`permission policy default action is deny (no rule matched)`);
	}
	/** Record that the mount registered the host's monotonic guard (used by `/rules doctor`). */
	markGuardRegistered() {
		this.guardRegistered = true;
	}
	/**
	* The `tools/pre-execute` listener. A deny/ask hit returns the decision
	* (first match wins, short-circuiting downstream listeners); an allow hit
	* and a passthrough MUST delegate via `next()` so later listeners keep
	* their say. Network-scoped rule hits on tool calls carry the structured
	* `[network: …]` marker; when NO rule matches a web tool
	* (`web_fetch`/`web_search`) the network mode default applies (deny-all
	* denies, whitelist asks/denies, allow-all passes). Shell tools are
	* normally not gated here — the proxy enforces their traffic per
	* connection — EXCEPT when the proxy is enabled but inactive: then a
	* restricting mode denies the tool outright (the one case where the
	* per-connection seam cannot run at all).
	* Under `enforce: false` (dry-run) a deny/ask hit also delegates — the
	* record keeps the would-be action with `dryRun: true` and the actual
	* downstream outcome. Audit is appended once the final outcome is
	* known, so the recorded `outcome` matches what the waterfall settled
	* on.
	* Configured quotas are a gate on calls the rule layer would admit
	* (`allow` or `ask`): such a call is counted for its session and denied
	* once the first matching quota is exhausted. Hard denials (policy
	* protection, inactive/remote network, rule deny, user deny) return
	* before the quota gate and are never counted. Dry-run counts exactly
	* as enforcement would, records the would-be quota denial with
	* `dryRun: true`, and still delegates. Ask grants satisfy the rule's
	* ask but never bypass the quota.
	* @param exec - the pending call (name, parsed arguments, caller agent).
	* @param next - the downstream chain.
	* @returns the pre-execute decision.
	*/
	async preExecute(exec, next) {
		const cwd = exec.agent?.session.header.cwd ?? process.cwd();
		const loaded = this.rulesFor(cwd);
		const protection = this.policyProtectionReason(exec);
		if (protection !== void 0) {
			if (!this.config.enforce) {
				const decision = await next();
				this.audit(exec, loaded, void 0, decision.kind, true, "deny", protection);
				return decision;
			}
			this.audit(exec, loaded, void 0, "deny", false, "deny", protection);
			return {
				kind: "deny",
				reason: protection
			};
		}
		const inactive = this.proxyInactiveReason(exec);
		if (inactive !== void 0) {
			if (!this.config.enforce) {
				const decision = await next();
				this.audit(exec, loaded, void 0, decision.kind, true, "deny", inactive);
				return decision;
			}
			this.audit(exec, loaded, void 0, "deny", false, "deny", inactive);
			return {
				kind: "deny",
				reason: inactive
			};
		}
		const remote = this.remoteHostNetworkReason(exec);
		if (remote !== void 0) {
			if (!this.config.enforce) {
				const decision = await next();
				this.audit(exec, loaded, void 0, decision.kind, true, "deny", remote);
				return decision;
			}
			this.audit(exec, loaded, void 0, "deny", false, "deny", remote);
			return {
				kind: "deny",
				reason: remote
			};
		}
		if (this.missingPolicyApplies(cwd) && this.config.onMissingPolicy !== "allow") {
			const action = this.config.onMissingPolicy;
			const quota = action === "ask" ? this.evaluateQuotas(exec) : void 0;
			if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, void 0, quota, next);
			return this.configuredDecision(exec, loaded, action, this.missingPolicyReason(action), next, quota);
		}
		const hit = matchRules(loaded.compiled, exec.name, exec.arguments, cwd, this.matchContext(exec));
		if (hit !== void 0 && hit.rule.action !== "allow") {
			const reason = hit.rule.network !== void 0 ? `${hit.rule.action === "deny" ? "[network: denied]" : "[network: approval required]"} ${hit.rule.reason}` : hit.rule.reason;
			const quota = hit.rule.action === "ask" ? this.evaluateQuotas(exec) : void 0;
			if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, hit, quota, next);
			if (!this.config.enforce) {
				const decision = await next();
				this.audit(exec, loaded, hit, decision.kind, true, void 0, void 0, false, quota);
				return decision;
			}
			if (hit.rule.action === "ask" && this.hasGrant(exec.agent?.session.id, hit.rule.ruleId)) {
				const decision = await next();
				this.audit(exec, loaded, hit, decision.kind, false, void 0, void 0, true, quota);
				return decision;
			}
			const outcome = hit.rule.action;
			this.audit(exec, loaded, hit, outcome, false, void 0, void 0, false, quota);
			return {
				kind: outcome,
				reason
			};
		}
		if (hit === void 0) {
			const fallback = this.webToolFallback(exec);
			if (fallback !== void 0) {
				const quota = fallback === "ask" ? this.evaluateQuotas(exec) : void 0;
				if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, void 0, quota, next, fallback);
				if (!this.config.enforce) {
					const decision = await next();
					this.audit(exec, loaded, void 0, decision.kind, true, fallback, void 0, false, quota);
					return decision;
				}
				this.audit(exec, loaded, void 0, fallback, false, fallback, void 0, false, quota);
				return {
					kind: fallback,
					reason: blockMessage(defaultDecision(this.resolveNetworkMode(exec.agent?.session).mode, this.config.network.unlisted))
				};
			}
			if (this.config.defaultAction !== "allow") {
				const action = this.config.defaultAction;
				const quota = action === "ask" ? this.evaluateQuotas(exec) : void 0;
				if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, void 0, quota, next);
				return this.configuredDecision(exec, loaded, action, `permission policy default action is ${action} (no rule matched)`, next, quota);
			}
		}
		const quota = this.evaluateQuotas(exec);
		if (quota?.exceeded === true) return this.quotaDeniedDecision(exec, loaded, hit, quota, next);
		if (isShellTool(exec.name)) this.markShell(exec);
		const decision = await next();
		this.audit(exec, loaded, hit, decision.kind, false, void 0, void 0, false, quota);
		return decision;
	}
	/**
	* Whether the workspace has a user-authored policy (project file,
	* absolute rulesFile, or fallback). The shipped baseline is not counted:
	* `onMissingPolicy` exists for deployments that require an explicit
	* per-workspace policy, not merely a baseline file.
	*/
	missingPolicyApplies(cwd) {
		if (this.config.onMissingPolicy === "allow") return false;
		return this.resolveUserSources(cwd).length === 0;
	}
	/** The model-facing reason for a missing-policy or default-action decision. */
	missingPolicyReason(action) {
		return action === "deny" ? "permission policy is missing for this workspace (onMissingPolicy: deny)" : "permission policy is missing for this workspace (onMissingPolicy: ask)";
	}
	/**
	* Apply a configured terminal action (missing policy or default action)
	* through the same audit/dry-run path as a rule hit. The action is not a
	* rule hit, so the row carries the action/outcome but no rule index.
	*/
	async configuredDecision(exec, loaded, action, reason, next, quota) {
		if (!this.config.enforce) {
			const decision = await next();
			this.audit(exec, loaded, void 0, decision.kind, true, action, reason, false, quota);
			return decision;
		}
		this.audit(exec, loaded, void 0, action, false, action, reason, false, quota);
		return {
			kind: action,
			reason
		};
	}
	/**
	* The quota bucket for a call: its session id, or the shared host bucket
	* when the call has no session. Session-less calls are counted (not
	* silently exempted) so the gate cannot be bypassed by an unattributable
	* caller; the host bucket has process lifetime and is never persisted.
	*/
	quotaBucketKey(exec) {
		const sessionId = exec.agent?.session.id;
		return sessionId === void 0 ? HOST_QUOTA_BUCKET : `session:${sessionId}`;
	}
	/**
	* Apply the configured quotas to one policy-admitted (`allow`/`ask`) call.
	* The first quota whose `tools`/`agents` match applies (first-match, like
	* rules). On capacity the call is NOT counted (matching enforcement and
	* keeping the windowed history bounded); otherwise the call's timestamp is
	* recorded and the post-admission usage returned. Returns undefined when
	* no quota matches.
	*/
	evaluateQuotas(exec) {
		const quotas = this.config.quotas;
		if (quotas.length === 0) return void 0;
		const candidates = agentCandidates(exec.agent);
		const quota = quotas.find((candidate) => quotaMatches(candidate, exec.name, candidates));
		if (quota === void 0) return void 0;
		const bucketKey = this.quotaBucketKey(exec);
		let bucket = this.quotaCalls.get(bucketKey);
		if (bucket === void 0) {
			bucket = /* @__PURE__ */ new Map();
			this.quotaCalls.set(bucketKey, bucket);
		}
		let timestamps = bucket.get(quota.id);
		if (timestamps === void 0) {
			timestamps = [];
			bucket.set(quota.id, timestamps);
		}
		const now = Date.now();
		pruneQuotaCalls(timestamps, now, quota.windowMs);
		const usage = timestamps.length;
		if (usage >= quota.maxCalls) return {
			id: quota.id,
			usage,
			maxCalls: quota.maxCalls,
			windowMs: quota.windowMs,
			exceeded: true,
			reason: quotaDenialReason(quota.id, usage, quota.maxCalls, quota.windowMs)
		};
		timestamps.push(now);
		return {
			id: quota.id,
			usage: usage + 1,
			maxCalls: quota.maxCalls,
			windowMs: quota.windowMs
		};
	}
	/** Current usage of one quota for a bucket, without mutating state. */
	quotaUsage(bucketKey, quota, now) {
		const timestamps = this.quotaCalls.get(bucketKey)?.get(quota.id);
		return timestamps === void 0 ? 0 : activeQuotaCalls(timestamps, now, quota.windowMs);
	}
	/**
	* Terminate a policy-admitted call whose quota is exhausted: deny with the
	* quota's readable reason (or, under dry-run, record the would-be denial
	* and delegate). The caller already has the audit facts for the row.
	*/
	async quotaDeniedDecision(exec, loaded, hit, quota, next, modeDefault) {
		if (!this.config.enforce) {
			const decision = await next();
			this.audit(exec, loaded, hit, decision.kind, true, modeDefault, void 0, false, quota);
			return decision;
		}
		this.audit(exec, loaded, hit, "deny", false, modeDefault, void 0, false, quota);
		return {
			kind: "deny",
			reason: quota.reason ?? quotaDenialReason(quota.id, quota.usage, quota.maxCalls, quota.windowMs)
		};
	}
	/**
	* The mode-default decision for an unlisted web-tool call, or undefined
	* when the policy is disabled, the tool is not a web tool, or the mode
	* allows. Shell tools always yield undefined here (the proxy decides
	* their traffic per connection).
	*/
	webToolFallback(exec) {
		const network = this.config.network;
		if (!network.enabled || isShellTool(exec.name) || !WEB_TOOLS.includes(exec.name)) return void 0;
		const { mode } = this.resolveNetworkMode(exec.agent?.session);
		const fallback = defaultDecision(mode, network.unlisted);
		return fallback.action === "allow" ? void 0 : fallback.action;
	}
	/** Whether the policy proxy is mounted and bound (shell traffic is adjudicated per connection). */
	proxyActive() {
		const proxy = this.networkProxy;
		return proxy !== void 0 && proxy.port > 0;
	}
	/**
	* The fail-closed guard for shell tools when the network policy is
	* enabled but its proxy never bound. Shell subprocess traffic has no
	* tool-layer target to match, so without the proxy the policy cannot be
	* enforced at all — a restricting mode therefore denies the call instead
	* of letting it out unproxied. `allow-all` is already permissive and
	* needs no guard. The refusal outranks an `allow` rule (that rule allows
	* the tool, not unadjudicated egress).
	* @param exec - the pending call.
	* @returns the structured denial reason, or undefined when no guard applies.
	*/
	proxyInactiveReason(exec) {
		if (!this.config.network.enabled || !isShellTool(exec.name) || this.proxyActive()) return void 0;
		const { mode } = this.resolveNetworkMode(exec.agent?.session);
		if (mode === "allow-all") return void 0;
		return `[network: denied] the network policy proxy is inactive (${this.proxyError ?? "the proxy is not running"}) — shell network access cannot be enforced in ${mode} mode, so the call is blocked until the proxy binds (run /rules network; check network.proxyBind/network.proxyPort)`;
	}
	/**
	* The network proxy only covers this host's child processes. A shell call
	* dispatched to another execution host has no route through it, so a
	* restricting mode would silently become allow-all there. Refuse the call
	* until the deployment explicitly chooses `network.mode: allow-all` (or
	* disables the policy); this is the remote-execution twin of
	* {@link proxyInactiveReason}.
	*/
	remoteHostNetworkReason(exec) {
		if (!this.config.network.enabled || !isShellTool(exec.name) || exec.host === void 0) return void 0;
		const { mode } = this.resolveNetworkMode(exec.agent?.session);
		if (mode === "allow-all") return void 0;
		return `[network: denied] shell execution targets remote host "${String(exec.host.id)}", but the permission-rules network proxy only governs this local host; in ${mode} mode the call is refused. Set network.mode: allow-all (or network.enabled: false) to accept that remote egress is unmanaged.`;
	}
	/**
	* Append the log-only `permissionRules/decision` audit event for every
	* decision (passthrough included unless `audit: 'hits'`), requesting the
	* envelope's `ignorable: true` marker so any harness build can load the
	* log. Hosts whose `Session.append` predates the marker (the rc.6 line)
	* or keeps the later surface-only signature (the `0.1.2-rc`, `0.1.3-alpha`
	* and `0.1.5-alpha` lines) silently drop the options bag, leaving the
	* event unmarked and sessions unresumable on stricter hosts — the runtime
	* therefore detects such hosts BEFORE the first append (peer version) and
	* re-checks after the first append (returned envelope), then degrades:
	* session-log audit is disabled with a one-time warning unless
	* `allowUnmarkedAudit: true` opts back in. The `0.1.2-alpha` line refuses
	* plugin event types on read even when marked, so its version gate
	* disables audit the same way (see `isUnmarkedHostVersion`). `source`
	* names the matched rule's file, or the nearest effective file on a
	* passthrough; `cwd`
	* names the workspace the rules were resolved for; `dryRun` marks
	* would-be deny/ask hits under `enforce: false`; `modeDefault` records a
	* network mode-default decision on a web tool (no rule fired). Issue #48
	* adds `ruleId` to every hit row (explicit `id` or content fingerprint;
	* `ruleIndex` is retained) and `passthroughReason` to every passthrough
	* row, so a fleet consumer can tell routine no-match traffic from a
	* degraded/stale policy and from a workspace with no rule file. Quota
	* matches add `quotaId`/`quotaUsage`/`quotaMaxCalls`/`quotaWindowMs`, plus
	* `quotaExceeded` on a denial whose `reason` is the quota's readable
	* denial text; a quota denial of a rule hit keeps the rule attribution
	* (action stays the rule's action, outcome becomes deny) just like a
	* downstream denial.
	* Agentless calls have no session to audit; append failures are
	* contained so an audit hiccup can never change a permission decision.
	* @param exec - the pending call.
	* @param loaded - the rules in effect.
	* @param hit - the first matching rule, or undefined for passthrough.
	* @param outcome - the final pre-execute decision.
	* @param dryRun - mark the record as a would-be decision (dry-run mode).
	* @param modeDefault - the network mode-default action when no rule fired.
	* @param networkReason - the mode-default reason to record instead of the generic text (proxy-inactive denial).
	* @param granted - true when a user-issued session grant satisfied the ask rule.
	* @param quota - the matched quota's facts, when quotas are configured.
	*/
	audit(exec, loaded, hit, outcome, dryRun = false, modeDefault, networkReason, granted = false, quota) {
		if (this.config.audit === "hits" && hit === void 0 && modeDefault === void 0 && quota === void 0) return;
		const agent = exec.agent;
		const quotaDenied = quota?.exceeded === true;
		const action = hit === void 0 ? quotaDenied ? "deny" : modeDefault ?? "passthrough" : hit.rule.action;
		const profile = this.profileOfSession(agent?.session.id);
		const reason = quotaDenied ? quota.reason : hit !== void 0 ? hit.rule.reason : modeDefault === void 0 ? void 0 : networkReason ?? `${modeDefault === "deny" ? "[network: denied]" : "[network: approval required]"} network mode default (no rule matched)`;
		const data = {
			toolName: exec.name,
			callId: exec.callId,
			source: hit === void 0 ? loaded.sources[0] ?? "" : loaded.sources[hit.rule.sourceIndex] ?? "",
			action,
			outcome,
			cwd: loaded.cwd,
			policyHash: this.policyHash(loaded, profile),
			...profile === void 0 ? {} : { profile },
			...hit === void 0 ? {} : {
				ruleIndex: hit.ruleIndex,
				ruleId: hit.rule.ruleId
			},
			...reason === void 0 ? {} : { reason },
			...hit === void 0 && modeDefault === void 0 && !quotaDenied ? { passthroughReason: this.passthroughReason(loaded) } : {},
			...quota === void 0 ? {} : {
				quotaId: quota.id,
				quotaUsage: quota.usage,
				quotaMaxCalls: quota.maxCalls,
				quotaWindowMs: quota.windowMs,
				...quotaDenied ? { quotaExceeded: true } : {}
			},
			...dryRun ? { dryRun: true } : {},
			...granted ? { granted: true } : {}
		};
		this.appendAuditLedger("decision", data, agent);
		if (agent === void 0) return;
		const pluginRecord = this.pluginRecordAppender();
		if (this.auditSupport === "unsupported" && pluginRecord === null) return;
		if (this.auditSupport === "unknown" && !this.config.allowUnmarkedAudit) {
			if (pluginRecord !== null) this.auditSupport = "supported";
			else {
				const version = this.peerVersion();
				if (version === null || isUnmarkedHostVersion(version)) {
					this.auditSupport = "unsupported";
					this.warnUnmarkedAuditHost();
					return;
				}
			}
		}
		try {
			const result = this.appendAudit(agent, data, pluginRecord);
			if (pluginRecord === null) this.probeAuditResult(result);
		} catch (error) {
			this.ctx.logger.warn(`permission-rules: audit append failed: ${String(error)}`);
		}
	}
	/**
	* Why a passthrough row produced no hit (issue #48):
	* `rules-not-loaded` when the effective chain is degraded (a file-level
	* load/reload failure left empty or previous rules, or per-rule load
	* errors disabled entries), `out-of-scope` when no rule file applies to
	* the workspace at all, `no-match` otherwise. A `fail`-policy initial
	* load never reaches this point — it throws instead.
	*/
	passthroughReason(loaded) {
		if (loaded.lastError !== void 0 || (loaded.issues?.length ?? 0) > 0) return "rules-not-loaded";
		if (loaded.sources.length === 0) return "out-of-scope";
		return "no-match";
	}
	/** After the first append, probe the returned envelope for the ignorable marker (host capability detection). */
	probeAuditResult(result) {
		if (this.auditSupport === "unknown" && !this.config.allowUnmarkedAudit) {
			if (isMarkedAuditEvent(result)) this.auditSupport = "supported";
			else {
				this.auditSupport = "unsupported";
				this.warnUnmarkedAuditHost();
			}
		}
	}
	/**
	* Append one audit event through the session surface. On 0.3.0-rc.2+ hosts
	* with `appendPluginRecord`, write a marked `plugin:` record; otherwise use
	* the legacy ignorable append and let the probe decide capability.
	*/
	appendAudit(agent, data, pluginRecord = this.pluginRecordAppender()) {
		if (pluginRecord !== null) return pluginRecord(agent.session, `${PLUGIN_RECORD_PREFIX}decision`, data);
		return agent.session.append("permissionRules/decision", data, { ignorable: true });
	}
	/**
	* Stable fingerprint of the effective decision policy: rule content ids in
	* evaluation order, whether each rule is enabled, and the configuration
	* that can decide a call without a rule hit. Rule indices and absolute
	* source paths are intentionally excluded so two hosts with the same
	* policy content agree.
	*/
	policyHash(loaded, profile) {
		const quotas = this.config.quotas;
		const payload = {
			v: 1,
			rules: loaded.compiled.rules.map((rule) => [
				rule.ruleId,
				rule.enabled,
				rule.action
			]),
			defaultAction: this.config.defaultAction,
			onMissingPolicy: this.config.onMissingPolicy,
			...profile === void 0 ? {} : { profile },
			network: {
				enabled: this.config.network.enabled,
				mode: this.config.network.mode,
				unlisted: this.config.network.unlisted
			},
			...quotas.length === 0 ? {} : { quotas: quotas.map((quota) => ({
				id: quota.id,
				tools: quota.tools,
				agents: quota.agents,
				maxCalls: quota.maxCalls,
				windowMs: quota.windowMs
			})) }
		};
		return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
	}
	/**
	* Mirror one audit row to the optional append-only JSONL ledger. The
	* ledger is independent of session log format and of the experimental
	* plugin-record API; failures are contained and warned once.
	*/
	appendAuditLedger(kind, data, agent) {
		const path = this.config.auditLedgerPath;
		if (path === void 0) return;
		const entry = {
			v: 1,
			time: Date.now(),
			kind,
			...agent === void 0 ? {} : {
				sessionId: agent.session.id,
				agentId: agent.id
			},
			data
		};
		try {
			mkdirSync(dirname(path), { recursive: true });
			appendFileSync(path, `${JSON.stringify(entry)}\n`, {
				encoding: "utf8",
				mode: 384
			});
		} catch (error) {
			if (!this.ledgerWarned) {
				this.ledgerWarned = true;
				this.ctx.logger.warn(`permission-rules: audit ledger write failed at ${path}: ${error instanceof Error ? error.message : String(error)} (decisions remain subject to the session sink)`);
			}
		}
	}
	/**
	* Resolve the network policy mode. An explicit config mode wins; `auto`
	* maps the official sandbox preset (`read-only` → deny-all,
	* `workspace-write` → whitelist, `danger-full-access` → allow-all) with
	* `network.autoFallback` covering hosts without the sandbox-policy
	* service. The official Auto Review preset also uses a full-access
	* sandbox, but it is an approval-governed mode, so its network default is
	* the whitelist rather than allow-all; that keeps the model reviewer from
	* silently becoming the only control on per-connection egress. An explicit
	* `network.mode` still wins.
	* @param session - optional session whose override outranks the default.
	* @returns the resolved mode plus the sandbox preset it came from.
	*/
	resolveNetworkMode(session) {
		const cfg = this.config.network;
		if (cfg.mode !== "auto") return {
			mode: cfg.mode,
			sandboxMode: void 0
		};
		const policy = this.ctx.get("sandboxPolicy");
		if (policy === void 0) return {
			mode: cfg.autoFallback,
			sandboxMode: void 0
		};
		const sandboxMode = session === void 0 ? policy.defaultMode : policy.resolve?.({ session })?.mode ?? policy.defaultMode;
		if (session !== void 0) {
			if (this.ctx.get("permissionPresets")?.current?.(session) === "auto") return {
				mode: "whitelist",
				sandboxMode
			};
		}
		return {
			mode: networkModeForSandbox(sandboxMode, cfg.autoFallback),
			sandboxMode
		};
	}
	/**
	* The proxy-layer decision for one connection target: first-match
	* network rules from ONE chain — the attributed session's workspace when
	* the connection can be traced to an in-flight shell call (or the caller
	* supplies `cwd`), otherwise the configured host chain — then the mode
	* default. Rules from unrelated, merely cached workspaces never
	* participate: a permissive allow in workspace A must not authorize
	* traffic from workspace B. Shell subprocess traffic counts as `bash`/
	* `pwsh` tool candidates; loopback handling follows config.
	*
	* @param target - the adjudicated target.
	* @param cwd - explicit workspace for a settings-page action (a string),
	*   an explicit session-less host-level ask (`null`), or undefined to use
	*   the current proxy attribution.
	*/
	decideProxyTarget(target, cwd) {
		const attribution = cwd === void 0 ? this.proxyAttribution() : void 0;
		if (cwd === void 0) {
			const ambiguous = this.ambiguousProxySessions();
			if (ambiguous !== void 0) return ambiguous(target);
		}
		const session = attribution?.agent?.session;
		const { mode } = this.resolveNetworkMode(session);
		const profile = this.profileOfSession(attribution?.agent?.session.id);
		const context = {
			...attribution?.agent === void 0 ? {} : { agents: attribution.agents ?? [] },
			host: "local",
			...profile === void 0 ? {} : { profile }
		};
		return decideNetworkTarget(this.proxyChains(cwd, attribution), target, {
			mode,
			unlisted: this.config.network.unlisted,
			loopback: this.config.network.loopback,
			context
		});
	}
	/**
	* When more than one session has shell executions in flight, the proxy
	* cannot know which session opened a given TCP connection. Making that
	* ambiguity safe matters more than guessing newest: the decision must be
	* the intersection of every candidate session's policy, and an `ask`
	* from the intersection is refused (there is no single agent to attach
	* the approval to). A single session with several shells is unambiguous
	* and keeps the ordinary path.
	*/
	ambiguousProxySessions() {
		const live = this.liveInFlight();
		if (live.length === 0) return void 0;
		const bySession = /* @__PURE__ */ new Map();
		for (const entry of live) {
			const key = entry.agent?.session.id ?? "";
			const previous = bySession.get(key);
			if (previous === void 0 || entry.startedAt > previous.startedAt) bySession.set(key, entry);
		}
		if (bySession.size <= 1) return void 0;
		return (target) => {
			const rank = {
				allow: 0,
				ask: 1,
				deny: 2
			};
			let worst;
			for (const entry of bySession.values()) {
				const session = entry.agent?.session;
				const cwd = session?.header.cwd;
				const { mode } = this.resolveNetworkMode(session);
				const profile = this.profileOfSession(session?.id);
				const context = {
					...entry.agent === void 0 ? {} : { agents: agentCandidates(entry.agent) },
					host: "local",
					...profile === void 0 ? {} : { profile }
				};
				const decision = decideNetworkTarget(this.proxyChains(cwd === void 0 || cwd === "" ? null : cwd, void 0), target, {
					mode,
					unlisted: this.config.network.unlisted,
					loopback: this.config.network.loopback,
					context
				});
				if (worst === void 0 || rank[decision.action] > rank[worst.action]) worst = decision;
			}
			if (worst === void 0) return {
				action: "deny",
				matched: false,
				mode: this.resolveNetworkMode().mode
			};
			if (worst.action === "ask") return {
				...worst,
				action: "deny",
				reason: "network approval cannot be routed: multiple sessions have in-flight shell executions"
			};
			return worst;
		};
	}
	/**
	* The proxy's decision entry point. A rule or mode-default `ask` is
	* resolved through the official approval seam using the shell call that
	* is currently in flight; without a live session, an open turn, or a
	* composed answerer it stays the historical blocked-pending-approval
	* result. Only `allowed-once` opens the connection — the plugin never
	* caches a grant and never turns an unrelated approval into network
	* permission.
	*/
	async decideProxyTargetWithApproval(target) {
		const decision = this.decideProxyTarget(target);
		if (decision.action !== "ask") return decision;
		const attribution = this.newestInFlight();
		const approval = this.ctx.get("approval");
		if (attribution?.agent === void 0 || typeof approval?.request !== "function") return decision;
		const reason = decision.reason ?? decision.rule?.reason ?? "network target requires approval";
		let outcome;
		try {
			outcome = await approval.request({
				agent: attribution.agent,
				toolName: attribution.toolName,
				...attribution.callId !== void 0 ? { callId: attribution.callId } : {},
				reason,
				signal: attribution.signal
			});
		} catch (error) {
			return {
				...decision,
				action: "deny",
				reason: `network approval unavailable: ${error instanceof Error ? error.message : String(error)}`
			};
		}
		if (outcome === "allowed-once") return {
			...decision,
			action: "allow"
		};
		return {
			...decision,
			action: "deny",
			reason: `network approval ${outcome === "rejected" ? "rejected" : outcome === "cancelled" ? "cancelled" : "unavailable"}`
		};
	}
	/**
	* Resolve the SINGLE chain that judges one proxy connection. A connection
	* attributed to a live shell execution is judged only by that session
	* workspace's chain; an unattributed (host/plugin-level) connection uses
	* the configured host chain. If the attributed workspace's chain cannot be
	* loaded, the returning list is empty so the mode default (fail-closed)
	* applies rather than borrowing another workspace's rules.
	*/
	proxyChains(cwd, attribution = this.proxyAttribution()) {
		const effective = cwd === null ? void 0 : cwd ?? attribution?.agent?.session.header.cwd;
		if (effective !== void 0 && effective !== "") {
			const key = this.cacheKey(effective);
			const loaded = this.byCwd.get(key);
			if (loaded === void 0) return [];
			return [{
				ruleset: loaded.compiled,
				sources: loaded.sources
			}];
		}
		const host = this.hostChain();
		return host === void 0 ? [] : [host];
	}
	/**
	* The CONFIGURED chain a session-less connection is judged against: the
	* chain for the host process's own working directory (project rule file →
	* an absolute `rulesFile` → the configured fallback → the shipped
	* baseline), loaded on first use. Proxy traffic that carries no session —
	* the harness's own plugin-market catalog/update/npm lookups at boot — used
	* to be judged against an empty chain and therefore always hit the mode
	* default, so a target an already-configured allow rule permits stayed
	* blocked until some session had run a tool call (issue #18). The chain is
	* kept OUT of `byCwd` on purpose: it never serves a connection that is
	* attributed to a session (that connection is judged by its own workspace
	* chain), and only judges unattributed host/plugin-level traffic. It is not
	* watched either: the session-less window is the boot window, and the first
	* tool call of any session takes over with the normal per-workspace chain,
	* which is watched. An EXPLICIT reload still drops this
	* cache ({@link invalidateHostChain}) — `/rules reload`, the settings-page
	* reload and a settings save all reach it — because during the boot window a
	* corrected rule otherwise had no effect short of restarting the process.
	* @returns the configured chain, or undefined when it cannot be loaded (the mode default then applies).
	*/
	hostChain() {
		if (this.hostLoaded === void 0) try {
			this.hostLoaded = this.load(process.cwd());
		} catch (error) {
			if (!this.hostChainWarned) {
				this.hostChainWarned = true;
				this.ctx.logger.warn(`permission-rules: cannot load the configured rules for session-less connections at ${process.cwd()}: ${String(error)} (the network mode default applies)`);
			}
			return;
		}
		return {
			ruleset: this.hostLoaded.compiled,
			sources: this.hostLoaded.sources
		};
	}
	/**
	* Drop the cached session-less chain so the next proxy decision re-reads it,
	* and re-arm the one-shot warning so a file that has since become loadable
	* can report a failure again. Without this the cache was permanent: the
	* session-less chain is deliberately not a `byCwd` member and is not watched,
	* so neither `reloadAll()` nor a settings save ever reached it and a
	* corrected rule needed a process restart (issue #18 follow-up).
	*/
	invalidateHostChain() {
		this.hostLoaded = void 0;
		this.hostChainWarned = false;
	}
	/** Mark one delegated shell execution as in-flight (newest attribution wins). */
	markShell(exec) {
		const toolArgs = extractToolArgs(exec);
		const sessionTitle = this.getSessionTitle(exec.agent);
		this.inFlight.set(String(exec.callId), {
			tool: exec.name,
			callId: exec.callId,
			startedAt: Date.now(),
			agent: exec.agent,
			toolName: exec.name,
			...toolArgs !== void 0 ? { toolArgs } : {},
			...sessionTitle !== void 0 ? { sessionTitle } : {},
			signal: exec.signal
		});
	}
	/** Drop one shell execution when it settles. */
	unmarkShell(exec) {
		this.inFlight.delete(String(exec.callId));
	}
	/** The newest in-flight shell execution within the TTL, or undefined (best-effort attribution). */
	proxyAttribution() {
		const newest = this.newestInFlight();
		return newest === void 0 ? void 0 : {
			tool: newest.tool,
			toolName: newest.toolName,
			...newest.callId !== void 0 ? { callId: newest.callId } : {},
			...newest.agent !== void 0 ? { agent: newest.agent } : {},
			...newest.agent !== void 0 ? { agents: agentCandidates(newest.agent) } : {},
			...newest.toolArgs !== void 0 ? { toolArgs: newest.toolArgs } : {},
			...newest.sessionTitle !== void 0 ? { sessionTitle: newest.sessionTitle } : {}
		};
	}
	/** The newest live in-flight shell execution, dropping stale entries. */
	newestInFlight() {
		const live = this.liveInFlight();
		let newest;
		for (const entry of live) if (newest === void 0 || entry.startedAt > newest.startedAt) newest = entry;
		return newest;
	}
	/** Live in-flight shell executions, dropping stale entries. */
	liveInFlight() {
		const cutoff = Date.now() - IN_FLIGHT_TTL_MS;
		const live = [];
		for (const entry of this.inFlight.values()) {
			if (entry.startedAt < cutoff) {
				this.inFlight.delete(String(entry.callId));
				continue;
			}
			live.push(entry);
		}
		return live;
	}
	/**
	* The attributed session's title, when the host mounts the optional
	* `sessionTitle` service and it has already produced one. Probed through
	* `ctx.get` (like the sandbox-policy service) so hosts that predate the
	* service stay unaffected instead of failing to mount; title generation is
	* asynchronous, so an attributed block can legitimately have none.
	* @param agent - the attributed agent, or undefined for an agentless call.
	* @returns the title, or undefined when unavailable.
	*/
	getSessionTitle(agent) {
		if (agent === void 0) return void 0;
		const title = this.ctx.get("sessionTitle")?.get?.(agent.session)?.title;
		return typeof title === "string" && title.length > 0 ? title : void 0;
	}
	/**
	* Audit one proxy-layer block: the in-memory record is always kept
	* (settings page), the logger always warns, and when the block can be
	* attributed to an agent the `permissionRules/network` event is appended
	* with the same ignorable-marker discipline as the decision audit.
	*/
	auditNetworkBlock(record, attribution) {
		const agent = attribution?.agent;
		const data = {
			kind: "block",
			tool: record.tool,
			attributed: record.attributed,
			...record.callId !== void 0 ? { callId: record.callId } : {},
			domain: record.domain,
			...record.scheme !== void 0 ? { scheme: record.scheme } : {},
			...record.port !== void 0 ? { port: record.port } : {},
			action: record.action,
			mode: record.mode,
			matched: record.matched,
			source: record.source,
			...record.ruleIndex !== void 0 ? { ruleIndex: record.ruleIndex } : {},
			...record.reason !== void 0 ? { reason: record.reason } : {},
			time: record.time
		};
		this.appendAuditLedger("network", data, agent);
		if (agent === void 0) return;
		const pluginRecord = this.pluginRecordAppender();
		if (this.auditSupport === "unsupported" && pluginRecord === null) return;
		if (this.auditSupport === "unknown" && !this.config.allowUnmarkedAudit) {
			if (pluginRecord !== null) this.auditSupport = "supported";
			else {
				const version = this.peerVersion();
				if (version === null || isUnmarkedHostVersion(version)) {
					this.auditSupport = "unsupported";
					this.warnUnmarkedAuditHost();
					return;
				}
			}
		}
		try {
			const result = pluginRecord !== null ? pluginRecord(agent.session, `${PLUGIN_RECORD_PREFIX}network`, data) : agent.session.append("permissionRules/network", data, { ignorable: true });
			if (pluginRecord === null) this.probeAuditResult(result);
		} catch (error) {
			this.ctx.logger.warn(`permission-rules: network audit append failed: ${String(error)}`);
		}
	}
	/**
	* Mount the network proxy and the subprocess environment injection.
	* Called from {@link apply}; the proxy binds an ephemeral (or
	* configured) loopback port, the env injection only happens after a
	* successful bind, and every side effect is owned by an effect
	* disposer. A bind failure does NOT take the permission plugin down,
	* but it is fail-closed for network access: the error is recorded (the
	* settings page and `/rules network` show the inactive proxy) and
	* {@link proxyInactiveReason} denies shell tools while a restricting
	* mode cannot be enforced.
	*/
	async attachNetworkProxy() {
		const cfg = this.config.network;
		this.proxyError = void 0;
		this.captureAmbientUpstream();
		const proxy = new NetworkProxy({
			bind: cfg.proxyBind,
			port: cfg.proxyPort,
			maxRecent: cfg.proxyMaxRecent,
			decide: (target) => this.decideProxyTargetWithApproval(target),
			attribution: () => this.proxyAttribution(),
			onBlock: (record, attribution) => this.auditNetworkBlock(record, attribution),
			logger: this.ctx.logger,
			upstream: () => this.upstreamFor()
		});
		this.networkProxy = proxy;
		this.ctx.effect(() => () => {
			proxy.close();
			this.networkProxy = void 0;
		});
		try {
			const port = await proxy.start();
			if (cfg.injectEnv) {
				this.envRestore = injectProxyEnv(port, cfg.noProxy);
				this.ctx.effect(() => {
					const restore = this.envRestore;
					this.envRestore = void 0;
					return () => restore?.();
				});
			}
			const { mode, sandboxMode } = this.resolveNetworkMode();
			this.ctx.logger.info(`permission-rules: network proxy listening on ${cfg.proxyBind}:${port} (mode ${mode}${sandboxMode !== void 0 ? `, sandbox ${sandboxMode}` : ""})`);
		} catch (error) {
			this.proxyError = error instanceof Error ? error.message : String(error);
			this.ctx.logger.error(`permission-rules: network proxy failed to bind on ${cfg.proxyBind}:${cfg.proxyPort} (${this.proxyError}) — shell tools are DENIED while the network mode is restricting (file/command rules stay active; fix network.proxyBind/network.proxyPort or free the port, then save the network settings to retry)`);
		}
	}
	/**
	* Apply a live settings change to the network policy: rebind the proxy
	* when a bind/env-relevant knob changed (old proxy closed, old env
	* restored, new proxy + env installed). Web-tool gating and the decision
	* path read the config per call, so they need no rebind.
	*/
	async onNetworkConfigChanged() {
		if (!this.config.network.enabled) return;
		this.invalidateHostChain();
		await this.networkProxy?.close();
		this.envRestore?.();
		this.envRestore = void 0;
		await this.attachNetworkProxy();
	}
	/**
	* Capture the launch environment's proxy names exactly ONCE, before this
	* plugin injects its own. `onNetworkConfigChanged()` closes the old proxy and
	* restores the environment around a rebind, so a second capture could read
	* this plugin's own address back as if the operator had exported it — hence
	* the memo. The launch snapshot is immutable and preferred; `process.env` is
	* the fallback for hosts that expose no snapshot.
	*/
	captureAmbientUpstream() {
		if (this.ambientCaptured) return;
		this.ambientCaptured = true;
		const launch = this.ctx.get("launchEnvironment");
		const lookup = (name) => launch?.get(name)?.value ?? process.env[name];
		this.ambientUpstream = readAmbientProxy(lookup);
		this.warnAboutUpstream();
	}
	/** The one-shot upstream diagnostics: a discarded ambient proxy, or an `inherit` with nothing to inherit. */
	warnAboutUpstream() {
		if (this.upstreamWarned) return;
		this.upstreamWarned = true;
		const cfg = this.config.network;
		const ambient = this.ambientUpstream;
		const has = ambient !== void 0 && (ambient.http !== void 0 || ambient.https !== void 0);
		if (cfg.upstreamProxy === "off" && cfg.injectEnv && has) this.ctx.logger.warn(`permission-rules: an ambient proxy (${redactProxyUrl(ambient.https ?? ambient.http ?? "")}) is discarded for traffic through this proxy; set network.upstreamProxy to "inherit" to chain through it, or leave it to subprocesses only`);
		if (cfg.upstreamProxy === "inherit" && !cfg.injectEnv) this.ctx.logger.warn("permission-rules: network.upstreamProxy is only consulted for connections that reach this proxy; with injectEnv false, subprocess traffic keeps its own route");
		if (cfg.upstreamProxy === "inherit" && !has) this.ctx.logger.warn("permission-rules: network.upstreamProxy is \"inherit\" but the launch environment named no usable http(s) proxy (a SOCKS or malformed value is ignored; Node has no SOCKS client)");
	}
	/**
	* The upstream getter the proxy consults per connection. Undefined when the
	* setting is `off`, when no candidate is usable, or when the candidate points
	* back into this very proxy — a self-loop would recurse forever, so chaining
	* is disabled for it and warned about once.
	*/
	upstreamFor() {
		if (this.config.network.upstreamProxy === "off") return void 0;
		const ambient = this.ambientUpstream;
		if (ambient === void 0) return void 0;
		const selfPort = this.networkProxy?.port ?? 0;
		const selfHost = this.config.network.proxyBind;
		const usable = (value) => {
			if (value === void 0) return void 0;
			if (selfPort > 0 && isSelfUpstream(value, selfHost, selfPort)) {
				if (!this.selfLoopWarned) {
					this.selfLoopWarned = true;
					this.ctx.logger.warn(`permission-rules: network.upstreamProxy points at this proxy itself (${redactProxyUrl(value)}); chaining is disabled for it`);
				}
				return;
			}
			return value;
		};
		const http = usable(ambient.http);
		const https = usable(ambient.https);
		if (http === void 0 && https === void 0) return void 0;
		return {
			...http === void 0 ? {} : { http },
			...https === void 0 ? {} : { https }
		};
	}
	/** The upstream block of the network snapshot, already redacted. */
	upstreamSnapshot() {
		const setting = this.config.network.upstreamProxy;
		const mode = setting === "off" ? "off" : setting === "inherit" ? "inherit" : "url";
		const http = mode === "off" ? void 0 : mode === "url" ? setting : this.ambientUpstream?.http;
		const https = mode === "off" ? void 0 : mode === "url" ? setting : this.ambientUpstream?.https;
		return {
			mode,
			http: http === void 0 ? null : redactProxyUrl(http),
			https: https === void 0 ? null : redactProxyUrl(https),
			active: mode !== "off" && this.upstreamFor() !== void 0,
			chained: this.networkProxy?.chainedConnections() ?? 0
		};
	}
	/** The network snapshot the settings page and `/rules network` render. */
	networkSnapshot() {
		const cfg = this.config.network;
		const { mode, sandboxMode } = this.resolveNetworkMode();
		const proxy = this.networkProxy;
		const stats = proxy?.blockStats() ?? {
			denied: 0,
			askBlocked: 0
		};
		return {
			enabled: cfg.enabled,
			mode,
			configuredMode: cfg.mode,
			sandboxMode,
			proxyPort: proxy?.port ?? 0,
			proxyActive: this.proxyActive(),
			...this.proxyError !== void 0 ? { proxyError: this.proxyError } : {},
			denied: stats.denied,
			askBlocked: stats.askBlocked,
			recent: proxy?.recentBlocks() ?? [],
			upstream: this.upstreamSnapshot(),
			allowHostAction: cfg.allowHostAction,
			auditSupport: this.auditSupport
		};
	}
	/** The rule-file paths the settings-page editor may read or write: every
	* currently loaded source plus the per-workspace project files, the
	* configured fallback, and the host-level project file the session-less
	* chain resolves (so a not-yet-existing project file can be created). The
	* editor never touches arbitrary paths — and the built-in baseline is
	* excluded entirely (it is a shipped, read-only baseline, shown via
	* `/rules` attribution instead).
	*/
	knownRuleSources() {
		const cfg = this.config;
		const builtin = cfg.builtin.enabled ? cfg.builtin.path : void 0;
		const set = /* @__PURE__ */ new Set();
		for (const loaded of this.byCwd.values()) {
			for (const source of loaded.sources) {
				if (source === builtin) continue;
				set.add(source);
			}
			if (!isAbsolute(cfg.rulesFile)) set.add(join(loaded.cwd, cfg.rulesFile));
		}
		if (cfg.fallbackPath !== void 0) set.add(isAbsolute(cfg.fallbackPath) ? cfg.fallbackPath : resolve(cfg.fallbackPath));
		if (isAbsolute(cfg.rulesFile)) set.add(cfg.rulesFile);
		else set.add(join(process.cwd(), cfg.rulesFile));
		return [...set];
	}
	/** Read one known rule file for the editor: `{ exists, text, error }`. */
	readRuleFile(path) {
		if (!this.knownRuleSources().includes(path)) return {
			path,
			exists: false,
			text: "",
			error: `refusing to read ${path}: not a known rule source`
		};
		if (!existsSync(path)) return {
			path,
			exists: false,
			text: ""
		};
		try {
			return {
				path,
				exists: true,
				text: readFileSync(path, "utf8")
			};
		} catch (error) {
			return {
				path,
				exists: true,
				text: "",
				error: error instanceof Error ? error.message : String(error)
			};
		}
	}
	/** The workspace a rule source belongs to (for the editor's file list), or undefined for the fallback. */
	sourceOwner(path) {
		for (const loaded of this.byCwd.values()) if (loaded.sources.includes(path) || !isAbsolute(this.config.rulesFile) && join(loaded.cwd, this.config.rulesFile) === path) return loaded.cwd;
	}
	/**
	* Re-read every cached workspace chain and drop the session-less host chain
	* (the settings-page reload action). The host chain matters here because the
	* settings page is a web-client surface: it can be used while no session has
	* run a tool call, which is exactly the window in which the host chain is
	* what judges traffic.
	*/
	reloadAll() {
		this.invalidateHostChain();
		for (const cwd of [...this.byCwd.keys()]) this.reload(cwd);
	}
	/**
	* Validate and write one known rule file. The document must parse and
	* compile (same checks as a load) BEFORE anything is written — an
	* invalid edit is rejected with its error and the file stays untouched.
	* After a successful write every cached workspace reloads so the edit
	* is in effect immediately.
	*/
	saveRuleFile(path, text) {
		if (this.config.builtin.enabled && path === this.config.builtin.path) return {
			ok: false,
			error: `refusing to write ${path}: the built-in ruleset is read-only`
		};
		if (!this.knownRuleSources().includes(path)) return {
			ok: false,
			error: `refusing to write ${path}: not a known rule source`
		};
		try {
			compileRules(parseRulesDocument(text), this.compileOptions());
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : String(error)
			};
		}
		try {
			mkdirSync(dirname(path), {
				recursive: true,
				mode: 448
			});
			writeFileSync(path, text, {
				encoding: "utf8",
				mode: 384
			});
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : String(error)
			};
		}
		let reloaded = 0;
		this.invalidateHostChain();
		for (const cwd of [...this.byCwd.keys()]) {
			this.reload(cwd);
			reloaded += 1;
		}
		return {
			ok: true,
			reloaded
		};
	}
	/**
	* The settings-page "allow this host" action (issue #19 item 3): write ONE
	* minimal `match.network.domains` allow rule for a blocked target into the
	* nearest effective rule file, at index 0, then report the decision the
	* runtime makes for that target afterwards.
	*
	* Why index 0: rules are first-match-wins, so appending the rule after an
	* existing `deny` would leave the connection blocked — the rule would be
	* dead text the operator cannot see the reason for.
	*
	* Why `domains` only: that dimension is subdomain-inclusive and
	* port/scheme-agnostic; narrowing the generated rule to the blocked port
	* would re-block the same host on its next connection from another port.
	* The rule can never widen TOOL permissions either — an allow hit on
	* `tools/pre-execute` is delegated downstream, never claimed.
	*
	* Failure modes are fail-closed and leave the disk untouched: the action is
	* disabled, the host is not a host name/IP literal, the request names an
	* unknown workspace, the target resolves outside the known rule sources or
	* onto the built-in baseline, the file cannot be read, the document does
	* not parse / has no `rules` list, or the written text fails the same
	* `parseRulesDocument` + `compileRules` gate every hand edit passes.
	*
	* The write goes through {@link saveRuleFile}, so the per-workspace chains
	* AND the session-less host chain are re-read — no restart, no
	* `/rules reload` — and the returned `outcome` is the REAL decision
	* recomputed after the write (with the target as given, no DNS: an
	* `ips`-scoped allow rule cannot be seen here). Cross-process concurrent
	* writes to one rule file are out of scope: last writer wins.
	*
	* @param request - the blocked target plus the workspace it belongs to.
	* @returns the action result, never a throw.
	*/
	allowHost(request) {
		const fail = (error, path = null) => ({
			ok: false,
			path,
			created: false,
			reloaded: 0,
			outcome: null,
			alreadyAllowed: false,
			error
		});
		if (!this.config.network.allowHostAction) return fail("the allow-host action is disabled by network.allowHostAction");
		const host = normalizeAllowHost(request.host);
		if (!isWritableHost(host)) return fail(`refusing to allow ${JSON.stringify(request.host)}: not a host name or IP literal`);
		const target = {
			scheme: request.scheme ?? void 0,
			host,
			port: request.port ?? void 0,
			ips: []
		};
		if (this.decideProxyTarget(target, request.cwd).action === "allow") return {
			ok: true,
			path: null,
			created: false,
			reloaded: 0,
			outcome: "allow",
			alreadyAllowed: true,
			error: null
		};
		let path;
		try {
			path = resolveAllowHostTarget({
				cwd: request.cwd,
				loadedCwds: [...this.byCwd.values()].map((loaded) => loaded.cwd),
				knownSources: this.knownRuleSources(),
				rulesFile: this.config.rulesFile,
				fallbackPath: this.config.fallbackPath,
				processCwd: process.cwd(),
				builtinPath: this.builtinSource(),
				exists: existsSync
			});
		} catch (error) {
			return fail(error instanceof Error ? error.message : String(error));
		}
		const policyCwd = request.cwd ?? process.cwd();
		if (this.isUntrustedProjectPolicy(path, policyCwd)) return fail(`refusing to write an allow rule to ${path}: project policy is restrict-only, so that rule would be ignored. Set projectRules: trusted, add ${policyCwd} to trustedProjectRoots, or use a trusted fallback/rulesFile.`, path);
		const existed = existsSync(path);
		let existing = "";
		if (existed) try {
			existing = readFileSync(path, "utf8");
		} catch (error) {
			return fail(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`, path);
		}
		let edit;
		try {
			edit = insertAllowRule(existing, host);
		} catch (error) {
			return fail(error instanceof Error ? error.message : String(error), path);
		}
		if (!edit.inserted) return {
			ok: true,
			path,
			created: false,
			reloaded: 0,
			outcome: this.decideProxyTarget(target, request.cwd).action,
			alreadyAllowed: true,
			error: null
		};
		const hadHostChain = this.hostLoaded !== void 0;
		const saved = this.saveRuleFile(path, edit.text);
		if (!saved.ok) return fail(saved.error ?? `refusing to write ${path}`, path);
		return {
			ok: true,
			path,
			created: !existed,
			reloaded: (saved.reloaded ?? 0) + (hadHostChain ? 1 : 0),
			outcome: this.decideProxyTarget(target, request.cwd).action,
			alreadyAllowed: false,
			error: null
		};
	}
	/** The installed `@deepseek-ai/dsh-session` version, or `null` when unresolvable (falls back to the append probe). */
	peerVersion() {
		try {
			const pkg = createRequire(import.meta.url)("@deepseek-ai/dsh-session/package.json");
			return typeof pkg.version === "string" ? pkg.version : null;
		} catch {
			return null;
		}
	}
	/**
	* Plugin-record appender. The API is present in the 0.3.x line; when the
	* host package version is unresolvable (the normal profile-install case),
	* probe the API instead of treating the unknown version as "no audit".
	* Known pre-0.3.0-rc.2 versions keep the legacy marked-append probe.
	*/
	pluginRecordAppender() {
		const version = this.peerVersion();
		if (version !== null && !supportsPluginRecordAudit(version)) return null;
		return loadAppendPluginRecord();
	}
	/** One-time warning that session-log audit was disabled to keep session logs loadable. */
	warnUnmarkedAuditHost() {
		this.ctx.logger.warn("permission-rules: this host cannot safely persist ignorable-marked audit events (its Session.append predates the marker, or its read path refuses plugin events), which would make sessions unresumable on stricter harness builds — session-log audit is disabled; set allowUnmarkedAudit: true to opt back in, and repair existing logs with scripts/repair-session-logs.mjs (see https://github.com/PerryLink/dsh-permission-rules/issues/2)");
	}
	/**
	* Execute the `/rules` command: bare `/rules` lists the active rules and
	* their sources; `/rules reload` re-reads the chain; `/rules decisions
	* [n]` shows the session's audit trail; `/rules test [flags] <tool>
	* <json>` dry-evaluates the rules against a hypothetical call (flags
	* override the workspace, host env, and agent identity). Command output
	* stays in the UI — nothing here is injected into the model context.
	* @param invocation - the received command invocation.
	* @returns the command result shown to the user.
	*/
	command(invocation) {
		const prose = UI_PROSE[this.config.language];
		const raw = invocation.rawInput.trim();
		const [verbRaw, ...rest] = raw.split(/\s+/);
		const verb = (verbRaw ?? "").toLowerCase();
		const cwd = invocation.agent.session.header.cwd ?? process.cwd();
		if (verb === "reload") {
			if (rest.length > 0) return {
				kind: "error",
				text: prose.unknownArg(invocation.rawInput.trim())
			};
			this.reload(cwd);
			const reloaded = this.byCwd.get(this.cacheKey(cwd));
			if (reloaded?.lastError !== void 0) return {
				kind: "error",
				text: prose.reloadFailed(reloaded.lastError)
			};
			const rules = reloaded?.compiled.rules ?? [];
			const source = reloaded === void 0 || reloaded.sources.length === 0 ? prose.emptySource : reloaded.sources.join(", ");
			const issues = reloaded?.issues ?? [];
			if (issues.length > 0) return {
				kind: "error",
				text: [prose.reloadDegraded(rules.length, source, issues.length), ...issues.map((issue) => prose.ruleIssueLine(this.displaySource(issue.source, cwd), issue.index, issue.message))].join("\n")
			};
			return {
				kind: "success",
				text: prose.reloaded(rules.length, source)
			};
		}
		if (verb === "list" && rest.length > 0) return {
			kind: "error",
			text: prose.unknownArg(invocation.rawInput.trim())
		};
		if (verb === "import-claude") {
			const result = runImportClaudeCommand(rest.join(" "), cwd);
			if (result.ok && result.writeResult?.applied) this.reload(cwd);
			return {
				kind: result.ok ? "success" : "error",
				text: result.summary
			};
		}
		if (verb === "network") {
			if (rest.length > 0) return {
				kind: "error",
				text: prose.unknownArg(invocation.rawInput.trim())
			};
			return this.networkCommand(prose);
		}
		if (verb === "doctor") {
			if (rest.length > 0) return {
				kind: "error",
				text: prose.unknownArg(invocation.rawInput.trim())
			};
			return this.doctorCommand(invocation, cwd, prose);
		}
		if (verb === "lint") {
			if (rest.length > 0) return {
				kind: "error",
				text: prose.unknownArg(invocation.rawInput.trim())
			};
			const loaded = this.rulesFor(cwd);
			const findings = lintRules(loaded.compiled.rules);
			return {
				kind: findings.some((item) => item.severity === "error") ? "error" : "success",
				text: formatRuleLintReport(findings, loaded.compiled.rules.length)
			};
		}
		if (verb === "quotas") {
			if (rest.length > 0) return {
				kind: "error",
				text: prose.unknownArg(invocation.rawInput.trim())
			};
			return this.quotaCommand(invocation, prose);
		}
		if (verb === "profile") {
			if (rest.length > 1) return {
				kind: "error",
				text: prose.unknownArg(invocation.rawInput.trim())
			};
			if (rest.length === 1) {
				const requested = rest[0];
				const value = requested.toLowerCase() === "none" ? void 0 : requested;
				if (value !== void 0 && !this.setSessionProfile(invocation.agent.session.id, value)) return {
					kind: "error",
					text: prose.invalidProfile(requested)
				};
				if (value === void 0) this.setSessionProfile(invocation.agent.session.id, void 0);
			}
			return this.profileCommand(invocation, cwd, prose);
		}
		if (verb === "grants") {
			if (rest.length > 0) return {
				kind: "error",
				text: prose.unknownArg(invocation.rawInput.trim())
			};
			return this.grantsStatus(invocation, cwd, prose);
		}
		if (verb === "grant" || verb === "revoke") {
			if (rest.length !== 1) return {
				kind: "error",
				text: prose.unknownArg(invocation.rawInput.trim())
			};
			return this.grantCommand(verb, invocation, rest[0], cwd, prose);
		}
		if (verb === "decisions") {
			if (rest.length > 1) return {
				kind: "error",
				text: prose.unknownArg(invocation.rawInput.trim())
			};
			let count = 10;
			if (rest.length === 1) {
				const parsed = Number(rest[0]);
				if (!Number.isSafeInteger(parsed) || parsed <= 0) return {
					kind: "error",
					text: prose.invalidDecisionsCount(rest[0])
				};
				count = parsed;
			}
			return this.decisionsCommand(invocation, count, prose);
		}
		if (verb === "test") return this.testCommand(raw, verbRaw ?? "", invocation, cwd, prose);
		if (verb !== "" && verb !== "list") return {
			kind: "error",
			text: prose.unknownArg(invocation.rawInput.trim())
		};
		let loaded;
		try {
			loaded = this.rulesFor(cwd);
		} catch (error) {
			return {
				kind: "error",
				text: error instanceof Error ? error.message : String(error)
			};
		}
		const lines = [];
		const issues = loaded.issues ?? [];
		if (loaded.sources.length === 0) lines.push(prose.noRules(cwd, this.config.fallbackPath !== void 0 ? prose.fallbackMissing : ""));
		else {
			lines.push(prose.rulesHeader(loaded.compiled.rules.length, loaded.sources, cwd));
			if (issues.length > 0) {
				lines.push(prose.degradedRules(issues.length, loaded.compiled.rules.length));
				for (const issue of issues) lines.push(prose.ruleIssueLine(this.displaySource(issue.source, cwd), issue.index, issue.message));
			}
			const multiSource = loaded.sources.length > 1;
			lines.push(...loaded.compiled.rules.map((rule) => describeRule(rule, DESCRIBE_TOKENS[this.config.language], multiSource ? this.displaySource(loaded.sources[rule.sourceIndex] ?? "", cwd) : void 0)));
			const unreachable = findUnreachableRules(loaded.compiled);
			if (unreachable.length > 0) lines.push(prose.unreachableWarning(unreachable.map((index) => index + 1)));
		}
		if (loaded.lastError !== void 0) lines.push(prose.lastReloadWarning(loaded.lastError));
		if (!this.config.enforce) lines.push(prose.dryRunNotice);
		lines.push(prose.usage);
		return {
			kind: issues.length > 0 || loaded.lastError !== void 0 ? "error" : "success",
			text: lines.join("\n")
		};
	}
	/**
	* Execute `/rules test` with optional leading flags: `--cwd <dir>`
	* evaluates against that workspace (rule discovery AND path
	* normalization), `--env KEY=VALUE` (repeatable) overrides host env for
	* `when.env` matching, `--agent <selector>` (repeatable) supplies
	* agent-identity candidates for the `agents` dimension, and
	* `--platform <name>` overrides the host platform for `when.platform`.
	* The JSON argument tail is kept verbatim, so quoted JSON survives
	* unchanged.
	* @param raw - the full raw command input.
	* @param verbRaw - the verb as typed.
	* @param invocation - the received command invocation (session agent).
	* @param sessionCwd - the session's workspace root.
	* @param prose - localized output vocabulary.
	* @returns the dry-evaluation result.
	*/
	testCommand(raw, verbRaw, invocation, sessionCwd, prose) {
		let rest = raw.length > verbRaw.length ? raw.slice(verbRaw.length).trim() : "";
		const envOverrides = {};
		const agentSelectors = [];
		let testCwd;
		let testPlatform;
		let testHost;
		let testProfile;
		let parsed = nextToken(rest);
		while (parsed !== void 0 && parsed.token.startsWith("--")) {
			const flag = parsed.token;
			const value = nextToken(parsed.rest);
			if (value === void 0 || value.token.startsWith("--")) return {
				kind: "error",
				text: prose.testBadFlag(flag)
			};
			if (flag === "--cwd") testCwd = isAbsolute(value.token) ? value.token : resolve(sessionCwd, value.token);
			else if (flag === "--env") {
				const equals = value.token.indexOf("=");
				if (equals <= 0) return {
					kind: "error",
					text: prose.testBadFlag(`${flag} ${value.token}`)
				};
				envOverrides[value.token.slice(0, equals)] = value.token.slice(equals + 1);
			} else if (flag === "--agent") agentSelectors.push(value.token);
			else if (flag === "--platform") {
				if (!PLATFORMS.includes(value.token)) return {
					kind: "error",
					text: prose.testBadPlatform(value.token)
				};
				testPlatform = value.token;
			} else if (flag === "--host") testHost = value.token;
			else if (flag === "--profile") testProfile = value.token;
			else return {
				kind: "error",
				text: prose.testUnknownFlag(flag)
			};
			rest = value.rest;
			parsed = nextToken(rest);
		}
		const tool = parsed?.token;
		const jsonText = parsed === void 0 ? "" : parsed.rest.trim();
		if (tool === void 0 || tool.length === 0) return {
			kind: "error",
			text: prose.testUsage
		};
		let args;
		try {
			args = jsonText.length > 0 ? JSON.parse(jsonText) : {};
		} catch {
			return {
				kind: "error",
				text: prose.testBadJson(jsonText)
			};
		}
		const evalCwd = testCwd ?? sessionCwd;
		let loaded;
		try {
			loaded = this.rulesFor(evalCwd);
		} catch (error) {
			return {
				kind: "error",
				text: error instanceof Error ? error.message : String(error)
			};
		}
		const effectiveProfile = testProfile ?? this.profileOfSession(invocation.agent.session.id);
		const context = {
			platform: testPlatform ?? process.platform,
			env: Object.keys(envOverrides).length === 0 ? process.env : {
				...process.env,
				...envOverrides
			},
			agents: agentSelectors.length > 0 ? agentSelectors : agentCandidates(invocation.agent),
			host: testHost ?? "local",
			...effectiveProfile === void 0 ? {} : { profile: effectiveProfile },
			...this.toolMatchContext(tool)
		};
		const hit = matchRules(loaded.compiled, tool, args, evalCwd, context);
		return {
			kind: "success",
			text: hit === void 0 ? prose.testNoMatch(tool) : prose.testHit(tool, hit.ruleIndex, hit.rule.action, hit.rule.reason)
		};
	}
	/** Render one rule-file source for per-rule attribution: workspace-relative when inside the cwd, raw otherwise. */
	displaySource(source, cwd) {
		if (source.length === 0) return "";
		const relative = normalizeWorkspacePath(cwd, source, this.config.caseInsensitivePaths);
		return relative.length > 0 ? relative : source;
	}
	/** Render the session's `permissionRules/decision` audit trail, newest last. */
	decisionsCommand(invocation, count, prose) {
		const decisions = readSessionEvents(invocation.agent.session).filter((event) => event.type === "permissionRules/decision" || event.type === "plugin:dsh-permission-rules/decision");
		const lines = [];
		if (decisions.length === 0) lines.push(prose.noDecisions);
		else {
			const shown = decisions.slice(-count);
			lines.push(prose.decisionsHeader(shown.length, decisions.length));
			for (const event of shown) {
				const data = event.data;
				lines.push(prose.decisionLine(event.seq, data.action, data.toolName, data.ruleIndex, data.reason, data.dryRun === true, data.outcome));
			}
		}
		if (this.auditSupport === "unsupported") lines.push(prose.auditDisabledNotice);
		return {
			kind: "success",
			text: lines.join("\n")
		};
	}
	/** Render the network policy state: mode mapping, proxy liveness, counters, recent blocks. */
	networkCommand(prose) {
		const snapshot = this.networkSnapshot();
		const lines = [];
		if (!snapshot.enabled) {
			lines.push(prose.networkDisabled);
			return {
				kind: "success",
				text: lines.join("\n")
			};
		}
		lines.push(prose.networkHeader(snapshot.mode, snapshot.sandboxMode, snapshot.configuredMode, snapshot.proxyActive, snapshot.proxyPort));
		if (!snapshot.proxyActive) lines.push(prose.networkBindError(snapshot.proxyError ?? "the proxy is not running"));
		lines.push(prose.networkCounters(snapshot.denied, snapshot.askBlocked));
		lines.push(prose.networkUpstream(snapshot.upstream.mode, snapshot.upstream.http, snapshot.upstream.https, snapshot.upstream.active, snapshot.upstream.chained));
		if (snapshot.recent.length === 0) lines.push(prose.noNetworkBlocks);
		else for (const block of snapshot.recent.slice(0, 10)) lines.push(prose.networkBlockLine(block.time, block.tool, block.attributed, block.domain, block.scheme, block.port, block.action, block.matched, block.ruleIndex, block.reason));
		return {
			kind: snapshot.proxyActive ? "success" : "error",
			text: lines.join("\n")
		};
	}
	/** Render the active session profile and the rule-declared profile names. */
	profileCommand(invocation, cwd, prose) {
		let available;
		try {
			available = this.availableProfiles(this.rulesFor(cwd));
		} catch {
			available = [];
		}
		const active = this.profileOfSession(invocation.agent.session.id) ?? "none";
		return {
			kind: "success",
			text: [
				prose.profileHeader,
				`- active=${active}`,
				`- available=${available.length === 0 ? "none" : available.join(", ")}`
			].join("\n")
		};
	}
	/** Show the session's grants and every active ask rule id that can be granted. */
	grantsStatus(invocation, cwd, prose) {
		let askRules;
		try {
			askRules = this.rulesFor(cwd).compiled.rules.filter((rule) => rule.enabled && rule.action === "ask").map((rule) => `#${rule.index + 1}:${rule.ruleId}`);
		} catch {
			askRules = [];
		}
		const active = this.activeGrants(invocation.agent.session.id);
		return {
			kind: "success",
			text: [
				prose.grantHeader,
				`- active=${active.length === 0 ? "none" : active.join(", ")}`,
				`- ask=${askRules.length === 0 ? "none" : askRules.join(", ")}`
			].join("\n")
		};
	}
	/** Apply one grant/revoke action after validating it against the active chain. */
	grantCommand(verb, invocation, ruleId, cwd, prose) {
		if (verb === "revoke") {
			this.revokeRule(invocation.agent.session.id, ruleId);
			return this.grantsStatus(invocation, cwd, prose);
		}
		let rule;
		try {
			rule = this.rulesFor(cwd).compiled.rules.find((candidate) => candidate.ruleId === ruleId);
		} catch (error) {
			return {
				kind: "error",
				text: prose.grantError(error instanceof Error ? error.message : String(error))
			};
		}
		if (rule === void 0) return {
			kind: "error",
			text: prose.grantError(`no active rule with id "${ruleId}" (run /rules grants)`)
		};
		if (rule.action !== "ask") return {
			kind: "error",
			text: prose.grantError(`rule "${ruleId}" is ${rule.action}, not ask`)
		};
		this.grantRule(invocation.agent.session.id, ruleId);
		return this.grantsStatus(invocation, cwd, prose);
	}
	/**
	* `/rules doctor`: make the enforcement grade visible instead of letting
	* users infer it from a deny/allow list. The key=value vocabulary is
	* intentionally stable and matches config keys and known gaps; the header
	* alone is localized.
	*/
	doctorCommand(invocation, cwd, prose) {
		let loaded;
		try {
			loaded = this.rulesFor(cwd);
		} catch {
			loaded = void 0;
		}
		const { mode, sandboxMode } = this.resolveNetworkMode(invocation.agent.session);
		const presets = this.ctx.get("permissionPresets");
		const hasLedger = this.config.auditLedgerPath !== void 0;
		const quota = this.quotaStatusLine(invocation.agent.session.id);
		return {
			kind: "success",
			text: [
				prose.doctorHeader,
				`- enforce=${this.config.enforce} guard=${this.guardRegistered ? "monotonic" : "not-available"} sessionAudit=${this.auditSupport} pluginRecord=${this.pluginRecordAppender() !== null ? "available" : "unavailable"} ledger=${hasLedger ? "configured" : "off"}`,
				`- policy=sources:${loaded?.sources.length ?? "unreadable"} rules:${loaded?.compiled.rules.length ?? "unreadable"} issues:${loaded?.issues?.length ?? 0} defaultAction=${this.config.defaultAction} onMissingPolicy=${this.config.onMissingPolicy} missingPolicyNow=${this.missingPolicyApplies(cwd)}`,
				`- quota=${quota}`,
				`- trust=builtinImmutable:${this.config.builtin.immutable} projectRules=${this.config.projectRules} protectPolicyFiles=${this.config.protectPolicyFiles}`,
				`- network=enabled:${this.config.network.enabled} configured:${this.config.network.mode} effective:${mode} sandbox:${sandboxMode ?? "unknown"} fallback:${this.config.network.autoFallback} proxy:${this.proxyActive() ? "active" : "inactive"} loopback:${this.config.network.loopback}`,
				`- session=permissionPreset:${presets?.current?.(invocation.agent.session) ?? "unknown"} profile:${this.profileOfSession(invocation.agent.session.id) ?? "none"} host:local`,
				`- coverage=remoteShell:${this.config.network.enabled && mode !== "allow-all" ? "fail-closed" : "unmanaged"} hostFetch:uncovered ptcDirectEffects:uncovered browserMcpTraffic:tool-rules-only`
			].join("\n")
		};
	}
	/** One key=value summary of quota configuration and this session's current usage. */
	quotaStatusLine(sessionId) {
		const quotas = this.config.quotas;
		if (quotas.length === 0) return "configured:0";
		const now = Date.now();
		const bucketKey = `session:${sessionId}`;
		const usage = quotas.map((quota) => {
			const used = this.quotaUsage(bucketKey, quota, now);
			const window = quota.windowMs === 0 ? "session" : `${quota.windowMs}ms`;
			return `${quota.id}=${used}/${quota.maxCalls}@${window}`;
		}).join(",");
		return `configured:${quotas.length} sessionUsage:${usage}`;
	}
	/** `/rules quotas`: show every configured quota and this session's current usage. */
	quotaCommand(invocation, prose) {
		const quotas = this.config.quotas;
		if (quotas.length === 0) return {
			kind: "success",
			text: prose.noQuotas
		};
		const now = Date.now();
		const bucketKey = `session:${invocation.agent.session.id}`;
		const lines = [prose.quotaHeader];
		for (const quota of quotas) {
			const used = this.quotaUsage(bucketKey, quota, now);
			const tools = quota.tools.join(",");
			const agents = quota.agents.length === 0 ? "*" : quota.agents.join(",");
			const window = quota.windowMs === 0 ? "session" : `${quota.windowMs}ms`;
			lines.push(`- id=${quota.id} tools=${tools} agents=${agents} maxCalls=${quota.maxCalls} window=${window} used=${used} remaining=${Math.max(0, quota.maxCalls - used)}`);
		}
		return {
			kind: "success",
			text: lines.join("\n")
		};
	}
	/**
	* Validate deployment-level file references at mount — the earliest
	* resolvable point. An absolute `rulesFile` or a configured
	* `fallbackPath` must exist and parse; a missing referent or a FILE-level
	* failure fails the mount loudly instead of silently degrading later. A
	* single bad RULE inside such a file no longer fails the mount (issue
	* #49): it is disabled, reported, and the rest of the file stays active —
	* otherwise one typo would take the whole plugin (and its protection)
	* down before any session exists.
	* @throws when a mandated file is missing or unparseable as a document.
	*/
	validateDeploymentFiles() {
		if (isAbsolute(this.config.rulesFile)) this.loadForValidation(this.config.rulesFile);
		if (this.config.fallbackPath !== void 0) {
			const fallbackPath = isAbsolute(this.config.fallbackPath) ? this.config.fallbackPath : resolve(this.config.fallbackPath);
			if (!existsSync(fallbackPath)) throw new RuleError(`permission-rules: fallbackPath ${JSON.stringify(this.config.fallbackPath)} does not exist`);
			this.loadForValidation(fallbackPath);
		}
		if (this.config.builtin.enabled) {
			if (!existsSync(this.config.builtin.path)) throw new RuleError(`permission-rules: builtin ruleset ${JSON.stringify(this.config.builtin.path)} does not exist`);
			this.loadForValidation(this.config.builtin.path);
		}
	}
	/**
	* Parse and compile one mandated file with per-rule isolation, rethrowing
	* only a FILE-level failure as a mount failure. The disabled-rule reports
	* are logged here (the mount is the first place they can be seen).
	* @param filePath - the deployment-level rule file to validate.
	*/
	loadForValidation(filePath) {
		try {
			this.compileSourceFile(filePath);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			throw error instanceof RuleError ? error : new RuleError(`permission-rules: cannot load ${filePath}: ${message}`);
		}
	}
	/**
	* Whether one watched path must be polled instead of trusting the platform's
	* change events. WSL is the case issue #19 item 1 reports: a rule file under
	* `/mnt/<drive>` (drvfs/9p) or any file on a WSL host can stop delivering
	* chokidar change events with no error at all, so the watcher edits would
	* silently stop hot-reloading. Polling is the documented chokidar remedy;
	* everywhere else the native watcher stays in place.
	* @param path - the watched rule file or candidate directory.
	* @returns true when the watch should run in polling mode.
	*/
	watchPollingFor(path) {
		return isDvrfsPath(path) || isWslKernel(readProcVersion());
	}
	/** Attach (once per file path) the Chokidar watcher feeding {@link reload}. */
	attachWatch(cwd, source) {
		if (!this.config.watch || source === "" || this.config.builtin.enabled && source === this.config.builtin.path) return;
		const watcherKey = this.cacheKey(source);
		const existing = this.watchers.get(watcherKey);
		if (existing !== void 0) {
			existing.cwds.add(cwd);
			return;
		}
		const cwds = /* @__PURE__ */ new Set([cwd]);
		const polling = this.watchPollingFor(source);
		const watcher = chokidar.watch(source, {
			persistent: true,
			ignoreInitial: true,
			...polling ? POLLING_WATCH_OPTIONS : {}
		});
		const onEvent = () => this.scheduleReload(watcherKey);
		watcher.on("add", onEvent);
		watcher.on("change", onEvent);
		watcher.on("unlink", onEvent);
		watcher.on("error", (error) => {
			this.ctx.logger.warn(`permission-rules: watcher error on ${source}: ${String(error)}`);
		});
		this.watchers.set(watcherKey, {
			cwds,
			close: () => {
				watcher.close().catch((error) => {
					this.ctx.logger.warn(`permission-rules: failed to close watcher on ${source}: ${String(error)}`);
				});
			}
		});
		this.ctx.effect(() => () => {
			this.watchers.get(watcherKey)?.close();
			this.watchers.delete(watcherKey);
			const timer = this.timers.get(watcherKey);
			if (timer !== void 0) {
				clearTimeout(timer);
				this.timers.delete(watcherKey);
			}
		});
	}
	/**
	* Rebind `cwd` to its current rule-source chain. When a concrete source
	* left the chain (deleted file, fallback switch), detach the workspace
	* from watchers serving other sources and close the ones left empty, so
	* long-running hosts cannot accumulate stale watchers. Expected-but-absent
	* rule files (the project file when it is not effective, and a configured
	* fallback that does not exist) are covered by candidate watchers on
	* their deepest existing ancestor directory, so a file created
	* mid-session is adopted without a manual `/rules reload`. With
	* `searchUp`, only the immediate cwd-level candidate is watched —
	* deeper ancestors are discovered on the next load.
	*/
	reconcileWatch(cwd, sources) {
		const sourceKeys = new Set(sources.map((source) => this.cacheKey(source)));
		for (const [watchedSource, entry] of this.watchers) if (!sourceKeys.has(this.cacheKey(watchedSource))) {
			entry.cwds.delete(cwd);
			entry.candidates?.delete(cwd);
		}
		this.pruneWatchers();
		for (const source of sources) this.attachWatch(cwd, source);
		for (const candidate of this.candidateSources(cwd)) {
			if (sourceKeys.has(this.cacheKey(candidate)) || existsSync(candidate)) continue;
			this.attachCandidateWatch(cwd, candidate);
		}
	}
	/**
	* The rule-file paths a workspace COULD be served by: the project file
	* (an absolute `rulesFile`, or `<cwd>/<rulesFile>` — the immediate level
	* only under `searchUp`) plus the configured fallback.
	*/
	candidateSources(cwd) {
		const candidates = [isAbsolute(this.config.rulesFile) ? this.config.rulesFile : join(cwd, this.config.rulesFile)];
		const fallback = this.config.fallbackPath;
		if (fallback !== void 0) candidates.push(isAbsolute(fallback) ? fallback : resolve(fallback));
		return candidates;
	}
	/**
	* Watch one expected-but-absent rule file through its deepest existing
	* ancestor directory. Chokidar cannot reliably watch a missing path when
	* its parent is also missing, but directory watching is dependable; every
	* relevant event re-checks existence and only triggers a reload once the
	* candidate actually appeared, so unrelated workspace activity while the
	* file is absent costs a stat, not a reload.
	*
	* Candidate watchers never recurse past the immediate children of that
	* ancestor: when the walk-up landed on the workspace root (the
	* candidate's parent chain is missing, e.g. no `.dsh/` directory),
	* recursion would watch the entire workspace tree — issue #13 measured
	* 245k inotify watches and multi-GiB RSS from exactly this path. The
	* watcher therefore runs with `depth: 0` plus `node_modules`/`.git`
	* ignores in that case, and the `addDir` handler upgrades the watch to
	* the newly appeared ancestor level, preserving mid-session adoption.
	* A candidate watcher whose directory itself disappears closes instead
	* of lingering on a dead path.
	*/
	attachCandidateWatch(cwd, candidate) {
		if (!this.config.watch) return;
		const parent = dirname(candidate);
		const dir = this.deepestExistingDir(parent);
		const watcherKey = this.cacheKey(dir);
		const existing = this.watchers.get(watcherKey);
		if (existing !== void 0) {
			existing.cwds.add(cwd);
			existing.candidates?.set(cwd, candidate);
			return;
		}
		const cwds = /* @__PURE__ */ new Set([cwd]);
		const candidates = /* @__PURE__ */ new Map([[cwd, candidate]]);
		const watchOptions = {
			persistent: true,
			ignoreInitial: true,
			...this.watchPollingFor(candidate) ? POLLING_WATCH_OPTIONS : {},
			ignored: (path) => path.split(sep).includes("node_modules") || path.split(sep).includes(".git")
		};
		const watcher = dir === parent ? chokidar.watch(dir, watchOptions) : chokidar.watch(dir, {
			...watchOptions,
			depth: 0
		});
		const samePath = (a, b) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
		const startsWithPath = (a, b) => process.platform === "win32" ? a.toLowerCase().startsWith(b.toLowerCase()) : a.startsWith(b);
		const onEvent = (event, path) => {
			if (event === "unlinkDir" && samePath(path, dir)) {
				this.watchers.delete(watcherKey);
				const timer = this.timers.get(watcherKey);
				if (timer !== void 0) {
					clearTimeout(timer);
					this.timers.delete(watcherKey);
				}
				watcher.close().catch((error) => {
					this.ctx.logger.warn(`permission-rules: failed to close watcher on ${dir}: ${String(error)}`);
				});
				return;
			}
			if (dir !== parent && event === "addDir" && (samePath(path, parent) || startsWithPath(path, parent + sep))) this.attachCandidateWatch(cwd, candidate);
			this.scheduleReload(watcherKey);
		};
		watcher.on("add", (path) => onEvent("add", path));
		watcher.on("addDir", (path) => onEvent("addDir", path));
		watcher.on("change", (path) => onEvent("change", path));
		watcher.on("unlink", (path) => onEvent("unlink", path));
		watcher.on("unlinkDir", (path) => onEvent("unlinkDir", path));
		watcher.on("error", (error) => {
			this.ctx.logger.warn(`permission-rules: watcher error on ${dir}: ${String(error)}`);
		});
		this.watchers.set(watcherKey, {
			cwds,
			candidates,
			close: () => {
				watcher.close().catch((error) => {
					this.ctx.logger.warn(`permission-rules: failed to close watcher on ${dir}: ${String(error)}`);
				});
			}
		});
		this.ctx.effect(() => () => {
			this.watchers.get(watcherKey)?.close();
			this.watchers.delete(watcherKey);
			const timer = this.timers.get(watcherKey);
			if (timer !== void 0) {
				clearTimeout(timer);
				this.timers.delete(watcherKey);
			}
		});
	}
	/** The deepest existing ancestor directory of `dir` (candidate watchers target directories, never missing files). */
	deepestExistingDir(dir) {
		let current = dir;
		for (;;) {
			if (existsSync(current)) return current;
			const parent = dirname(current);
			if (parent === current) return current;
			current = parent;
		}
	}
	/** Close and drop one watcher and its pending debounce timer (used when the watched file's parent vanished). */
	dropWatcher(source) {
		const key = this.cacheKey(source);
		const entry = this.watchers.get(key);
		if (entry === void 0) return;
		entry.close();
		this.watchers.delete(key);
		const timer = this.timers.get(key);
		if (timer !== void 0) {
			clearTimeout(timer);
			this.timers.delete(key);
		}
	}
	/** Close and drop watchers whose workspace sets are empty, clearing their debounce timers. */
	pruneWatchers() {
		for (const [source, entry] of this.watchers) {
			if (entry.cwds.size > 0) continue;
			entry.close();
			this.watchers.delete(source);
			const timer = this.timers.get(source);
			if (timer !== void 0) {
				clearTimeout(timer);
				this.timers.delete(source);
			}
		}
	}
	/**
	* Bound the per-workspace cache: when a NEW workspace would exceed
	* `maxCachedWorkspaces`, evict the least-recently-used entry (the Map
	* head, refreshed by every {@link rulesFor} hit) and release its watcher
	* slots. Long-lived hosts that visit many workspaces therefore keep a
	* bounded memory footprint.
	*/
	evictIfFull(cwd) {
		if (this.byCwd.size < this.config.maxCachedWorkspaces || this.byCwd.has(cwd)) return;
		const oldest = this.byCwd.keys().next().value;
		if (oldest === void 0) return;
		this.byCwd.delete(oldest);
		for (const entry of this.watchers.values()) {
			entry.cwds.delete(oldest);
			entry.candidates?.delete(oldest);
		}
		this.pruneWatchers();
	}
	/** Number of live watchers, for observability and tests. */
	activeWatcherCount() {
		return this.watchers.size;
	}
	/** Number of cached compiled source files, for observability and tests. */
	compiledSourceCount() {
		return this.compileCache.size;
	}
	/** Number of pending debounce timers, for observability and tests. */
	pendingReloadCount() {
		return this.timers.size;
	}
	/**
	* Debounce watch events into one reload per stability window. A
	* candidate (directory) watcher only reloads a cwd once its expected
	* file actually exists — unrelated events while the file is absent are
	* dropped before any re-read.
	*/
	scheduleReload(source) {
		const existing = this.timers.get(source);
		if (existing !== void 0) clearTimeout(existing);
		const timer = setTimeout(() => {
			this.timers.delete(source);
			const entry = this.watchers.get(source);
			if (entry === void 0) return;
			for (const cwd of entry.cwds) {
				const candidate = entry.candidates?.get(cwd);
				if (candidate !== void 0 && !existsSync(candidate)) continue;
				this.reload(cwd);
			}
		}, this.config.watchStabilityThresholdMs);
		this.timers.set(source, timer);
	}
};
/**
* Mount the plugin: resolve config, validate deployment-level rule files,
* register the pre-execute listener and the `/rules` command.
*
* The `config` argument is the Loader's LIVE config (every field a
* `.volatile()` reference, see {@link LiveConfig}); `resolveConfig` unwraps
* it, and the same object is handed to {@link attachSettingsSection} so the
* runtime keeps reading the current values instead of a mount-time snapshot.
* @param ctx - the host context.
* @param config - the Loader-delivered live plugin config.
*/
async function apply(ctx, config) {
	if (!isFiberLive(ctx)) return;
	const resolved = resolveConfig(config);
	const runtime = new PermissionRulesRuntime(ctx, resolved);
	runtime.validateDeploymentFiles();
	ctx.provide("permissionRulesRuntime", runtime);
	ctx.on("tools/pre-execute", (exec, next) => {
		if (!isFiberLive(ctx)) return next();
		return runtime.preExecute(exec, next);
	});
	const guardedTools = ctx.tools;
	if (typeof guardedTools.guard === "function") {
		registerSafeEffect(ctx, () => guardedTools.guard((exec) => runtime.guard(exec)), "permission-rules monotonic guard");
		runtime.markGuardRegistered();
	}
	ctx.on("tools/post-execute", (exec, _result, next) => {
		if (!isFiberLive(ctx)) return next();
		runtime.unmarkShell(exec);
		return next();
	});
	attachSettingsSection(ctx, runtime, config);
	ctx.commands.register({
		name: "rules",
		description: "list, reload, audit, dry-test, inspect quotas and the network policy, or report enforcement coverage for this workspace",
		input: { hint: "[list | reload | profile [name|none] | grants | grant <rule-id> | revoke <rule-id> | doctor | quotas | network | decisions [n] | test [--cwd <dir>] [--env K=V] [--agent <sel>] [--profile <name>] [--platform <name>] [--host <id>] <tool> <json-args>]" },
		handler: (invocation) => runtime.command(invocation)
	});
	runtime.startupNotice();
	ctx.inject(["sessions"], (scope) => {
		if (!isFiberLive(ctx) || !isFiberLive(scope)) return;
		scope.on("session/created", (session) => {
			if (!isFiberLive(ctx) || !isFiberLive(scope)) return;
			try {
				runtime.startupNotice(session.header.cwd ?? process.cwd());
			} catch {}
		});
	});
	if (resolved.network.enabled) await runtime.attachNetworkProxy();
	if (!isFiberLive(ctx)) return;
	ctx.inject(["systemPrompt"], (scope) => {
		if (!isFiberLive(ctx) || !isFiberLive(scope)) return;
		const systemPrompt = scope.get("systemPrompt");
		if (systemPrompt?.context === void 0) return;
		systemPrompt.context({
			name: "network:policy",
			order: 115,
			text: "You are a helpful assistant. Network policy (permission-rules): shell commands reach the network only through a local policy proxy, and web tools are gated the same way — every target is allowed or blocked per the active rules and sandbox mode, and a blocked connection fails with a [network: …] message. Follow the denial messages and do not attempt to bypass the proxy."
		});
	});
	await ctx.plugin(PermissionRulesRemoteService, { runtime });
}
/**
* Whether a `@deepseek-ai/dsh-session` version line cannot safely persist
* plugin audit events, either because it predates the `ignorable`
* envelope-marker surface or because its read path refuses out-of-vocabulary
* event types even when marked:
* - The released `0.1.0-rc.1`–`0.1.0-rc.7` lines silently drop the marker
*   from `Session.append` options, so audit events written by those builds
*   land unmarked and break resume on stricter hosts. `0.1.0-rc.8` and
*   later stamp the marker. The `0.1.1-rc` line regressed the same way
*   (verified on `0.1.1-rc.2` — the stamping fix exists only on harness
*   master), so `0.1.1-rc.1`–`0.1.1-rc.7` are treated as unmarked too.
* - The `0.1.2-rc` line ships the alpha.5 surface: the third
*   `Session.append` parameter is `SurfaceIntent` for surface event types
*   only, so no rc build in the `0.1.2` minor stamps the marker either
*   (verified against the `dsh-v0.1.2-rc.1` tag). The whole rc line is
*   treated as unmarked.
* - The `0.1.3-alpha` line keeps that surface-only append signature
*   (verified against the `dsh-v0.1.3-alpha.1` tag), so its builds stamp
*   the marker no more than rc.1 does and the line is treated as unmarked.
* - The `0.1.5-alpha` line drops the third `Session.append` argument the
*   same way (verified on the published `0.1.5-alpha.1` package: the
*   returned envelope carries no `ignorable` field, and the field survives
*   only on the stored-log READ path), so its builds append unmarked audit
*   rows and the whole line is treated as unmarked too. Every later
*   `0.1.N-alpha` line shares that surface until proven otherwise.
* - The `0.1.2-alpha` line refuses to interpret logs containing plugin
*   event types even when the envelope carries `ignorable: true` (verified
*   on `0.1.2-alpha-1`, reported by @rgw87 in issue #15), so audit events
*   written there make the session unresumable on that host itself. The
*   whole alpha line is treated as unsafe; over-refusal is harmless because
*   `allowUnmarkedAudit: true` opts back in, and
*   `scripts/repair-session-logs.mjs strip` removes already-written audit
*   rows for hosts where the marker cannot help. On `0.1.2-alpha.2` the
*   envelope field is restored for stored-log read compatibility only — its
*   `Session.append` still cannot stamp the marker, so the gate behavior is
*   unchanged.
* - Every rc build in minor 2 and later is treated as unmarked too
*   (defensive: a future `0.1.3-rc` line would ship at least the same
*   surface, and over-refusal is harmless for the reasons above), and so is
*   every alpha build in minor 2 and later (`0.1.2-alpha` through
*   `0.1.5-alpha` and any later line: the marker surface was reintroduced
*   for stored-log reads, never for `Session.append`).
* - Every PRERELEASE of the `0.2` and `0.3` lines is treated as unmarked as
*   well (verified on the published `0.2.1-alpha.1`, `0.2.3-alpha.4` and
*   `0.3.0-alpha.1` packages, the lines the host pins moved to): their
*   `append(type, data, ...opts)` reads ONLY `opts[0].sourceEventSeqs` and
*   `opts[0].surfaceOp` and freezes the envelope to
*   `{ type, seq, time, data, ...surfaceMetadata }`, so like the alpha.5
*   surface they have no code path that can stamp `ignorable` at all.
*   Classifying such a line as possibly-marker-aware is what let the first
*   decision land an unmarked row (this repo's suite caught it on the real
*   installed peer). The rest of each line follows `0.1`: `0.2.x-alpha.*`,
*   `0.2.x-rc.*`, `0.3.x-alpha.*` and `0.3.x-rc.*` are marked unsafe, while
*   a `0.2.0`/`0.2.1`/`0.3.0` STABLE release stays classified as
*   possibly-marker-aware and is settled by the append probe, so a restored
*   marker surface is adopted without a new release here.
*   Non-matching (later stable or unresolvable) versions are treated as
*   possibly-marker-aware and verified by the append probe.
* @param version - the installed peer version string.
* @returns true for the known-unsafe rc.1–rc.7 lines of `0.1.0` and
*   `0.1.1`, every rc and alpha build in minor 2 and later (`0.1.2-alpha`
*   through `0.1.5-alpha`), and every `0.2`/`0.3` prerelease (the
*   `0.2.3-alpha.4` → `0.3.0-alpha.1` pin lines).
*/
function isUnmarkedHostVersion(version) {
	const v = version.trim();
	const rc = /^0\.1\.([0-9]+)-rc\.(\d+)$/.exec(v);
	if (rc !== null) return Number(rc[1]) >= 2 || Number(rc[2]) <= 7;
	if (/^0\.1\.(?:[2-9]|[1-9]\d)-alpha[.-]\d+$/.test(v)) return true;
	return /^0\.[23]\.[0-9]+-(?:alpha|rc)[.-]\d+$/.test(v);
}
/**
* Identity candidates for the `agents` match dimension, derived from the
* caller agent's session header: `main` for top-level sessions, `subagent`
* for subagent children (`header.origin === 'subagent'`), and
* `preset:<name>` when a preset composed the agent. No agent (or an
* unidentifiable one) yields no candidates, so agent-scoped rules fail
* closed instead of matching an unknown caller.
* @param agent - the calling agent, when the call has one.
* @returns the candidate strings, in a stable order.
*/
function agentCandidates(agent) {
	if (agent === void 0) return [];
	const header = agent.session.header;
	const candidates = [header.origin === "subagent" ? "subagent" : "main"];
	if (typeof header.agentPreset === "string" && header.agentPreset.length > 0) candidates.push(`preset:${header.agentPreset}`);
	return candidates;
}
/**
* Pull the next whitespace-delimited argument from a command tail,
* honoring single/double quotes (with backslash escapes) so JSON blobs and
* paths with spaces survive. The remainder is returned verbatim — the JSON
* argument tail of `/rules test` is never re-tokenized.
* @param text - the remaining command tail.
* @returns the token plus the untouched remainder, or undefined when only
*   whitespace remains.
*/
function nextToken(text) {
	let i = 0;
	while (i < text.length && /\s/.test(text[i])) i += 1;
	if (i >= text.length) return void 0;
	const quote = text[i];
	if (quote === "\"" || quote === "'") {
		let end = i + 1;
		while (end < text.length && text[end] !== quote) {
			if (text[end] === "\\") end += 1;
			end += 1;
		}
		if (end >= text.length) return {
			token: text.slice(i + 1),
			rest: ""
		};
		return {
			token: text.slice(i + 1, end),
			rest: text.slice(end + 1)
		};
	}
	let end = i;
	while (end < text.length && !/\s/.test(text[end])) end += 1;
	return {
		token: text.slice(i, end),
		rest: text.slice(end)
	};
}
/**
* The key argument of one tool execution, for
* {@link NetworkBlockRecord.toolArgs}: the shell command line (the raw
* command, wrapper prefixes included, exactly as the model sent it), the web
* tool's `url`, or a compact JSON rendering of the argument bag, capped at
* {@link TOOL_ARGS_LIMIT} characters. The value is read from the execution the
* runtime already holds — a block record never re-reads the tool's arguments
* later, so what it shows is what was in flight when the connection was
* blocked. A non-object argument bag (or an unserializable one) records no
* argument text rather than raising; attribution is best-effort.
* @param exec - the delegated tool execution being marked in flight.
* @returns the truncated argument text, or undefined when none is usable.
*/
function extractToolArgs(exec) {
	const args = exec.arguments;
	if (typeof args !== "object" || args === null) return void 0;
	const record = args;
	const key = record.url ?? record.command;
	let text;
	if (typeof key === "string") text = key;
	else {
		const rendered = JSON.stringify(record);
		if (typeof rendered !== "string") return void 0;
		text = rendered;
	}
	const value = redactSecrets(text.trim());
	if (value === "") return void 0;
	return value.length > TOOL_ARGS_LIMIT ? `${value.slice(0, 199)}…` : value;
}
//#endregion
//#region src/policy-signature.ts
/**
* Ed25519 signature verification for managed enterprise policy bundles using
* Node's built-in `node:crypto` (zero external native dependencies).
* @module dsh-permission-rules/policy-signature
*/
/**
* Sign a managed policy document with an Ed25519 private key (PEM).
* @param policyContent - raw UTF-8 policy text or bytes.
* @param privateKeyPem - PEM-encoded Ed25519 private key.
* @returns base64-encoded Ed25519 signature.
*/
function signManagedPolicy(policyContent, privateKeyPem) {
	const data = typeof policyContent === "string" ? Buffer.from(policyContent, "utf8") : Buffer.from(policyContent);
	return sign(null, data, privateKeyPem).toString("base64");
}
/**
* Verify a managed policy document's detached Ed25519 signature.
* Fails closed (`false`) on malformed keys, malformed base64, or signature mismatch.
* @param policyContent - raw UTF-8 policy text or bytes.
* @param signatureBase64 - base64-encoded Ed25519 signature.
* @param publicKeyPem - PEM-encoded Ed25519 public key.
* @returns true iff the Ed25519 signature is cryptographically valid.
*/
function verifyManagedPolicySignature(policyContent, signatureBase64, publicKeyPem) {
	const trimmed = signatureBase64.trim();
	if (trimmed.length === 0) return false;
	try {
		const data = typeof policyContent === "string" ? Buffer.from(policyContent, "utf8") : Buffer.from(policyContent);
		const signature = Buffer.from(trimmed, "base64");
		if (signature.length === 0) return false;
		return verify(null, data, publicKeyPem, signature);
	} catch {
		return false;
	}
}
//#endregion
//#region src/index.ts
/**
* `dsh-permission-rules` — Claude Code-style declarative permission rules
* for DeepSeek Harness. A `tools/pre-execute` waterfall listener evaluates
* an ordered `allow`/`deny`/`ask` rule list (tool-name globs, agent
* selectors, argument glob/regex matching, workspace-path matching) per
* session cwd; deny and ask decisions short-circuit the chain, while allow
* and passthrough always delegate via `next()`. Under `enforce: false` the
* plugin audits what it WOULD decide and lets everything through (dry-run
* policy rollout). `ask` rides the official approval seam, where answerers
* such as `dsh-auto-review` or a human UI decide — the plugin itself never
* runs a reviewer. Every decision is audit-logged.
*
* Function plugin — no default export (the Loader unwraps
* `exports.default ?? exports`, and a stray default would discard
* `name`/`inject`/`Config`/`apply`).
* @module dsh-permission-rules
*/
const name = "permission-rules";
/** Consumer — the /rules command handler and the tools/pre-execute waterfall listener consume the injected commands/tools services. */
const inject = ["commands", "tools"];
//#endregion
export { BUILTIN_RULES_FILE, Config, GlobError, MAX_SHELL_DEPTH, NETWORK_MODES, NODE_ENV_PROXY_NAME, NO_PROXY_ENV_NAMES, NetworkProxy, PATH_CANDIDATE_KEYS, PLATFORMS, PROXY_ENV_NAMES, PermissionRulesRuntime, RULE_ACTIONS, RuleError, SCHEMES, SHIPPED_BUILTIN_RULES, UNKNOWN_TOOL_EFFECT, URL_CANDIDATE_KEYS, activeQuotaCalls, apply, applyCompiledRulesFile, blockMessage, builtinToolDescriptor, compileClaudePermissionEntry, compileClaudeSettingsToDshYaml, compileGlob, compilePatternRegex, compileRules, compileRulesChain, compileRulesText, compileSourceRules, decideNetworkTarget, decodePowershellEncodedCommand, decomposeShellCommand, defaultDecision, describeRule, descriptorFor, detectShellObfuscation, effectsFor, expandBraceGlob, expandShellCommand, extractCommandCandidates, extractPathCandidates, extractUrlCandidates, findUnreachableRules, formatRuleLintReport, inject, injectProxyEnv, isIpLiteral, isLoopbackTarget, isMarkedAuditEvent, isShellTool, isUnmarkedHostVersion, lintRules, matchRules, matchTools, matchWhen, mergeCompiledRules, name, networkModeForSandbox, normalizeHost, normalizeWorkspacePath, parseImportClaudeArgs, parseRulesDocument, parseRulesDocumentIsolated, parseUrlTarget, plainConfig, pruneQuotaCalls, quotaDenialReason, quotaMatches, readAmbientProxy, redactProxyUrl, redactSecrets, resolveBuiltinRulesPath, resolveConfig, resolveQuotas, runImportClaudeCommand, signManagedPolicy, targetMatchesNetwork, validateToolDescriptor, verifyManagedPolicySignature };
