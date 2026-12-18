import {
  addDate,
  BUILTIN_FUNCTIONS,
  dateBetween,
  expectBoolean,
  expectDate,
  expectList,
  expectNumber,
  expectString,
  type FunctionRuntime,
  formatValue,
  isEmptyValue,
  isFormulaValueEqual,
  LAZY_FUNCTIONS,
  parseDateString,
  zonedTimeToUtc,
} from "./functions";
import { type AstNode, parseFormula } from "./parser";
import {
  DEFAULT_MAX_DATA_SOURCES,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_RELATION_HOPS,
  type EvaluateResult,
  type EvaluationContext,
  FormulaError,
  type FormulaValue,
  isDateRangeValue,
  isPageValue,
  isPersonValue,
  normalizeUnknownValue,
  type PageValue,
} from "./types";

interface SharedRuntimeState {
  dataSources: Set<string>;
  pageDepth: WeakMap<object, number>;
}

class Runtime implements FunctionRuntime {
  readonly timezone: string;
  readonly now: Date;
  readonly context: EvaluationContext;
  readonly sharedState: SharedRuntimeState;
  private variableLayers: Array<Record<string, FormulaValue>>;

  constructor(context: EvaluationContext, shared?: Runtime) {
    this.context = context;
    this.timezone = context.timezone ?? "UTC";
    this.now = context.now ?? new Date();
    if (shared) {
      this.sharedState = shared.sharedState;
      this.variableLayers = [...shared.variableLayers];
    } else {
      this.sharedState = {
        dataSources: new Set<string>(),
        pageDepth: new WeakMap<object, number>(),
      };
      this.variableLayers = [context.variables ?? {}];
      for (const value of Object.values(context.props)) {
        this.registerPageDepths(normalizeUnknownValue(value), 1);
      }
    }
    if (context.current !== undefined) this.registerPageDepths(context.current, 0);
  }

  get dataSources(): Set<string> {
    return this.sharedState.dataSources;
  }

  registerPageDepths(value: FormulaValue, depth: number): void {
    const map = this.sharedState.pageDepth;
    if (isPageValue(value)) {
      if (!map.has(value)) map.set(value, depth);
      for (const raw of Object.values(value.properties)) {
        this.registerPageDepths(normalizeUnknownValue(raw), depth + 1);
      }
    } else if (Array.isArray(value)) {
      for (const item of value) this.registerPageDepths(item, depth);
    }
  }

  depthOf(page: PageValue): number {
    return this.sharedState.pageDepth.get(page) ?? 0;
  }

  setDepth(page: PageValue, depth: number): void {
    if (!this.sharedState.pageDepth.has(page)) this.sharedState.pageDepth.set(page, depth);
  }

  childWithBindings(bindings: { current?: FormulaValue; index?: number }): Runtime {
    const child = new Runtime(
      {
        ...this.context,
        current: bindings.current !== undefined ? bindings.current : this.context.current,
        index: bindings.index !== undefined ? bindings.index : this.context.index,
      },
      this,
    );
    if (bindings.current !== undefined) child.variableLayers.push({ current: bindings.current });
    if (bindings.index !== undefined) child.variableLayers.push({ index: bindings.index });
    return child;
  }

  withVariable(name: string, value: FormulaValue): Runtime {
    this.variableLayers.push({ [name]: value });
    return this;
  }

  lookupVariable(name: string): FormulaValue | undefined {
    if (name === "current") return this.context.current;
    if (name === "index") return this.context.index;
    for (let index = this.variableLayers.length - 1; index >= 0; index -= 1) {
      const layer = this.variableLayers[index]!;
      if (name in layer) return layer[name];
    }
    return undefined;
  }
}

function createRuntime(context: EvaluationContext): Runtime {
  return new Runtime(context);
}

