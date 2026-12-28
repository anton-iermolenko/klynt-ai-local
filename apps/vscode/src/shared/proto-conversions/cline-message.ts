import { KlyntAsk as AppKlyntAsk, KlyntMessage as AppKlyntMessage, KlyntSay as AppKlyntSay } from "@shared/ExtensionMessage"
import { KlyntAsk, KlyntMessageType, KlyntSay, KlyntMessage as ProtoKlyntMessage } from "@shared/proto/klynt/ui"

// Helper function to convert KlyntAsk string to enum
function convertKlyntAskToProtoEnum(ask: AppKlyntAsk | undefined): KlyntAsk | undefined {
	if (!ask) {
		return undefined
	}

	const mapping: Record<AppKlyntAsk, KlyntAsk> = {
		followup: KlyntAsk.FOLLOWUP,
		plan_mode_respond: KlyntAsk.PLAN_MODE_RESPOND,
		act_mode_respond: KlyntAsk.ACT_MODE_RESPOND,
		command: KlyntAsk.COMMAND,
		command_output: KlyntAsk.COMMAND_OUTPUT,
		completion_result: KlyntAsk.COMPLETION_RESULT,
		tool: KlyntAsk.TOOL,
		api_req_failed: KlyntAsk.API_REQ_FAILED,
		resume_task: KlyntAsk.RESUME_TASK,
		resume_completed_task: KlyntAsk.RESUME_COMPLETED_TASK,
		mistake_limit_reached: KlyntAsk.MISTAKE_LIMIT_REACHED,
		browser_action_launch: KlyntAsk.BROWSER_ACTION_LAUNCH,
		use_mcp_server: KlyntAsk.USE_MCP_SERVER,
		new_task: KlyntAsk.NEW_TASK,
		condense: KlyntAsk.CONDENSE,
		summarize_task: KlyntAsk.SUMMARIZE_TASK,
		report_bug: KlyntAsk.REPORT_BUG,
		use_subagents: KlyntAsk.USE_SUBAGENTS,
	}

	const result = mapping[ask]
	if (result === undefined) {
	}
	return result
}

// Helper function to convert KlyntAsk enum to string
function convertProtoEnumToKlyntAsk(ask: KlyntAsk): AppKlyntAsk | undefined {
	if (ask === KlyntAsk.UNRECOGNIZED) {
		return undefined
	}

	const mapping: Record<Exclude<KlyntAsk, KlyntAsk.UNRECOGNIZED>, AppKlyntAsk> = {
		[KlyntAsk.FOLLOWUP]: "followup",
		[KlyntAsk.PLAN_MODE_RESPOND]: "plan_mode_respond",
		[KlyntAsk.ACT_MODE_RESPOND]: "act_mode_respond",
		[KlyntAsk.COMMAND]: "command",
		[KlyntAsk.COMMAND_OUTPUT]: "command_output",
		[KlyntAsk.COMPLETION_RESULT]: "completion_result",
		[KlyntAsk.TOOL]: "tool",
		[KlyntAsk.API_REQ_FAILED]: "api_req_failed",
		[KlyntAsk.RESUME_TASK]: "resume_task",
		[KlyntAsk.RESUME_COMPLETED_TASK]: "resume_completed_task",
		[KlyntAsk.MISTAKE_LIMIT_REACHED]: "mistake_limit_reached",
		[KlyntAsk.BROWSER_ACTION_LAUNCH]: "browser_action_launch",
		[KlyntAsk.USE_MCP_SERVER]: "use_mcp_server",
		[KlyntAsk.NEW_TASK]: "new_task",
		[KlyntAsk.CONDENSE]: "condense",
		[KlyntAsk.SUMMARIZE_TASK]: "summarize_task",
		[KlyntAsk.REPORT_BUG]: "report_bug",
		[KlyntAsk.USE_SUBAGENTS]: "use_subagents",
	}

	return mapping[ask]
}

