import { resetCompactionRetryPrompt as resetPrompt } from "@cline/core"
import { CompactionRetryPromptRequest, CompactionRetryPromptState } from "@shared/proto/cline/state"
import type { Controller } from ".."
import { getCompactionRetryPromptState } from "@cline/core"
import { toCompactionRetryPromptProto } from "./compactionRetryPromptProto"

export async function resetCompactionRetryPrompt(
	_controller: Controller,
	request: CompactionRetryPromptRequest,
): Promise<CompactionRetryPromptState> {
	resetPrompt(request.engine)
	return toCompactionRetryPromptProto(getCompactionRetryPromptState(request.engine))
}
