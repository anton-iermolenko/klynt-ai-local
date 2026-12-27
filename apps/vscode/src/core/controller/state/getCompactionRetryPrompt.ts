import { getCompactionRetryPromptState } from "@cline/core"
import { CompactionRetryPromptRequest, CompactionRetryPromptState } from "@shared/proto/cline/state"
import type { Controller } from ".."
import { toCompactionRetryPromptProto } from "./compactionRetryPromptProto"

export async function getCompactionRetryPrompt(
	_controller: Controller,
	request: CompactionRetryPromptRequest,
): Promise<CompactionRetryPromptState> {
	return toCompactionRetryPromptProto(getCompactionRetryPromptState(request.engine))
}
