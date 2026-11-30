import assert from "node:assert/strict";
import { test } from "node:test";
import {
  and,
  assertSupported,
  condition,
  CORE_OPERATORS,
  evaluatorOperators,
  forEachCondition,
  nor,
  not,
  OPERATOR_SETS,
  or,
  type Condition,
} from "@unquery/core";
import { assertCode } from "./helpers.ts";

const point = { type: "Point", coordinates: [-46.6333, -23.5505] };
const nearOperand = { point, maxDistance: 2000 };
const square = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };

test("builders return frozen D05 shapes", () => {
  const c = condition(["a", "b"], "gt", 1);
  assert.deepEqual(c, { type: "condition", path: ["a", "b"], op: "gt", operand: 1 });
  assert.ok(Object.isFrozen(c) && Object.isFrozen(c.path));
  const l = and([c]);
  assert.deepEqual(l, { type: "and", filters: [c] });
  assert.ok(Object.isFrozen(l) && Object.isFrozen(l.filters));
  assert.deepEqual(or([c]).type, "or");
  assert.deepEqual(nor([c]).type, "nor");
  assert.deepEqual(not(c), { type: "not", filter: c });
});
test("builders copy their inputs", () => {
  const path = ["a"];
  const c = condition(path, "eq", 1);
  path.push("b");
  assert.deepEqual(c.path, ["a"]);
});
test("operator sets", () => {
  assert.deepEqual([...CORE_OPERATORS], ["eq", "ne", "gt", "gte", "lt", "lte", "in", "nin", "exists", "like"]);
  assert.deepEqual(OPERATOR_SETS.Array, ["all", "size", "elemMatch"]);
  assert.deepEqual(OPERATOR_SETS.Regex, ["regex"]);
  assert.deepEqual(OPERATOR_SETS.Geospatial, ["geoWithin", "geoIntersects", "near"]);
});
test("path segments are validated", () => {
  assertCode(() => condition([], "eq", 1), "PATH_DOT_NOTATION", "syntax");
  assertCode(() => condition(["a", ""], "eq", 1), "PATH_DOT_NOTATION", "syntax");
  assertCode(() => condition(["$a"], "eq", 1), "PATH_RESERVED_START", "syntax");
});
test("unknown operator fails", () => void assertCode(() => condition(["a"], "foo" as never, 1), "OPS_UNSUPPORTED_FAIL", "unsupported"));
test("range operand must be orderable", () => void assertCode(() => condition(["a"], "gt", null), "ORDER_TYPES", "operand"));
test("range operand rejects booleans, NaN, invalid dates, arrays, objects", () => {
  for (const v of [true, NaN, new Date(NaN), [1], {}]) assertCode(() => condition(["a"], "lte", v), "ORDER_TYPES", "operand");
});
test("in and nin need arrays, possibly empty", () => {
  assertCode(() => condition(["a"], "in", 1), "OPS_CORE", "operand");
  assertCode(() => condition(["a"], "nin", "x"), "OPS_CORE", "operand");
  condition(["a"], "in", []);
  condition(["a"], "nin", []);
});
test("exists operand must be boolean", () => void assertCode(() => condition(["a"], "exists", 1), "OPS_CORE", "operand"));
test("like operand must be a string", () => void assertCode(() => condition(["a"], "like", 1), "OPS_CORE", "operand"));
test("all operand must be a non-empty array", () => {
  assertCode(() => condition(["a"], "all", []), "OPS_SETS", "operand");
  assertCode(() => condition(["a"], "all", "x"), "OPS_SETS", "operand");
});
test("size operand must be a non-negative integer", () => {
  for (const v of [-1, 1.5, "2", 2n, NaN]) assertCode(() => condition(["a"], "size", v), "OPS_SETS", "operand");
  condition(["a"], "size", 0);
});
test("regex operand must compile", () => void assertCode(() => condition(["a"], "regex", "("), "OPS_SETS", "operand"));
test("regex operand is a string or a RegExp", () => {
  assertCode(() => condition(["a"], "regex", 1), "OPS_SETS", "operand");
  condition(["a"], "regex", /a/giy);
});
test("eq and ne accept any value", () => {
  for (const v of [null, undefined, [1], { a: 1 }, NaN, true]) {
    condition(["a"], "eq", v);
    condition(["a"], "ne", v);
  }
});
test("near requires maxDistance", () =>
  void assertCode(() => condition(["a"], "near", { point: { type: "Point", coordinates: [0, 0] } }), "GEO_GEOJSON", "operand"));