/** Evaluates a formula expression, returning value or structured error. */
export function evaluateFormula(source: string, context: EvaluationContext): EvaluateResult {
  try {
    const ast = parseFormula(source);
    const runtime = createRuntime({ ...context });
    const value = evaluateNode(ast, runtime);
    return { ok: true, value };
  } catch (error) {
    if (error instanceof FormulaError) return { ok: false, error: error.toInfo() };
    throw error;
  }
}

export function evaluateFormulaOrThrow(source: string, context: EvaluationContext): FormulaValue {
  const result = evaluateFormula(source, context);
  if (!result.ok) throw new FormulaError(result.error.code, result.error.message, result.error.position);
  return result.value;
}

function ensureDepth(runtime: Runtime): void {
  const depth = runtime.context.depth ?? 0;
  const maxDepth = runtime.context.maxDepth ?? DEFAULT_MAX_DEPTH;
  if (depth > maxDepth) throw new FormulaError("E_DEPTH", `Formula depth limit (${maxDepth}) exceeded`);
}

function trackDataSource(runtime: Runtime, page: PageValue): void {
  if (page.databaseId) runtime.dataSources.add(page.databaseId);
  const maxDataSources = runtime.context.maxDataSources ?? DEFAULT_MAX_DATA_SOURCES;
  if (runtime.dataSources.size > maxDataSources) {
    throw new FormulaError("E_DEPTH", `Formula data source limit (${maxDataSources}) exceeded`);
  }
}

function resolvePropertyOnPage(page: PageValue, key: string, runtime: Runtime): FormulaValue {
  trackDataSource(runtime, page);
  const depth = runtime.depthOf(page);
  const maxHops = runtime.context.maxRelationHops ?? DEFAULT_MAX_RELATION_HOPS;
  if (depth > maxHops) {
    throw new FormulaError("E_DEPTH", `Relation hop limit (${maxHops}) exceeded`);
  }
  const raw = page.properties[key];
  const value = normalizeUnknownValue(raw);
  runtime.registerPageDepths(value, depth + 1);
  if (isPageValue(value)) runtime.setDepth(value, depth + 1);
  return value;
}

function resolveContextProperty(key: string, runtime: Runtime): FormulaValue {
  const props = runtime.context.props;
  if (!(key in props)) {
    if (runtime.context.strictProps) {
      throw new FormulaError("E_UNKNOWN_PROPERTY", `Unknown property: "${key}"`);
    }
    return null;
  }
  const value = normalizeUnknownValue(props[key]);
  runtime.registerPageDepths(value, 1);
  return value;
}

function evaluateNode(node: AstNode, runtime: Runtime): FormulaValue {
  ensureDepth(runtime);
  switch (node.type) {
    case "Literal":
      return node.value;
    case "Identifier": {
      if (node.name === "current") {
        if (runtime.context.current !== undefined) return runtime.context.current;
        throw new FormulaError("E_LAMBDA_SCOPE", "current can only be used in list functions", node.position);
      }
      if (node.name === "index") {
        if (runtime.context.index !== undefined) return runtime.context.index;
        throw new FormulaError("E_LAMBDA_SCOPE", "index can only be used in list functions", node.position);
      }
      const variable = runtime.lookupVariable(node.name);
      if (variable !== undefined) return variable;
      throw new FormulaError("E_UNKNOWN_PROPERTY", `Unknown identifier: "${node.name}"`, node.position);
    }
    case "List":
      return node.items.map((item) => evaluateNode(item, runtime));
    case "Unary":
      return evaluateUnary(node.operator, evaluateNode(node.operand, runtime), node.position);
    case "Binary":
      return evaluateBinary(node, runtime);
    case "Ternary": {
      const condition = expectBoolean(evaluateNode(node.condition, runtime));
      return condition ? evaluateNode(node.consequent, runtime) : evaluateNode(node.alternate, runtime);
    }
    case "Member":
      return evaluateMember(node.receiver, node.name, runtime);
    case "MethodCall":
      return evaluateMethodCall(node, runtime);
    case "Call":
      return evaluateCall(node.name, node.args, node.position, runtime, undefined);
  }
}

