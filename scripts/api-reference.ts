import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export function routeInventory() {
  const rows = [];
  for (const file of readdirSync('src/api')
    .filter((f) => f.endsWith('.ts'))
    .sort()) {
    const module = file.slice(0, -3);
    const source = ts.createSourceFile(
      file,
      readFileSync('src/api/' + file, 'utf8'),
      ts.ScriptTarget.Latest,
      true
    );
    for (const item of source.statements) {
      if (ts.isImportDeclaration(item)) {
        const from = item.moduleSpecifier.getText().slice(1, -1);
        if (
          ![
            'express',
            '../http.js',
            '../guards.js',
            './account-tokens.js',
            '../services/' + module + '.js',
          ].includes(from)
        )
          throw Error('Unexpected API dependency in ' + file);
        continue;
      }
      if (!ts.isFunctionDeclaration(item) || !item.body || !item.name?.text.endsWith('Routes'))
        throw Error('Expected route registration in ' + file);
      for (const statement of item.body.statements) {
        if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression))
          throw Error('Move logic to a service in ' + file);
        const call = statement.expression;
        if (call.expression.getText() === 'tokenRoutes' && module === 'auth') continue;
        const method = call.expression
          .getText()
          .match(/^app\.(get|post|patch|delete|put)$/)?.[1]
          ?.toUpperCase();
        const path = call.arguments[0],
          adapter = call.arguments.at(-1);
        if (!method || !ts.isStringLiteral(path) || !adapter || !ts.isCallExpression(adapter))
          throw Error('Expected an explicit method, path and adapter in ' + file);
        const service = adapter.arguments[0].getText();
        if (!/^service\.\w+$/.test(service)) throw Error('Expected a named service for ' + path.text);
        const guards = call.arguments.slice(1, -1).map((g) => g.getText().replace(/\s+/g, ' '));
        rows.push({
          method,
          path: path.text,
          module,
          guards,
          adapter: adapter.expression.getText(),
          action: service.slice(8),
          status: adapter.arguments[1]?.getText() ?? '200',
        });
      }
    }
  }
  return rows;
}

export function reference() {
  const routes = routeInventory();
  const lines = [
    '# HTTP route reference',
    '',
    '[Documentation](README.md) · [Architecture](architecture.md) · [Gateway contract](gateway.md)',
    '',
    'Generated from the TypeScript registrations with `npm run docs:api`. The ' +
      routes.length +
      ' entries below list the route-specific checks in order. See the architecture guide for global limits, cookie validation, origin checks and CSRF protection. Services also enforce ownership and transaction rules.',
    '',
    'The status column shows the normal success code. Readiness returns 503 while unavailable. A colon marks a path parameter.',
    '',
  ];
  for (const name of new Set(routes.map((r) => r.module))) {
    lines.push(
      '## ' +
        name
          .split('-')
          .map((w) => w[0].toUpperCase() + w.slice(1))
          .join(' '),
      '',
      '[Routes](../src/api/' + name + '.ts) · [Services](../src/services/' + name + '.ts)',
      '',
      '| Method | Path | Guards | Adapter | Service | Status |',
      '|---|---|---|---|---|---|'
    );
    for (const r of routes.filter((r) => r.module === name)) {
      const guards = r.guards.map((g) => '`' + g + '`').join(' → ') || '—';
      lines.push(
        '| ' +
          r.method +
          ' | `' +
          r.path +
          '` | ' +
          guards +
          ' | `' +
          r.adapter +
          '` | `' +
          r.action +
          '` | ' +
          r.status +
          ' |'
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync('docs/api.md', reference());
