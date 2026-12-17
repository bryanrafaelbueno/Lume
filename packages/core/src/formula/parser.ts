import { type Token, tokenize } from "./lexer";
import { FormulaError, type FormulaErrorInfo, MAX_FORMULA_LENGTH } from "./types";

export type AstNode =
  | { type: "Literal"; value: number | string | boolean | null; position: number }
  | { type: "Identifier"; name: string; position: number }
  | { type: "List"; items: AstNode[]; position: number }
  | { type: "Unary"; operator: string; operand: AstNode; position: number }
  | { type: "Binary"; operator: string; left: AstNode; right: AstNode; position: number }
  | {
      type: "Ternary";
      condition: AstNode;
      consequent: AstNode;
      alternate: AstNode;
      position: number;
    }
  | { type: "Call"; name: string; args: AstNode[]; position: number }
  | { type: "MethodCall"; receiver: AstNode; name: string; args: AstNode[]; position: number }
  | { type: "Member"; receiver: AstNode; name: string; position: number };

const KEYWORD_OPERATORS: Record<string, string> = { and: "&&", or: "||", not: "!" };

export function parseFormula(source: string): AstNode {
  if (source.length > MAX_FORMULA_LENGTH) {
    throw new FormulaError("E_LIMIT", `Expression exceeds ${MAX_FORMULA_LENGTH} characters`, 0);
  }
  if (source.trim() === "") {
    throw new FormulaError("E_SYNTAX", "Empty expression", 0);
  }
  const parser = new Parser(tokenize(source));
  const expression = parser.parseExpression();
  parser.expect("EOF");
  return expression;
}

export function tryParseFormula(source: string): { ok: true; ast: AstNode } | { ok: false; error: FormulaErrorInfo } {
  try {
    return { ok: true, ast: parseFormula(source) };
  } catch (error) {
    if (error instanceof FormulaError) return { ok: false, error: error.toInfo() };
    throw error;
  }
}

class Parser {
  private index = 0;

  constructor(private readonly tokens: Token[]) {}

  parseExpression(): AstNode {
    return this.parseTernary();
  }

  expect(type: Token["type"]): Token {
    const token = this.peek();
    if (token.type !== type) {
      throw new FormulaError("E_SYNTAX", `Expected ${type}, received "${token.value || token.type}"`, token.position);
    }
    this.index += 1;
    return token;
  }

  private peek(offset = 0): Token {
    return this.tokens[this.index + offset] ?? this.tokens[this.tokens.length - 1]!;
  }

  private advance(): Token {
    const token = this.peek();
    this.index += 1;
    return token;
  }

  private matchOperator(...operators: string[]): Token | undefined {
    const token = this.peek();
    if (token.type === "OP" && operators.includes(token.value)) {
      this.index += 1;
      return token;
    }
    if (token.type === "IDENT") {
      const mapped = KEYWORD_OPERATORS[token.value];
      if (mapped && operators.includes(mapped)) {
        this.index += 1;
        return token;
      }
    }
    return undefined;
  }

  private parseTernary(): AstNode {
    const condition = this.parseLogicalOr();
    if (this.peek().type === "QUESTION") {
      const question = this.advance();
      const consequent = this.parseExpression();
      this.expect("COLON");
      const alternate = this.parseExpression();
      return { type: "Ternary", condition, consequent, alternate, position: question.position };
    }
    return condition;
  }

  private parseLogicalOr(): AstNode {
    let left = this.parseLogicalAnd();
    while (true) {
      const operator = this.matchOperator("||");
      if (!operator) break;
      const right = this.parseLogicalAnd();
      left = { type: "Binary", operator: "||", left, right, position: operator.position };
    }
    return left;
  }

  private parseLogicalAnd(): AstNode {
    let left = this.parseEquality();
    while (true) {
      const operator = this.matchOperator("&&");
      if (!operator) break;
      const right = this.parseEquality();
      left = { type: "Binary", operator: "&&", left, right, position: operator.position };
    }
    return left;
  }

  private parseEquality(): AstNode {
    let left = this.parseComparison();
    while (true) {
      const operator = this.matchOperator("==", "!=", "===", "!==");
      if (!operator) break;
      const right = this.parseComparison();
      left = { type: "Binary", operator: operator.value, left, right, position: operator.position };
    }
    return left;
  }

