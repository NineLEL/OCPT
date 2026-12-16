import { createHash } from "node:crypto";
import { z } from "zod";

export function digest(value: string) {
	return createHash("sha256").update(value).digest("hex");
}

// Only accept short, intentional task facts. Reject suspicious input before truncation.
export const sensitive =
	/(?:-----BEGIN |\bBearer\s+|(?:password|passwd|secret|api[ _-]?key|token|authorization|cookie|private[ _-]?key)["']?\s*(?:[:=]|is\s)|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[\w-]{8,}|:\/\/[^/\s]+@|[?&][\w-]+=|[\w+/=-]{36,})/i;

export const fact = z
	.string()
	.trim()
	.min(1)
	.max(600)
	.refine((s) => !sensitive.test(s), "Remove credentials or opaque data");

export const facts = z.array(fact).max(32);

export function hasSensitiveContent(text: string): boolean {
	return sensitive.test(text);
}
