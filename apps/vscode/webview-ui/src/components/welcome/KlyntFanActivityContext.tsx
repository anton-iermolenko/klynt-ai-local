import { createContext, type ReactNode, useContext, useMemo } from "react"
import {
	type KlyntFanState,
	type KlyntFanZone,
	type KlyntFanZoneProps,
	useKlyntFanActivity,
} from "./useKlyntFanActivity"

interface KlyntFanActivityContextValue {
	heroRef: (node: SVGSVGElement | null) => void
	fanState: KlyntFanState
	bindZone: (zone: KlyntFanZone) => KlyntFanZoneProps
}

const KlyntFanActivityContext = createContext<KlyntFanActivityContextValue | null>(null)

export const KlyntFanActivityProvider = ({ children }: { children: ReactNode }) => {
	const { heroRef, fanState, bindZone } = useKlyntFanActivity()
	const value = useMemo(() => ({ heroRef, fanState, bindZone }), [heroRef, fanState, bindZone])
	return <KlyntFanActivityContext.Provider value={value}>{children}</KlyntFanActivityContext.Provider>
}

export function useKlyntFanActivityContext(): KlyntFanActivityContextValue | null {
	return useContext(KlyntFanActivityContext)
}

/**
 * Returns the event/attribute props for a fan activity zone. Without a
 * provider (standalone stories/tests) it still tags the zone so the DOM
 * contract stays visible, but attaches no listeners.
 */
export function useKlyntFanZone(zone: KlyntFanZone): Partial<KlyntFanZoneProps> {
	const activity = useKlyntFanActivityContext()
	return activity ? activity.bindZone(zone) : { "data-klynt-fan-zone": zone }
}
