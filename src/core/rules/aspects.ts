/**
 * Aspects of a work or of who does it that a criterion seldom describes (#77): punctuality, neatness, handwriting,
 * presentation, behaviour, attitude, attendance, daily work and spelling. On lowercase text without accents.
 *
 * ponytail: families of words, not meaning; what they miss is for the person and the prompt. Grow them with the false
 * positives and negatives that real tools show.
 */
import { collapse, fold, rx, strip, whole } from "../py.ts";
import { clauses } from "./text.ts";

/** What is handed in, whose look is not learning. */
const WORK =
  "(?:trabajo|cuaderno|libreta|texto|escrito|redaccion|informe|documento|tarea|ficha|mural|maqueta|entrega|letra" +
  "|actividad)(?:e?s)?";
const THE = "(?:(?:el|la|los|las|su|sus|un|una) )?";
const CLASS = "(?:clases?|aula|sesion(?:es)?|grupo|equipo|taller|laboratorio)";

/** «Actitud positiva hacia la conservación del entorno» is learning; «hacia la asignatura» is not. */
const TOWARDS_LEARNING = `(?! (?:hacia|ante|por|con|frente a) (?!${THE}(?:${CLASS}|trabajo|tareas?|asignatura|materia|area|companer\\w+)\\b))`;
const TO_CLASS = `(?! a (?!${THE}${CLASS}\\b))`;

/** Producing written texts: not only oral ones, nor what is made from the texts of others. */
const WRITTEN_PRODUCTION =
  "\\bredact(?:ar|ando)\\b|\\bproduccion (?:oral y )?escrita\\b|\\b(?:revis|reformul|mejor)\\w* (?:\\w+ ){0,3}?textos propios\\b" +
  "|\\b(?:produc(?:ir|iendo|cion),? (?:(?!oral|partir)\\w+,? ){0,10}?" +
  "|(?:elabora(?:r|ndo|cion)|crea(?:r|ndo)|compon(?:er|iendo)) (?:(?!oral|partir)\\w+,? ){0,3}?)" +
  "(?:textos?|discursos?)\\b(?!(?: (?!escritos)\\w+)?,? orales\\b(?!,? (?:\\w+,? )?escritos\\b))";

interface Family {
  /** The name of a row, or one of those it joins: «Limpieza», but not «Limpieza de playas». */
  name?: string;
  /** Within any text. */
  phrase: string;
  /** How a criterion includes it. Wider on purpose: when in doubt, the aspect is the criterion's. */
  criterion: string;
}

