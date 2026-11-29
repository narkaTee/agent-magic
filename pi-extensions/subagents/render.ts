import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { TSchema } from "typebox";
import {
	isFailed,
	resultOutput,
	type SubagentDetails,
	type SubagentResult,
} from "./execution.js";
import type { SubagentToolCall, UsageStats } from "./runner.js";

function getText(result: {
	content: Array<{ type: string; text?: string }>;
}): string {
	return result.content
		.filter(
			(part): part is { type: "text"; text: string } =>
				part.type === "text" && typeof part.text === "string",
		)
		.map((part) => part.text)
		.join("\n")
		.trim();
}

function formatToolCall(toolCall: SubagentToolCall): string {
	const args = JSON.stringify(toolCall.arguments ?? {});
	const preview = args.length > 90 ? `${args.slice(0, 90)}...` : args;
	return `${toolCall.name} ${preview}`;
}

function formatTokens(count: number): string {
	if (count < 1000) return count.toString();
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	return `${(count / 1000000).toFixed(1)}M`;
}

function formatUsage(
	usage: UsageStats | undefined,
	model: string | undefined,
): string {
	if (!usage) return model ?? "";
	const parts: string[] = [];
	if (usage.turns)
		parts.push(`${usage.turns} turn${usage.turns === 1 ? "" : "s"}`);
	if (usage.input) parts.push(`↑${formatTokens(usage.input)}`);
	if (usage.output) parts.push(`↓${formatTokens(usage.output)}`);
	if (usage.cacheRead) parts.push(`R${formatTokens(usage.cacheRead)}`);
	if (usage.cacheWrite) parts.push(`W${formatTokens(usage.cacheWrite)}`);
	if (usage.cost) parts.push(`$${usage.cost.toFixed(4)}`);
	if (usage.contextTokens)
		parts.push(`ctx:${formatTokens(usage.contextTokens)}`);
	if (model) parts.push(model);
	return parts.join(" ");
}

export const renderResult: NonNullable<
	ToolDefinition<TSchema, SubagentDetails>["renderResult"]
> = (result, { expanded }, theme) => {
	const details = result.details as SubagentDetails | undefined;
	const fallbackOutput =
		getText(result as { content: Array<{ type: string; text?: string }> }) ||
		"(no output)";
	const isError = Boolean((result as { isError?: boolean }).isError);
	if (
		!details ||
		!Array.isArray(details.results) ||
		details.results.length === 0
	) {
		return new Text(
			isError ? theme.fg("error", fallbackOutput) : fallbackOutput,
			0,
			0,
		);
	}

	const renderOne = (
		item: SubagentResult,
		index: number,
		includeTask: boolean,
	) => {
		const output = resultOutput(item);
		const outputLines = output.split("\n");
		const shownOutput = expanded ? output : outputLines.slice(0, 10).join("\n");
		const toolCalls = item.toolCalls ?? [];
		const shownToolCalls = expanded ? toolCalls : toolCalls.slice(-6);
		const failed = isFailed(item);
		const running = item.exitCode === -1 || item.running;
		const icon = running
			? theme.fg("warning", "⏳")
			: failed
				? theme.fg("error", "✗")
				: theme.fg("success", "✓");
		const lines = [
			`${theme.fg("muted", `─── ${index + 1}. `)}${theme.fg("toolTitle", theme.bold(item.agent))} ${icon}${item.agentSource ? theme.fg("muted", ` (${item.agentSource})`) : ""}`,
		];
		if (includeTask) {
			lines.push(theme.fg("muted", "Task:"));
			lines.push(theme.fg("dim", item.task));
		}
		if (shownToolCalls.length > 0) {
			lines.push(theme.fg("muted", `Tool calls (${toolCalls.length}):`));
			for (const toolCall of shownToolCalls)
				lines.push(theme.fg("dim", `  → ${formatToolCall(toolCall)}`));
			if (!expanded && toolCalls.length > shownToolCalls.length)
				lines.push(
					theme.fg(
						"dim",
						`  ... ${toolCalls.length - shownToolCalls.length} more`,
					),
				);
		}
		if (expanded) lines.push(theme.fg("muted", "Output:"));
		lines.push(failed ? theme.fg("error", shownOutput) : shownOutput);
		if (expanded && item.stderr) {
			lines.push(theme.fg("muted", "stderr:"));
			lines.push(theme.fg("error", item.stderr));
		}
		if (expanded && item.malformedJsonLines) {
			lines.push(
				theme.fg(
					"dim",
					`Ignored malformed JSON lines: ${item.malformedJsonLines}`,
				),
			);
		}
		const usage = formatUsage(item.usage, item.model);
		if (usage) lines.push(theme.fg("dim", usage));
		if (
			!expanded &&
			(outputLines.length > 10 || toolCalls.length > shownToolCalls.length)
		)
			lines.push(theme.fg("dim", "(Ctrl+O to expand)"));
		return lines.join("\n");
	};

	if (details.mode === "single") {
		return new Text(renderOne(details.results[0], 0, expanded), 0, 0);
	}

	const running = details.results.filter((item) => item.exitCode === -1).length;
	const failed = details.results.filter(isFailed).length;
	const done = details.results.length - running;
	const icon = running
		? theme.fg("warning", "⏳")
		: failed > 0
			? theme.fg("warning", "◐")
			: theme.fg("success", "✓");
	const lines = [
		`${icon} ${theme.fg("toolTitle", theme.bold("parallel "))}${theme.fg("accent", `${done}/${details.results.length} done`)}${failed ? theme.fg("warning", `, ${failed} failed`) : ""}${running ? theme.fg("muted", `, ${running} running`) : ""}`,
	];
	for (let i = 0; i < details.results.length; i++) {
		lines.push("");
		lines.push(renderOne(details.results[i], i, expanded));
	}
	return new Text(lines.join("\n"), 0, 0);
};
