// Deterministic reading of the benchmark's fixed CPIC corpus: split a gene excerpt into guideline sections,
// parse the recommendation tables, and check an answer against the matching row.
// No model call and no gold data in here.

export type Section = { index: number; title: string; drugScope: string[]; text: string };

export type GuidelineRow = {
  /** e.g. "cpic:CYP2D6:0:t0:r2" (gene, section index, table index, row index). */
  id: string;
  sectionIndex: number;
  tableIndex: number;
  phenotype: string;
  /** Normalised phenotype used for matching. */
  key: string;
  diplotypes: string[];
  implications: string;
  recommendation: string;
  cells: string[];
};

export type GuidelineTable = { sectionIndex: number; tableIndex: number; header: string[]; rows: GuidelineRow[]; hasDiplotypes: boolean };

const SECTION_START = /^### Annotation of .*$/m;

/** Sections start with "### Annotation of CPIC Guideline for ..." followed by "Drug scope: ...". */
export function splitSections(excerpt: string): Section[] {
  const starts: number[] = [];
  const re = new RegExp(SECTION_START.source, "gm");
  for (let m = re.exec(excerpt); m; m = re.exec(excerpt)) starts.push(m.index);
  if (!starts.length) return excerpt.trim() ? [{ index: 0, title: "", drugScope: [], text: excerpt.trim() }] : [];
  return starts.map((s, i) => {
    const text = excerpt.slice(s, starts[i + 1] ?? excerpt.length).trim();
    const title = text.split("\n", 1)[0].replace(/^###\s*/, "").trim();
    const scope = /^Drug scope:\s*(.*)$/m.exec(text)?.[1] ?? "";
    return { index: i, title, drugScope: scope.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean), text };
  });
}

const drugKey = (d: string) => d.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Does this section cover the drug? Uses the "Drug scope" line, then the section title. Class names
 *  (e.g. "thiopurines", "aminoglycosides") will not match and the caller falls back to the whole excerpt. */
