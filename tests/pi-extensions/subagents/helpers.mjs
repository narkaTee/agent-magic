import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Pi resolves the extension's TypeScript sources; reproduce that resolution for Node.
export async function loadComponent(file) {
	const hooks = registerHooks({
		resolve(specifier, context, next) {
			if (
				context.parentURL?.includes("/pi-extensions/subagents/") &&
				/^\.\/\w+\.js$/.test(specifier)
			) {
				return next(specifier.replace(/\.js$/, ".ts"), context);
			}
			return next(specifier, context);
		},
	});
	try {
		return await import(`../../../pi-extensions/subagents/${file}.ts`);
	} finally {
		hooks.deregister();
	}
}

export const ctx = {
	cwd: process.cwd(),
	isProjectTrusted: () => false,
	modelRegistry: { getAvailable: () => [] },
};

export async function fakePi(t) {
	const dir = await mkdtemp(join(tmpdir(), "agent-magic-test-"));
	const originalPath = process.env.PATH;
	t.after(async () => {
		process.env.PATH = originalPath;
		await rm(dir, { recursive: true, force: true });
	});
	await writeFile(
		join(dir, "pi"),
		`#!${process.execPath}
const args = process.argv.slice(2);
const task = args.at(-1);
const emit = (content, stopReason) => console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", content, stopReason } }));
if (task.startsWith("wait")) {
  process.on("SIGTERM", () => process.exit(0));
  emit([{ type: "toolCall", name: "read", arguments: { path: "README.md" } }], "toolUse");
  setTimeout(() => process.exit(2), 5000);
} else {
  emit([{ type: "text", text: JSON.stringify({ args, nested: process.env.AGENT_MAGIC_SUBAGENT_CHILD }) }], "stop");
}
`,
		{ mode: 0o700 },
	);
	process.env.PATH = `${dir}:${originalPath}`;
}
