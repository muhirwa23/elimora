import { describe, expect, it } from "vitest";
import { labOutputMatches, labValuesMatch } from "../src/components/study/labs/labCompare";

// labValuesMatch(shown, text, expect): shown is the value as JSON (Python json.dumps / JS JSON.stringify), text as the
// language prints it (str() / String()).
describe("code lab: a right answer is never marked wrong", () => {
  it("numbers, including float noise and 2 vs 2.0", () => {
    expect(labValuesMatch("5", "5", "5")).toBe(true);
    expect(labValuesMatch("0.30000000000000004", "0.30000000000000004", "0.3")).toBe(true);
    expect(labValuesMatch("2.0", "2.0", "2")).toBe(true);
    expect(labValuesMatch("6", "6", "5")).toBe(false);
  });
  it("strings with or without quotes", () => {
    expect(labValuesMatch('"hello"', "hello", '"hello"')).toBe(true);
    expect(labValuesMatch('"hello"', "hello", "hello")).toBe(true);
    expect(labValuesMatch('"hello"', "hello", "'hello'")).toBe(true);
    expect(labValuesMatch('"hello"', "hello", "Hello")).toBe(false);
    expect(labValuesMatch('"hello world"', "hello world", "helloworld")).toBe(false);
  });
  it("booleans and None in Python's and JSON's spelling", () => {
    expect(labValuesMatch("true", "True", "True")).toBe(true);
    expect(labValuesMatch("true", "True", "true")).toBe(true);
    expect(labValuesMatch("null", "None", "None")).toBe(true);
    expect(labValuesMatch("false", "False", "true")).toBe(false);
  });
  it("lists, tuples and dicts with other spacing or quotes", () => {
    expect(labValuesMatch("[1, 2, 3]", "[1, 2, 3]", "[1,2,3]")).toBe(true);
    expect(labValuesMatch("[1, 2]", "(1, 2)", "(1, 2)")).toBe(true);
    expect(labValuesMatch("[1, 2]", "(1, 2)", "(1,2)")).toBe(true);
    expect(labValuesMatch('{"a": 1}', "{'a': 1}", "{'a': 1}")).toBe(true);
    expect(labValuesMatch('["a", "b"]', "['a', 'b']", "['a', 'b']")).toBe(true);
    expect(labValuesMatch("[True, False]", "[True, False]", "[true, false]")).toBe(true);
    expect(labValuesMatch("[1, 2]", "[1, 2]", "[2, 1]")).toBe(false);
  });
  it("printed output: line ends, trailing spaces, and a heading line before it", () => {
    expect(labOutputMatches("Hello, world", "Hello, world")).toBe(true);
    expect(labOutputMatches("Hello, world  \r\n", "Hello, world")).toBe(true);
    expect(labOutputMatches("Total cost:\n97000", "97000")).toBe(true);
    expect(labOutputMatches("\n1\n2\n3\n\n", "1\n2\n3")).toBe(true);
    expect(labOutputMatches("3.1400000", "3.14")).toBe(true);
    expect(labOutputMatches("Hello", "Goodbye")).toBe(false);
    expect(labOutputMatches("", "x")).toBe(false);
  });
});

describe("code lab: a wrong answer is never marked right", () => {
  it("printed output must be the whole output, not lines somewhere inside it", () => {
    const oneTo1000 = Array.from({ length: 1000 }, (_, i) => String(i + 1)).join("\n");
    expect(labOutputMatches(oneTo1000, "42")).toBe(false);
    expect(labOutputMatches("Total cost:\n97000\nDone", "97000")).toBe(false);
    expect(labOutputMatches("a\nb\n97000", "97000")).toBe(false); // more than one line before it
    expect(labOutputMatches("1\n2\n3\n4", "1\n2\n3")).toBe(false);
    expect(labOutputMatches("3.14\n2.71", "2.71")).toBe(true); // one line before is allowed...
    expect(labOutputMatches("1\n3.14\n2.71", "2.71")).toBe(false); // ...but not two
  });
  it("spaces inside a string count", () => {
    expect(labValuesMatch('["hello world"]', "['hello world']", "['helloworld']")).toBe(false);
    expect(labValuesMatch('["helloworld"]', "['helloworld']", "['hello world']")).toBe(false);
    expect(labValuesMatch('["hello world"]', "['hello world']", "['hello world']")).toBe(true);
    expect(labValuesMatch('["hello world"]', "['hello world']", '["hello world"]')).toBe(true);
    expect(labValuesMatch('{"a b": 1}', "{'a b': 1}", "{'ab': 1}")).toBe(false);
    expect(labValuesMatch('["True"]', "['True']", "[True]")).toBe(false); // the word inside a string is not the boolean
    expect(labValuesMatch("[[1, 2], [3, 4]]", "((1, 2), (3, 4))", "((1, 2), (3, 4))")).toBe(true);
  });
  it("a number is not the string the test expects", () => {
    // Python: json.dumps(5) is 5, json.dumps("5") is "5"; JavaScript's worker passes JSON.stringify for strings too.
    expect(labValuesMatch("5", "5", '"5"')).toBe(false);
    expect(labValuesMatch("5", "5", "'5'")).toBe(false);
    expect(labValuesMatch('"5"', "5", '"5"')).toBe(true);
    expect(labValuesMatch('"5"', "5", "'5'")).toBe(true);
    expect(labValuesMatch("true", "True", '"True"')).toBe(false);
    expect(labValuesMatch('"Hello, Ana"', "Hello, Ana", '"Hello, Ana"')).toBe(true);
    expect(labValuesMatch('"it\'s"', "it's", "'it\\'s'")).toBe(true);
    expect(labValuesMatch('"hello "', "hello ", '"hello"')).toBe(false);
  });
  it("is self-contained, so it can run inside the locked-off box", () => {
    // The workers get these functions' source text: they must not use anything from outside.
    const same = new Function(`return (${labValuesMatch.toString()})`)();
    const printed = new Function(`return (${labOutputMatches.toString()})`)();
    expect(same('"hi"', "hi", "'hi'")).toBe(true);
    expect(printed("a\nb", "b")).toBe(true);
  });
});