// Helper function to convert KlyntSay string to enum
function convertKlyntSayToProtoEnum(say: AppKlyntSay | undefined): KlyntSay | undefined {
	if (!say) {
		return undefined
	}

	const mapping: Record<AppKlyntSay, KlyntSay> = {
		task: KlyntSay.TASK,
		error: KlyntSay.ERROR,
		api_req_started: KlyntSay.API_REQ_STARTED,
		api_req_finished: KlyntSay.API_REQ_FINISHED,
		text: KlyntSay.TEXT,
		reasoning: KlyntSay.REASONING,
		completion_result: KlyntSay.COMPLETION_RESULT_SAY,
		plan_completion_result: KlyntSay.PLAN_COMPLETION_RESULT,
		user_feedback: KlyntSay.USER_FEEDBACK,
		user_feedback_diff: KlyntSay.USER_FEEDBACK_DIFF,
		command: KlyntSay.COMMAND_SAY,
		command_output: KlyntSay.COMMAND_OUTPUT_SAY,
		tool: KlyntSay.TOOL_SAY,
		shell_integration_warning: KlyntSay.SHELL_INTEGRATION_WARNING,
		shell_integration_warning_with_suggestion: KlyntSay.SHELL_INTEGRATION_WARNING,
		browser_action_launch: KlyntSay.BROWSER_ACTION_LAUNCH_SAY,
		browser_action: KlyntSay.BROWSER_ACTION,
		browser_action_result: KlyntSay.BROWSER_ACTION_RESULT,
		mcp_server_request_started: KlyntSay.MCP_SERVER_REQUEST_STARTED,
		mcp_server_response: KlyntSay.MCP_SERVER_RESPONSE,
		mcp_notification: KlyntSay.MCP_NOTIFICATION,
		use_mcp_server: KlyntSay.USE_MCP_SERVER_SAY,
		diff_error: KlyntSay.DIFF_ERROR,
		deleted_api_reqs: KlyntSay.DELETED_API_REQS,
		clineignore_error: KlyntSay.KLYNTIGNORE_ERROR,
		command_permission_denied: KlyntSay.COMMAND_PERMISSION_DENIED,
		checkpoint_created: KlyntSay.CHECKPOINT_CREATED,
		load_mcp_documentation: KlyntSay.LOAD_MCP_DOCUMENTATION,
		info: KlyntSay.INFO,
		hook_status: KlyntSay.HOOK_STATUS,
		hook_output_stream: KlyntSay.HOOK_OUTPUT_STREAM,
		conditional_rules_applied: KlyntSay.CONDITIONAL_RULES_APPLIED,
		subagent: KlyntSay.SUBAGENT_STATUS,
		use_subagents: KlyntSay.USE_SUBAGENTS_SAY,
		subagent_usage: KlyntSay.SUBAGENT_USAGE,
		compaction: KlyntSay.COMPACTION,
	}

	const result = mapping[say]

	return result
}

// Helper function to convert KlyntSay enum to string
function convertProtoEnumToKlyntSay(say: KlyntSay): AppKlyntSay | undefined {
	if (say === KlyntSay.UNRECOGNIZED) {
		return undefined
	}

	const mapping: Record<Exclude<KlyntSay, KlyntSay.UNRECOGNIZED>, AppKlyntSay> = {
		[KlyntSay.TASK]: "task",
		[KlyntSay.ERROR]: "error",
		[KlyntSay.API_REQ_STARTED]: "api_req_started",
		[KlyntSay.API_REQ_FINISHED]: "api_req_finished",
		[KlyntSay.TEXT]: "text",
		[KlyntSay.REASONING]: "reasoning",
		[KlyntSay.COMPLETION_RESULT_SAY]: "completion_result",
		[KlyntSay.PLAN_COMPLETION_RESULT]: "plan_completion_result",
		[KlyntSay.USER_FEEDBACK]: "user_feedback",
		[KlyntSay.USER_FEEDBACK_DIFF]: "user_feedback_diff",
		[KlyntSay.COMMAND_SAY]: "command",
		[KlyntSay.COMMAND_OUTPUT_SAY]: "command_output",
		[KlyntSay.TOOL_SAY]: "tool",
		[KlyntSay.SHELL_INTEGRATION_WARNING]: "shell_integration_warning",
		[KlyntSay.BROWSER_ACTION_LAUNCH_SAY]: "browser_action_launch",
		[KlyntSay.BROWSER_ACTION]: "browser_action",
		[KlyntSay.BROWSER_ACTION_RESULT]: "browser_action_result",
		[KlyntSay.MCP_SERVER_REQUEST_STARTED]: "mcp_server_request_started",
		[KlyntSay.MCP_SERVER_RESPONSE]: "mcp_server_response",
		[KlyntSay.MCP_NOTIFICATION]: "mcp_notification",
		[KlyntSay.USE_MCP_SERVER_SAY]: "use_mcp_server",
		[KlyntSay.DIFF_ERROR]: "diff_error",
		[KlyntSay.DELETED_API_REQS]: "deleted_api_reqs",
		[KlyntSay.KLYNTIGNORE_ERROR]: "clineignore_error",
		[KlyntSay.COMMAND_PERMISSION_DENIED]: "command_permission_denied",
		[KlyntSay.CHECKPOINT_CREATED]: "checkpoint_created",
		[KlyntSay.LOAD_MCP_DOCUMENTATION]: "load_mcp_documentation",
		[KlyntSay.INFO]: "info",
		[KlyntSay.HOOK_STATUS]: "hook_status",
		[KlyntSay.HOOK_OUTPUT_STREAM]: "hook_output_stream",
		[KlyntSay.CONDITIONAL_RULES_APPLIED]: "conditional_rules_applied",
		[KlyntSay.SUBAGENT_STATUS]: "subagent",
		[KlyntSay.USE_SUBAGENTS_SAY]: "use_subagents",
		[KlyntSay.SUBAGENT_USAGE]: "subagent_usage",
		[KlyntSay.COMPACTION]: "compaction",
	}

	return mapping[say]
}

/**
 * Convert application KlyntMessage to proto KlyntMessage
 */
