const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');
const compilerOptions = {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
};

function find(base) {
  return ['.ts', '.tsx', '/index.ts', '/index.tsx'].map(ext => base + ext).find(file => fs.existsSync(path.join(root, file)));
}

// The file of an `envim/...` import, from the project root.
function sourceFile(name) {
  return name.startsWith('envim/') ? find(name.slice('envim/'.length)) : undefined;
}

// Load project sources without a build. Files are named from the project root without an extension, for both
// load() and the mocks. Packages must be mocked or listed in `real`, so that nothing real is loaded by accident.
function project({ mocks = {}, real = [] } = {}) {
  const cache = new Map();

  function resolve(name, from) {
    if (name.startsWith('.')) return path.posix.join(path.posix.dirname(from), name);
    return name.startsWith('envim/') ? name.slice('envim/'.length) : undefined;
  }

  function load(name) {
    if (Object.hasOwn(mocks, name)) return mocks[name];

    const file = find(name);
    if (!file) throw new Error(`No such module: ${name}`);
    if (Object.hasOwn(mocks, file.replace(/(\/index)?\.tsx?$/, ''))) return mocks[file.replace(/(\/index)?\.tsx?$/, '')];
    if (cache.has(file)) return cache.get(file).exports;

    const filename = path.join(root, file);
    const loaded = new Module(filename, module);
    cache.set(file, loaded);
    loaded.require = request => {
      const target = resolve(request, file);
      if (target) return load(target);
      if (Object.hasOwn(mocks, request)) return mocks[request];
      if (real.some(name => request === name || request.startsWith(`${name}/`))) return require(request);
      throw new Error(`Unexpected import in ${file}: ${request}`);
    };
    loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions }).outputText
      .replaceAll('import.meta.url', JSON.stringify(`file://${filename}`)), filename);
    return loaded.exports;
  }

  return load;
}

const plain = project();

const definitions = ['envim/shared/common/events', 'envim/shared/renderer/domevent', 'envim/shared/common/connectionuri'];

// The real event definitions and URI functions, for a loader that mocks the rest of the project.
function events(name) {
  return definitions.includes(name) ? plain(name.slice('envim/'.length)) : undefined;
}

module.exports = { events, project, root, sourceFile };