function evaluateUnary(operator: string, value: FormulaValue, position: number): FormulaValue {
  if (operator === "!") return !expectBoolean(value);
  if (operator === "-") return -expectNumber(value);
  if (operator === "+") return expectNumber(value);
  throw new FormulaError("E_SYNTAX", `Unknown unary operator: ${operator}`, position);
}

function evaluateBinary(node: Extract<AstNode, { type: "Binary" }>, runtime: Runtime): FormulaValue {
  if (node.operator === "&&") {
    const left = expectBoolean(evaluateNode(node.left, runtime));
    if (!left) return false;
    return expectBoolean(evaluateNode(node.right, runtime));
  }
  if (node.operator === "||") {
    const left = expectBoolean(evaluateNode(node.left, runtime));
    if (left) return true;
    return expectBoolean(evaluateNode(node.right, runtime));
  }
  const left = evaluateNode(node.left, runtime);
  const right = evaluateNode(node.right, runtime);
  switch (node.operator) {
    case "+":
      if (typeof left === "string" || typeof right === "string") {
        return formatValue(left, runtime.timezone) + formatValue(right, runtime.timezone);
      }
      return expectNumber(left) + expectNumber(right);
    case "-":
      return expectNumber(left) - expectNumber(right);
    case "*":
      return expectNumber(left) * expectNumber(right);
    case "/": {
      const divisor = expectNumber(right, "divisor");
      if (divisor === 0) throw new FormulaError("E_MATH", "Division by zero", node.position);
      const result = expectNumber(left) / divisor;
      if (!Number.isFinite(result)) throw new FormulaError("E_MATH", "Invalid mathematical result", node.position);
      return result;
    }
    case "%": {
      const divisor = expectNumber(right, "divisor");
      if (divisor === 0) throw new FormulaError("E_MATH", "Modulo by zero", node.position);
      return expectNumber(left) % divisor;
    }
    case "^": {
      const result = expectNumber(left) ** expectNumber(right);
      if (!Number.isFinite(result))
        throw new FormulaError("E_MATH", "Exponentiation resulted in an invalid value", node.position);
      return result;
    }
    case "==":
      return isFormulaValueEqual(left, right);
    case "!=":
      return !isFormulaValueEqual(left, right);
    case "===":
      return sameStrictType(left, right) && isFormulaValueEqual(left, right);
    case "!==":
      return !(sameStrictType(left, right) && isFormulaValueEqual(left, right));
    case ">":
      return compare(left, right, node.position) > 0;
    case ">=":
      return compare(left, right, node.position) >= 0;
    case "<":
      return compare(left, right, node.position) < 0;
    case "<=":
      return compare(left, right, node.position) <= 0;
    default:
      throw new FormulaError("E_SYNTAX", `Unknown binary operator: ${node.operator}`, node.position);
  }
}

function sameStrictType(a: FormulaValue, b: FormulaValue): boolean {
  if (a === null || b === null) return a === b;
  if (a instanceof Date) return b instanceof Date;
  if (Array.isArray(a)) return Array.isArray(b);
  return typeof a === typeof b;
}

function compare(left: FormulaValue, right: FormulaValue, position: number): number {
  if (left === null || right === null) throw new FormulaError("E_EMPTY", "Comparison with an empty value", position);
  if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime();
  if (typeof left === "number" && typeof right === "number") return left - right;
  if (typeof left === "string" && typeof right === "string") return left < right ? -1 : left > right ? 1 : 0;
  throw new FormulaError("E_TYPE", "Incompatible types for comparison", position);
}