const FAMILIES = {
  // «Un error puntual» is an isolated one.
  puntualidad: {
    name: "(?:(?:no )?es (?:\\w+ )?)?puntual(?:es)?",
    // «Presenta los hechos en la fecha en que ocurrieron», «llega a tiempo a la pelota», «las tareas de la tarde».
    phrase:
      `\\bpuntualidad\\b|\\b(?:entreg\\w*|present\\w* ${THE}${WORK}) (?:\\w+ ){0,4}?(?:puntual(?:es|mente)?|(?<!\\bla )tarde)\\b` +
      `|\\b(?:entreg\\w*|(?:present|termin|acab)\\w* ${THE}${WORK}) (?:\\w+ ){0,5}?(?:a tiempo\\b(?! (?:real|parcial|completo))` +
      "|(?:en|dentro del?|fuera del?) (?:el |los )?plazos?\\b|en (?:la )?fecha\\b(?! en\\b)|con retraso\\b)" +
      `|\\b(?:lleg|asist|acud)\\w* (?:\\w+ )?(?:puntual(?:es|mente)?|tarde|a tiempo|con retraso)\\b(?! real\\b)${TO_CLASS}` +
      "|\\b(?:cumpl|respet)\\w* (?:\\w+ ){0,3}?(?:plazos?|fechas? limite)\\b" +
      "|\\b(?:plazos?|fechas?) de entrega\\b|\\bentregas? tardias?\\b",
    criterion: "\\bpuntualidad\\b|(?<!\\b(?:largo|medio|corto) )\\bplazos?\\b|\\ba tiempo\\b",
  },
  limpieza: {
    name: "(?:orden y )?limpieza|pulcritud",
    phrase:
      `\\blimpieza (?:en|del?) ${THE}${WORK}\\b|\\b${WORK} (?:\\w+ ){0,3}?(?:limpi|asead)[oa]s?\\b|\\bpulcr\\w*` +
      "|\\b(?:present|entreg|escrib)\\w* (?:\\w+ ){0,4}?con (?:\\w+ ){0,3}?limpieza\\b(?! del?\\b)|\\b(?:tachones|borrones)\\b",
    criterion: "\\blimpieza\\b|\\bpulcr",
  },
  letra: {
    name: "letra|grafia",
    // «La letra de la canción», «una carta».
    phrase:
      "\\bcaligrafi\\w*|\\b(?:buena|mala|bonita) letra\\b" +
      "|\\bletra (?:\\w+ ){0,2}?(?:i?legible|clara|cuidada|descuidada|bonita|limpia|ordenada)\\b",
    criterion: "\\bcaligrafi|\\bletras?\\b|\\bgrafias?\\b|\\bi?legib",
  },
  presentacion: {
    name: `(?:buena )?presentacion(?: (?:formal|estetica|cuidada|limpia))?(?: del? ${THE}${WORK})?`,
    phrase:
      "\\b(?:buena|mala|correcta|cuidada|limpia|adecuada|impecable|esmerada|descuidada) presentacion\\b" +
      "(?! (?:oral|digital|multimedia|publica|interactiva|audiovisual|de|ante|en|y)\\b)" +
      "|\\bpresentacion (?:\\w+ ){0,2}?(?:cuidada|descuidada|limpia|ordenada|impecable|esmerada|pulcra)\\b(?! del?\\b)" +
      `|\\bcuida\\w* (?:\\w+ ){0,2}?presentacion\\b(?! (?:oral|digital))|\\bpresentacion del? ${THE}${WORK}\\b(?! (?:a|ante|al|en|oral|digital)\\b)`,
    criterion: "\\bpresentacion(?:es)?\\b",
  },
  comportamiento: {
    name: "(?:buen )?comportamiento(?: respetuoso)?|(?:buena )?conducta",
    // «El comportamiento de los materiales».
    phrase:
      "\\b(?:buen|mal|correcto|adecuado|inadecuado) comportamiento\\b(?! (?:del?|\\w+ic[oa]|estructural|ambiental)\\b)" +
      `|\\b(?:comportamiento|conducta) (?:\\w+ )?(?:en|durante) ${THE}${CLASS}\\b` +
      "|\\bse (?:porta|comporta) (?:\\w+ )?(?:bien|mal|correctamente|adecuadamente)\\b",
    criterion: "\\bcomportamiento|\\bconductas?\\b|\\bconvivencia\\b",
  },
  actitud: {
    name: "(?:buena )?actitud(?: (?:positiva|participativa|respetuosa|general|personal))?",
    // «Actitud crítica», «actitud científica».
    phrase:
      `\\b(?:buena|mala|mejor) actitud\\b(?! (?:critica|cientifica))${TOWARDS_LEARNING}` +
      `|\\bactitud (?:positiva|negativa|pasiva|participativa|correcta|incorrecta|adecuada|inadecuada)\\b${TOWARDS_LEARNING}` +
      `|\\bactitud (?:en|ante|hacia|durante|frente a) ${THE}(?:${CLASS}|trabajo|tareas?|asignatura|materia|area)\\b`,
    criterion: "\\bactitud",
  },
  asistencia: {
    name: "asistencia",
    // «Asistencia sanitaria», «asiste a un grupo de personas mayores».
    phrase: `\\basist\\w+ (?:\\w+ ){0,2}?(?:al|a(?: tod[ao]s)?(?: (?:las?|los|sus?))?) (?:clases?|aula|taller(?:es)?|sesion(?:es)?)\\b|\\basist\\w+ (?:regularmente|con regularidad)\\b${TO_CLASS}|\\bfaltas? (?:\\w+ )?(?:de asistencia|a clase)\\b`,
    criterion: "\\basistencia\\b",
  },
  // «Tarea» alone is what learners do in class, and «derechos y deberes» are the citizens'.
  "trabajo diario": {
    name: "(?:trabajo|tareas) (?:diari[oa]s?|de casa)",
    phrase:
      "^deberes(?![\\s\\S])|\\btrabajo diario\\b(?! del?\\b)|\\b(?:entrega|realizacion) de (?:las |los )?(?:tareas|deberes)\\b" +
      "|\\b(?:tareas|deberes) (?:\\w+ )?(?:entregad[ao]s|para casa|de casa)\\b" +
      "|\\bentreg\\w* (?:\\w+ ){0,3}?(?:tareas|deberes)\\b" +
      "|\\b(?:hace|hizo|trae|termina|completa|realiza) (?:\\w+ ){0,3}?deberes\\b",
    criterion: "\\btrabajo diario\\b|\\bdeberes\\b|\\btareas (?:para|de) casa\\b",
  },
  ortografia: {
    name: "(?:no )?comete (?:\\w+ )?faltas",
    phrase: "\\bortografi\\w*|\\btildes?\\b|\\bsin faltas\\b",
    criterion:
      "\\bortografi|\\bnormas (?:\\w+ ){0,3}?(?:gramaticales|linguisticas|de la lengua|de escritura)\\b" +
      // The correctness of a text or a language, not «la corrección matemática» nor «medidas de corrección».
      "|\\bcorreccion (?:\\w+ ){0,2}?(?:gramatical|linguistica|idiomatica|expresiva|textos?|lenguas?)\\b" +
      "|\\b(?:fluidez|adecuacion|cohesion|eficacia|lexica)\\b[^.]{0,40}\\bcorreccion\\b" +
      `|${WRITTEN_PRODUCTION}`,
  },
} satisfies Record<string, Family>;

