import type { Api, Model } from "@earendil-works/pi-ai";
import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import {
	type RunSubagentOptions,
	runSubagent,
	type SubagentToolCall,
	type UsageStats,
} from "./runner.js";

export interface DelegatedTask
	extends Omit<RunSubagentOptions, "cwd" | "signal" | "onProgress"> {
	name: string;
	source?: string;
	cwd?: string;
}

type Result = AgentToolResult<SubagentDetails> & { isError: boolean };

export const MAX_PARALLEL_TASKS = 8;
const MAX_CONCURRENCY = 4;
const PER_TASK_OUTPUT_CAP = 50 * 1024;

type SubagentMode = "single" | "parallel";

export interface SubagentResult {
	agent: string;
	agentSource?: string;
	task: string;
	model?: string;
	exitCode: number;
	stopReason?: string;
	stderr?: string;
	finalText: string;
	toolCalls: SubagentToolCall[];
	usage?: UsageStats;
	malformedJsonLines?: number;
	running?: boolean;
	started?: boolean;
}

export interface SubagentDetails {
	mode: SubagentMode;
	results: SubagentResult[];
}

function emptyUsage(): UsageStats {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		cost: 0,
		contextTokens: 0,
		turns: 0,
	};
}

const FAST_MODEL_FAMILIES = [
	/\bflash\b/i,
	/\bhaiku\b/i,
	/\bluna\b/i,
	/\bmini\b/i,
	/\bfast\b/i,
];
const modelIdOrder = new Intl.Collator("en", {
	numeric: true,
	sensitivity: "base",
});

export function resolveModel(
	model: string | undefined,
	models: Model<Api>[],
): string | undefined {
	if (!model || model !== "auto-fast") return model;

	for (const family of FAST_MODEL_FAMILIES) {
		const matches = models.filter(
			({ id, name }) => family.test(id) || family.test(name),
		);
		// Numeric ordering handles versions such as 5.10 vs. 5.9 without a version list.
		const [selected] = matches.sort((a, b) => modelIdOrder.compare(b.id, a.id));
		if (selected) return `${selected.provider}/${selected.id}`;
	}
	return undefined;
}

export function isFailed(result: SubagentResult): boolean {
	return (
		result.exitCode !== -1 &&
		(result.exitCode !== 0 ||
			result.stopReason === "error" ||
			result.stopReason === "aborted")
	);
}

function statusLabel(result: SubagentResult): string {
	if (result.exitCode === -1 || result.running) return "running";
	if (result.stopReason === "aborted" && result.started === false)
		return "cancelled before start";
	if (!isFailed(result)) return "completed";
	return `failed${result.stopReason && result.stopReason !== "end" ? ` (${result.stopReason})` : ""}`;
}

export function resultOutput(result: SubagentResult): string {
	return result.finalText || result.stderr || "(no output)";
}

function truncateOutput(output: string): string {
	const byteLength = Buffer.byteLength(output, "utf8");
	if (byteLength <= PER_TASK_OUTPUT_CAP) return output;
	let truncated = output.slice(0, PER_TASK_OUTPUT_CAP);
	while (Buffer.byteLength(truncated, "utf8") > PER_TASK_OUTPUT_CAP) {
		truncated = truncated.slice(0, -1);
	}
	return `${truncated}\n\n[Output truncated: ${byteLength - Buffer.byteLength(truncated, "utf8")} bytes omitted. Full output preserved in tool details.]`;
}

async function mapWithConcurrencyLimit<TIn, TOut>(
	items: TIn[],
	concurrency: number,
	signal: AbortSignal | undefined,
	fn: (item: TIn, index: number) => Promise<TOut>,
): Promise<Array<TOut | undefined>> {
	const limit = Math.max(1, Math.min(concurrency, items.length));
	const results = new Array<TOut | undefined>(items.length);
	let nextIndex = 0;
	const workers = new Array(limit).fill(undefined).map(async () => {
		while (true) {
			if (signal?.aborted) return;
			const current = nextIndex++;
			if (current >= items.length) return;
			results[current] = await fn(items[current], current);
		}
	});
	await Promise.all(workers);
	return results;
}

function aggregateStatus(results: SubagentResult[]): string {
	const running = results.filter((result) => result.exitCode === -1).length;
	const done = results.length - running;
	const failed = results.filter(isFailed).length;
	return `Parallel: ${done}/${results.length} done, ${failed} failed, ${running} running`;
}

function makePlaceholder(task: DelegatedTask): SubagentResult {
	return {
		agent: task.name,
		agentSource: task.source,
		task: task.task,
		model: task.model,
		exitCode: -1,
		finalText: "",
		toolCalls: [],
		usage: emptyUsage(),
		running: true,
	};
}