function evaluateMember(receiverNode: AstNode, name: string, runtime: Runtime): FormulaValue {
  const receiver = evaluateNode(receiverNode, runtime);
  if (receiver === null) throw new FormulaError("E_EMPTY", `Access to "${name}" on an empty value`);
  if (isPageValue(receiver)) return resolvePropertyOnPage(receiver, name, runtime);
  if (isPersonValue(receiver)) {
    if (name === "name") return receiver.name ?? "";
    if (name === "email") return receiver.email ?? "";
    if (name === "id") return receiver.id;
    throw new FormulaError("E_TYPE", `Person does not have property "${name}"`);
  }
  if (isDateRangeValue(receiver)) {
    if (name === "start") return receiver.start;
    if (name === "end") return receiver.end;
  }
  if (Array.isArray(receiver)) {
    if (name === "length") return receiver.length;
    throw new FormulaError("E_TYPE", `List does not have property "${name}"`);
  }
  throw new FormulaError("E_TYPE", `Value does not have property "${name}"`);
}

function evaluateMethodCall(node: Extract<AstNode, { type: "MethodCall" }>, runtime: Runtime): FormulaValue {
  if (node.name === "prop") {
    if (node.args.length !== 1) throw new FormulaError("E_ARITY", "prop expects 1 argument", node.position);
    const key = expectString(evaluateNode(node.args[0]!, runtime), "property name");
    const receiver = evaluateNode(node.receiver, runtime);
    if (receiver === null) throw new FormulaError("E_EMPTY", `Access to "${key}" on an empty value`, node.position);
    if (isPageValue(receiver)) return resolvePropertyOnPage(receiver, key, runtime);
    throw new FormulaError("E_TYPE", "prop() as a method requires a page", node.position);
  }
  const receiver = evaluateNode(node.receiver, runtime);
  return evaluateCall(node.name, node.args, node.position, runtime, receiver);
}

