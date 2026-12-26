import type { SVGProps } from "react"

const KlyntLogo = (props: SVGProps<SVGSVGElement>) => (
	<svg fill="none" role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" {...props}>
		<title>Klynt</title>
		<path
			d="M5.2 3.1V20.9M5.2 12L18.9 3.1M5.2 12L18.9 20.9"
			fill="none"
			stroke="currentColor"
			strokeLinecap="square"
			strokeWidth={3}
		/>
		<path
			d="M14.60 8.40 Q15.266 11.352 18.30 12.00 Q15.266 12.648 14.60 15.60 Q13.934 12.648 10.90 12.00 Q13.934 11.352 14.60 8.40 Z"
			fill="currentColor"
		/>
	</svg>
)

export default KlyntLogo