export function convertKlyntMessageToProto(message: AppKlyntMessage): ProtoKlyntMessage {
	// For sending messages, we need to provide values for required proto fields
	const askEnum = message.ask ? convertKlyntAskToProtoEnum(message.ask) : undefined
	const sayEnum = message.say ? convertKlyntSayToProtoEnum(message.say) : undefined

	// Determine appropriate enum values based on message type
	let finalAskEnum: KlyntAsk = KlyntAsk.FOLLOWUP // Proto default
	let finalSayEnum: KlyntSay = KlyntSay.TEXT // Proto default

	if (message.type === "ask") {
		finalAskEnum = askEnum ?? KlyntAsk.FOLLOWUP // Use FOLLOWUP as default for ask messages
	} else if (message.type === "say") {
		finalSayEnum = sayEnum ?? KlyntSay.TEXT // Use TEXT as default for say messages
	}

	const protoMessage: ProtoKlyntMessage = {
		ts: message.ts,
		type: message.type === "ask" ? KlyntMessageType.ASK : KlyntMessageType.SAY,
		ask: finalAskEnum,
		say: finalSayEnum,
		text: message.text ?? "",
		reasoning: message.reasoning ?? "",
		images: message.images ?? [],
		files: message.files ?? [],
		partial: message.partial ?? false,
		// Convergent-replica fields (default 0 = unstamped, e.g. classic/legacy path).
		seq: message.seq ?? 0,
		epoch: message.epoch ?? 0,
		lastCheckpointHash: message.lastCheckpointHash ?? "",
		isCheckpointCheckedOut: message.isCheckpointCheckedOut ?? false,
		isOperationOutsideWorkspace: message.isOperationOutsideWorkspace ?? false,
		conversationHistoryIndex: message.conversationHistoryIndex ?? 0,
		conversationHistoryDeletedRange: message.conversationHistoryDeletedRange
			? {
					startIndex: message.conversationHistoryDeletedRange[0],
					endIndex: message.conversationHistoryDeletedRange[1],
				}
			: undefined,
		// Additional optional fields for specific ask/say types
		sayTool: undefined,
		sayBrowserAction: undefined,
		browserActionResult: undefined,
		askUseMcpServer: undefined,
		planModeResponse: undefined,
		askQuestion: undefined,
		askNewTask: undefined,
		apiReqInfo: undefined,
		modelInfo: message.modelInfo ?? undefined,
	}

	return protoMessage
}

/**
 * Convert proto KlyntMessage to application KlyntMessage
 */
export function convertProtoToKlyntMessage(protoMessage: ProtoKlyntMessage): AppKlyntMessage {
	const message: AppKlyntMessage = {
		ts: protoMessage.ts,
		type: protoMessage.type === KlyntMessageType.ASK ? "ask" : "say",
	}

	// Convert ask enum to string
	if (protoMessage.type === KlyntMessageType.ASK) {
		const ask = convertProtoEnumToKlyntAsk(protoMessage.ask)
		if (ask !== undefined) {
			message.ask = ask
		}
	}

	// Convert say enum to string
	if (protoMessage.type === KlyntMessageType.SAY) {
		const say = convertProtoEnumToKlyntSay(protoMessage.say)
		if (say !== undefined) {
			message.say = say
		}
	}

	// Convert other fields - preserve empty strings as they may be intentional
	if (protoMessage.text !== "") {
		message.text = protoMessage.text
	}
	if (protoMessage.reasoning !== "") {
		message.reasoning = protoMessage.reasoning
	}
	if (protoMessage.images.length > 0) {
		message.images = protoMessage.images
	}
	if (protoMessage.files.length > 0) {
		message.files = protoMessage.files
	}
	if (protoMessage.partial) {
		message.partial = protoMessage.partial
	}
	if (protoMessage.lastCheckpointHash !== "") {
		message.lastCheckpointHash = protoMessage.lastCheckpointHash
	}
	if (protoMessage.isCheckpointCheckedOut) {
		message.isCheckpointCheckedOut = protoMessage.isCheckpointCheckedOut
	}
	if (protoMessage.isOperationOutsideWorkspace) {
		message.isOperationOutsideWorkspace = protoMessage.isOperationOutsideWorkspace
	}
	if (protoMessage.conversationHistoryIndex !== 0) {
		message.conversationHistoryIndex = protoMessage.conversationHistoryIndex
	}

	// Convert conversationHistoryDeletedRange from object to tuple
	if (protoMessage.conversationHistoryDeletedRange) {
		message.conversationHistoryDeletedRange = [
			protoMessage.conversationHistoryDeletedRange.startIndex,
			protoMessage.conversationHistoryDeletedRange.endIndex,
		]
	}

	// Convergent-replica fields. 0 means unstamped (classic/legacy path) — leave undefined so
	// the webview reducer treats such messages as always-applicable rather than epoch 0.
	if (protoMessage.seq && protoMessage.seq !== 0) {
		message.seq = protoMessage.seq
	}
	if (protoMessage.epoch && protoMessage.epoch !== 0) {
		message.epoch = protoMessage.epoch
	}

	return message
}
