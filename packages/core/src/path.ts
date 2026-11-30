import { UnQueryError } from "./errors.ts";

const DOT = ".";
const DQUOTE = '"';
const LBRACKET = "[";
const RBRACKET = "]";

/** A path element: a field name, or an array index (PATH_INDEX) applied to the element before it. */
export type PathElement = string | number;

/** A field path in the model (D05, D36): the first element is a field name; a number is an index `[n]`. */
export type Path = readonly PathElement[];

function syntax(message: string): UnQueryError {
  return new UnQueryError("PATH_DOT_NOTATION", "syntax", message);
}

// Characters of the ABNF segments: %x20-10FFFF minus DQUOTE (and ".", "[", "]" in plain segments).
// Control characters (< 0x20) are excluded; DEL and above are allowed (spec 1.2).
function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 0x20) return true;
  return false;
}

/** Validates a field name segment (already unquoted): PATH_DOT_NOTATION and PATH_RESERVED_START. */
export function validateSegment(segment: string): void {
  if (segment.length === 0) throw syntax("empty path segment");
  // S21: the ABNF ranges literally include U+D800-DFFF; we admit Unicode scalar values only,
  // so lone UTF-16 surrogates are rejected.
  if (!segment.isWellFormed()) throw syntax("path segment is not a valid Unicode string");
  if (hasControl(segment)) throw syntax("path segment contains a control character");
  const first = segment[0];
  if (first === "$" || first === "@") {
    throw new UnQueryError("PATH_RESERVED_START", "syntax", `path segment must not start with "${first}"`);
  }
}

/** PATH_INDEX, D36: an index is a non-negative safe integer (S28: larger indexes are rejected). */
export function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Validates the elements of a model path (D36): names follow `validateSegment`, numbers are indexes,
 * and the first element is a name. `allowEmpty` admits `[]`, the array element itself inside
 * `elemMatch` (ELEM_MATCH, D37).
 */
export function validatePath(path: unknown, allowEmpty = false): void {
  if (!Array.isArray(path) || (path.length === 0 && !allowEmpty)) throw syntax("a field path needs at least one segment");
  path.forEach((element: unknown, i) => {
    if (typeof element === "string") validateSegment(element);
    else if (typeof element !== "number") throw syntax("path elements must be field names (strings) or indexes (numbers)");
    else if (i === 0) throw syntax("a field path must start with a field name, not an index");
    else if (!isIndex(element)) throw syntax("an index must be a non-negative safe integer");
  });
}

/**
 * Reads `index = "[" ( "0" / %x31-39 *DIGIT ) "]"` at `text[at]` (which is "["). Returns the index and
 * the position after "]". Shared with the SQL parser (spec 3.1).
 */
export function readIndex(text: string, at: number): { index: number; end: number } {
  let end = at + 1;
  while (end < text.length && text.charCodeAt(end) >= 0x30 && text.charCodeAt(end) <= 0x39) end++;
  const digits = text.slice(at + 1, end);
  if (digits === "" || text[end] !== RBRACKET) throw syntax("an index must be written [n], with n a non-negative integer");
  if (digits.length > 1 && digits[0] === "0") throw syntax("an index must not have leading zeros");
  const index = Number(digits);
  // S28: the grammar has no upper bound; an index beyond 2^53 - 1 cannot be represented exactly.
  if (!Number.isSafeInteger(index)) throw syntax(`index ${digits} is larger than ${Number.MAX_SAFE_INTEGER}`);
  return { index, end: end + 1 };
}

/** Parses a field path (grammar of spec 1.2) into its names and indexes (D36). */
export function parsePath(text: string): PathElement[] {
  // S21: lone surrogates are rejected; a trailing dot is an empty segment and is rejected too.
  if (!text.isWellFormed()) throw syntax("path is not a valid Unicode string");
  const path: PathElement[] = [];
  let i = 0;
  for (;;) {
    let segment = "";
    if (text[i] === DQUOTE) {
      i++;
      for (;;) {
        if (i >= text.length) throw syntax("unterminated quoted path segment");
        if (text[i] === DQUOTE) {
          if (text[i + 1] !== DQUOTE) break;
          segment += DQUOTE;
          i += 2;
        } else {
          segment += text[i];
          i++;
        }
      }
      i++; // closing quote
    } else {
      const start = i;
      while (i < text.length && text[i] !== DOT && text[i] !== LBRACKET) {
        if (text[i] === DQUOTE) throw syntax("quote inside a plain path segment");
        // PATH_DOT_NOTATION: "[" and "]" are reserved in plain segments.
        if (text[i] === RBRACKET) throw syntax('"]" outside an index; quote the segment to use it in a name');
        i++;
      }
      segment = text.slice(start, i);
    }
    validateSegment(segment);
    path.push(segment);
    while (text[i] === LBRACKET) {
      const { index, end } = readIndex(text, i);
      path.push(index);
      i = end;
    }
    if (i >= text.length) return path;
    if (text[i] !== DOT) throw syntax("unexpected character after a path segment");
    i++; // separator; a trailing dot leaves an empty segment, rejected above
  }
}

const needsQuotes = (segment: string): boolean => [DOT, DQUOTE, LBRACKET, RBRACKET].some((c) => segment.includes(c));

/** Formats a path: names plain when possible, quoted (with `""` doubling) otherwise; indexes as `[n]`. */
export function formatPath(path: Path): string {
  if (path.length === 0) throw syntax("empty path");
  validatePath(path);
  let text = "";
  for (const element of path) {
    if (typeof element === "number") {
      text += `${LBRACKET}${element}${RBRACKET}`;
      continue;
    }
    if (text !== "") text += DOT;
    text += needsQuotes(element) ? DQUOTE + element.replaceAll(DQUOTE, DQUOTE + DQUOTE) + DQUOTE : element;
  }
  return text;
}
