import { Empty } from "@shared/proto/klynt/common"
import type { IntentEvent } from "@shared/proto/klynt/ui"
import type { Controller } from "../index"

export async function trackIntent(_controller: Controller, request: IntentEvent): Promise<Empty> {
	switch (request.action) {
		case "new_task_clicked":
			break
		case "prompt_submitted":
			break
	}

	return Empty.create({})
}