export type Aspect = keyof typeof FAMILIES;
const ASPECTS = Object.entries(FAMILIES as Record<string, Family>).map(([aspect, { name, phrase, criterion }]) => ({
  aspect: aspect as Aspect,
  name: name ? rx(whole(`(?:el |la )?(?:${name})`)) : null,
  phrase: rx(phrase),
  criterion: rx(criterion),
}));

/** «No se valora la presentación», «la ortografía no cuenta»: not «no entrega a tiempo», which does value it. */
const NOT_VALUED = rx(
  "\\b(?:no|sin|ni) (?:se )?(?:(?:valor|calific|evalu|penaliz|import|puntu(?!al)|consider)\\w*|cuentan?\\b(?! con\\b)" +
    "|(?:tien|ten)\\w* en cuenta\\b)",
);
const EDGES = rx("^[\\W\\d_]+|[\\W\\d_]+(?![\\s\\S])", "g");
/** A row is named in a few words; a descriptor is a sentence. The length keeps the trimming of an edge linear. */
const MAX_NAME_WORDS = 8;
const MAX_NAME_LENGTH = 120;
const GROUPS = rx("[^\\w\\s]+");
const AND = rx("\\s+[ye]\\s+");

/** The names a row joins, «Orden, limpieza y presentación», unless they share what they are about: «y cuidado de…». */
function namesIn(text: string): string[] {
  if (text.length > MAX_NAME_LENGTH || text.split(" ").length > MAX_NAME_WORDS) return [];
  return text.split(GROUPS).flatMap((group) => {
    const names = group.split(AND).map((name) => collapse(name.replace(EDGES, "")));
    const last = names.at(-1)!;
    const shares = names.length > 1 && / del? /.test(last) && !rx(` del? ${THE}${WORK}$`).test(last);
    return shares ? [] : names;
  });
}

/** The first aspect, of those not allowed, that a row or a descriptor values. */
export function unrelatedAspect(text: string, allowed: ReadonlySet<Aspect>): Aspect | null {
  for (const clause of clauses(text)) {
    const folded = strip(collapse(fold(clause)));
    if (NOT_VALUED.test(folded)) continue;
    const names = namesIn(folded);
    const found = ASPECTS.find(
      ({ aspect, name, phrase }) =>
        !allowed.has(aspect) && (phrase.test(folded) || (name && names.some((each) => name.test(each)))),
    );
    if (found) return found.aspect;
  }
  return null;
}

/** The aspects a criterion includes, by its official text or by the descriptors of its official rubric. */
export function aspectsOf(definition: string, descriptors: readonly string[] = []): Set<Aspect> {
  const text = collapse(fold(definition));
  const valued = collapse(fold(descriptors.join(" ")));
  const included = ASPECTS.filter(({ criterion, phrase }) => criterion.test(text) || phrase.test(valued));
  return new Set(included.map(({ aspect }) => aspect));
}
