/** Checks reports and labels against their JSON Schema. Only for tests and scripts: Ajv is not in the web app. */
import Ajv2020 from "ajv/dist/2020.js";
import labels from "../schemas/labels.schema.json";
import report from "../schemas/report.schema.json";

const ajv = new Ajv2020({
  allErrors: true,
  // The schemas give several types to a value, and name in a condition what they define outside it.
  strictTypes: false,
  strictRequired: false,
  formats: { uri: (text: string) => URL.canParse(text) },
});

/** What is wrong with a value; empty when it follows the schema. */
function checker(schema: object): (value: unknown) => string[] {
  const validate = ajv.compile(schema);
  return (value) => (validate(value) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`));
}

export const reportErrors = checker(report);
export const labelErrors = checker(labels);
/** The rules the report may name. */
export const SCHEMA_RULES: readonly string[] = report.$defs.result.properties.rule.enum;
