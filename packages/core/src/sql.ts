// SQL syntax parser (spec section 3; D17, D20, D21; S21).
// Scannerless recursive descent over the string by index, one function per ABNF rule.
import { UnQueryError } from "./errors.ts";
import { and, condition, not, or, type Filter, type Operator } from "./model.ts";
import { decodeOperand } from "./operand.ts";
import { checkDepth, finalizeFilter, type ParseOptions } from "./options.ts";
import { readIndex, validateSegment, type Path, type PathElement } from "./path.ts";

const KEYWORDS: ReadonlySet<string> = new Set(["OR", "AND", "NOT", "IN", "BETWEEN", "LIKE", "IS", "NULL", "TRUE", "FALSE", "TIMESTAMP", "DATE", "COLLATE"]);

const COMP_OPS: readonly (readonly [string, Operator])[] = [
  ["!=", "ne"],
  ["<>", "ne"],
  [">=", "gte"],
  ["<=", "lte"],
  ["=", "eq"],
  [">", "gt"],
  ["<", "lt"],
];

const isDigit = (c: number): boolean => c >= 0x30 && c <= 0x39;
const isAlpha = (c: number): boolean => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
// Characters of a plain segment (ALPHA / DIGIT / "_" / "-"); also the neighbours a keyword may not have (D17).
const isSegmentChar = (c: number): boolean => isAlpha(c) || isDigit(c) || c === 0x5f || c === 0x2d;
const isSpace = (c: number): boolean => c === 0x20 || c === 0x09 || c === 0x0d || c === 0x0a;

function reject(message: string, at?: number): UnQueryError {
  return new UnQueryError("SQL_REJECT", "syntax", at === undefined ? message : `${message} (at position ${at})`);
}

/** ASCII-only upper casing: `"ı".toUpperCase()` is "I", which must not turn a non-ASCII letter into a keyword. */
function asciiUpper(s: string): string {
  return s.replace(/[a-z]/g, (c) => c.toUpperCase());
}

class SqlParser {
  private i = 0;
  private readonly text: string;
  private readonly options: ParseOptions | undefined;

  constructor(text: string, options: ParseOptions | undefined) {
    // S21: the ABNF ranges include U+D800-DFFF; only Unicode scalar values are accepted (D17).
    if (!text.isWellFormed()) throw reject("the text is not a valid Unicode string");
    this.text = text;
    this.options = options;
  }

  // ---- lexical helpers ----

  private code(at = this.i): number {
    return this.text.charCodeAt(at); // NaN past the end
  }

  private skipWsp(): void {
    // Spec 3.1: WSP (space and tab), carriage return and line feed.
    while (isSpace(this.code())) this.i++;
  }

  /** Matches a keyword at the cursor (case-insensitive) with the boundary rule of D17; consumes it. */
  private keyword(word: string): boolean {
    const end = this.i + word.length;
    if (asciiUpper(this.text.slice(this.i, end)) !== word) return false;
    if (this.i > 0 && isSegmentChar(this.code(this.i - 1))) return false;
    if (isSegmentChar(this.code(end))) return false;
    this.i = end;
    return true;
  }

  private expectChar(ch: string): void {
    this.skipWsp();
    if (this.text[this.i] !== ch) throw reject(`expected "${ch}"`, this.i);
    this.i++;
  }

  private expectKeyword(word: string): void {
    this.skipWsp();
    if (!this.keyword(word)) throw reject(`expected ${word}`, this.i);
  }

  // ---- grammar ----

  /** Whole `filter`, with optional leading and trailing WSP. */
  parseFilterText(): Filter {
    this.skipWsp();
    const filter = this.orExpr(1);
    this.skipWsp();
    if (this.i < this.text.length) throw reject("unexpected input", this.i);
    return filter;
  }

  /** Whole `tail` for a known path, with optional leading and trailing WSP. */
  /** The whole `tail` of a path, with an optional `COLLATE` clause before it (QS_VALUE_ORDER, SQL_COLLATE). */
  parseTailText(path: Path): Filter {
    this.skipWsp();
    const filter = this.tail(path, this.collate());
    this.skipWsp();
    if (this.i < this.text.length) throw reject("unexpected input", this.i);
    return filter;
  }

  // `depth` counts "(" and NOT levels (D20); checked during the descent, before the recursion gets deep.
  private orExpr(depth: number): Filter {
    checkDepth(depth);
    const first = this.andExpr(depth);
    const rest: Filter[] = [];
    for (;;) {
      this.skipWsp();
      if (!this.keyword("OR")) break;
      this.skipWsp();
      rest.push(this.andExpr(depth));
    }
    return rest.length === 0 ? first : or([first, ...rest]);
  }

