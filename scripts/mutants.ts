/**
 * The mutants of scripts/mutation.ts, by file of src. Each is an exact substitution, named for the property it breaks;
 * the text must occur once in its file.
 */
import { join } from "node:path";

export type Mutant = [name: string, old: string, new: string];
const SRC = join(import.meta.dir, "../src");
const raw = String.raw;

const METACOGNITION = "return METACOGNITION_QUESTION.test(composed) || METACOGNITION_INSTRUCTION.test(fold(composed));";
const SELF_NOTE = 'hasSelfOrPeer(pkg, own) ? SELF_OR_PEER_NOTE : ""';
const DENIED = "if (!NO_SELF_OR_PEER.test(before)) return true;";
const NAMES = "[...namesOf(i, byId)].some(mentionsSelfOrPeer)";
const PROMPT_LINES = "isAdvice ? adviceText(idevice).map((unit) => `${ADVICE_LABEL}${unit}`) : linesOf(idevice)";
const EVIDENCE = "  if (evidence.length) {\n    return result(rule";

export const MUTANTS: Record<string, Mutant[]> = {
  "core/rules/text.ts": [
    // The template's guidance boxes and its teacher recommendations
    [
      "a box marked to delete before publishing is content",
      "return TEMPLATE_HINT.test(fold(plainText(idevice.htmlView))) || isUnwrittenChecklist(idevice);",
      "return isUnwrittenChecklist(idevice);",
    ],
    [
      "the template's checklist with its statements unwritten is content of the resource",
      "return TEMPLATE_HINT.test(fold(plainText(idevice.htmlView))) || isUnwrittenChecklist(idevice);",
      "return TEMPLATE_HINT.test(fold(plainText(idevice.htmlView)));",
    ],
    ["teacher recommendations are guidance whatever they say", "return !adviceText(idevice).length;", "return true;"],
    [
      "teacher recommendations with the template's text are the author's",
      "return !adviceText(idevice).length;",
      "return false;",
    ],
    [
      "the template's text inside teacher recommendations is the author's",
      ".filter((unit) => !isAdviceTemplateText(unit));",
      ";",
    ],
    [
      "a recommendations block with extra spaces is not recognized",
      "TEMPLATE_ADVICE.test(collapse(fold(idevice.blockName)))",
      "TEMPLATE_ADVICE.test(fold(idevice.blockName))",
    ],
    [
      "the template's example text inside teacher recommendations is the author's",
      " || TEMPLATE_ADVICE_UNITS.has(adviceKey(unit))",
      "",
    ],
    [
      "a reflection page with no iDevices of its own does not count by its subpages",
      "while (page && !seen.has(page.parentId)) {",
      "while (page && seen.has(page.parentId)) {",
    ],
    ["a reflection block counts by its page's name only", "  yield idevice.blockName;\n", ""],
    ["one placeholder left makes the whole checklist unwritten", "statements.every(", "statements.some("],
    [
      "an author's statement with the template's note is unwritten",
      raw`"se (?:\\.{3}|…) \\(aprendizaje`,
      raw`".* \\(aprendizaje`,
    ],
    ["the statement the template brings written is the author's", raw`|se explicar como lo he conseguido\\.?`, ""],
    [
      "a placeholder with HTML or the editor's spaces is the author's",
      "collapse(fold(plainText(markup)))",
      "fold(markup)",
    ],
    [
      "the template checklist's statements left to write go into the prompt",
      "if (!UNWRITTEN_STATEMENT.test(bare(part))) decoded",
      "decoded",
    ],
    // Games and checklists, which eXeLearning saves encoded
    ["a game longer than the limit is decoded", 'length(saved) > MAX_GAME_CHARACTERS ? "" : ', ""],
    ["a rubric, saved without the key, is read with it", "PLAIN_JSON.test(saved) ? 0 : 146", "146"],
    ["any JSON that is only escaped is a rubric", "return rubricTable(game) ? game : null;", "return game;"],
    ["a rubric is content of an activity", "    if (rubricTable(game)) continue;\n", ""],
    ["a game that is not encoded is not read", '  if (saved.startsWith("{")) return saved;\n', ""],
    ["the questions of the games are not read", 'jsonContent(game, "", GAME_KEYS)', "jsonContent(game)"],
    ["a text escaped inside a game stays escaped", 'value.includes(" ") ? value : unescaped(value, 0)', "value"],
    ["the escapes of an encoded payload are percentages", "      if (isEncoded(text)) continue;\n", ""],
    ["only a text that starts with two escapes is encoded", "&& ESCAPED.test(text)", "&& ENCODED_BLOB.test(text)"],
    ["a web address with escapes is encoded", "/^(?!https?:)", "/^"],
    ["a sentence that starts with escapes is encoded", '!text.includes(" ") && ', ""],
    ["a padlock game is no game", ' || key.startsWith("candado")', ""],
    ["a padlock game's own fields are not content", ' || (name.startsWith("candado") && !name.includes("msg"))', ""],
    ["a game is decoded with another key", "PLAIN_JSON.test(saved) ? 0 : 146", "PLAIN_JSON.test(saved) ? 0 : 147"],
    ["half an emoji in a game reaches the text", ".toWellFormed()", ""],
    ["a %uXXXX escape in a game is not read", "%u([0-9A-Fa-f]{4})", "%U([0-9A-Fa-f]{4})"],
    ["a game's decoded statements are dropped", "  return decoded;", "  return [];"],
    ["a game's JSON is read without the depth limit", "loadJson(gameText(encoded))", "JSON.parse(gameText(encoded))"],
    ["JSON metadata is content", 'if (isContentKey(name, keys) || name === "levels")', "if (name)"],
    [
      "an activity inside teacher recommendations is an activity of the resource",
      ' === "actividad" && !isTeacherAdvice(i)',
      ' === "actividad"',
    ],
    ["a question does not end a clause", "(?<=[.;?!])", "(?<=[.;])"],
  ],
  "core/rules/type.ts": [
    [
      "the template's «Evaluación» box is an assessment of the resource's own",
      'strip(ownText(idevice)) !== ""',
      'strip(ownText(idevice) + idevice.htmlView) !== ""',
    ],
    ["teacher recommendations make an evaluation section of their own", "      !isTeacherAdvice(idevice) &&\n", ""],
    ["the unwritten checklist in teacher mode is a typology signal", " && !isUnwrittenChecklist(i)", ""],
    [
      "an SA section may be any name holding the word: «Instrumentos herreños»",
      "const TRIAD_SECTION = rx(whole(",
      "const TRIAD_SECTION = rx(String(",
    ],
    [
      "an SA section may be any name holding the word: «Evaluación de daños»",
      "const EVALUATION_SECTION = rx(\n  whole(",
      "const EVALUATION_SECTION = rx(\n  String(",
    ],
    ["«Evaluación de los aprendizajes» is no assessment section", "| de (?:los )?aprendizajes|", "|"],
    [
      "«Instrumentos de evaluación» is no assessment section, only an instrument one",
      "EVALUATION_SECTION.test(bare) || ofAssessment",
      "EVALUATION_SECTION.test(bare)",
    ],
    ["a gap of one signal gives medium confidence", 'Math.abs(gap) >= 2 ? "medium" : "low"', '"medium"'],
    [
      "a low-confidence detection decides which rules apply",
      '(confidence === "high" || confidence === "medium" ? detected : null)',
      "(confidence ? detected : null)",
    ],
    ["an SA may say it does not include assessment", 'includesEvaluation && declared === "oa"', "includesEvaluation"],
    ["criteria of two subjects are no SA signal", "if (subjects.length >= 2)", "if (subjects.length >= 3)"],
  ],
  "core/rules/template.ts": [
    [
      "teacher recommendations in teacher mode are an indication left in",
      "if (isAdvice && idevice.learnerVisible)",
      "if (isAdvice)",
    ],
    ["an unwritten checklist is not a leftover of the template", " || isUnwrittenChecklist(idevice)) {", ") {"],
  ],
  "core/rules/oa.ts": [
    [
      "a reflection page counts by its name, with nothing of its own in it",
      "if (!blocks.some((block) => SHORT_RESPONSE.test(fold(block)))) return false;",
      "",
    ],
    ["an OA may declare criteria of two subjects", " && subjects.length <= 1", ""],
    ["«sin calificación» is a grade shown to learners", '.replace(NO_GRADE, "")', ""],
    [
      "the template's grade inside a mixed recommendation is a grade",
      "GRADES.test(fold(ownText(i))",
      'GRADES.test(fold(i.htmlView ?? "")',
    ],
    ["hidden text counts as what learners see", "i.learnerVisible && GRADES", "GRADES"],
    ["a relative clause is a metacognition question", "`\\\\bqué\\\\s+${LEARNED}` +", "`\\\\bque\\\\s+${LEARNED}` +"],
    [
      "a justification in teacher mode is not the justification",
      "(i.learnerVisible || i.teacherOnly) && JUSTIFICATION_NAME",
      "i.learnerVisible && JUSTIFICATION_NAME",
    ],
    [
      "a hidden justification is the justification",
      "(i.learnerVisible || i.teacherOnly) && JUSTIFICATION_NAME",
      "JUSTIFICATION_NAME",
    ],
    [
      "the template's text inside a mixed recommendation justifies the OA",
      "justification.map(ownText)",
      'justification.map((i) => i.htmlView ?? "")',
    ],
    ["a generic reflection title is a learning title", "|metacogni|(?:mi", "|metacogni|reflexion|(?:mi"],
    [
      "a hidden reflection page is metacognition",
      "!idevice.learnerVisible || idevice.teacherOnly) return false",
      "idevice.teacherOnly) return false",
    ],
    [
      "teacher-only metacognition is evidence",
      "!idevice.learnerVisible || idevice.teacherOnly) return false",
      "!idevice.learnerVisible) return false",
    ],
    [
      "a teacher recommendation is evidence of the learners' metacognition",
      "isTeacherAdvice(idevice) || isTemplateGuidance(idevice)) return false",
      "isTemplateGuidance(idevice)) return false",
    ],
    ["the absence of metacognition is no finding", '    rule,\n    "REVIEW",', '    rule,\n    "PASS",'],
    [
      "any self-assessment is metacognition",
      METACOGNITION,
      METACOGNITION.replace(";", ' || fold(composed).includes("autoevaluacion");'),
    ],
    [
      "any peer assessment is metacognition",
      METACOGNITION,
      METACOGNITION.replace(";", ' || fold(composed).includes("coevaluacion");'),
    ],
    [
      "a mere mention of metacognition is an activity",
      METACOGNITION,
      METACOGNITION.replace(";", ' || fold(composed).includes("metacognicion");'),
    ],
    [
      "a knowledge check hides a reflection in the same iDevice",
      METACOGNITION,
      `if (KNOWLEDGE_ACTIVITY.test(fold(composed))) return false;\n  ${METACOGNITION}`,
    ],
    ["one moment of metacognition is not enough", EVIDENCE, EVIDENCE.replace("evidence.length", "evidence.length > 1")],
    [
      "SA-008 accepts a rubric that OA-004 does not",
      EVIDENCE,
      EVIDENCE.replace(
        "evidence.length",
        'evidence.length || (rule === "SA-008" && pkg.idevices.some(({ type }) => type === "rubric" || type === "checklist"))',
      ),
    ],
    ["the lomloe iDevice is an activity", 'idevice.type === "lomloe" || ', ""],
    ["a negation is a positive mention", ".filter((clause) => !isDenial(clause))", ""],
    [
      "«para» with an infinitive says no purpose",
      raw`|(?!(?:primer|tercer|cualquier)\\b)\\w+[aei]r(?:se|lo|la|los|las|le|les)?\\b)`,
      ")",
    ],
    ["«para primer ciclo» says a purpose", raw`(?!(?:primer|tercer|cualquier)\\b)`, ""],
    ["«maneras» says what will be learned", raw`\\w+(?:ará|erá|irá)[ns]?`, raw`\\w+(?:ara|era|ira)[ns]?`],
  ],
  "core/rules/sa.ts": [
    [
      "the variety of instruments is required in an OA with assessment",
      '"SA-005", "SA-007", "SA-009", "SA-010"]',
      '"SA-005", "SA-006", "SA-007", "SA-009", "SA-010"]',
    ],
    ["self-assessment is an instrument", " || SELF_OR_PEER.test(name)) continue;", ") continue;"],
    ["a rubric called an instrument is an instrument", 'TOOL_FIRST.test(name.replace(ARTICLE, "")) || ', ""],
    [
      "a rubric learners see is the teacher's tool",
      "TOOL_OR_SELF.has(i.type) && i.teacherOnly",
      "TOOL_OR_SELF.has(i.type)",
    ],
    [
      "the unwritten checklist in teacher mode is the teacher's tool",
      " && !isUnwrittenChecklist(i) && !isTeacherAdvice(i)",
      " && !isTeacherAdvice(i)",
    ],
    [
      "a tool inside teacher recommendations is the teacher's tool",
      " && !isUnwrittenChecklist(i) && !isTeacherAdvice(i)",
      " && !isUnwrittenChecklist(i)",
    ],
    [
      "teacher recommendations satisfy the SA's own rules",
      "const own = texts.filter(([idevice]) => !isTeacherAdvice(idevice));",
      "const own = texts;",
    ],
    [
      "a weighting described in teacher recommendations is not a warning",
      "[...own, ...advice].filter(([, text])",
      "own.filter(([, text])",
    ],
    [
      "an iDevice named in teacher recommendations is not a warning",
      "checkInIdevice([...declared, ...advised], words)",
      "checkInIdevice(declared, words)",
    ],
    [
      "a percentage without an instrument is a weighting",
      " && (INSTRUMENT.test(each) || named.some((name) => each.includes(name)))",
      "",
    ],
    ["one instrument is a varied set", "instruments.size > 1", "instruments.size > 0"],
    ["an oral presentation is done in an iDevice", "if (OUTSIDE.test(words)) {", "if (!words) {"],
    ["a conservation proposal is not an instrument outside the resource", raw`|\\bpropuesta de conservacion\\b`, ""],
    ["any proposal is an instrument outside the resource", "|\\\\bpropuesta de conservacion", "|\\\\bpropuesta"],
    ["a page said to describe an instrument is where it is done", "DESCRIBED.test(words) ? [] : ", ""],
    [
      "an instrument named with a page loses the page when it is also outside",
      ", ...(DESCRIBED.test(words) ? [] : pagesIn(part, CALLED_PAGE))",
      "",
    ],
    [
      "an instrument outside the resource is done in a page that shares its topic",
      "pagesIn(part, CALLED_PAGE)",
      "pagesIn(part, MASKED)",
    ],
    ["a page without a name is named by any instrument", "if (!strip(fold(name))) continue;", ""],
    ["self-assessment is never noted", SELF_NOTE, '""'],
    ["self-assessment is noted in every resource", SELF_NOTE, "SELF_OR_PEER_NOTE"],
  ],
  "core/rules/aspects.ts": [
    ["an aspect the criterion includes is unrelated", "!allowed.has(aspect) && (phrase", "(phrase"],
    ["an aspect of the official descriptors is unrelated", " || phrase.test(valued)", ""],
    ["the duties of a citizen are homework", "(?:hace|hizo|trae|termina|completa|realiza) (?:", "(?:conoce|hace) (?:"],
    ["what is said not to be valued is valued", "if (NOT_VALUED.test(folded)) continue;", ""],
    ["«limpieza y conservación de la playa» is a neat work", "return shares ? [] : names;", "return names;"],
    ["an oral presentation is the look of a work", "(?! (?:oral|digital|multimedia", "(?! (?:multimedia"],
    ["spelling is unrelated to writing a text", "`|${WRITTEN_PRODUCTION}`", '""'],
    ["spelling is part of an oral text", " orales\\\\b(?!,?", " signados\\\\b(?!,?"],
    ["spelling is unrelated to the correctness of a text", '"|\\\\b(?:fluidez|adecuacion', '"|\\\\b(?:soltura'],
  ],
  "core/rules/tools.ts": [
    [
      "a tool that learners see is read",
      "if (!idevice.teacherOnly && (isTool || !isGuide)) continue;",
      "if (!idevice.teacherOnly && !isTool && !isGuide) continue;",
    ],
    [
      "a tool of peer assessment in teacher mode is read",
      "if (mentionsSelfOrPeer(tool.about) || [tool.section, ...namesOf(idevice, byId)].some(isFormativePart)) {",
      "if (!tool) {",
    ],
    ["the note about self-assessment is lost", "(hasFormative ? SELF_OR_PEER_NOTE : note)", '""'],
    ["a tool inside teacher recommendations is read", " || isTeacherAdvice(idevice)", ""],
    [
      "any table of the guide is a tool",
      "if (!hasLevels && !title && !TOOL_OR_SELF.has(idevice.type)) return null;",
      "",
    ],
    ["one official row makes the whole rubric official", "matches.every(", "matches.some("],
    ["a level may have the descriptor of another", "ordered[index] = descriptorKey", "ordered[n] = descriptorKey"],
    [
      "a title that says LOMLOE is enough",
      '    } else if (matched.length) {\n      status = "PASS";',
      '    } else if (matched.length || isClaimed) {\n      status = "PASS";',
    ],
    ["a false official rubric is any other", "parts.push(hasOfficial ? DIFFERS : NOT_COMPARED)", "parts.push(OWN)"],
    [
      "a rubric differs from an official one nobody has",
      "parts.push(hasOfficial ? DIFFERS : NOT_COMPARED)",
      "parts.push(DIFFERS)",
    ],
    ["a denied official rubric is claimed", "(before) => !NOT_OFFICIAL.test(before)", "() => true"],
    ["an own rubric beside the official one is a false one", " && !proven.has(code)", ""],
    ["the first criterion is the one of an ambiguous tool", "isAmbiguous: codes.length > 1", "isAmbiguous: false"],
    ["the criterion the guide says is not read", "told.size ? [...told] : [...criteria]", "[...criteria]"],
    ["an official rubric with an unrelated row passes", "if (quotes.size) {", "if (quotes.size && !matched.length) {"],
    [
      "outside Canarias its rubrics are compared",
      'glossary === "canarias" ? context.rubrics : null',
      "context.rubrics",
    ],
    [
      "an aspect is unrelated to a criterion whose text is not known",
      "isKnown ? words.unrelated : words.unknown",
      "words.unrelated",
    ],
    ["the number of another criterion is nobody's", "!number || number === numberOf(code)", "true"],
    ["the criterion's number is text of its descriptors", "key: key.slice(start.length)", "key"],
    ["invisible spaces are text", 'text.replace(INVISIBLE, "")', "text"],
    ["a merged cell is not looked at", "...tool.rest.map((text) => ({ texts: [text], own: allowed })),", ""],
    ["a row is compared with the criterion of another", ".filter((code) => isOwn(numberIn(name), code))", ""],
    [
      "a row may have the aspects of the criterion of another",
      "own: ofRow.length ? allowedFor(ofRow) : allowed",
      "own: allowed",
    ],
    ["the names of the official levels are descriptors", " && !namesOfficialLevels(row)", ""],
    [
      "a label with the number of another criterion is a heading",
      "!codes.some((code) => isOwn(numberIn(text), code)) ||",
      "",
    ],
    ["a weight is a heading", "WEIGHT.test(text) ||", ""],
    [
      "an official rubric passes with a text nobody compared",
      "} else if (beside) {",
      "} else if (!beside && isAmbiguous) {",
    ],
    ["the text of the criterion over its official table is a text nobody compared", "      node?.definition,\n", ""],
    [
      "the subject and course over an official table are a text nobody compared",
      "nodes[node?.materia_curso ??",
      "nodes[",
    ],
    ["the operational descriptors are a text nobody compared", " && !DESCRIPTOR_CODE.test(word)", ""],
    ["a heading of self-assessment is not read", "mentionsSelfOrPeer(tool.about)", "mentionsSelfOrPeer(tool.title)"],
    ["a page of self-assessment is not read", "[tool.section, ...namesOf(idevice, byId)].some", "[tool.section].some"],
    ["a heading of self-assessment over instructions is not read", "[tool.section, ...namesOf", "[...namesOf"],
    ["the teacher's rubric is lost for its page", " && !TEACHERS.test(fold(name))", ""],
    [
      "a tool of a criterion that is not declared is of a declared one",
      "if (own.length) return",
      "if (own.every((code) => criteria.includes(code)) && own.length) return",
    ],
    ["any tool of the guide is this one", "!own.length || !subjects.length ||", "true ||"],
    ["the guide is read for each tool", "mentionsOf(tool, mentions)", "mentionsOf(tool, mentionsIn(texts))"],
    ["another layout is another rubric", "else if (isOtherwise) parts", "else if (!tool) parts"],
    ["any rubric with other columns is the official one", "> descriptors.length / 2", ">= 0"],
    ["speaking of the official rubric claims it", "|consult|", "|"],
    ["a table that grades activities is a tool", "&& !GENERIC_LEVEL.test(bare(cell))", ""],
    ["a row whose descriptors are names of levels is a header", "return isSame || !cells[0];", "return true;"],
    ["a repeated header is a row", "return isSame || !cells[0];", "return false;"],
    ["a table left with no rows is not there", "(isEmpty || (isTool && !isRead))", "(isTool && !isRead)"],
    ["a tool that cannot be read is not there", "(isEmpty || (isTool && !isRead))", "isEmpty"],
    [
      "a report has a result for each of thousands of tables",
      "if (tools.length === MAX_TOOLS)",
      "if (tools.length < 0)",
    ],
  ],
  "core/rules/assessment.ts": [
    ["a self-assessment said to be missing is noted", DENIED, "return true;"],
    [
      "any denial before the self-assessment hides it",
      DENIED,
      raw`if (!/\b(?:sin|ni|no)\b/.test(folded.slice(start, match.index))) return true;`,
    ],
    ["a denied self-assessment hides the peer assessment after it", "start = match.index + match[0].length;", "break;"],
    ["a verb or a hyphen hides the self-assessment", "(?:auto|co)-?evalu", "(?:auto|co)evaluaci"],
    [
      "a page above the iDevice named self-assessment is not noted",
      NAMES,
      "[i.pageName, i.blockName].some(mentionsSelfOrPeer)",
    ],
    ["a block named self-assessment is not noted", NAMES, "mentionsSelfOrPeer(i.pageName)"],
    ["a page named self-assessment is not noted", NAMES, "mentionsSelfOrPeer(i.blockName)"],
    [
      "the official text of a criterion is a self-assessment",
      'idevice.type !== "lomloe" && mentionsSelfOrPeer(text)',
      "mentionsSelfOrPeer(text)",
    ],
    ["a checklist for learners is no self-assessment", "TOOL_OR_SELF.has(i.type) || ", ""],
    ["the template's checklist left to write is a self-assessment", " && !isTemplateGuidance(i)", ""],
  ],
  "core/rules/cover.ts": [
    ["the cover need not name the area", "if (!named && !(acronym && rx(pattern).test(raw))) return false;", ""],
    [
      "the template's fields inside a mixed recommendation fill the cover",
      "cover.flatMap(ownUnits)",
      'cover.flatMap((i) => (i.htmlView ?? "").split(/<[^>]*>/).filter((unit) => unit.trim()))',
    ],
    [
      "the cover need not name the stage",
      'if (!STAGES.get(stage)?.test(text) && !(stage === "ESO" && ESO.test(raw))) return false;',
      "",
    ],
    [
      "the cover may not give the cycle instead of the course",
      'if (stage === "PRI") said.push',
      "if (!stage) said.push",
    ],
    ["every Infantil course is in the first cycle", "number <= 3 ? 1 : 2", "1"],
  ],
  "core/rules/lomloe.ts": [
    ["copied descriptors need not match the official ones", "if (sameText && sameDescriptors) {", "if (sameText) {"],
    [
      "a code outside the declared scope is within it",
      "owner !== undefined && scope.includes(owner)",
      "owner !== undefined",
    ],
    ["a withdrawn element is current", "if (node.obsoleto) {", "if (!node) {"],
    ["the summary's «Parcial» mark is not read", 'kind === "criterio" && partial.has(code)', "false"],
    [
      "a declaration from another dataset is checked against this curriculum",
      "if (dataset !== DATASET) {",
      "if (dataset === null) {",
    ],
    [
      "a dict of descriptors passes for the copied descriptors",
      'if (!Array.isArray(value) || !value.every((code) => typeof code === "string")) return null;\n  return new Set(value);',
      "return new Set(Array.isArray(value) ? value : Object.keys(value));",
    ],
    [
      "a summary that is not a string reaches the HTML parser",
      'typeof html === "string" ? html : ""',
      '(html ?? "") as string',
    ],
    ["the declaration's JSON is read without the depth limit", "= loadJson(", "= JSON.parse("],
  ],
  "core/rules/index.ts": [
    ["the general vocabulary checks Canarian terms", 'if (glossary === "canarias") results', "if (glossary) results"],
  ],
  "core/rules/result.ts": [
    ["the same iDevice is evidence twice", "return [...new Map(", "return [...idevices]; [...new Map("],
    ["a long text is written once per reference to its iDevice", "[...new Set(idevices)].map(", "idevices.map("],
  ],
  "core/elpx.ts": [
    ["an entry may climb out of the package with «..»", "if (depth < 0) return true;", ""],
    ["content.xml may declare entities", 'if (text.includes("<!ENTITY"))', 'if (text === "<!ENTITY")'],
    ["a nested package may nest another", "nested ? [] : ", ""],
    ["the __MACOSX/ folder that macOS adds counts as a second folder", '!name.startsWith("__MACOSX/") && ', ""],
    ['a "._" file that macOS adds counts as a second package', " && !/(^|\\/)\\._[^/]*$/.test(name)", ""],
    ["a package with two content.xml is read", "if (another) throw", "if (another && !content) throw"],
    ["an XML that is not a project is read as an empty one", 'if (root.name !== "ode")', "if (!root.name)"],
    [
      "content.xml that is not UTF-8 is read with its characters lost",
      "fatal: true, ignoreBOM: true }).decode(xml)",
      "ignoreBOM: true }).decode(xml)",
    ],
    ["a hidden page does not hide its subpages", "      page = parent;", "      return true;"],
    ["teacher-only content is shown to learners", " && !isTeacherOnly(properties)", ""],
    ["a hidden block does not hide its iDevices", "pageShown && isShown(blockProperties) && ", "pageShown && "],
  ],
  "core/zip.ts": [
    ["an entry may expand beyond its limit", "if (data.length > limit) throw", "if (data.length < 0) throw"],
    ["a package may hold any number of entries", "if (entries.length === limit) throw", "if (limit < 0) throw"],
    [
      "a corrupt ZIP directory escapes as another error, not ZIP_INVALID",
      "if (start < 0 || start + size > bytes.length) throw",
      "if (size < 0) throw",
    ],
    [
      "a corrupt compressed stream escapes as another error, not ZIP_INVALID",
      '} catch {\n    throw invalid("a compressed entry is corrupt");',
      "} catch (error) {\n    throw error;",
    ],
    ["an entry with a wrong checksum is read", "&& crc32(data) !== entry.crc) {", "&& !entry.name) {"],
  ],
  "core/xml.ts": [
    ["an element may be closed by another's tag", "if (match(CLOSE)?.[1] !== parent.tag)", "if (!match(CLOSE))"],
    ["an XML with something after its root is read", "if (at < source.length) fail", "if (at < 0) fail"],
  ],
  "core/json.ts": [
    ["JSON nested beyond the limit is read", "if (++depth > MAX_JSON_DEPTH)", "if (++depth < 0)"],
    [
      "a bracket inside a JSON string counts as nesting",
      "else if (character === '\"') inString = true;",
      "else if (character === '\"') inString = false;",
    ],
    ["an escaped quote closes a JSON string", 'if (character === "\\\\") at++;', "if (!character) at++;"],
    [
      "nested objects do not count towards the depth limit",
      'character === "[" || character === "{"',
      'character === "["',
    ],
  ],
  "core/html-text.ts": [
    ["text inside a script is visible", "if (!skipping && !hidden)", "if (!hidden)"],
    ["text in a hidden element is visible", "if (!skipping && !hidden)", "if (!skipping)"],
    ["the data of a game are visible", "        isGameData(attributes) ||\n", ""],
    ["an element inside the data of a game ends them", "if (tag === element && !selfClosing) depth++;", ""],
    ["two paragraphs inside the data of a game are joined", 'if (BLOCKS.has(tag) || tag === "br") add(" ");', ""],
    ["a heading cell is a paragraph", "byParagraph ? PARAGRAPHS : BLOCKS", "BLOCKS"],
    ["a table inside a cell is another table", "depth++ === 0", "depth++ >= 0"],
    ["a cell merged down is only of its first row", "until: n + span", "until: n"],
  ],
  "core/py.ts": [
    [
      "a long run of accents in disorder takes quadratic time",
      "return ordered.normalize(form);",
      "return text.normalize(form);",
    ],
    ["a text is cut in the middle of a word", "space < 0 ? start : start.slice(0, space)", "start"],
    ["a text that is not one reaches the normalization", 'typeof text === "string" ? collapse(', "text ? collapse("],
  ],
  "core/curriculum.ts": [
    ["the report does not pin the curriculum's SHA-256", "sha256: await sha256(bytes)", 'sha256: ""'],
  ],
  "core/rubrics.ts": [
    [
      "the rubric of a cycle is only that of its first course",
      "for (const criterion of criterios) byCriterion",
      "for (const criterion of criterios.slice(0, 1)) byCriterion",
    ],
  ],
  "core/markdown.ts": [
    ["a page name may inject Markdown links or tables", raw`.replace(/[*_[\]|#]/g, "\\$&")`, ""],
    ["a page name may inject HTML", '.replaceAll("<", "&lt;")', ""],
  ],
  "core/prompt.ts": [
    [
      "the rows of a grading tool are not asked about",
      "assessed && isDeclared ? gradingTools",
      "!isDeclared ? gradingTools",
    ],
    ["an OA without assessment is asked about its tools", "assessed && isDeclared ?", "isDeclared ?"],
    ["a merged cell of a tool is not in the prompt", "...rest.map((text) =>", "...[].map((text) =>"],
    ["a row may write a fence marker", "cut(withoutMarkers(describeTools(tools))", "cut(describeTools(tools)"],
    ["official rubrics go into every prompt", "if (tools.length && rubrics && !general)", "if (rubrics && !general)"],
    [
      "the rubrics of Canarias are official elsewhere",
      "if (tools.length && rubrics && !general)",
      "if (tools.length && rubrics)",
    ],
    ["an iDevice's JSON reaches the prompt without the depth limit", "= loadJson(", "= JSON.parse("],
    ["an OA without assessment is asked about techniques and tools", 'type === "oa" && !assessed ?', "false ?"],
    ["teacher recommendations lose their label in the prompt", '"Recomendación para el profesorado: "', '""'],
    ["hidden text reaches the prompt as content", "textBlocks(htmlView, { skipHidden: true })", "textBlocks(htmlView)"],
    ["the template's guidance boxes go into the prompt", " || isTemplateGuidance(idevice)) continue;", ") continue;"],
    ["teacher recommendations with the template's text go into the prompt", PROMPT_LINES, "linesOf(idevice)"],
    [
      "teacher recommendations with the author's text do not go into the prompt",
      PROMPT_LINES,
      "isAdvice ? [] : linesOf(idevice)",
    ],
    [
      "teacher-mode content goes into the learners' part of the prompt",
      "contentOf(pkg, maxCharacters, (i) => i.learnerVisible)",
      "contentOf(pkg, maxCharacters, () => true)",
    ],
    ["a fence marker split by another is put together", 'all.replaceAll(marker, "[…]")', 'all.replaceAll(marker, "")'],
    ["an unknown code brings its own lines to the prompt", "${unknownCode(code)}", "${code}"],
  ],
  "cli/sources.ts": [
    ["a slow download is given up though it goes on", "      clearTimeout(timer);\n", ""],
    ["a download with another SHA-256 is accepted", "if (actual !== expected) throw", "if (!actual) throw"],
    [
      "a cached copy is reused without checking its SHA-256",
      "(await cached.exists()) && (await sha256(await cached.bytes())) === expected",
      "await cached.exists()",
    ],
    ["plain http is allowed", 'if (protocol !== "https:" && ', 'if (protocol !== "https:" && protocol !== "http:" && '],
    ["an archive may write outside its folder", "if (unsafe) throw", "if (!entries.length && unsafe) throw"],
  ],
  "web/answers.ts": [
    [
      "a package that cannot be read leaves the page without a report",
      "if (!(error instanceof ElpxError)) throw",
      "if (error) throw",
    ],
    ["a curriculum that did not load is never asked for again", "        curriculum = null;\n", ""],
    ["the scope picker offers what is not a subject in a course", 'tipo === "MateriaCurso"', "tipo"],
    ["official rubrics that did not load are never asked for again", "      rubrics = null;\n", ""],
    ["the official rubrics wait for the first review", "        void official();\n", ""],
    [
      "the web does not compare with the official rubrics",
      "check(pkg, curriculum, options, rubrics)",
      "check(pkg, curriculum, options)",
    ],
    [
      "the prompt of the web has no official rubrics",
      "buildPrompt(pkg, report, curriculum, undefined, rubrics)",
      "buildPrompt(pkg, report, curriculum)",
    ],
    ["the answer has another request's id", '...("id" in request ? { id: request.id } : {})', "...{}"],
  ],
  "cli/main.ts": [
    ["a FAIL does not change the exit code", 'status === "FAIL") ? 1 : 0', 'status === "FAIL") ? 0 : 0'],
    ["the command does not compare with the official rubrics", "curriculum, options, rubrics)", "curriculum, options)"],
  ],
};

