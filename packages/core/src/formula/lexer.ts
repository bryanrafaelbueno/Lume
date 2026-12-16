import { FormulaError } from "./types";

export type TokenType =
  | "NUMBER"
  | "STRING"
  | "IDENT"
  | "OP"
  | "LPAREN"
  | "RPAREN"
  | "LBRACKET"
  | "RBRACKET"
  | "COMMA"
  | "DOT"
  | "QUESTION"
  | "COLON"
  | "EOF";

export interface Token {
  type: TokenType;
  value: string;
  position: number;
}

const TWO_OR_THREE_CHAR_OPS = ["===", "!==", "==", "!=", ">=", "<=", "&&", "||"];
const SINGLE_CHAR_OPS = new Set(["+", "-", "*", "/", "%", "^", ">", "<", "!"]);

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < source.length) {
    const char = source[index]!;
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "/" && source[index + 1] === "/") {
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (char === '"') {
      const start = index;
      index += 1;
      let value = "";
      let closed = false;
      while (index < source.length) {
        const current = source[index]!;
        if (current === '"') {
          closed = true;
          index += 1;
          break;
        }
        if (current === "\\") {
          const next = source[index + 1];
          if (next === undefined) throw new FormulaError("E_SYNTAX", "Sequência de escape incompleta", index);
          const escapes: Record<string, string> = {
            n: "\n",
            t: "\t",
            r: "\r",
            '"': '"',
            "\\": "\\",
            "/": "/",
          };
          if (next === "u") {
            const hex = source.slice(index + 2, index + 6);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
              throw new FormulaError("E_SYNTAX", "Escape unicode inválido", index);
            }
            value += String.fromCharCode(Number.parseInt(hex, 16));
            index += 6;
            continue;
          }
          value += escapes[next] ?? next;
          index += 2;
          continue;
        }
        value += current;
        index += 1;
      }
      if (!closed) throw new FormulaError("E_SYNTAX", "String não fechada", start);
      tokens.push({ type: "STRING", value, position: start });
      continue;
    }
    if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(source[index + 1] ?? ""))) {
      const start = index;
      const match = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(index));
      if (!match) throw new FormulaError("E_SYNTAX", "Número inválido", start);
      tokens.push({ type: "NUMBER", value: match[0], position: start });
      index += match[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      const start = index;
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(index));
      if (!match) throw new FormulaError("E_SYNTAX", "Identificador inválido", start);
      tokens.push({ type: "IDENT", value: match[0], position: start });
      index += match[0].length;
      continue;
    }
    const three = source.slice(index, index + 3);
    const two = source.slice(index, index + 2);
    if (TWO_OR_THREE_CHAR_OPS.includes(three)) {
      tokens.push({ type: "OP", value: three, position: index });
      index += 3;
      continue;
    }
    if (TWO_OR_THREE_CHAR_OPS.includes(two)) {
      tokens.push({ type: "OP", value: two, position: index });
      index += 2;
      continue;
    }
    if (SINGLE_CHAR_OPS.has(char)) {
      tokens.push({ type: "OP", value: char, position: index });
      index += 1;
      continue;
    }
    const punctuation: Record<string, TokenType> = {
      "(": "LPAREN",
      ")": "RPAREN",
      "[": "LBRACKET",
      "]": "RBRACKET",
      ",": "COMMA",
      ".": "DOT",
      "?": "QUESTION",
      ":": "COLON",
    };
    const type = punctuation[char];
    if (type) {
      tokens.push({ type, value: char, position: index });
      index += 1;
      continue;
    }
    throw new FormulaError("E_SYNTAX", `Caractere inesperado "${char}"`, index);
  }

  tokens.push({ type: "EOF", value: "", position: source.length });
  return tokens;
}