  private andExpr(depth: number): Filter {
    const first = this.notExpr(depth);
    const rest: Filter[] = [];
    for (;;) {
      this.skipWsp();
      if (!this.keyword("AND")) break;
      this.skipWsp();
      rest.push(this.notExpr(depth));
    }
    return rest.length === 0 ? first : and([first, ...rest]);
  }

  // `not-expr = "NOT" not-expr / primary`: NOT chains, and each NOT counts for the depth (D20).
  private notExpr(depth: number): Filter {
    if (this.keyword("NOT")) {
      checkDepth(depth + 1);
      this.skipWsp();
      return not(this.notExpr(depth + 1));
    }
    return this.primary(depth);
  }

  private primary(depth: number): Filter {
    if (this.text[this.i] === "(") {
      this.i++;
      this.skipWsp();
      const inner = this.orExpr(depth + 1);
      this.expectChar(")");
      return inner;
    }
    const path = this.field();
    this.skipWsp();
    return this.tail(path, this.collate());
  }

  // SQL_COLLATE: `COLLATE string` between the field and its tail names the collation of the predicate.
  private collate(): string | undefined {
    if (!this.keyword("COLLATE")) return undefined;
    this.skipWsp();
    const name = this.string();
    if (name === "") throw reject("COLLATE needs a non-empty collation name", this.i);
    this.skipWsp();
    return name;
  }

  // field = sql-segment *( "." sql-segment ); sql-segment = name *index (PATH_INDEX, D36).
  private field(): PathElement[] {
    const path: PathElement[] = [];
    for (;;) {
      path.push(this.segment());
      while (this.text[this.i] === "[") {
        const read = readIndex(this.text, this.i); // a malformed index is PATH_DOT_NOTATION, like the path grammar (D32)
        path.push(read.index);
        this.i = read.end;
      }
      if (this.text[this.i] !== ".") return path;
      this.i++;
    }
  }

  private segment(): string {
    if (this.text[this.i] === '"') return this.quotedSegment();
    const start = this.i;
    while (isSegmentChar(this.code())) this.i++;
    if (this.i === start) throw reject("expected a field name", start);
    const segment = this.text.slice(start, this.i);
    // A plain segment equal to a keyword must be quoted (spec 3.1).
    if (KEYWORDS.has(asciiUpper(segment))) throw reject(`the keyword ${segment} must be quoted to be used as a field name`, start);
    return segment;
  }

  private quotedSegment(): string {
    const start = this.i;
    this.i++;
    let segment = "";
    for (;;) {
      if (this.i >= this.text.length) throw reject("unterminated quoted field name", start);
      const ch = this.text[this.i] as string;
      if (ch === '"') {
        if (this.text[this.i + 1] !== '"') break;
        segment += '"';
        this.i += 2;
      } else {
        segment += ch;
        this.i++;
      }
    }
    this.i++; // closing quote
    validateSegment(segment); // PATH_DOT_NOTATION, PATH_RESERVED_START: quoted segments follow spec 1.2
    return segment;
  }

  // `collation`: the `COLLATE` clause of the predicate (SQL_COLLATE), on every condition the tail builds.
  private tail(path: Path, collation?: string): Filter {
    const cond = (op: Operator, operand: unknown): Filter => condition(path, op, operand, this.options?.ecson, collation);
    const op = this.compOp();
    if (op !== undefined) {
      this.skipWsp();
      // Spec 3.2: `= NULL` is eq null, `!= NULL` and `<> NULL` are ne null; a range with NULL fails (ORDER_TYPES).
      return cond(op, this.literal());
    }
    if (this.keyword("IS")) {
      this.skipWsp();
      const negated = this.keyword("NOT");
      this.expectKeyword("NULL");
      return cond(negated ? "ne" : "eq", null);
    }
    const negated = this.keyword("NOT");
    if (negated) this.skipWsp();
    if (this.keyword("IN")) {
      this.expectChar("(");
      const items: unknown[] = [];
      for (;;) {
        this.skipWsp();
        items.push(this.literal());
        this.skipWsp();
        if (this.text[this.i] !== ",") break;
        this.i++;
      }
      this.expectChar(")");
      return cond(negated ? "nin" : "in", items);
    }
    if (this.keyword("BETWEEN")) {
      this.skipWsp();
      const low = this.literal();
      this.expectKeyword("AND");
      this.skipWsp();
      const high = this.literal();
      const range = and([cond("gte", low), cond("lte", high)]);
      return negated ? not(range) : range;
    }
    if (this.keyword("LIKE")) {
      this.skipWsp();
      const like = cond("like", this.string());
      return negated ? not(like) : like;
    }
    throw reject(negated ? "expected IN, BETWEEN or LIKE after NOT" : "expected an operator", this.i);
  }