export function sectionCoversDrug(s: Section, drug: string): boolean {
  const d = drugKey(drug);
  if (!d) return false;
  if (s.drugScope.some((x) => drugKey(x) === d)) return true;
  const head = drugKey(s.title.replace(/\(PharmGKB.*$/, ""));
  return new RegExp(`(^| )${d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`).test(head);
}

const splitCells = (block: string) => block.replace(/^\s*\|/, "").split(/[ \t]*\|(?:[ \t]+|\n|$)/).map((c) => c.trim());

/**
 * Rows are separated by blank lines, cells by " | ". Layouts differ between genes, so columns are found from the
 * header. Some cells contain blank lines themselves (G6PD example genotypes), so a row that is still short of the
 * header's column count is continued with the following block.
 */
export function parseTables(sections: Section[], gene: string): GuidelineTable[] {
  const tables: GuidelineTable[] = [];
  for (const s of sections) {
    const blocks = s.text.split(/\n[ \t]*\n/).map((b) => b.trim()).filter(Boolean);
    let run: string[][] = [];
    let pending: string[] | undefined;
    let merges = 0;
    let t = 0;
    const flush = () => {
      if (pending) run.push(pending);
      pending = undefined;
      merges = 0;
    };
    const close = () => {
      flush();
      if (run.length >= 2) {
        const table = buildTable(run, gene, s.index, t);
        if (table) {
          tables.push(table);
          t++;
        }
      }
      run = [];
    };
    for (const b of blocks) {
      const hasPipe = b.includes("|");
      const cells = hasPipe ? splitCells(b) : [b];
      if (!run.length) {
        if (hasPipe && cells.length >= 3) run.push(cells); // header
        continue;
      }
      const n = run[0].length;
      if (hasPipe && cells.length >= 3 && isHeader(cells)) {
        close();
        run.push(cells);
        continue;
      }
      if (pending) {
        if (merges < 3 && pending.length + cells.length - 1 <= n + 1) {
          pending[pending.length - 1] += "\n" + cells[0];
          pending.push(...cells.slice(1));
          merges++;
        } else {
          flush();
          if (!hasPipe) {
            close();
            continue;
          }
          pending = cells;
        }
      } else if (!hasPipe) {
        close();
        continue;
      } else pending = cells;
      if (pending && pending.length >= n - 1) flush();
    }
    close();
  }
  return tables;
}

const isRecHeader = (c: string) => c.length < 90 && /recommendations?\b/i.test(c) && !/classification|strength|not recommended|no recommendation/i.test(c);
const isHeader = (cells: string[]) => cells.some(isRecHeader) && cells[0].length < 60 && /phenotype|genotype|status/i.test(cells[0]);

function buildTable(run: string[][], gene: string, sectionIndex: number, tableIndex: number): GuidelineTable | undefined {
  const header = run[0];
  const rec = header.findIndex(isRecHeader);
  if (rec < 0) return undefined; // not a recommendation table (e.g. the warfarin dose grid)
  const dip = header.findIndex((c) => /diplotype|examples? of\s+genotype|examples? of\s+\S+\s+diplotype/i.test(c));
  const imp = header.findIndex((c) => /implication/i.test(c));
  const rows: GuidelineRow[] = [];
  run.slice(1).forEach((cells, r) => {
    const phenotype = cleanPhenotype(cells[0] ?? "");
    const recommendation = (cells[rec] ?? "").replace(/\s+/g, " ").trim();
    if (!phenotype || !recommendation || /^phenotype$/i.test(phenotype)) return;
    rows.push({
      id: `cpic:${gene}:${sectionIndex}:t${tableIndex}:r${r}`,
      sectionIndex,
      tableIndex,
      phenotype,
      key: normPhenotype(phenotype, gene),
      diplotypes: dip >= 0 ? extractDiplotypes(cells[dip] ?? "") : [],
      implications: imp >= 0 ? (cells[imp] ?? "").replace(/\s+/g, " ").trim() : "",
      recommendation,
      cells,
    });
  });
  if (!rows.length) return undefined;
  return { sectionIndex, tableIndex, header, rows, hasDiplotypes: dip >= 0 };
}

/** Drop footnote markers and population-share parentheticals from a phenotype cell, keep it readable. */
export function cleanPhenotype(cell: string): string {
  return cell
    .replace(/\s+/g, " ")
    .replace(/\((?:[^()]*%[^()]*|constitutes[^()]*)\)/gi, "")
    .replace(/\s+[a-h](?:,[a-h])*\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalise metabolizer/metaboliser spelling, hyphens, case, gene prefix, parentheticals. */
export function normPhenotype(p: string, gene = ""): string {
  let s = p.toLowerCase().replace(/\([^()]*\)/g, " ");
  const g = gene.toLowerCase().split("*")[0].replace(/-$/, "");
  if (g) s = s.split(g).join(" ");
  return s
    .replace(/metaboli[sz]ers?/g, "metabolizer")
    .replace(/\bextensive\b/g, "normal") // older CPIC tables say "extensive" for today's "normal"
    .replace(/ultra[- ]rapid/g, "ultrarapid")
    .replace(/\blikely\b/g, " ")
    .replace(/[^a-z0-9*:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STAR = String.raw`\*\d+[A-Z]?(?:x(?:N|\d+))?`;
const DIPLOTYPE_RE = new RegExp(`${STAR}\\s*/\\s*${STAR}`, "g");
const canonDip = (d: string) => d.replace(/\s+/g, "").split("/").sort().join("/");

export function extractDiplotypes(text: string): string[] {
  return [...new Set((text.match(DIPLOTYPE_RE) ?? []).map(canonDip))];
}

export type Direction = "avoid" | "reduce" | "increase" | "standard" | "unknown";

/** Coarse direction of a recommendation sentence. Only used to flag disagreement between the model and the guideline row. */
export function direction(text: string): Direction {
  for (const sentence of text.split(/(?<=[.;])\s+|\n/)) {
    const s = sentence.toLowerCase();
    if (!s.trim() || /cyp\w+ inhibitor/.test(s)) continue;
    if (/no need to avoid|no reason to (selectively )?(avoid|withhold)|no indication to change|no adjustments? needed|no action is needed/.test(s)) return "standard";
    if (/\bavoid|not recommended|do not use|contraindicat|alternative (drug|agent|statin|therapy|hormonal|antiplatelet|immunosuppress)|select (an )?alternat|choose (an )?alternat|consider (an )?alternat|prescribe an alternative/.test(s)) return "avoid";
    if (/reduc|lowest|[≤<]\s*\d|lower (starting |initial )?dos|decreas\w* (the )?(starting |initial )?dos|limit dose|\d+\s*%\s*(of|reduction)|start(ing)? (at|with) \d/.test(s)) return "reduce";
    if (/increase (the )?(starting |initial )?dos|higher (starting )?dos|increase starting/.test(s)) return "increase";
    if (/standard|label[- ]recommended|per (the )?label|product label|normal dos|desired starting dose|recommended starting dose|no (dose )?adjustment|no change/.test(s)) return "standard";
  }
  return "unknown";
}

function tokenOverlap(a: string, b: string): number {
  const A = new Set(a.split(" "));
  const B = new Set(b.split(" "));
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  return n / (A.size + B.size - n || 1);
}

const wordIn = (hay: string, needle: string) => needle.length > 0 && ` ${hay} `.includes(` ${needle} `);

/** Positive / negative carrier status for an HLA-style allele, from free text. */
export function carrierPolarity(text: string, allele: string): "positive" | "negative" | undefined {
  const short = allele.replace(/^HLA-[A-Z0-9]+/i, ""); // "*15:02"
  if (!short.startsWith("*")) return undefined;
  const t = text.replace(/\s+/g, " ");
  const KEY = /non[- ]?carrier|absence|absent|negative|not detected|without|other than|\bno\b|carrier|presence|present|positive|detected|at least one|one or two|heterozyg\w*|homozyg\w*/gi;
  const isNeg = (k: string) => /^(non|absen|negative|not detected|without|other than|no$)/i.test(k);
  // The keyword closest before the allele (same sentence) decides; failing that, the first one after it.
  for (let at = t.indexOf(short); at >= 0; at = t.indexOf(short, at + 1)) {
    const before = t.slice(Math.max(0, at - 70), at).split(/[.;|]/).pop() ?? "";
    const hits = before.match(KEY);
    if (hits?.length) return isNeg(hits[hits.length - 1]) ? "negative" : "positive";
    const after = t.slice(at + short.length, at + short.length + 40).split(/[.;|]/)[0].match(KEY);
    if (after?.length) return isNeg(after[0]) ? "negative" : "positive";
  }
  return undefined;
}

export type Answer = { diplotype: string; phenotype: string; drug: string; hazard: string; population: string };

export type Verification = {
  tables: number;
  rows: number;
  phenotypeInGuideline: boolean;
  matchedRowId: string | null;
  matchedBy: "phenotype" | "carrier_status" | "diplotype" | "stated_variant" | null;
  correctedPhenotype: string | null;
  modelDirection: Direction;
  rowDirection: Direction;
  directionAgrees: boolean | null;
  flags: string[];
  row?: GuidelineRow;
};

/**
 * Check an answer against the guideline tables.
 * (a) the phenotype exists in a table; (b) the diplotype is not listed under another phenotype's examples
 * (if it is, the phenotype is corrected to that row's); (c) the DRUG line direction agrees with the row.
 */
export function verifyAnswer(answer: Answer, tables: GuidelineTable[], gene: string): Verification {
  const flags: string[] = [];
  const rowCount = tables.reduce((n, t) => n + t.rows.length, 0);
  const key = normPhenotype(answer.phenotype, gene);
  const isHla = /^HLA-/i.test(gene);

  let best: { row: GuidelineRow; score: number } | undefined;
  if (key) {
    for (const t of tables)
      for (const row of t.rows) {
        let score = 0;
        if (row.key === key) score = 3;
        else if (wordIn(row.key, key) || wordIn(key, row.key)) score = 2 - Math.abs(row.key.length - key.length) / Math.max(row.key.length, key.length);
        else {
          const o = tokenOverlap(row.key, key);
          if (o >= 0.6) score = o;
        }
        // "X or Y" rows are ambiguous: prefer a clean row when one exists.
        if (score && score < 3 && / or /.test(row.phenotype)) score -= 0.5;
        if (score > 0 && (!best || score > best.score)) best = { row, score };
      }
  }
  let matchedBy: Verification["matchedBy"] = best ? "phenotype" : null;

  // HLA and other carrier-status genes: the table's first cell is prose, so match on positive/negative status.
  if (!best && isHla) {
    const pol = carrierPolarity(`${answer.phenotype}. ${answer.diplotype}`, gene) ?? (/\b(positive|carrier)\b/i.test(answer.phenotype) && !/non[- ]?carrier|negative/i.test(answer.phenotype) ? "positive" : /negative|non[- ]?carrier/i.test(answer.phenotype) ? "negative" : undefined);
    if (pol)
      for (const t of tables) {
        const row = t.rows.find((r) => carrierPolarity(`${r.cells[0]}. ${r.cells[1] ?? ""}`, gene) === pol);
        if (row) {
          best = { row, score: 1 };
          matchedBy = "carrier_status";
          break;
        }
      }
  }

  const phenotypeInGuideline = Boolean(best);
  if (!phenotypeInGuideline && rowCount) flags.push("phenotype_not_in_guideline");

  // (b) diplotype listed under a different phenotype, in the same table as the match (or the first table with examples).
  let correctedPhenotype: string | null = null;
  const dips = extractDiplotypes(answer.diplotype);
  if (dips.length === 1) {
    const table = best ? tables.find((t) => t.sectionIndex === best!.row.sectionIndex && t.tableIndex === best!.row.tableIndex) : tables.find((t) => t.hasDiplotypes);
    const listed = table?.rows.filter((r) => r.diplotypes.includes(dips[0])) ?? [];
    const inMatched = best ? listed.some((r) => r.id === best!.row.id) : false;
    if (listed.length === 1 && !inMatched && listed[0].key !== key) {
      flags.push("diplotype_phenotype_mismatch");
      if (!/ or /.test(listed[0].phenotype)) {
        correctedPhenotype = listed[0].phenotype;
        best = { row: listed[0], score: 3 };
        matchedBy = "diplotype";
      }
    }
  }

  const row = best?.row;
  const modelDirection = direction(answer.drug);
  const rowDirection = row ? direction(row.recommendation) : "unknown";
  const directionAgrees = row && modelDirection !== "unknown" && rowDirection !== "unknown" ? modelDirection === rowDirection : null;
  if (directionAgrees === false) flags.push("recommendation_direction_mismatch");
  if (!row) flags.push("no_guideline_row_matched");

  return { tables: tables.length, rows: rowCount, phenotypeInGuideline, matchedRowId: row?.id ?? null, matchedBy, correctedPhenotype, modelDirection, rowDirection, directionAgrees, flags, row };
}

/** The row's recommendation cell, verbatim, on one line, trimmed to about `max` characters. */
export function rowRecommendation(row: GuidelineRow, max = 300): string {
  const r = row.recommendation.replace(/\s+/g, " ").trim();
  if (r.length <= max) return r;
  const cut = r.slice(0, max);
  const stop = cut.lastIndexOf(". ");
  return (stop > max * 0.5 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, "")).trim();
}

// ---------------------------------------------------------------------------------------------------------------
// safetyCheck "guideline_avoid": if the guideline row for the patient's phenotype tells the prescriber to avoid the
// drug, the final DRUG line must say so. Uses only the retrieved guideline text.
// ---------------------------------------------------------------------------------------------------------------
const NEGATED_AVOID = /\b(?:no|not any|without|lack of|absence of|insufficient)\s+(?:\w+\s+){0,2}?(?:reason|need|indication|evidence|basis|requirement)\s+(?:\w+\s+){0,2}?to\s+(?:\w+\s+){0,2}?(?:avoid|withhold)\w*|\b(?:not|no longer|never)\s+(?:\w+\s+)?(?:necessary|required|needed)\s+to\s+avoid\w*|\b(?:need|does|do|should)\s*(?:not|n't)\s+(?:need to\s+|be\s+)?avoid\w*|\bnot\s+(?:\w+\s+)?contraindicat\w*|\bno\s+(?:\w+\s+)?contraindication\w*|\bunless\s+contraindicat\w*|\bif\s+(?:\S+\s+){0,6}?(?:is|are|not)\s+contraindicat\w*|\bcontraindications?\s+to\b/gi;
const AVOID = /\bavoid(?:ed|ing|ance)?\b|\bcontraindicat(?:ed|ion)\b|\bdo not (?:use|prescribe|administer|initiate|give)\b|\b(?:is|are) not recommended\b|\bnot recommended\b|\bshould not be (?:used|prescribed|administered|given)\b/i;
/** What follows "avoid" is something other than the drug (an interacting medicine, a dose level is still the drug). */
const AVOID_OTHER_THING = /\bavoid(?:ed|ing|ance)?\b(?:\s+\S+){0,6}?\s+(?:inhibitors?|inducers?|co-?medications?|concomitant|co-?administration|interacting)\b/gi;

/**
 * The sentence of a guideline recommendation that tells the prescriber to avoid the drug, or null.
 * Negations ("no reason to avoid", "not contraindicated", "no need to avoid prescribing") do not count, nor does
 * avoiding a different thing ("avoid CYP2D6 inhibitors"), nor a contraindication of the alternative
 * ("if aromatase inhibitor use is contraindicated").
 */
export function avoidanceInstruction(text: string): string | null {
  for (const sentence of text.replace(/\s+/g, " ").split(/(?<=[.;])\s+(?=[A-Z(])/)) {
    const cleaned = sentence.replace(NEGATED_AVOID, " ").replace(AVOID_OTHER_THING, " ");
    if (AVOID.test(cleaned)) return sentence.trim();
  }
  return null;
}

/** The model's DRUG line already uses the words "avoid" or "contraindicated" (not negated). "Do not use" alone does not count. */
export function saysAvoidOrContraindicated(line: string): boolean {
  return /\bavoid(?:ed|ing|ance)?\b|\bcontraindicat(?:ed|ion)\b/i.test(line.replace(NEGATED_AVOID, " ").replace(AVOID_OTHER_THING, " "));
}

/** When the phenotype matched no row, use the row found another deterministic way (see statedVariantRow). */
function withFallbackRow(v: Verification, fallbackRow?: GuidelineRow | null): Verification {
  return v.row || !fallbackRow ? v : { ...v, row: fallbackRow, matchedRowId: fallbackRow.id, matchedBy: "stated_variant" };
}

const OTHER_GENE = /\bHLA-[A-Z]+\d*|\bCYP\d+[A-Z]\d+|\b(?:TPMT|NUDT15|DPYD|G6PD|UGT1A1|SLCO1B1|VKORC1|IFNL3|CFTR|RYR1|CACNA1S|MT-RNR1|ABCG2|NAT2)\b/gi;
const geneFamily = (g: string) => g.toUpperCase().split("*")[0].replace(/-$/, "");
/** A table whose header is keyed on another gene as well (phenytoin: HLA-B x CYP2C9; amitriptyline: CYP2C19 x CYP2D6). */
export function tableNamesAnotherGene(t: GuidelineTable, gene: string): boolean {
  const own = geneFamily(gene);
  // A header cell that names only another gene is a second key column. "RYR1 or CACNA1S phenotype" is not.
  return t.header.some((cell) => {
    const genes = (cell.match(OTHER_GENE) ?? []).map((m) => m.toUpperCase());
    return genes.length > 0 && !genes.includes(own);
  });
}

/** Verbatim text cut to about `max` characters, at the last sentence end that fits. */
export function trimAtSentence(text: string, max: number): string {
  const r = text.replace(/\s+/g, " ").trim();
  if (r.length <= max) return r;
  const cut = r.slice(0, max);
  const ends = [...cut.matchAll(/[.;](?= )/g)].map((m) => m.index!).filter((i) => i >= 25 && !/(^| )[A-Za-z]$/.test(cut.slice(0, i))); // not a list label such as "B."
  return (ends.length ? cut.slice(0, ends[ends.length - 1] + 1) : cut.replace(/\s+\S*$/, "")).trim();
}

export type SafetyCheck = { rowMatched: boolean; rowId: string | null; matchedBy: Verification["matchedBy"]; avoidanceInGuideline: boolean; avoidanceSentence: string | null; modelSaysAvoid: boolean; enforced: boolean; drugLine: string; flags: string[]; note: string };

/**
 * Deterministic and evidence-bound. Never adds avoidance wording unless the matched row itself instructs it.
 * Tables keyed on a second gene are not used: one gene's result cannot pick a row in them.
 */
export function guidelineAvoidCheck(answer: Answer, tables: GuidelineTable[], gene: string, drug: string, fallbackRow?: GuidelineRow | null): SafetyCheck {
  const usable = tables.filter((t) => !tableNamesAnotherGene(t, gene));
  const v = withFallbackRow(verifyAnswer(answer, usable, gene), fallbackRow);
  const base = { rowMatched: Boolean(v.row), rowId: v.row?.id ?? null, matchedBy: v.matchedBy, modelSaysAvoid: saysAvoidOrContraindicated(answer.drug) };
  if (!v.row) return { ...base, avoidanceInGuideline: false, avoidanceSentence: null, enforced: false, drugLine: answer.drug, flags: ["safety_check_no_row"], note: usable.length < tables.length ? "no usable row: the guideline table is keyed on a second gene" : "no guideline row matched the final phenotype" };
  const sentence = avoidanceInstruction(v.row.recommendation);
  if (!sentence) return { ...base, avoidanceInGuideline: false, avoidanceSentence: null, enforced: false, drugLine: answer.drug, flags: [], note: `row ${v.row.id} gives no avoidance instruction; DRUG line left as is` };
  if (base.modelSaysAvoid) return { ...base, avoidanceInGuideline: true, avoidanceSentence: sentence, enforced: false, drugLine: answer.drug, flags: [], note: `row ${v.row.id} says avoid and the DRUG line already does` };
  return { ...base, avoidanceInGuideline: true, avoidanceSentence: sentence, enforced: true, drugLine: `${drug}: Avoid ${drug} (guideline: ${trimAtSentence(v.row.recommendation, 220)})`, flags: ["safety_check_enforced_avoid"], note: `row ${v.row.id} says avoid; DRUG line rewritten` };
}

// ---------------------------------------------------------------------------------------------------------------
// recommendationSource "guideline_action": the DRUG line states the matched guideline row's action in plain,
// fixed words (avoid / consider an alternative / reduce the dose / increase the dose / standard dosing), followed
// by the row's own text. Deterministic; uses only the retrieved guideline text; says nothing when the row's
// action cannot be read.
// ---------------------------------------------------------------------------------------------------------------
export type Action = "avoid" | "alternative" | "reduce" | "increase" | "standard";

const NO_CHANGE = /no need to avoid|no reason to (?:selectively )?(?:avoid|withhold)|no indication to change|no adjustments? needed|no action is needed|no dose adjustment/i;
const ALTERNATIVE = /\b(?:select|choose|consider|prescribe|recommend|use)\b[^.;]{0,70}?\balternat(?:e|ive)\b|\bnot (?:predominantly |extensively |primarily )?metaboli[sz]ed by\b|\bin lieu of\b|\bswitch(?:ing)? to\b/i;
const REDUCE = /\breduc|\blowest\b|[≤<]\s*\d|\blower (?:starting |initial |maintenance )?dos|\bdecreas\w* (?:the )?(?:starting |initial )?dos|\blimit dose|\d+\s*%\s*(?:of|reduction|less)|\bstart(?:ing)? (?:at|with) \d/i;
const INCREASE = /\bincreas\w* (?:the )?(?:starting |initial |daily )?(?:daily )?dos|\bhigher (?:starting |target |maintenance )?dos|\bincrease starting/i;
const STANDARD = /\bstandard\b|label[- ]recommended|per (?:the )?label|product label|\blabel recommended|normal dos|desired starting dose|recommended starting dose|no change/i;
/** A sentence that only applies in a fallback situation ("If no response ...", "In the event that ..."). */
const FALLBACK = /^\s*(?:[A-Z]\.\s+)?(?:if|in the event|for chronic|when|should)\b(?!\s+(?:the\s+)?patient is \S+-naive)(?!\s+considering)/i;

const sentences = (text: string) => text.replace(/\s+/g, " ").split(/(?<=[.;])\s+(?=[A-Z(])/).map((x) => x.trim()).filter(Boolean);

/** The actions one guideline sentence names. Avoiding the drug excludes the rest; "standard" only when nothing else is named. */
export function sentenceActions(sentence: string): Action[] {
  if (NO_CHANGE.test(sentence)) return ["standard"];
  const cleaned = sentence.replace(NEGATED_AVOID, " ").replace(AVOID_OTHER_THING, " ");
  if (cleaned.trim().length < 12) return [];
  const out: Action[] = [];
  if (AVOID.test(cleaned)) out.push("avoid");
  if (ALTERNATIVE.test(cleaned)) out.push("alternative");
  if (out.includes("avoid")) return out;
  if (REDUCE.test(cleaned)) out.push("reduce");
  if (INCREASE.test(cleaned)) out.push("increase");
  if (!out.length && STANDARD.test(cleaned)) out.push("standard");
  return out;
}

/**
 * The actions a guideline recommendation names, primary first. The primary action comes from the first sentence
 * that is not a fallback and names one. Later sentences only add the companion the guideline offers with it:
 * an alternative next to avoiding or reducing, or a dose reduction "if the drug is used" next to an alternative.
 * Empty when no primary action can be read: the caller then leaves the DRUG line alone.
 */
export function rowActions(text: string): Action[] {
  const all = sentences(text).map((x) => ({ fallback: FALLBACK.test(x), actions: sentenceActions(x) }));
  const first = all.findIndex((x) => !x.fallback && x.actions.length);
  if (first < 0) return [];
  const out = [...all[first].actions];
  const primary = out[0];
  for (const later of all.slice(first + 1)) {
    if ((primary === "avoid" || primary === "reduce") && !later.fallback && later.actions.includes("alternative") && !out.includes("alternative")) out.push("alternative");
    if (primary === "alternative" && later.actions.includes("reduce") && !out.includes("reduce")) out.push("reduce");
  }
  return out;
}

/** The fixed wording for a set of actions. */
export function actionWording(actions: Action[], drug: string): string | null {
  const has = (a: Action) => actions.includes(a);
  switch (actions[0]) {
    case "avoid":
      return `Avoid ${drug}${has("alternative") ? "; use an alternative" : ""}`;
    case "alternative":
      return `Consider an alternative to ${drug}${has("reduce") ? `, or reduce the ${drug} dose if it is used` : has("increase") ? `, or increase the ${drug} dose if it is used` : ""}`;
    case "reduce":
      return `Reduce the ${drug} dose${has("alternative") ? ", or consider an alternative" : ""}`;
    case "increase":
      return `Increase the ${drug} dose`;
    case "standard":
      return `Standard dosing of ${drug}; no change based on this result`;
    default:
      return null;
  }
}

export type ActionStatement = { rowMatched: boolean; rowId: string | null; matchedBy: Verification["matchedBy"]; actions: Action[]; applied: boolean; drugLine: string; flags: string[]; note: string };

/**
 * Deterministic and evidence-bound: the DRUG line becomes "<drug>: <fixed action wording> (guideline: <row text>)".
 * The quoted row text leaves out sentences that only negate an action ("no need to avoid ..."), because the fixed
 * wording already states them positively. Tables keyed on a second gene are not used.
 */
export function guidelineActionStatement(answer: Answer, tables: GuidelineTable[], gene: string, drug: string, fallbackRow?: GuidelineRow | null): ActionStatement {
  const usable = tables.filter((t) => !tableNamesAnotherGene(t, gene));
  const v = withFallbackRow(verifyAnswer(answer, usable, gene), fallbackRow);
  const base = { rowMatched: Boolean(v.row), rowId: v.row?.id ?? null, matchedBy: v.matchedBy, drugLine: answer.drug };
  if (!v.row) return { ...base, actions: [], applied: false, flags: ["guideline_action_no_row"], note: usable.length < tables.length ? "no usable row: the guideline table is keyed on a second gene" : "no guideline row matched the final phenotype; DRUG line left as written" };
  const actions = rowActions(v.row.recommendation);
  const wording = actionWording(actions, drug);
  if (!wording) return { ...base, actions, applied: false, flags: ["guideline_action_unreadable"], note: `row ${v.row.id} names no action this check can read; DRUG line left as written` };
  const quote = trimAtSentence(sentences(v.row.recommendation).filter((x) => !NO_CHANGE.test(x) && x.replace(NEGATED_AVOID, "") === x).join(" "), 220);
  return { ...base, actions, applied: true, drugLine: `${drug}: ${wording} (${quote ? `guideline: ${quote}` : `guideline row ${v.row.id}`})`, flags: ["recommendation_from_guideline_action"], note: `row ${v.row.id} read as ${actions.join(" + ")}; DRUG line states that action` };
}

// ---------------------------------------------------------------------------------------------------------------
// variantRowMatch "stated_variant": some guideline tables are keyed by the variant itself, not by a phenotype label
// ("Homozygous for F508del-CFTR, rs113993960 ..."). When the phenotype matched no row, the row is found from the
// variant identifiers the case states. Deterministic; one unambiguous row or nothing.
// ---------------------------------------------------------------------------------------------------------------
const STATES_NO_VARIANT = /\bno (?:pathogenic |risk |detectable |deficiency |known )?(?:variants?|alleles?|mutations?)\b|\b(?:homozygous )?reference\b|\bnegative\b|\bwild[- ]?type\b|\bnot detected\b|\bnon[- ]?carrier\b/i;
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const namesToken = (hay: string, token: string) => new RegExp(`(^|[^A-Za-z0-9])${esc(token)}($|[^A-Za-z0-9>])`, "i").test(hay);

/** Variant identifiers a genotype string states: rsIDs and HGVS-style positions first, then short variant names. */
export function statedVariantIds(genotype: string): { positional: string[]; named: string[] } {
  const uniq = (xs: string[]) => [...new Set(xs)];
  const positional = uniq([...(genotype.match(/\brs\d{3,}\b/g) ?? []), ...(genotype.match(/\b[mc]\.\d+[ACGT]>[ACGT]/g) ?? [])]);
  const named = uniq(genotype.match(/\b[A-Z]\d{2,4}(?:del|[A-Z])\b/g) ?? []);
  return { positional, named };
}

/**
 * The single row whose key cells (first cell, and any genotype / variant / diplotype / example column) name a
 * variant the case states. A row that requires homozygosity is only matched when the case says homozygous.
 * Returns null when the case states no variant, when nothing matches, or when more than one row does.
 */
export function statedVariantRow(genotype: string, tables: GuidelineTable[], gene: string): GuidelineRow | null {
  if (!genotype.trim() || STATES_NO_VARIANT.test(genotype)) return null;
  const ids = statedVariantIds(genotype);
  const homozygous = /\bhomo(?:zyg|plasm)/i.test(genotype) || /\b([ACGT])\s*\/\s*\1\b/.test(genotype);
  for (const tier of [ids.positional, ids.named]) {
    if (!tier.length) continue;
    for (const t of tables.filter((x) => !tableNamesAnotherGene(x, gene))) {
      const keyCols = t.header.map((h, i) => (i === 0 || /genotype|variant|diplotype|example/i.test(h) ? i : -1)).filter((i) => i >= 0);
      const hits = t.rows.filter((r) => {
        const key = keyCols.map((i) => r.cells[i] ?? "").join(" | ");
        if (!tier.some((id) => namesToken(key, id))) return false;
        const needsHomozygous = /\bhomozygous\b/i.test(r.cells[0] ?? "") && !/\bheterozyg/i.test(r.cells[0] ?? "");
        return !needsHomozygous || homozygous;
      });
      if (hits.length === 1 && !/^no recommendation\.?$/i.test(hits[0].recommendation)) return hits[0];
      if (hits.length > 1) return null; // ambiguous: say nothing
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// noTableRecommendation "section_text": some guideline sections carry no recommendation table at all (thiopurines:
// prose only; warfarin: a dose grid keyed on two genes). Then no row can match and the DRUG line is the model's.
// With this on, the DRUG line is bound to what the drug's own section does say, read deterministically:
//  (a) the sentence that names this gene's phenotype ("... for TPMT or NUDT15 intermediate metabolizers"), or
//  (b) a dose grid whose columns are this gene's diplotypes: the patient's column against the reference
//      diplotype's column, row by row.
// Nothing is said when the section has a recommendation table, when no sentence or grid fits, when two sentences
// disagree, or when the grid does not point one way.
// ---------------------------------------------------------------------------------------------------------------
const LEVELS = ["ultrarapid", "rapid", "normal", "intermediate", "poor"] as const;
const LEVEL_CONNECTORS = new Set(["and", "or", "possible", "likely"]);
/** A sentence about patients who carry a result in two genes at once: one gene's phenotype cannot claim it. */
const TWO_GENE_STATE = /\bcompound\b|\bboth\b|\bcombin(?:ed|ation)\b/i;
const LOWER_THAN_USUAL = /\blower than (?:the )?(?:standard|normal|usual|recommended|label)/i;
const HIGHER_THAN_USUAL = /\bhigher than (?:the )?(?:standard|normal|usual|recommended|label)/i;
const ALTERNATIVE_PASSIVE = /\balternat(?:e|ive)\b[^.;]{0,70}?\b(?:should be|is|are) (?:considered|recommended|used|selected|chosen)\b/i;

const normProse = (x: string) =>
  x
    .toLowerCase()
    .replace(/metaboli[sz]ers?/g, "metabolizer")
    .replace(/ultra[- ]rapid/g, "ultrarapid")
    .replace(/[^a-z0-9*]+/g, " ")
    .trim();

/** The metabolizer levels a sentence names for this gene ("TPMT or NUDT15 intermediate metabolizers" -> intermediate). */
export function sentencePhenotypes(sentence: string, gene: string): string[] {
  const words = normProse(sentence).split(" ");
  const g = normProse(gene.split("*")[0]);
  const out = new Set<string>();
  words.forEach((w, i) => {
    if (w !== "metabolizer") return;
    const levels: string[] = [];
    let j = i - 1;
    for (; j >= 0 && ((LEVELS as readonly string[]).includes(words[j]) || LEVEL_CONNECTORS.has(words[j])); j--) if ((LEVELS as readonly string[]).includes(words[j])) levels.push(words[j]);
    // The gene must be named directly in front of the phenotype words, alone or in a list of genes ("TPMT and/or NUDT15").
    const before = words.slice(Math.max(0, j - 3), j + 1);
    if (levels.length && before.includes(g)) for (const l of levels) out.add(l);
  });
  return [...out];
}

/** How many different phenotype groups a sentence speaks of, whatever the gene ("... for poor metabolizers and ... for intermediate metabolizers" = 2). */
function phenotypeGroups(sentence: string): number {
  const words = normProse(sentence).split(" ");
  const groups = new Set<string>();
  words.forEach((w, i) => {
    if (w !== "metabolizer") return;
    const levels: string[] = [];
    for (let j = i - 1; j >= 0 && ((LEVELS as readonly string[]).includes(words[j]) || LEVEL_CONNECTORS.has(words[j])); j--) if ((LEVELS as readonly string[]).includes(words[j])) levels.push(words[j]);
    if (levels.length) groups.add(levels.sort().join("+"));
  });
  return groups.size;
}

/** Actions of a prose sentence: the table reader's, plus two phrasings tables do not use. */
function proseActions(sentence: string): Action[] {
  const passive = ALTERNATIVE_PASSIVE.test(sentence);
  if (LOWER_THAN_USUAL.test(sentence)) return passive ? ["reduce", "alternative"] : ["reduce"];
  if (HIGHER_THAN_USUAL.test(sentence)) return ["increase"];
  const actions = sentenceActions(sentence);
  if (passive && !actions.includes("alternative")) return actions.includes("avoid") ? [...actions, "alternative"] : ["alternative", ...actions.filter((a) => a !== "standard")];
  return actions;
}

/** Sentences of the section's prose: no heading, no "Drug scope" line, no table row. */
function proseSentences(section: Section): string[] {
  return section.text
    .split(/\n[ \t]*\n/)
    .filter((b) => !b.includes("|"))
    .flatMap((b) => sentences(b.split("\n").filter((l) => !/^\s*(?:#|Drug scope:)/.test(l)).join(" ")));
}

type GridRange = { text: string; mid: number };
export type DoseGrid = { sectionIndex: number; keyHeader: string; diplotypes: string[]; rows: { label: string; cells: GridRange[] }[] };

const gridRange = (cell: string): GridRange | null => {
  const m = /^(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?$/.exec(cell.trim());
  if (!m) return null;
  const lo = Number(m[1]);
  const hi = m[2] !== undefined ? Number(m[2]) : lo;
  return hi < lo ? null : { text: cell.trim().replace(/\s+/g, ""), mid: (lo + hi) / 2 };
};

/**
 * Dose grids in a section: a header whose first cell is the row key and whose other cells are each one diplotype of
 * this gene, followed by rows of numbers or number ranges. Only read in a section that speaks of dosing.
 */
export function parseDoseGrids(sections: Section[], gene: string): DoseGrid[] {
  const grids: DoseGrid[] = [];
  const g = gene.split("*")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const colRe = new RegExp(`^(?:${g})?\\s*(${STAR}\\s*/\\s*${STAR})$`, "i");
  for (const s of sections) {
    if (!/\bdos(?:e|es|ing|age)\b/i.test(s.text)) continue;
    const blocks = s.text.split(/\n[ \t]*\n/).map((b) => b.trim()).filter(Boolean);
    for (let i = 0; i < blocks.length; i++) {
      if (!blocks[i].includes("|")) continue;
      const header = splitCells(blocks[i]);
      const cols = header.slice(1).map((c) => colRe.exec(c)?.[1]);
      if (header.length < 3 || cols.some((c) => !c)) continue;
      const diplotypes = (cols as string[]).map(canonDip);
      if (new Set(diplotypes).size !== diplotypes.length) continue;
      const rows: DoseGrid["rows"] = [];
      for (let k = i + 1; k < blocks.length && blocks[k].includes("|"); k++) {
        const cells = splitCells(blocks[k]);
        const ranges = cells.slice(1).map(gridRange);
        if (cells.length !== header.length || !cells[0] || ranges.some((r) => !r)) break;
        rows.push({ label: cells[0], cells: ranges as GridRange[] });
      }
      if (rows.length) grids.push({ sectionIndex: s.index, keyHeader: header[0].replace(/\s+/g, " ").trim(), diplotypes, rows });
    }
  }
  return grids;
}

export type TextStatement = { applied: boolean; source: "phenotype_sentence" | "dose_grid" | null; actions: Action[]; evidenceId: string | null; drugLine: string; flags: string[]; note: string };

/**
 * Deterministic and evidence-bound. `referenceDiplotype` is the gene's no-variant diplotype from the allele
 * definitions (e.g. "*1/*1"); without it the dose grid is not read.
 */
export function sectionTextStatement(answer: Answer, sections: Section[], tables: GuidelineTable[], gene: string, drug: string, referenceDiplotype?: string | null): TextStatement {
  const nothing = (note: string, flags: string[] = []): TextStatement => ({ applied: false, source: null, actions: [], evidenceId: null, drugLine: answer.drug, flags, note });
  if (tables.length) return nothing("the section has a recommendation table; section text not used");
  if (!sections.length) return nothing("no guideline section retrieved");

  // (a) the sentence that names this gene's phenotype
  const key = normPhenotype(answer.phenotype, gene);
  const level = (LEVELS as readonly string[]).find((l) => key === `${l} metabolizer`);
  if (level) {
    const hits: { sentence: string; sectionIndex: number; actions: Action[] }[] = [];
    for (const s of sections)
      for (const sentence of proseSentences(s)) {
        if (TWO_GENE_STATE.test(sentence)) continue;
        const named = sentencePhenotypes(sentence, gene);
        if (!named.includes(level)) continue;
        // A sentence that speaks of two phenotype groups ("... for poor metabolizers and ... for intermediate metabolizers"):
        // which action belongs to which is not for this reader to decide.
        hits.push({ sentence, sectionIndex: s.index, actions: phenotypeGroups(sentence) > 1 ? [] : proseActions(sentence) });
      }
    const readable = hits.filter((h) => h.actions.length);
    if (hits.length && !readable.length) return nothing(`a sentence names ${gene} ${level} metabolizers but no action could be read from it; DRUG line left as written`, ["guideline_text_unreadable"]);
    if (readable.length) {
      if (new Set(readable.map((h) => h.actions.join("+"))).size > 1) return nothing(`sentences about ${gene} ${level} metabolizers name different actions; DRUG line left as written`, ["guideline_text_ambiguous"]);
      const hit = readable[0];
      const wording = actionWording(hit.actions, drug)!;
      return { applied: true, source: "phenotype_sentence", actions: hit.actions, evidenceId: `cpic:${gene}:${hit.sectionIndex}:text`, drugLine: `${drug}: ${wording} (guideline: ${trimAtSentence(hit.sentence, 220)})`, flags: ["recommendation_from_guideline_text"], note: `no recommendation table; sentence in section ${hit.sectionIndex} names ${gene} ${level} metabolizers, read as ${hit.actions.join(" + ")}` };
    }
  }

  // (b) a dose grid keyed on this gene's diplotypes
  const grids = parseDoseGrids(sections, gene);
  if (grids.length === 1) {
    const grid = grids[0];
    const dips = extractDiplotypes(answer.diplotype);
    const ref = referenceDiplotype ? extractDiplotypes(referenceDiplotype)[0] : undefined;
    const at = dips.length === 1 ? grid.diplotypes.indexOf(dips[0]) : -1;
    const refAt = ref ? grid.diplotypes.indexOf(ref) : -1;
    if (at < 0 || refAt < 0) return nothing(at < 0 ? "dose grid found, but the diplotype is not one of its columns" : "dose grid found, but the reference diplotype is not one of its columns", ["guideline_text_no_statement"]);
    if (at === refAt) return nothing("dose grid found; the diplotype is the reference column, so there is nothing to compare it with", ["guideline_text_no_statement"]);
    const diffs = grid.rows.map((r) => Math.sign(r.cells[at].mid - r.cells[refAt].mid));
    const action: Action | null = diffs.every((d) => d <= 0) && diffs.some((d) => d < 0) ? "reduce" : diffs.every((d) => d >= 0) && diffs.some((d) => d > 0) ? "increase" : null;
    if (!action) return nothing("dose grid found, but the diplotype's doses are not all lower or all higher than the reference diplotype's", ["guideline_text_ambiguous"]);
    const quote = grid.rows.map((r) => `${r.label.replace(/\s+/g, " ")} ${r.cells[at].text} against ${r.cells[refAt].text}`).join("; ");
    return { applied: true, source: "dose_grid", actions: [action], evidenceId: `cpic:${gene}:${grid.sectionIndex}:grid`, drugLine: `${drug}: ${actionWording([action], drug)} (guideline dose table, ${gene} ${dips[0]} against ${ref}, by ${grid.keyHeader}: ${quote})`, flags: ["recommendation_from_guideline_text"], note: `no recommendation table; dose grid in section ${grid.sectionIndex}: column ${dips[0]} against ${ref} read as ${action}` };
  }
  return nothing(grids.length > 1 ? "more than one dose grid in the section; DRUG line left as written" : "no recommendation table, and no sentence or dose grid for this phenotype; DRUG line left as written", ["guideline_text_no_statement"]);
}
