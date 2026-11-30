// `like` patterns (OPS_CORE, LIKE_ESCAPE, D13): `%` any sequence, `_` one code point, `\` escapes.

/** Token for `%`: any sequence of code points. */
export const LIKE_ANY = -1;
/** Token for `_`: exactly one code point. */
export const LIKE_ONE = -2;

const PERCENT = 0x25;
const UNDERSCORE = 0x5f;
const BACKSLASH = 0x5c;

/**
 * Tokens of a `like` pattern: `LIKE_ANY`, `LIKE_ONE` or the code point of a literal character.
 * LIKE_ESCAPE: `\` followed by `%`, `_` or `\` is that character as a literal; a `\` followed by any
 * other character, or at the end, makes the pattern invalid (`undefined`).
 */
export function likeTokens(pattern: string): number[] | undefined {
  const tokens: number[] = [];
  let escaped = false;
  for (const ch of pattern) {
    const c = ch.codePointAt(0) as number;
    if (escaped) {
      if (c !== PERCENT && c !== UNDERSCORE && c !== BACKSLASH) return undefined;
      tokens.push(c);
      escaped = false;
    } else if (c === BACKSLASH) {
      escaped = true;
    } else {
      tokens.push(c === PERCENT ? LIKE_ANY : c === UNDERSCORE ? LIKE_ONE : c);
    }
  }
  return escaped ? undefined : tokens;
}