  private compOp(): Operator | undefined {
    for (const [symbol, op] of COMP_OPS) {
      if (this.text.startsWith(symbol, this.i)) {
        this.i += symbol.length;
        return op;
      }
    }
    return undefined;
  }

  private literal(): unknown {
    const ch = this.text[this.i];
    if (ch === "'") return this.string();
    if (ch === "-" || isDigit(this.code())) return this.number();
    if (this.keyword("TRUE")) return true;
    if (this.keyword("FALSE")) return false;
    if (this.keyword("NULL")) return null;
    if (this.keyword("TIMESTAMP")) return this.typedLiteral("$date");
    if (this.keyword("DATE")) return this.typedLiteral("$plaindate");
    throw reject("expected a literal", this.i);
  }

  // SQL_TYPED_LITERALS: the literal is decoded as ECSON during parsing; an invalid value fails
  // (SQL_TYPED_LITERAL_INVALID).
  private typedLiteral(tag: "$date" | "$plaindate"): unknown {
    const at = this.i;
    if (!isSpace(this.code())) throw reject("a typed literal needs whitespace before its string", at); // grammar: "TIMESTAMP" ws string
    this.skipWsp();
    const value = this.string();
    const label = tag === "$date" ? "TIMESTAMP" : "DATE";
    let decoded: unknown;
    try {
      decoded = decodeOperand({ [tag]: value }, this.options?.ecson);
    } catch (error) {
      if (error instanceof UnQueryError && error.code === "JSON_OPERANDS_ECSON") {
        throw new UnQueryError("SQL_TYPED_LITERAL_INVALID", "syntax", `${label} literal is not valid: ${error.message}`);
      }
      throw error;
    }
    if (tag === "$date" && !(decoded instanceof Date && !Number.isNaN(decoded.getTime()))) {
      throw new UnQueryError("SQL_TYPED_LITERAL_INVALID", "syntax", `${label} literal is not a valid instant`);
    }
    return decoded;
  }

  // string = "'" *( %x20-26 / %x28-7E / "''" / non-ascii ) "'"
  private string(): string {
    const start = this.i;
    if (this.text[this.i] !== "'") throw reject("expected a string literal", start);
    this.i++;
    let value = "";
    for (;;) {
      if (this.i >= this.text.length) throw reject("unterminated string", start);
      const c = this.code();
      if (c === 0x27) {
        if (this.code(this.i + 1) !== 0x27) break;
        value += "'";
        this.i += 2;
        continue;
      }
      if (c < 0x20 || c === 0x7f) throw reject("control character in a string", this.i); // outside %x20-7E and non-ascii
      value += this.text[this.i];
      this.i++;
    }
    this.i++; // closing quote
    return value;
  }

  // number = [ "-" ] 1*DIGIT [ "." 1*DIGIT ] [ ( "e" / "E" ) [ "+" / "-" ] 1*DIGIT ]
  private number(): number {
    const start = this.i;
    if (this.code() === 0x2d) this.i++;
    this.digits();
    if (this.code() === 0x2e) {
      this.i++;
      this.digits();
    }
    if (this.code() === 0x65 || this.code() === 0x45) {
      this.i++;
      if (this.code() === 0x2b || this.code() === 0x2d) this.i++;
      this.digits();
    }
    const value = Number(this.text.slice(start, this.i));
    // D17: an overflow is an operand error like in the JSON syntax (D31), not a syntax rejection,
    // so the query string does not fall back to a string for `a=>1e999`.
    if (!Number.isFinite(value)) throw new UnQueryError("JSON_OPERANDS_ECSON", "operand", `number out of range (at position ${start})`);
    return value;
  }

  private digits(): void {
    const start = this.i;
    while (isDigit(this.code())) this.i++;
    if (this.i === start) throw reject("expected a digit", start);
  }
}

/** Parses an SQL syntax filter (rule `filter`, SQL_PARSE) into the abstract model; failures are SQL_REJECT. */
export function parseSqlFilter(text: string, options?: ParseOptions): Filter {
  return finalizeFilter(new SqlParser(text, options).parseFilterText(), options);
}

/**
 * Parses an SQL `tail` (operator and operands) for a field path that is already known (rule `tail`).
 * Used by the query string parser (D19), where the key carries the path. `options` is optional.
 */
export function parseSqlTail(path: Path, text: string, options?: ParseOptions): Filter {
  return finalizeFilter(new SqlParser(text, options).parseTailText(path), options);
}
