/** The norms the prompt cites: the state minimums and the Canarian curriculum of each stage. */
export interface Norm {
  /** Its official name. */
  title: string;
  official: string;
  /** The same text in Markdown, for an AI that can open links. */
  markdown?: string;
}

export const LOE: Norm = {
  title: "Ley Orgánica 2/2006, de 3 de mayo, de Educación, en su redacción dada por la Ley Orgánica 3/2020 (LOMLOE)",
  official: "https://www.boe.es/buscar/act.php?id=BOE-A-2006-7899",
  markdown: "https://github.com/legalize-dev/legalize-es/blob/main/es/a9/BOE-A-2006-7899.md",
};
export const EVALUATION: Norm = {
  title: "Orden de 31 de mayo de 2023, por la que se regulan la evaluación y la promoción del alumnado (Canarias)",
  official: "https://www.gobiernodecanarias.org/boc/2023/110/001.html",
};
const DECREE_ESO_BAC: Norm = {
  title: "Decreto 30/2023, de 16 de marzo, de ordenación y currículo de la ESO y el Bachillerato en Canarias",
  official: "https://www.gobiernodecanarias.org/boc/2023/058/001.html",
};

export const STAGE_NORMS: ReadonlyMap<string, readonly Norm[]> = new Map([
  [
    "etapa:INF",
    [
      {
        title: "Real Decreto 95/2022, de 1 de febrero, de Educación Infantil",
        official: "https://www.boe.es/buscar/act.php?id=BOE-A-2022-1654",
        markdown: "https://github.com/legalize-dev/legalize-es/blob/main/es/31/BOE-A-2022-1654.md",
      },
      {
        title: "Decreto 196/2022, de 13 de octubre, de currículo de Educación Infantil en Canarias",
        official: "https://www.gobiernodecanarias.org/boc/2022/212/001.html",
      },
    ],
  ],
  [
    "etapa:PRI",
    [
      {
        title: "Real Decreto 157/2022, de 1 de marzo, de Educación Primaria",
        official: "https://www.boe.es/buscar/act.php?id=BOE-A-2022-3296",
        markdown: "https://github.com/legalize-dev/legalize-es/blob/main/es/f3/BOE-A-2022-3296.md",
      },
      {
        title: "Decreto 211/2022, de 10 de noviembre, de currículo de Educación Primaria en Canarias",
        official: "https://www.gobiernodecanarias.org/boc/2022/231/001.html",
      },
    ],
  ],
  [
    "etapa:ESO",
    [
      {
        title: "Real Decreto 217/2022, de 29 de marzo, de Educación Secundaria Obligatoria",
        official: "https://www.boe.es/buscar/act.php?id=BOE-A-2022-4975",
        markdown: "https://github.com/legalize-dev/legalize-es/blob/main/es/65/BOE-A-2022-4975.md",
      },
      DECREE_ESO_BAC,
    ],
  ],
  [
    "etapa:BAC",
    [
      {
        title: "Real Decreto 243/2022, de 5 de abril, de Bachillerato",
        official: "https://www.boe.es/buscar/act.php?id=BOE-A-2022-5521",
        markdown: "https://github.com/legalize-dev/legalize-es/blob/main/es/43/BOE-A-2022-5521.md",
      },
      DECREE_ESO_BAC,
    ],
  ],
]);
