import { Link } from "@tanstack/react-router";

import { DittoMark } from "#/components/ditto-mark.tsx";
import { Button } from "#/components/ui/button.tsx";

export function NotFound() {
	return (
		<main className="grid min-h-dvh place-items-center px-4 py-8">
			<div className="flex w-full max-w-sm flex-col items-start gap-6">
				<DittoMark className="size-12" />
				<div className="flex flex-col gap-2">
					<h1>There’s nothing here</h1>
					<p className="text-ink/70">The link may be old, or the address has a typo.</p>
				</div>
				<Button nativeButton={false} render={<Link to="/" />}>
					Go to your workspace
				</Button>
			</div>
		</main>
	);
}