  private parseComparison(): AstNode {
    let left = this.parseAdditive();
    while (true) {
      const operator = this.matchOperator(">", ">=", "<", "<=");
      if (!operator) break;
      const right = this.parseAdditive();
      left = { type: "Binary", operator: operator.value, left, right, position: operator.position };
    }
    return left;
  }

  private parseAdditive(): AstNode {
    let left = this.parseMultiplicative();
    while (true) {
      const operator = this.matchOperator("+", "-");
      if (!operator) break;
      const right = this.parseMultiplicative();
      left = { type: "Binary", operator: operator.value, left, right, position: operator.position };
    }
    return left;
  }

  private parseMultiplicative(): AstNode {
    let left = this.parseUnary();
    while (true) {
      const operator = this.matchOperator("*", "/", "%");
      if (!operator) break;
      const right = this.parseUnary();
      left = { type: "Binary", operator: operator.value, left, right, position: operator.position };
    }
    return left;
  }

  private parseUnary(): AstNode {
    const operatorToken = this.matchOperator("!", "-", "+");
    if (operatorToken) {
      const operator = KEYWORD_OPERATORS[operatorToken.value] ?? operatorToken.value;
      const operand = this.parseUnary();
      return { type: "Unary", operator, operand, position: operatorToken.position };
    }
    return this.parsePower();
  }

  private parsePower(): AstNode {
    const base = this.parsePostfix();
    const operator = this.matchOperator("^");
    if (operator) {
      // Right-associative and binds tighter than unary on the left.
      const exponent = this.parseUnary();
      return {
        type: "Binary",
        operator: "^",
        left: base,
        right: exponent,
        position: operator.position,
      };
    }
    return base;
  }

  private parsePostfix(): AstNode {
    let node = this.parsePrimary();
    while (true) {
      if (this.peek().type === "DOT") {
        const dot = this.advance();
        const nameToken = this.expect("IDENT");
        if (this.peek().type === "LPAREN") {
          const args = this.parseArgumentList();
          node = {
            type: "MethodCall",
            receiver: node,
            name: nameToken.value,
            args,
            position: dot.position,
          };
        } else {
          node = { type: "Member", receiver: node, name: nameToken.value, position: dot.position };
        }
        continue;
      }
      if (this.peek().type === "LPAREN") {
        if (node.type === "Identifier") {
          const args = this.parseArgumentList();
          node = { type: "Call", name: node.name, args, position: node.position };
          continue;
        }
        throw new FormulaError("E_SYNTAX", "Invalid call", this.peek().position);
      }
      break;
    }
    return node;
  }

  private parseArgumentList(): AstNode[] {
    this.expect("LPAREN");
    const args: AstNode[] = [];
    if (this.peek().type === "RPAREN") {
      this.advance();
      return args;
    }
    args.push(this.parseExpression());
    while (this.peek().type === "COMMA") {
      this.advance();
      args.push(this.parseExpression());
    }
    this.expect("RPAREN");
    return args;
  }

  private parsePrimary(): AstNode {
    const token = this.peek();
    if (token.type === "NUMBER") {
      this.advance();
      return { type: "Literal", value: Number(token.value), position: token.position };
    }
    if (token.type === "STRING") {
      this.advance();
      return { type: "Literal", value: token.value, position: token.position };
    }
    if (token.type === "LPAREN") {
      this.advance();
      const expression = this.parseExpression();
      this.expect("RPAREN");
      return expression;
    }
    if (token.type === "LBRACKET") {
      this.advance();
      const items: AstNode[] = [];
      if (this.peek().type !== "RBRACKET") {
        items.push(this.parseExpression());
        while (this.peek().type === "COMMA") {
          this.advance();
          items.push(this.parseExpression());
        }
      }
      this.expect("RBRACKET");
      return { type: "List", items, position: token.position };
    }
    if (token.type === "IDENT") {
      const reserved = new Set(["and", "or", "not", "true", "false"]);
      if (reserved.has(token.value) && this.peek(1).type !== "LPAREN") {
        this.advance();
        if (token.value === "true") return { type: "Literal", value: true, position: token.position };
        if (token.value === "false") return { type: "Literal", value: false, position: token.position };
        throw new FormulaError("E_SYNTAX", `Operator "${token.value}" without an operand`, token.position);
      }
      this.advance();
      return { type: "Identifier", name: token.value, position: token.position };
    }
    throw new FormulaError("E_SYNTAX", `Unexpected token "${token.value || token.type}"`, token.position);
  }
}
