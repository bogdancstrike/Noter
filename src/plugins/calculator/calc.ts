/**
 * A small, safe calculator: a tokenizer and a recursive-descent parser
 * over numbers, operators, constants and a fixed set of functions.
 * Nothing is ever handed to `eval` or `Function`, so a selection cannot
 * run code. Pure and DOM-free; tested in calc.test.ts.
 *
 * Grammar, loosest first:
 *
 *   sum      := product (("+" | "-") product)*
 *   product  := unary (("*" | "/" | "%") unary | implicit unary)*
 *   unary    := ("-" | "+") unary | power
 *   power    := postfix ("^" unary)?           right-associative: 2^3^2 = 2^9
 *   postfix  := primary ("!" | percent)*
 *   primary  := number | name | name "(" args ")" | "(" sum ")"
 *
 * `-2^2` is -4, as on paper. "2pi" and "3(4)" multiply. A `%` written
 * right after a number or ")" with nothing that could be its right-hand
 * side after it is a percent (`50%` is 0.5, so `200 + 10%` is 200.1, not
 * 220); otherwise it is the remainder (`10 % 3` is 1). `×`, `÷`, `−`
 * and `**` are accepted too.
 */

export class CalcError extends Error {}

type Token =
  | { kind: "number"; value: number; end: number }
  | { kind: "name"; value: string; end: number }
  | { kind: "op"; value: string; end: number; spaceBefore: boolean };

const OPERATOR_ALIASES: Record<string, string> = { "×": "*", "·": "*", "÷": "/", "−": "-", "–": "-", "**": "^" };

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const rest = source.slice(at);
    const space = /^\s+/.exec(rest);
    if (space) {
      at += space[0].length;
      continue;
    }
    const spaceBefore = at > 0 && /\s/.test(source[at - 1]!);
    const hex = /^0x[0-9a-f]+/i.exec(rest);
    const number = hex ?? /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i.exec(rest);
    if (number) {
      at += number[0].length;
      tokens.push({ kind: "number", value: hex ? Number.parseInt(number[0], 16) : Number(number[0]), end: at });
      continue;
    }
    const name = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(rest);
    if (name) {
      at += name[0].length;
      tokens.push({ kind: "name", value: name[0].toLowerCase(), end: at });
      continue;
    }
    const op = /^(\*\*|[-+*/%^(),!×·÷−–])/.exec(rest);
    if (op) {
      at += op[0].length;
      tokens.push({ kind: "op", value: OPERATOR_ALIASES[op[0]] ?? op[0], end: at, spaceBefore });
      continue;
    }
    throw new CalcError(`Unexpected “${rest[0]}”`);
  }
  return tokens;
}

const CONSTANTS: Record<string, number> = { pi: Math.PI, "π": Math.PI, e: Math.E, tau: 2 * Math.PI, phi: (1 + Math.sqrt(5)) / 2 };

type Fn = { arity: number | "many"; call: (...args: number[]) => number };

const FUNCTIONS: Record<string, Fn> = {
  sqrt: { arity: 1, call: Math.sqrt },
  cbrt: { arity: 1, call: Math.cbrt },
  abs: { arity: 1, call: Math.abs },
  round: { arity: 1, call: Math.round },
  floor: { arity: 1, call: Math.floor },
  ceil: { arity: 1, call: Math.ceil },
  trunc: { arity: 1, call: Math.trunc },
  sign: { arity: 1, call: Math.sign },
  log: { arity: 1, call: Math.log10 },
  ln: { arity: 1, call: Math.log },
  log2: { arity: 1, call: Math.log2 },
  exp: { arity: 1, call: Math.exp },
  sin: { arity: 1, call: Math.sin },
  cos: { arity: 1, call: Math.cos },
  tan: { arity: 1, call: Math.tan },
  asin: { arity: 1, call: Math.asin },
  acos: { arity: 1, call: Math.acos },
  atan: { arity: 1, call: Math.atan },
  pow: { arity: 2, call: Math.pow },
  min: { arity: "many", call: Math.min },
  max: { arity: "many", call: Math.max },
  hypot: { arity: "many", call: Math.hypot },
};

