import { writeFile } from "node:fs/promises";
import { z } from "zod";
import { options } from "../dist/config.js";
await writeFile(
	"config.schema.json",
	`${JSON.stringify(z.toJSONSchema(options, { io: "input" }), null, 2)}\n`,
);