async function runTask(
	resolved: DelegatedTask,
	defaultCwd: string,
	signal: AbortSignal | undefined,
	onProgress: ((result: SubagentResult) => void) | undefined,
): Promise<SubagentResult> {
	const base = { ...makePlaceholder(resolved), started: true };
	if (signal?.aborted) return cancelledBeforeStart(resolved);
	try {
		const run = await runSubagent({
			cwd: resolved.cwd ?? defaultCwd,
			task: resolved.task,
			systemPrompt: resolved.systemPrompt,
			model: resolved.model,
			tools: resolved.tools,
			localReadOnly: resolved.localReadOnly,
			signal,
			onProgress: onProgress
				? (state) => {
						onProgress({
							...base,
							model: state.model ?? resolved.model,
							stopReason: state.stopReason,
							finalText: state.text,
							toolCalls: state.toolCalls,
							usage: state.usage,
						});
					}
				: undefined,
		});
		const finalText =
			run.stopReason === "aborted"
				? `Cancelled.${resolved.localReadOnly ? "" : " Check the working tree for partial changes before retrying."}${run.finalText ? `\n\nPartial output:\n${run.finalText}` : ""}`
				: run.exitCode !== 0 || run.stopReason === "error"
					? run.errorMessage ||
						run.stderr.trim() ||
						run.finalText ||
						"(no output)"
					: run.finalText ||
						run.errorMessage ||
						run.stderr.trim() ||
						"(no output)";
		return {
			...base,
			model: run.model ?? resolved.model,
			exitCode: run.exitCode,
			stopReason: run.stopReason,
			stderr: run.stderr.trim() || undefined,
			finalText,
			toolCalls: run.toolCalls,
			usage: run.usage,
			malformedJsonLines: run.malformedJsonLines,
			running: false,
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : "Subagent failed";
		return {
			...base,
			exitCode: 1,
			stopReason: message.toLowerCase().includes("aborted")
				? "aborted"
				: "error",
			finalText: message,
			running: false,
		};
	}
}

function cancelledBeforeStart(task: DelegatedTask): SubagentResult {
	return {
		...makePlaceholder(task),
		exitCode: 1,
		stopReason: "aborted",
		finalText: "Cancelled before start.",
		running: false,
		started: false,
	};
}

function parallelContent(results: SubagentResult[]): string {
	const successCount = results.filter((result) => !isFailed(result)).length;
	const summaries = results.map((result, index) => {
		const output = truncateOutput(resultOutput(result));
		return `### [${index + 1}. ${result.agent}] ${statusLabel(result)}\n\n${output}`;
	});
	return `Parallel: ${successCount}/${results.length} succeeded\n\n${summaries.join("\n\n---\n\n")}`;
}

export function invalidTask(text: string): Result {
	return {
		isError: true,
		content: [{ type: "text", text }],
		details: { mode: "single", results: [] },
	};
}

export async function executeTasks(
	mode: SubagentMode,
	tasks: DelegatedTask[],
	defaultCwd: string,
	signal?: AbortSignal,
	onUpdate?: (result: AgentToolResult<SubagentDetails>) => void,
): Promise<Result> {
	if (tasks.length === 0 || tasks.length > MAX_PARALLEL_TASKS) {
		return invalidTask(`Provide between 1 and ${MAX_PARALLEL_TASKS} tasks.`);
	}
	if (tasks.some(({ task }) => !task.trim()))
		return invalidTask("Task is required.");

	const results = tasks.map(makePlaceholder);
	const update = () => {
		const text =
			mode === "single"
				? results[0].finalText || "(running...)"
				: aggregateStatus(results);
		onUpdate?.({
			content: [{ type: "text", text }],
			details: { mode, results: [...results] },
		});
	};
	update();
	const completed = await mapWithConcurrencyLimit(
		tasks,
		MAX_CONCURRENCY,
		signal,
		async (task, index) => {
			const result = await runTask(task, defaultCwd, signal, (partial) => {
				results[index] = partial;
				update();
			});
			results[index] = result;
			update();
			return result;
		},
	);
	const finalResults = tasks.map(
		(task, index) => completed[index] ?? cancelledBeforeStart(task),
	);
	return {
		isError: finalResults.every(isFailed),
		content: [
			{
				type: "text",
				text:
					mode === "single"
						? resultOutput(finalResults[0])
						: parallelContent(finalResults),
			},
		],
		details: { mode, results: finalResults },
	};
}