/** The names a calculation can use: constants and functions. */
export const KNOWN_NAMES = [...Object.keys(CONSTANTS), ...Object.keys(FUNCTIONS)];

function factorial(value: number): number {
  if (!Number.isInteger(value) || value < 0) throw new CalcError("Factorial needs a whole number of 0 or more");
  if (value > 170) return Infinity;
  let out = 1;
  for (let i = 2; i <= value; i++) out *= i;
  return out;
}

class Parser {
  private at = 0;
  constructor(
    private readonly tokens: Token[],
    private readonly variables: ReadonlyMap<string, number>,
  ) {}

  parse(): number {
    if (!this.tokens.length) throw new CalcError("Nothing to calculate");
    const value = this.sum();
    const left = this.tokens[this.at];
    if (left) throw new CalcError(`Unexpected “${left.value}”`);
    return value;
  }

  private peek(): Token | undefined {
    return this.tokens[this.at];
  }

  private isOp(value: string, token = this.peek()): boolean {
    return token?.kind === "op" && token.value === value;
  }

  private sum(): number {
    let value = this.product();
    while (this.isOp("+") || this.isOp("-")) {
      const op = this.tokens[this.at++]!.value;
      const right = this.product();
      value = op === "+" ? value + right : value - right;
    }
    return value;
  }

  /** Whether the next token starts an operand with no operator before it ("2pi", "3(4)"). */
  private startsOperand(): boolean {
    const next = this.peek();
    return next?.kind === "name" || next?.kind === "number" || this.isOp("(");
  }

  private product(): number {
    let value = this.unary();
    for (;;) {
      if (this.isOp("*") || this.isOp("/") || this.isOp("%")) {
        const op = this.tokens[this.at++]!.value;
        const right = this.unary();
        if ((op === "/" || op === "%") && right === 0) throw new CalcError(op === "/" ? "Division by zero" : "Remainder of division by zero");
        value = op === "*" ? value * right : op === "/" ? value / right : value % right;
      } else if (this.startsOperand()) {
        value *= this.unary();
      } else {
        return value;
      }
    }
  }

  private unary(): number {
    if (this.isOp("-")) {
      this.at++;
      return -this.unary();
    }
    if (this.isOp("+")) {
      this.at++;
      return this.unary();
    }
    return this.power();
  }

  private power(): number {
    const base = this.postfix();
    if (this.isOp("^")) {
      this.at++;
      return base ** this.unary();
    }
    return base;
  }

  /** A `%` here is a percent: written against what it follows, with no operand after it ("50%", "(1+1)%"). */
  private isPercent(): boolean {
    const token = this.peek();
    if (token?.kind !== "op" || token.value !== "%" || token.spaceBefore) return false;
    const after = this.tokens[this.at + 1];
    return !after || (after.kind === "op" && after.value !== "(");
  }

  private postfix(): number {
    let value = this.primary();
    for (;;) {
      if (this.isOp("!")) {
        this.at++;
        value = factorial(value);
      } else if (this.isPercent()) {
        this.at++;
        value /= 100;
      } else {
        return value;
      }
    }
  }

  private primary(): number {
    const token = this.peek();
    if (!token) throw new CalcError("The expression ends too soon");
    this.at++;
    if (token.kind === "number") return token.value;
    if (token.kind === "name") return this.name(token.value);
    if (token.value === "(") {
      const value = this.sum();
      if (!this.isOp(")")) throw new CalcError("Missing )");
      this.at++;
      return value;
    }
    throw new CalcError(`Unexpected “${token.value}”`);
  }

