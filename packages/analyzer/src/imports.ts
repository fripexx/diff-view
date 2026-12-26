import {
  parseSync,
  type ImportDeclarationSpecifier,
  type ModuleExportName,
  type Node,
} from 'oxc-parser';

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
  /** Empty when nothing is named: `import './a'`, `import()`, `require()`. */
  names: ImportedName[];
}

export interface ImportedName {
  /** `*` is the whole namespace, `default` the default export. */
  name: string;
  typeOnly: boolean;
}

/** What a file gives to others. */
export interface FileExports {
  /** Declared right here. */
  own: Set<string>;
  /** Taken from another file, under the name that it has there. */
  passed: Map<string, { specifier: string; name: string }>;
  /** `export * from`. */
  stars: string[];
}

export interface ParsedFile {
  imports: ImportReference[];
  exports: FileExports;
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

const exportName = (node: ModuleExportName): string =>
  node.type === 'Literal' ? node.value : node.name;

function importedName(item: ImportDeclarationSpecifier): string {
  if (item.type === 'ImportNamespaceSpecifier') return '*';
  return item.type === 'ImportDefaultSpecifier' ? 'default' : exportName(item.imported);
}

/** Names that a declaration makes; destructuring may make many. */
function* boundNames(node: Node | null | undefined): Generator<string> {
  switch (node?.type) {
    case 'Identifier':
      yield node.name;
      break;
    case 'ObjectPattern':
      for (const item of node.properties) {
        yield* boundNames(item.type === 'RestElement' ? item.argument : item.value);
      }
      break;
    case 'ArrayPattern':
      for (const item of node.elements) {
        yield* boundNames(item?.type === 'RestElement' ? item.argument : item);
      }
      break;
    case 'AssignmentPattern':
      yield* boundNames(node.left);
      break;
    case 'VariableDeclaration':
      for (const item of node.declarations) yield* boundNames(item.id);
      break;
    default:
      if (node && 'id' in node) yield* boundNames(node.id as Node | null);
  }
}

function readExports(body: readonly Node[]): FileExports {
  const exports: FileExports = { own: new Set(), passed: new Map(), stars: [] };
  const imported = new Map<string, { specifier: string; name: string }>();
  for (const node of body) {
    if (node.type !== 'ImportDeclaration') continue;
    for (const item of node.specifiers) {
      imported.set(item.local.name, { specifier: node.source.value, name: importedName(item) });
    }
  }
  for (const node of body) {
    if (node.type === 'ExportDefaultDeclaration') {
      const passed =
        node.declaration.type === 'Identifier' ? imported.get(node.declaration.name) : undefined;
      if (passed) exports.passed.set('default', passed);
      else exports.own.add('default');
    } else if (node.type === 'ExportAllDeclaration') {
      const specifier = node.source.value;
      if (node.exported) exports.passed.set(exportName(node.exported), { specifier, name: '*' });
      else exports.stars.push(specifier);
    } else if (node.type === 'ExportNamedDeclaration') {
      for (const name of boundNames(node.declaration)) exports.own.add(name);
      for (const item of node.specifiers) {
        const local = exportName(item.local);
        const passed = node.source
          ? { specifier: node.source.value, name: local }
          : imported.get(local);
        if (passed) exports.passed.set(exportName(item.exported), passed);
        else exports.own.add(exportName(item.exported));
      }
    }
  }
  return exports;
}

export function parseImports(path: string, source: string): ParsedFile {
  // Plain .js files of React Native projects may contain JSX.
  const result = parseSync(path, source, /\.[cm]?js$/.test(path) ? { lang: 'jsx' } : {});
  const imports: ImportReference[] = [];

  const add = (
    at: Node,
    argument: Node | null | undefined,
    {
      typeOnly = false,
      dynamic = false,
      names = [],
    }: { typeOnly?: boolean; dynamic?: boolean; names?: ImportedName[] } = {},
  ): void => {
    imports.push({
      specifier: literalValue(argument),
      text: argument ? source.slice(argument.start, argument.end) : '',
      line: source.slice(0, at.start).split('\n').length,
      endLine: source.slice(0, at.end).split('\n').length,
      typeOnly,
      dynamic,
      names,
    });
  };
  const whole = (typeOnly: boolean): ImportedName[] => [{ name: '*', typeOnly }];

  const visit = (node: Node): void => {
    switch (node.type) {
      case 'ImportDeclaration': {
        // `import {} from 'x'` and `import 'x'` run the module, so they are not type-only.
        const onlyTypes =
          node.specifiers.length > 0 &&
          node.specifiers.every(
            (item) => item.type === 'ImportSpecifier' && item.importKind === 'type',
          );
        const isType = node.importKind === 'type';
        const names = node.specifiers.map((item): ImportedName => ({
          name: importedName(item),
          typeOnly: isType || (item.type === 'ImportSpecifier' && item.importKind === 'type'),
        }));
        add(node, node.source, { typeOnly: isType || onlyTypes, names });
        break;
      }
      case 'ExportNamedDeclaration': {
        if (!node.source) break;
        const onlyTypes =
          node.specifiers.length > 0 && node.specifiers.every((item) => item.exportKind === 'type');
        const isType = node.exportKind === 'type';
        const names = node.specifiers.map((item): ImportedName => ({
          name: exportName(item.local),
          typeOnly: isType || item.exportKind === 'type',
        }));
        add(node, node.source, { typeOnly: isType || onlyTypes, names });
        break;
      }
      case 'ExportAllDeclaration':
        add(node, node.source, {
          typeOnly: node.exportKind === 'type',
          names: whole(node.exportKind === 'type'),
        });
        break;
      case 'TSImportEqualsDeclaration':
        if (node.moduleReference.type === 'TSExternalModuleReference') {
          const typeOnly = node.importKind === 'type';
          add(node, node.moduleReference.expression, { typeOnly, names: whole(typeOnly) });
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
    exports: readExports(result.program.body),
    loc: countLines(source),
    errors: result.errors
      .filter((error) => error.severity === 'Error')
      .map((error) => error.message),
  };
}
