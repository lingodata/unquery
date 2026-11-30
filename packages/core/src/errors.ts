// D09: errors carry the violated rule code and a category.
import type { Path } from "./path.ts";

export type ErrorCategory = "syntax" | "operand" | "unsupported" | "limit" | "access" | "translation";

export class UnQueryError extends Error {
  readonly code: string;
  readonly category: ErrorCategory;
  readonly path: Path | undefined;

  constructor(code: string, category: ErrorCategory, message: string, path?: Path) {
    super(message);
    this.name = "UnQueryError";
    this.code = code;
    this.category = category;
    this.path = path;
  }
}
