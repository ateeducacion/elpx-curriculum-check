#!/usr/bin/env bun
/** The command line: `bun src/cli/main.ts resource.elpx`. It prints the report, or why the package was refused. */
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { loadCurriculum } from "../core/curriculum.ts";
import { LIMITS, readPackage } from "../core/elpx.ts";
import { ElpxError } from "../core/errors.ts";
import { type ReadError, render } from "../core/markdown.ts";
import { loadRubrics } from "../core/rubrics.ts";
import { check, type Report } from "../core/rules/index.ts";
import { fetchSource, SOURCES } from "./sources.ts";

const NAME = "elpx-curriculum-check";
const CACHE = ".cache/sources";
const USAGE = `usage: ${NAME} [-h] [--curriculum FILE] [--scope CODE]... [--type oa|sa|auto]
       [--includes-evaluation] [--glossary canarias|general] [--format json|markdown] package
`;
const HELP = `${USAGE}
Check the curriculum declared in an ELPX package.

  package                ELPX package to check
  -h, --help             show this help
  --curriculum FILE      local curriculo.json; by default the pinned release is downloaded and verified
  --scope CODE           subject and course the resource is meant for (SBIG01); repeat it for an interdisciplinary
                         resource
  --type TYPE            resource type: learning object (oa) or learning situation (sa); auto, the default, detects it
  --includes-evaluation  the learning object includes assessment
  --glossary NAME        assessment vocabulary; by default canarias with the Canarian curriculum and general otherwise
  --format FORMAT        json (the contract, by default) or markdown (for people)

It exits with 0 when no rule fails, 1 when one does, and 2 when the package could not be checked.
`;
const CHOICES = { type: ["oa", "sa", "auto"], glossary: ["canarias", "general"], format: ["json", "markdown"] };

class UsageError extends Error {}

interface Stream {
  write: (text: string) => unknown;
}

function parse(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h", default: false },
        curriculum: { type: "string" },
        scope: { type: "string", multiple: true, default: [] },
        type: { type: "string", default: "auto" },
        "includes-evaluation": { type: "boolean", default: false },
        glossary: { type: "string" },
        format: { type: "string", default: "json" },
      },
    });
  } catch (error) {
    throw new UsageError(messageOf(error));
  }
  const { values, positionals } = parsed;
  for (const name of ["type", "glossary", "format"] as const) {
    const value = values[name];
    if (value !== undefined && !CHOICES[name].includes(value)) {
      throw new UsageError(`--${name}: ${value} is not one of ${CHOICES[name].join(", ")}`);
    }
  }
  const [path] = positionals;
  if (!values.help && (path === undefined || positionals.length > 1)) throw new UsageError("give one package");
  return { ...values, path: path ?? "" };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).split("\n")[0]!;

/** Read whole, unless its size alone is a reason to refuse it. */
async function readResource(path: string) {
  const file = Bun.file(path);
  if (file.size > LIMITS.packageBytes) {
    throw new ElpxError("PACKAGE_TOO_LARGE", `${basename(path)} is larger than ${LIMITS.packageBytes} bytes`);
  }
  return readPackage(await file.bytes());
}

/** The exit code. */
export async function main(argv: string[], out: Stream, err: Stream): Promise<number> {
  try {
    const args = parse(argv);
    if (args.help) {
      out.write(HELP);
      return 0;
    }
    const print = (data: Report | ReadError) =>
      out.write(args.format === "markdown" ? render(data) : `${JSON.stringify(data, null, 2)}\n`);
    const curriculumPath = args.curriculum ?? (await fetchSource(SOURCES.curriculum, CACHE));
    const curriculum = await loadCurriculum(await Bun.file(curriculumPath).bytes());
    const rubrics = SOURCES.rubrics
      ? await loadRubrics(await Bun.file(await fetchSource(SOURCES.rubrics, CACHE)).bytes())
      : null;
    try {
      const options = {
        scope: args.scope,
        resourceType: args.type,
        includesEvaluation: args["includes-evaluation"],
        glossary: args.glossary ?? null,
      };
      const report = check(await readResource(args.path), curriculum, options, rubrics);
      print(report);
      return report.results.some(({ status }) => status === "FAIL") ? 1 : 0;
    } catch (error) {
      if (!(error instanceof ElpxError)) throw error;
      print({ error: { code: error.code, message: error.message } });
      return 2;
    }
  } catch (error) {
    err.write(`${error instanceof UsageError ? USAGE : ""}${NAME}: error: ${messageOf(error)}\n`);
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), process.stdout, process.stderr);
}