function evaluateCall(
  name: string,
  argNodes: AstNode[],
  position: number,
  runtime: Runtime,
  receiver: FormulaValue | undefined,
): FormulaValue {
  if (name === "prop") {
    if (argNodes.length !== 1) throw new FormulaError("E_ARITY", "prop expects 1 argument", position);
    const key = expectString(evaluateNode(argNodes[0]!, runtime), "property name");
    return resolveContextProperty(key, runtime);
  }

  const isKnown = name in BUILTIN_FUNCTIONS || LAZY_FUNCTIONS.has(name);
  if (!isKnown) {
    throw new FormulaError("E_UNKNOWN_FUNCTION", `Unknown function: "${name}"`, position);
  }

  // Lazy / special forms (receiver is prepended for list higher-order methods).
  if (name === "if") {
    if (argNodes.length !== 3) throw new FormulaError("E_ARITY", "if expects 3 arguments", position);
    const condition = expectBoolean(evaluateNode(argNodes[0]!, runtime));
    return evaluateNode(condition ? argNodes[1]! : argNodes[2]!, runtime);
  }
  if (name === "ifs") {
    if (argNodes.length < 3) throw new FormulaError("E_ARITY", "ifs expects at least 3 arguments", position);
    const hasFallback = argNodes.length % 2 === 1;
    const pairCount = Math.floor(argNodes.length / 2);
    for (let pair = 0; pair < pairCount; pair += 1) {
      const condition = expectBoolean(evaluateNode(argNodes[pair * 2]!, runtime));
      if (condition) return evaluateNode(argNodes[pair * 2 + 1]!, runtime);
    }
    return hasFallback ? evaluateNode(argNodes[argNodes.length - 1]!, runtime) : null;
  }
  if (name === "and" || name === "or") {
    const values = receiver !== undefined ? [receiver, ...argNodes.map((arg) => evaluateNode(arg, runtime))] : null;
    if (values) {
      return name === "and"
        ? values.every((value) => expectBoolean(value))
        : values.some((value) => expectBoolean(value));
    }
    if (name === "and") {
      for (const arg of argNodes) {
        if (!expectBoolean(evaluateNode(arg, runtime))) return false;
      }
      return true;
    }
    for (const arg of argNodes) {
      if (expectBoolean(evaluateNode(arg, runtime))) return true;
    }
    return false;
  }
  if (name === "let") {
    if (argNodes.length !== 3) throw new FormulaError("E_ARITY", "let expects 3 arguments", position);
    const nameNode = argNodes[0]!;
    if (nameNode.type !== "Identifier") throw new FormulaError("E_SYNTAX", "let expects an identifier", position);
    const value = evaluateNode(argNodes[1]!, runtime);
    runtime.withVariable(nameNode.name, value);
    return evaluateNode(argNodes[2]!, runtime);
  }
  if (name === "lets") {
    if (argNodes.length < 3 || argNodes.length % 2 === 0) {
      throw new FormulaError("E_ARITY", "lets expects name/value pairs and a final expression", position);
    }
    for (let index = 0; index < argNodes.length - 1; index += 2) {
      const nameNode = argNodes[index]!;
      if (nameNode.type !== "Identifier") throw new FormulaError("E_SYNTAX", "lets expects identifiers", position);
      runtime.withVariable(nameNode.name, evaluateNode(argNodes[index + 1]!, runtime));
    }
    return evaluateNode(argNodes[argNodes.length - 1]!, runtime);
  }
  if (["filter", "some", "every", "find", "findIndex", "map", "count"].includes(name)) {
    let listValue: FormulaValue;
    let predicateNodes: AstNode[];
    if (receiver !== undefined) {
      listValue = receiver;
      predicateNodes = argNodes;
    } else {
      if (argNodes.length < 1) throw new FormulaError("E_ARITY", `${name} expects a list`, position);
      listValue = evaluateNode(argNodes[0]!, runtime);
      predicateNodes = argNodes.slice(1);
    }
    if (name === "count" && predicateNodes.length === 0) {
      return expectList(listValue).length;
    }
    if (predicateNodes.length !== 1) {
      throw new FormulaError("E_ARITY", `${name} expects a predicate expression`, position);
    }
    const list = expectList(listValue);
    const predicate = predicateNodes[0]!;
    const results: FormulaValue[] = [];
    let found: FormulaValue | null = null;
    let foundIndex = -1;
    let matchedCount = 0;
    for (let index = 0; index < list.length; index += 1) {
      const item = list[index] ?? null;
      const child = runtime.childWithBindings({ current: item, index });
      const evaluation = evaluateNode(predicate, child);
      if (name === "map") {
        results.push(evaluation);
        continue;
      }
      const matches = expectBoolean(evaluation, "predicate");
      if (name === "filter" && matches) results.push(item);
      if (name === "count" && matches) matchedCount += 1;
      if (name === "some" && matches) return true;
      if (name === "every" && !matches) return false;
      if (name === "find" && matches && foundIndex === -1) {
        found = item;
        foundIndex = index;
      }
      if (name === "findIndex" && matches && foundIndex === -1) {
        foundIndex = index;
      }
    }
    if (name === "filter" || name === "map") return results;
    if (name === "count") return matchedCount;
    if (name === "some") return false;
    if (name === "every") return true;
    if (name === "find") return found;
    return foundIndex;
  }

  const builtin = BUILTIN_FUNCTIONS[name];
  if (!builtin) {
    throw new FormulaError("E_UNKNOWN_FUNCTION", `Unknown function: "${name}"`, position);
  }
  const evaluated = argNodes.map((arg) => evaluateNode(arg, runtime));
  const args = receiver !== undefined ? [receiver, ...evaluated] : evaluated;
  const result = builtin(args, runtime);
  if (typeof result === "number" && !Number.isFinite(result)) {
    throw new FormulaError("E_MATH", "Invalid mathematical result", position);
  }
  return result;
}

export const __testing = {
  parseFormula,
  evaluateFormulaOrThrow,
  addDate,
  dateBetween,
  parseDateString,
  zonedTimeToUtc,
  expectDate,
  expectList,
  expectNumber,
  expectString,
  formatValue,
  isEmptyValue,
  isPageValue,
};
