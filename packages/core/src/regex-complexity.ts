// Complexity of a regular expression (SEC_LIMITS, D65): an upper bound on how much a backtracking engine can
// retry, read from the structure of the pattern without compiling it. The same reading serves the evaluator
// (ECMAScript) and the providers that pass the pattern to their data source (PCRE2, POSIX ARE), so where the
// dialects read a construct differently it takes the reading that counts more.

/**
 * Default of `Limits.maxRegexComplexity` (D65): applied by the parsers and by every consumer of a filter
 * (`createMatcher`, the translators) when the caller sets no other value.
 */
export const DEFAULT_MAX_REGEX_COMPLEXITY = 2;

interface Atom {
  /** Complexity of the atom (D65). */
  complexity: number;
  /** The atom holds an alternation or a variable quantifier: repeating it multiplies the ways to match. */
  branching: boolean;
}

interface Frame {
  /** Largest complexity of the finished alternatives of the group. */
  best: number;
  /** Sum of the committed atoms of the current alternative. */
  sum: number;
  branching: boolean;
  /** Last atom of the current alternative, which a quantifier may still change. */
  last: Atom | undefined;
}

const LITERAL: Atom = { complexity: 0, branching: false };
// `{n}`, `{n,}`, `{n,m}` and PCRE2's `{,m}`, with the spaces PCRE2 10.43 accepts inside the braces.
const QUANTIFIER = /^\{\s*(\d*)\s*(?:(,)\s*(\d*)\s*)?\}/;
const PROPERTY = /^\{[A-Za-z_][A-Za-z0-9_=]*\}/;
const HEX_BRACES = /^\{[0-9A-Fa-f]+\}/;

function commit(frame: Frame): void {
  if (frame.last === undefined) return;
  frame.sum += frame.last.complexity;
  if (frame.last.branching) frame.branching = true;
  frame.last = undefined;
}

function close(frame: Frame): Atom {
  commit(frame);
  return { complexity: Math.max(frame.best, frame.sum), branching: frame.branching };
}

function quantify(atom: Atom, min: number, max: number): Atom {
  const variable = min !== max;
  // `?`, `{0,1}`, `{1}`: at most one copy, so the atom keeps its own complexity.
  if (max <= 1) return { complexity: atom.complexity, branching: atom.branching || variable };
  // A repetition of something that can match in more than one way: the ways multiply with each copy (nested
  // quantifiers, `(a|aa)+`, `(.*a){30}`), exponential or of a degree as large as the count.
  if (atom.branching) return { complexity: Infinity, branching: true };
  return { complexity: variable ? 1 : 0, branching: variable };
}

/**
 * The complexity of a regular expression `source` (D65). A quantifier is repeating when its maximum is more than
 * one and variable when its minimum and maximum differ. A variable repeating quantifier counts 1; a sequence adds
 * the counts of its items and an alternation takes its largest alternative; a repeating quantifier applied to a
 * group that holds an alternation or a variable quantifier, a backreference and a subroutine call or recursion
 * are unbounded (`Infinity`). Malformed patterns are read as far as possible and never throw: compiling them
 * fails later, where it did before.
 */
export function regexComplexity(source: string): number {
  const stack: Frame[] = [{ best: 0, sum: 0, branching: false, last: undefined }];
  const top = (): Frame => stack[stack.length - 1] as Frame;
  const atom = (value: Atom): void => {
    const frame = top();
    commit(frame);
    frame.last = value;
  };
  let i = 0;
  while (i < source.length) {
    const ch = source[i] as string;
    if (ch === "\\") {
      const next = source[i + 1];
      if (next === undefined) {
        atom(LITERAL);
        i++;
        continue;
      }
      // Backreferences (`\1`, `\k<name>`, PCRE2's `\g{1}` and `\g<name>` subroutine calls).
      if (next >= "1" && next <= "9") return Infinity;
      if (next === "k" && "<'{".includes(source[i + 2] ?? "")) return Infinity;
      if (next === "g" && /^[{<'0-9+-]/.test(source[i + 2] ?? "")) return Infinity;
      let length = 2;
      // `\p{Name}` and `\u{hex}` are one atom; `\p{1,}` without the `u` flag is `p` repeated, so it is not.
      if ((next === "p" || next === "P") && PROPERTY.test(source.slice(i + 2))) length += (PROPERTY.exec(source.slice(i + 2)) as RegExpExecArray)[0].length;
      else if ((next === "u" || next === "x") && HEX_BRACES.test(source.slice(i + 2))) length += (HEX_BRACES.exec(source.slice(i + 2)) as RegExpExecArray)[0].length;
      atom(LITERAL);
      i += length;
      continue;
    }
    if (ch === "[") {
      // A bracket expression is one atom. It ends at the first `]` that is not escaped, even right after `[` or
      // `[^`, where PCRE2 and POSIX read a literal `]`: the shorter reading leaves more of the pattern to count.
      let j = i + 1;
      while (j < source.length && source[j] !== "]") j += source[j] === "\\" ? 2 : 1;
      atom(LITERAL);
      i = j + 1;
      continue;
    }
    if (ch === "(") {
      if (source[i + 1] === "?") {
        const after = source[i + 2] ?? "";
        // `(?#...)` is a comment (PCRE2, POSIX ARE); ECMAScript rejects it.
        if (after === "#") {
          const end = source.indexOf(")", i + 3);
          i = end === -1 ? source.length : end + 1;
          continue;
        }
        // Recursion and subroutine calls (`(?R)`, `(?1)`, `(?+1)`, `(?-1)`, `(?&name)`, `(?P>name)`) and the
        // backreference `(?P=name)`.
        if (/^(?:R|[0-9]|[+-][0-9]|&|P>|P=)/.test(source.slice(i + 2))) return Infinity;
      }
      commit(top());
      stack.push({ best: 0, sum: 0, branching: false, last: undefined });
      i++;
      continue;
    }
    if (ch === ")") {
      if (stack.length > 1) {
        const group = close(stack.pop() as Frame);
        top().last = group;
      } else {
        atom(LITERAL); // unbalanced: the engine rejects it
      }
      i++;
      continue;
    }
    if (ch === "|") {
      const frame = top();
      commit(frame);
      frame.best = Math.max(frame.best, frame.sum);
      frame.sum = 0;
      frame.branching = true;
      i++;
      continue;
    }
    let min: number | undefined;
    let max = 0;
    let length = 1;
    if (ch === "*") [min, max] = [0, Infinity];
    else if (ch === "+") [min, max] = [1, Infinity];
    else if (ch === "?") [min, max] = [0, 1];
    else if (ch === "{") {
      const match = QUANTIFIER.exec(source.slice(i));
      if (match !== null && (match[1] !== "" || (match[3] ?? "") !== "")) {
        min = match[1] === "" ? 0 : Number(match[1]);
        max = match[2] === undefined ? min : match[3] === "" || match[3] === undefined ? Infinity : Number(match[3]);
        length = match[0].length;
      }
    }
    if (min === undefined) {
      atom(LITERAL);
      i++;
      continue;
    }
    i += length;
    // A lazy `?` or possessive `+` right after a quantifier does not repeat anything again.
    if (source[i] === "?" || source[i] === "+") i++;
    const frame = top();
    // A quantifier with nothing before it (`(*VERB)`, `(?:` read char by char) is the engine's to reject.
    if (frame.last !== undefined) frame.last = quantify(frame.last, min, max);
  }
  // Unclosed groups (the engine rejects them) close at the end.
  while (stack.length > 1) {
    const group = close(stack.pop() as Frame);
    top().last = group;
  }
  return close(stack[0] as Frame).complexity;
}
