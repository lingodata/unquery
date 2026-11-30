import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPath, parsePath } from "@unquery/core";
import { validateSegment } from "../src/path.ts";
import { assertCode } from "./helpers.ts";

test("plain segments", () => assert.deepEqual(parsePath("address.city"), ["address", "city"]));
test("spaces are plain", () => assert.deepEqual(parsePath("Customer name"), ["Customer name"]));
test("quoted segment keeps dot", () => assert.deepEqual(parsePath('order."Total.value"'), ["order", "Total.value"]));
test("doubled quote", () => assert.deepEqual(parsePath('"a""b"'), ['a"b']));
test("empty segment rejected", () => { assertCode(() => parsePath("a..b"), "PATH_DOT_NOTATION", "syntax"); });
test("control character rejected", () => { assertCode(() => parsePath("a\u0001"), "PATH_DOT_NOTATION"); });
test("unterminated quote rejected", () => { assertCode(() => parsePath('"abc'), "PATH_DOT_NOTATION"); });
test("$ start rejected after unquoting", () => { assertCode(() => parsePath('a."$b"'), "PATH_RESERVED_START", "syntax"); });
test("@ start rejected", () => { assertCode(() => parsePath("@x"), "PATH_RESERVED_START"); });
test("formatPath round trip", () => assert.equal(formatPath(["order", "Total.value", 'a"b']), 'order."Total.value"."a""b"'));

test("empty text, leading and trailing dots rejected", () => {
  for (const text of ["", ".a", "a.", "."]) assertCode(() => parsePath(text), "PATH_DOT_NOTATION");
});
test("empty quoted segment rejected", () => {
  for (const text of ['""', 'a.""']) assertCode(() => parsePath(text), "PATH_DOT_NOTATION");
});
test("quote inside plain segment rejected", () => { assertCode(() => parsePath('a"b'), "PATH_DOT_NOTATION"); });
test("text after closing quote rejected", () => { assertCode(() => parsePath('"a"b'), "PATH_DOT_NOTATION"); });
test("control character inside quoted segment rejected", () => { assertCode(() => parsePath('"a\tb"'), "PATH_DOT_NOTATION"); });
test("quoted segment of only a quote", () => assert.deepEqual(parsePath('""""'), ['"']));
test("slash, unicode, DEL and astral characters are plain", () => {
  assert.deepEqual(parsePath("a/b.preço.R$"), ["a/b", "preço", "R$"]);
  assert.deepEqual(parsePath("a\u007f.😀"), ["a\u007f", "😀"]);
});
test("lone surrogates rejected", () => {
  for (const text of ["a\ud800", "\udc00b", '"a\ud800"']) assertCode(() => parsePath(text), "PATH_DOT_NOTATION");
});
test("$ and @ allowed after the first character", () => assert.deepEqual(parsePath("a$.b@"), ["a$", "b@"]));
test("reserved start in quoted segment rejected", () => { assertCode(() => parsePath('"@a"'), "PATH_RESERVED_START"); });
test("digits-only segment", () => assert.deepEqual(parsePath("items.0"), ["items", "0"]));

test("validateSegment", () => {
  validateSegment("a.b");
  validateSegment('a"b');
  assertCode(() => validateSegment(""), "PATH_DOT_NOTATION");
  assertCode(() => validateSegment("a\u0000"), "PATH_DOT_NOTATION");
  assertCode(() => validateSegment("$a"), "PATH_RESERVED_START");
  assertCode(() => validateSegment("\ud800"), "PATH_DOT_NOTATION");
});
test("formatPath validates and round trips", () => {
  assert.equal(formatPath(["a", "b c", "0"]), "a.b c.0");
  assertCode(() => formatPath([]), "PATH_DOT_NOTATION");
  assertCode(() => formatPath(["$x"]), "PATH_RESERVED_START");
  for (const segments of [["a"], ["a.b", "c"], ['"'], ["x", 'q"r.s']]) assert.deepEqual(parsePath(formatPath(segments)), segments);
});
