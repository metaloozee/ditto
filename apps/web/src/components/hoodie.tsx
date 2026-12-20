import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useAtom, useStore } from "jotai";
import { atomWithStorage, RESET } from "jotai/utils";
import { createContext, type Ref, useContext, useId, useState } from "react";

import sheet from "./hoodies.png";
import { Button } from "./ui/button.tsx";

// One column per Hoodie. A transparent pixel surrounds each 48px tile so a
// moving portrait never samples its neighbour. Rows follow the mood order.
const HOODIES = [
	"Cobalt",
	"Alpine",
	"Clover",
	"Courier",
	"Aviator",
	"Koi",
	"Arcade",
	"Luna",
	"Biscuit",
	"Sakura",
	"Cinder",
	"Nimbus",
] as const;
type Look = (typeof HOODIES)[number];

function defaultLook(name: string): Look {
	switch (name) {
		case "ditto":
			return "Cobalt";
		case "writer":
			return "Luna";
		case "researcher":
			return "Clover";
		case "analyst":
			return "Courier";
	}
	const named = HOODIES.find((look) => look.toLowerCase() === name);
	if (named) return named;
	let hash = 2166136261;
	for (const char of name) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619) >>> 0;
	return HOODIES[1 + (hash % (HOODIES.length - 1))];
}

const dittoMood = atomWithStorage("ditto-mood", "neutral");

// Tasks carry names, which are unique within the workspace. All copies of a
// portrait share the same atoms, including those rendered in a drawer portal.
function faceAtoms(workspace: string, name: string) {
	const key = `ditto-face:${workspace}:${name}`;
	return {
		look: atomWithStorage<string>(`look:${key}`, defaultLook(name)),
		mood: name === "ditto" ? dittoMood : atomWithStorage(`mood:${key}`, "neutral"),
	};
}

export function workspaceFaces(workspace: string) {
	const faces = new Map<string, ReturnType<typeof faceAtoms>>();
	return (name: string) => {
		const cached = faces.get(name);
		if (cached) return cached;
		const atoms = faceAtoms(workspace, name);
		faces.set(name, atoms);
		return atoms;
	};
}

export const FaceWorkspace = createContext(workspaceFaces("preview"));

/** Clears the Hoodie and mood this browser keeps for a bot's name, so a new bot inherits neither. */
export function useForgetFace() {
	const faces = useContext(FaceWorkspace);
	const store = useStore();
	return (name: string) => {
		const face = faces(name.trim().toLowerCase());
		store.set(face.look, RESET);
		store.set(face.mood, RESET);
	};
}

export function Hoodie({
	look,
	expression,
	body,
	eyes,
}: {
	look: Look;
	expression: number;
	body?: Ref<SVGGElement>;
	eyes?: Ref<SVGGElement>;
}) {
	const visor = `visor-${useId().replace(/[^\w-]/g, "")}`;
	const column = HOODIES.indexOf(look);
	const tile = (row: number) => (
		<svg
			className="size-full!"
			viewBox={`${column * 50 + 1} ${row * 50 + 1} 48 48`}
			overflow="hidden"
		>
			<image
				href={sheet}
				width={50 * HOODIES.length}
				height={500}
				style={{ imageRendering: "pixelated" }}
			/>
		</svg>
	);
	return (
		<svg
			viewBox="0 0 100 100"
			overflow="visible"
			className="size-full!"
			aria-hidden
			data-hoodie={look}
		>
			<g ref={body}>
				{tile(0)}
				<clipPath id={visor}>
					<rect x="25" y="35" width="50" height="32" rx="10" />
				</clipPath>
				<g clipPath={`url(#${visor})`}>
					<g ref={eyes}>{tile(expression + 1)}</g>
				</g>
			</g>
		</svg>
	);
}

export function useFace(name: string) {
	const seed = name.trim().toLowerCase();
	const face = useContext(FaceWorkspace)(seed);
	const [saved, setLook] = useAtom(face.look);
	const look = HOODIES.find((option) => option === saved) ?? defaultLook(seed);
	return { look, setLook, mood: face.mood };
}

export function HoodieSetting({ name }: { name: string }) {
	const { look, setLook } = useFace(name);
	const [expanded, setExpanded] = useState(false);
	const id = useId();
	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-3">
				<span className="font-semibold" id={id}>
					Hoodie
				</span>
				<Button
					variant="secondary"
					aria-expanded={expanded}
					aria-controls={expanded ? `${id}-choices` : undefined}
					aria-label={`Hoodie, ${look}`}
					onClick={() => setExpanded(!expanded)}
					className="touch-manipulation max-md:h-11"
				>
					{look}
					<HugeiconsIcon
						icon={ArrowDown01Icon}
						aria-hidden
						className={expanded ? "rotate-180" : ""}
					/>
				</Button>
			</div>
			{expanded && (
				<div
					role="radiogroup"
					aria-labelledby={id}
					id={`${id}-choices`}
					className="grid grid-cols-4 gap-2"
				>
					{HOODIES.map((option) => (
						<label
							key={option}
							className="relative flex min-h-11 cursor-pointer touch-manipulation items-center justify-center rounded-lg bg-muted py-2 transition-[scale] duration-150 ease-out select-none has-checked:ring-2 has-checked:ring-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring active:scale-[0.97] motion-reduce:transition-none"
						>
							<input
								className="sr-only"
								type="radio"
								name={id}
								aria-label={option}
								value={option}
								checked={option === look}
								onChange={() => setLook(option)}
							/>
							<span className="size-12">
								<Hoodie look={option} expression={0} />
							</span>
							{option === look && (
								<span className="absolute end-1 bottom-1 rounded-full bg-primary p-0.5 text-primary-foreground">
									<HugeiconsIcon icon={Tick02Icon} aria-hidden className="size-3" />
								</span>
							)}
						</label>
					))}
				</div>
			)}
		</div>
	);
}