  private name(name: string): number {
    const fn = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    if (fn && this.isOp("(")) {
      this.at++;
      const args: number[] = [];
      if (!this.isOp(")")) {
        args.push(this.sum());
        while (this.isOp(",")) {
          this.at++;
          args.push(this.sum());
        }
      }
      if (!this.isOp(")")) throw new CalcError(`Missing ) after ${name}(`);
      this.at++;
      if (fn.arity === "many" ? args.length === 0 : args.length !== fn.arity) {
        throw new CalcError(`${name} takes ${fn.arity === "many" ? "one or more values" : fn.arity === 1 ? "one value" : `${fn.arity} values`}`);
      }
      return fn.call(...args);
    }
    if (this.variables.has(name)) return this.variables.get(name)!;
    if (Object.hasOwn(CONSTANTS, name)) return CONSTANTS[name]!;
    if (fn) throw new CalcError(`${name} needs brackets: ${name}(…)`);
    throw new CalcError(`Unknown name “${name}”`);
  }
}

/** Works out an expression. `variables` are names defined earlier (lower case). Throws a CalcError for anything it cannot read. */
export function evaluate(source: string, variables: ReadonlyMap<string, number> = new Map()): number {
  const value = new Parser(tokenize(source), variables).parse();
  if (Number.isNaN(value)) throw new CalcError("The result is not a number");
  return value;
}

/** A result without floating-point noise: 0.1 + 0.2 → "0.3". */
export function formatResult(value: number): string {
  if (!Number.isFinite(value)) return value > 0 ? "∞" : "-∞";
  if (Object.is(value, -0) || value === 0) return "0";
  const rounded = Number(value.toPrecision(15));
  return String(rounded);
}

/** The expression of a selection such as "2 + 3 =": the trailing "=" (and anything after it) dropped. */
function expressionOf(text: string): string {
  return text.replace(/\s*=[^=]*$/, "").trim() || text.trim();
}

/** The selection's value, for "Evaluate selection". */
export function evaluateText(text: string): string {
  return formatResult(evaluate(expressionOf(text)));
}

/** "2 + 3" → "2 + 3 = 5"; a selection that already ends in "= old" gets the new result. */
export function appendResult(text: string): string {
  const trailing = /\s*$/.exec(text)![0];
  const expression = expressionOf(text);
  const lead = /^\s*/.exec(text)![0];
  return `${lead}${expression} = ${formatResult(evaluate(expression))}${trailing}`;
}

const SUM_LINE = /^\s*(sum|total)\s*(?:=.*)?$/i;
const ASSIGNMENT = /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*=\s*([^=]+?)\s*(?:=[^=]*)?$/u;

/**
 * Works out each line, as Numi or Obsidian's Numerals do: an expression
 * gets " = result" (an old result is replaced); `x = 2 * 3` defines a
 * name for later lines (and shows its value unless it is a plain
 * number); `ans` is the last result; a line that says `sum` or `total`
 * adds up the results since the last blank line. Lines that are not
 * calculations (prose, comments starting with # or //) are left alone.
 */
export function evaluateLines(text: string): string {
  const variables = new Map<string, number>();
  let results: number[] = [];
  return text
    .split("\n")
    .map((line) => {
      if (!line.trim()) {
        results = [];
        return line;
      }
      if (/^\s*(#|\/\/)/.test(line)) return line;
      const lead = /^\s*/.exec(line)![0];
      if (SUM_LINE.test(line)) {
        const word = SUM_LINE.exec(line)![1]!;
        const total = results.reduce((all, value) => all + value, 0);
        variables.set("ans", total);
        return `${lead}${word} = ${formatResult(total)}`;
      }
      try {
        const assignment = ASSIGNMENT.exec(line);
        if (assignment && !(assignment[1]!.toLowerCase() in FUNCTIONS) && !(assignment[1]!.toLowerCase() in CONSTANTS)) {
          const [, name, expression] = assignment;
          const value = evaluate(expression!, variables);
          variables.set(name!.toLowerCase(), value);
          variables.set("ans", value);
          results.push(value);
          const plain = /^-?\d+(?:\.\d+)?$/.test(expression!.trim());
          return `${lead}${name} = ${expression!.trim()}${plain ? "" : ` = ${formatResult(value)}`}`;
        }
        const expression = expressionOf(line);
        const value = evaluate(expression, variables);
        variables.set("ans", value);
        results.push(value);
        return `${lead}${expression} = ${formatResult(value)}`;
      } catch {
        return line;
      }
    })
    .join("\n");
}
