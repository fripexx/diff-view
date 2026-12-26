import { parseSync, type Node } from 'oxc-parser';

export interface ImportReference {
  /** Null when the argument of `import()` or `require()` is not a literal. */
  specifier: string | null;
  /** The argument as written in the source. */
  text: string;
  line: number;
  /** A statement may span several lines. */
  endLine: number;
  typeOnly: boolean;
  dynamic: boolean;
}

export interface ParsedFile {
  imports: ImportReference[];
  loc: number;
  errors: string[];
}

export const countLines = (source: string): number =>
  source.split(/\r\n|\r|\n/).filter((line) => line.trim() !== '').length;

/** Calls and `import('x').T` types can be anywhere, so they need a walk over the whole tree. */
const NEEDS_FULL_WALK = /\brequire\b|\bimport\s*(?:\(|\/[*/])/;

function literalValue(node: Node | null | undefined): string | null {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

export function parseImports(path: string, source: string): ParsedFile {
  // Plain .js files of React Native projects may contain JSX.
  const result = parseSync(path, source, /\.[cm]?js$/.test(path) ? { lang: 'jsx' } : {});
  const imports: ImportReference[] = [];

  const add = (
    at: Node,
    argument: Node | null | undefined,
    { typeOnly = false, dynamic = false } = {},
  ): void => {
    imports.push({
      specifier: literalValue(argument),
      text: argument ? source.slice(argument.start, argument.end) : '',
      line: source.slice(0, at.start).split('\n').length,
      endLine: source.slice(0, at.end).split('\n').length,
      typeOnly,
      dynamic,
    });
  };

  const visit = (node: Node): void => {
    switch (node.type) {
      case 'ImportDeclaration': {
        // `import {} from 'x'` and `import 'x'` run the module, so they are not type-only.
        const onlyTypes =
          node.specifiers.length > 0 &&
          node.specifiers.every(
            (item) => item.type === 'ImportSpecifier' && item.importKind === 'type',
          );
        add(node, node.source, { typeOnly: node.importKind === 'type' || onlyTypes });
        break;
      }
      case 'ExportNamedDeclaration': {
        if (!node.source) break;
        const onlyTypes =
          node.specifiers.length > 0 && node.specifiers.every((item) => item.exportKind === 'type');
        add(node, node.source, { typeOnly: node.exportKind === 'type' || onlyTypes });
        break;
      }
      case 'ExportAllDeclaration':
        add(node, node.source, { typeOnly: node.exportKind === 'type' });
        break;
      case 'TSImportEqualsDeclaration':
        if (node.moduleReference.type === 'TSExternalModuleReference') {
          add(node, node.moduleReference.expression, { typeOnly: node.importKind === 'type' });
        }
        break;
      case 'TSImportType':
        add(node, node.source, { typeOnly: true });
        break;
      case 'ImportExpression':
        add(node, node.source, { dynamic: true });
        break;
      case 'CallExpression':
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'require' &&
          node.arguments.length > 0
        ) {
          add(node, node.arguments[0]);
        }
        break;
    }
  };

  const walk = (value: object): void => {
    if ('type' in value && typeof value.type === 'string') visit(value as Node);
    for (const child of Object.values(value)) {
      if (typeof child === 'object' && child !== null) walk(child);
    }
  };

  if (NEEDS_FULL_WALK.test(source)) walk(result.program.body);
  else for (const statement of result.program.body) visit(statement);

  return {
    imports,
    loc: countLines(source),
    errors: result.errors
      .filter((error) => error.severity === 'Error')
      .map((error) => error.message),
  };
}