/** Modules without logic to mutate. */
export const EXEMPT = ["core/errors.ts", "core/norms.ts", "core/prompt-text.ts", "web/worker.ts"];

/** What makes the gate unsound before anything runs. */
export async function problems(mutants: Record<string, Mutant[]> = MUTANTS, exempt = EXEMPT): Promise<string[]> {
  const found: string[] = [];
  const modules = await Array.fromAsync(new Bun.Glob("**/*.ts").scan(SRC));
  for (const [file, all] of Object.entries(mutants)) {
    if (!modules.includes(file)) {
      found.push(`src/${file} does not exist.`);
      continue;
    }
    const source = await Bun.file(join(SRC, file)).text();
    for (const [name, old, changed] of all) {
      const count = source.split(old).length - 1;
      if (count !== 1) found.push(`«${name}»: the text occurs ${count} times in ${file}, not once.`);
      if (old === changed) found.push(`«${name}» changes nothing.`);
    }
  }
  for (const file of modules.sort()) {
    if (!mutants[file]?.length && !exempt.includes(file)) found.push(`src/${file} has no mutant and is not exempt.`);
  }
  const names = Object.values(mutants).flatMap((all) => all.map(([name]) => name));
  for (const name of new Set(names.filter((name, n) => names.indexOf(name) !== n))) {
    found.push(`«${name}» names two mutants.`);
  }
  return found;
}

/** Part K of N («1/3»), for N machines. They are dealt one by one, so the slow ones of a file do not go together. */
export function part<T>(all: T[], which: string): T[] {
  const [, k, n] = (/^(\d+)\/(\d+)$/.exec(which) ?? []).map(Number);
  if (!k || !n || k > n) throw new Error(`--part takes K/N, with K from 1 to N, not «${which}»`);
  return all.filter((_, index) => index % n === k - 1);
}

export type Verdict = "killed" | "SURVIVED" | "BROKEN";

/** What the exit codes of loading the modules and running the tests say; null is a run that was cut. */
export function verdict(loaded: number | null, tested: number | null): Verdict {
  if (loaded !== 0) return "BROKEN";
  return tested === 0 ? "SURVIVED" : "killed";
}
