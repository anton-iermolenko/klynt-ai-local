import type { SVGProps } from "react"

const KlyntLogo = (props: SVGProps<SVGSVGElement>) => (
	<svg aria-label="Klynt" fill="none" role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" {...props}>
		<title>Klynt</title>
		<path
			d="M4.4 2.8V21.2M4.4 12L19.6 2.8M4.4 12L19.6 21.2"
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth={1.6}
		/>
		<path
			d="M14.70 8.80 Q15.34 11.36 17.90 12.00 Q15.34 12.64 14.70 15.20 Q14.06 12.64 11.50 12.00 Q14.06 11.36 14.70 8.80 Z"
			fill="currentColor"
		/>
	</svg>
)

export default KlyntLogo
