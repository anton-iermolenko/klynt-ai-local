import type { EmptyRequest } from "@shared/proto/klynt/common"
import type { MarketplaceCatalog } from "@shared/proto/klynt/marketplace"
import type { Controller } from "../index"
import { fetchMarketplaceCatalog } from "./marketplace-helpers"

export async function getMarketplaceCatalog(controller: Controller, _request: EmptyRequest): Promise<MarketplaceCatalog> {
	return fetchMarketplaceCatalog()
}