test("near operand shape", () => {
  condition(["a"], "near", nearOperand);
  condition(["a"], "near", { ...nearOperand, minDistance: 10 });
  for (const bad of [
    { ...nearOperand, extra: 1 },
    { ...nearOperand, maxDistance: -1 },
    { ...nearOperand, maxDistance: Infinity },
    { ...nearOperand, minDistance: "1" },
    { point: square, maxDistance: 1 },
    null,
  ]) assertCode(() => condition(["a"], "near", bad), "GEO_GEOJSON", "operand");
});
test("geoWithin needs a Polygon or MultiPolygon", () => {
  condition(["a"], "geoWithin", square);
  condition(["a"], "geoWithin", { type: "MultiPolygon", coordinates: [square.coordinates] });
  assertCode(() => condition(["a"], "geoWithin", point), "GEO_GEOJSON", "operand");
});
test("geoIntersects accepts any geometry", () => {
  for (const g of [
    point,
    { type: "Point", coordinates: [1, 2, 300] },
    { type: "MultiPoint", coordinates: [[0, 0], [1, 1]] },
    { type: "LineString", coordinates: [[0, 0], [1, 1]] },
    { type: "MultiLineString", coordinates: [[[0, 0], [1, 1]]] },
    square,
    { type: "MultiPolygon", coordinates: [square.coordinates] },
    { type: "GeometryCollection", geometries: [point, square] },
  ]) condition(["a"], "geoIntersects", g);
});
test("invalid GeoJSON rejected", () => {
  for (const g of [
    { type: "Point", coordinates: [181, 0] },
    { type: "Point", coordinates: [0, -91] },
    { type: "Point", coordinates: [0] },
    { type: "Point", coordinates: [0, 0, 0, 0] },
    { type: "Point", coordinates: [0, NaN] },
    { type: "Point", coordinates: ["0", 0] },
    { type: "LineString", coordinates: [[0, 0]] },
    { type: "Polygon", coordinates: [[[0, 0], [1, 0], [0, 1]]] },
    { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] },
    { type: "Feature", geometry: point },
    { type: "Point" },
    "Point",
  ]) assertCode(() => condition(["a"], "geoIntersects", g), "GEO_GEOJSON", "operand");
});
test("empty geometries fail (GEO_GEOJSON_EMPTY)", () => {
  for (const g of [
    { type: "Point", coordinates: [] },
    { type: "Polygon", coordinates: [] },
    { type: "MultiPoint", coordinates: [], bbox: [0, 0, 1, 1] },
    { type: "GeometryCollection", geometries: [] },
    { type: "GeometryCollection", geometries: [{ type: "LineString", coordinates: [] }] },
  ]) assertCode(() => condition(["a"], "geoIntersects", g), "GEO_GEOJSON_EMPTY", "operand");
  assertCode(() => condition(["a"], "geoWithin", { type: "Polygon", coordinates: [] }), "GEO_GEOJSON_EMPTY", "operand");
  assertCode(() => condition(["a"], "near", { point: { type: "Point", coordinates: [] }, maxDistance: 1 }), "GEO_GEOJSON_EMPTY", "operand");
});
test("undefined inside an operand fails, except as an element of the in/nin list (NULL_UNDEFINED_IN_OPERAND)", () => {
  for (const [op, operand] of [
    ["eq", [1, undefined]],
    ["eq", { a: undefined }],
    ["ne", [[undefined]]],
    ["in", [[1, undefined]]],
    ["nin", [{ a: undefined }]],
    ["all", [undefined]],
    // S36: $set and $map operands too.
    ["eq", new Set([1, undefined])],
    ["eq", new Map([[undefined, 1]])],
    ["eq", new Map([["k", undefined]])],
    ["in", [new Set([undefined])]],
    ["eq", [new Map([["k", [undefined]]])]],
  ] as const) assertCode(() => condition(["a"], op, operand), "NULL_UNDEFINED_IN_OPERAND", "operand");
  condition(["a"], "eq", undefined);
  condition(["a"], "ne", undefined);
  condition(["a"], "in", [undefined, null]);
  condition(["a"], "nin", [undefined]);
});
test("GeoJSON bbox and foreign members are accepted and ignored (GEO_GEOJSON_MEMBERS)", () => {
  const g = { type: "Point", coordinates: [0, 0], bbox: [0, 0, 0, 0], title: "x" };
  assert.equal(condition(["a"], "geoIntersects", g).operand, g);
  condition(["a"], "geoIntersects", { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [1, 1], id: 7 }], bbox: [1, 1, 1, 1] });
  condition(["a"], "near", { point: { type: "Point", coordinates: [0, 0], crs: null }, maxDistance: 1 });
});
test("forEachCondition visits every condition in order", () => {
  const a = condition(["a"], "eq", 1);
  const b = condition(["b"], "eq", 2);
  const c = condition(["c"], "eq", 3);
  const seen: Condition[] = [];
  forEachCondition(and([a, or([b, not(nor([c]))])]), (x) => seen.push(x));
  assert.deepEqual(seen, [a, b, c]);
});
test("unsupported operator fails", () =>
  void assertCode(() => assertSupported(condition(["a"], "near", nearOperand), evaluatorOperators, "evaluator"), "OPS_UNSUPPORTED_FAIL"));
test("unsupported error names operator and implementation", () => {
  const error = assertCode(
    () => assertSupported(and([condition(["a"], "eq", 1), condition(["loc"], "geoWithin", square)]), CORE_OPERATORS, "my-impl"),
    "OPS_UNSUPPORTED_FAIL",
    "unsupported",
  );
  assert.match(error.message, /geoWithin/);
  assert.match(error.message, /my-impl/);
  assert.deepEqual(error.path, ["loc"]);
});
test("supported operators pass", () => assertSupported(condition(["a"], "regex", "x"), evaluatorOperators, "evaluator"));
