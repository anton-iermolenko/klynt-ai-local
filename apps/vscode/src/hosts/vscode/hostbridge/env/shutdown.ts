import { Empty, EmptyRequest } from "@shared/proto/klynt/common"

export async function shutdown(request: EmptyRequest): Promise<Empty> {
	// VSCode extensions cannot shutdown the host process (VSCode itself)
	// This is a no-op that just returns success
	// Non-extension hosts use the shutdown RPC to tell their paired host
	// bridge processes to shut down
	return Empty.create({})
}
