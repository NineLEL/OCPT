import { z } from "zod";
export const guide =
	"Read only local manifests and lockfiles. Analyze {packages:[{name,version,latest?,previous?,direct?,used?,license?,deprecated?,lastReleaseYear?,parents?:string[]}]}. Supply only observed metadata. Check imports, peers and migration notes before recommending the smallest supported upgrade. Do not transmit project data, run network audits, install or remove packages.";
export function analyze(data: unknown) {
	const { packages } = z
		.object({
			packages: z.array(
				z.object({
					name: z.string(),
					version: z.string(),
					latest: z.string().optional(),
					previous: z.string().optional(),
					direct: z.boolean().optional(),
					used: z.boolean().optional(),
					license: z.string().optional(),
					deprecated: z.boolean().optional(),
					lastReleaseYear: z.number().optional(),
					parents: z.array(z.string()).optional(),
				}),
			),
		})
		.parse(data);
	return packages.map((p) => {
		const notes = [];
		if (p.deprecated) notes.push("deprecated: check maintained replacement");
		if (p.lastReleaseYear && new Date().getFullYear() - p.lastReleaseYear >= 3)
			notes.push("check maintenance status");
		if (p.direct && p.used === false)
			notes.push("confirm dynamic and build usage");
		if (p.previous && p.previous !== p.version)
			notes.push(`resolution changed from ${p.previous}`);
		if (/^(?:git|file|https?:|\*|latest)/.test(p.version))
			notes.push("review source and pinning");
		if (
			p.latest &&
			/^\d+\.\d+\.\d+$/.test(p.latest) &&
			/^\d+\.\d+\.\d+$/.test(p.version) &&
			p.latest.localeCompare(p.version, "en", { numeric: true }) > 0
		)
			notes.push(
				`newer ${p.latest}: check peers, migration notes and targeted tests`,
			);
		return {
			name: p.name,
			version: p.version,
			license: p.license ?? "unknown",
			via: p.parents,
			notes,
		};
	});
}
