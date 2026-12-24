import { describe, expect, test } from "bun:test";
import { appendResult, CalcError, evaluate, evaluateLines, evaluateText, formatResult, KNOWN_NAMES, tokenize } from "./calc";

const calc = (source: string) => formatResult(evaluate(source));

describe("evaluate", () => {
  test("precedence and associativity", () => {
    expect(calc("1 + 2 * 3")).toBe("7");
    expect(calc("(1 + 2) * 3")).toBe("9");
    expect(calc("2 ^ 3 ^ 2")).toBe("512");
    expect(calc("-2 ^ 2")).toBe("-4");
    expect(calc("2 ^ -1")).toBe("0.5");
    expect(calc("10 - 4 - 3")).toBe("3");
    expect(calc("+5 - -5")).toBe("10");
    expect(calc("2 ** 10")).toBe("1024");
  });
  test("unicode operators, hex, scientific, decimals", () => {
    expect(calc("6 × 7 ÷ 2 − 1")).toBe("20");
    expect(calc("3 · 3")).toBe("9");
    expect(calc("0xff + 1e3 + .5")).toBe("1255.5");
  });
  test("percent and remainder", () => {
    expect(calc("50%")).toBe("0.5");
    expect(calc("200 + 10%")).toBe("200.1");
    expect(calc("(1+1)% * 100")).toBe("2");
    expect(calc("10 % 3")).toBe("1");
    expect(calc("10%3")).toBe("1");
    expect(calc("10%(4)")).toBe("2");
  });
  test("constants, functions, factorial, implicit multiplication", () => {
    expect(calc("2pi")).toBe(calc("2 * pi"));
    expect(calc("3(4)")).toBe("12");
    expect(calc("sqrt(16) + cbrt(27) + abs(-1)")).toBe("8");
    expect(calc("round(2.5) + floor(2.7) + ceil(2.1) + trunc(-2.7) + sign(-3)")).toBe("5");
    expect(calc("log(1000) + ln(e) + log2(8) + exp(0)")).toBe("8");
    expect(calc("sin(0) + cos(0) + tan(0) + asin(0) + acos(1) + atan(0)")).toBe("1");
    expect(calc("pow(2, 8) + min(4, 2, 9) + max(1, 5) + hypot(3, 4)")).toBe("268");
    expect(calc("5!")).toBe("120");
    expect(calc("0!")).toBe("1");
    expect(calc("171!")).toBe("∞");
    expect(calc("tau / pi + phi - phi")).toBe("2");
    expect(KNOWN_NAMES).toContain("sqrt");
  });
  test("variables", () => {
    expect(evaluate("x * 2", new Map([["x", 21]]))).toBe(42);
  });
  test("floating noise is trimmed", () => {
    expect(calc("0.1 + 0.2")).toBe("0.3");
    expect(calc("1 / 3")).toBe("0.333333333333333");
    expect(calc("-0 * 1")).toBe("0");
    expect(formatResult(-Infinity)).toBe("-∞");
  });
  test("errors say what is wrong", () => {
    expect(() => evaluate("1 / 0")).toThrow("Division by zero");
    expect(() => evaluate("1 % 0")).toThrow(/Remainder/);
    expect(() => evaluate("foo + 1")).toThrow("Unknown name “foo”");
    expect(() => evaluate("(1 + 2")).toThrow("Missing )");
    expect(() => evaluate("1 + 2)")).toThrow("Unexpected “)”");
    expect(() => evaluate("1 +")).toThrow(/ends too soon/);
    expect(() => evaluate("")).toThrow(/Nothing/);
    expect(() => evaluate("2 $ 3")).toThrow("Unexpected “$”");
    expect(() => evaluate("*3")).toThrow(/Unexpected/);
    expect(() => evaluate("sqrt 4")).toThrow(/needs brackets/);
    expect(() => evaluate("sqrt(1, 2)")).toThrow(/one value/);
    expect(() => evaluate("pow(1)")).toThrow(/2 values/);
    expect(() => evaluate("max()")).toThrow(/one or more/);
    expect(() => evaluate("sqrt(4")).toThrow(/Missing \) after sqrt/);
    expect(() => evaluate("2.5!")).toThrow(/Factorial/);
    expect(() => evaluate("sqrt(-1)")).toThrow(/not a number/);
    expect(new CalcError("x")).toBeInstanceOf(Error);
  });
  test("tokens", () => {
    expect(tokenize("2x").map((token) => token.value)).toEqual([2, "x"]);
  });
});

describe("selections and lines", () => {
  test("evaluate and append", () => {
    expect(evaluateText("2 + 3 =")).toBe("5");
    expect(evaluateText("2 + 3 = 4")).toBe("5");
    expect(appendResult("2 + 3")).toBe("2 + 3 = 5");
    expect(appendResult("  2 * 3 = 0\n")).toBe("  2 * 3 = 6\n");
  });
  test("line by line with variables, ans, sums, prose and comments", () => {
    const input = ["price = 20", "qty = 3", "price * qty", "tax = ans * 10%", "# comment", "Buy apples", "total", "", "1 + 1 = 7", "sum"].join("\n");
    expect(evaluateLines(input)).toBe(
      ["price = 20", "qty = 3", "price * qty = 60", "tax = ans * 10% = 6", "# comment", "Buy apples", "total = 89", "", "1 + 1 = 2", "sum = 2"].join("\n"),
    );
  });
  test("a word every object has is only a word", () => {
    for (const word of ["constructor", "tostring", "__proto__", "constructor(2)", "constructor days"]) expect(evaluateLines(word)).toBe(word);
    expect(evaluateLines("constructor = 4\nconstructor * 2")).toBe("constructor = 4\nconstructor * 2 = 8");
    expect(() => evaluate("constructor")).toThrow("Unknown name");
  });
  test("a function name is not a variable", () => {
    expect(evaluateLines("sqrt = 4")).toBe("sqrt = 4");
    expect(evaluateLines("  x = 1 + 1 = 9")).toBe("  x = 1 + 1 = 2");
  });
});
