// Loaded into a hook with NODE_OPTIONS=--require, before the hook's own imports:
// writes each file system call that takes a path to FS_LOG, a JSON line of the
// function's name and the path, before the call is made. FS_FAKE, a JSON object,
// changes what two kinds of path answer, so a test can stage them anywhere:
//   links: {path: target}  the path is a link to that target. Nothing is there
//                          for the system to follow: a call below it fails with
//                          ENOENT, and its real path is the target.
//   denied: [path]         lstat of the path fails with EPERM.
const fs = require('node:fs');
const {syncBuiltinESMExports} = require('node:module');

const LOG = process.env.FS_LOG;
const {links = {}, denied = []} = JSON.parse(process.env.FS_FAKE || '{}');
const append = fs.appendFileSync;
let inside = false; // a call that Node's own function makes is not the hook's
const fail = (code, name, path) => Object.assign(new Error(`${code}: made up, ${name} '${path}'`), {code});
const isBelow = (path, link) => path.startsWith(link) && /[\\/]/.test(path[link.length] ?? '');

function wrap(real, name) {
  return (path, ...rest) => {
    if (inside || typeof path !== 'string') return real(path, ...rest);
    inside = true;
    try {
      append(LOG, `${JSON.stringify([name, path])}\n`);
      if (name === 'lstatSync' && denied.includes(path)) throw fail('EPERM', name, path);
      for (const [link, target] of Object.entries(links)) {
        if (isBelow(path, link)) throw fail('ENOENT', name, path);
        if (path !== link) continue;
        if (name === 'lstatSync') return {isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false};
        if (name === 'readlinkSync' || name === 'realpathSync.native') return target;
        throw fail('ENOENT', name, path);
      }
      return real(path, ...rest);
    } finally {
      inside = false;
    }
  };
}
const native = wrap(fs.realpathSync.native, 'realpathSync.native');
for (const name of ['accessSync', 'existsSync', 'lstatSync', 'openSync', 'opendirSync', 'readFileSync', 'readdirSync', 'readlinkSync', 'realpathSync', 'statSync']) fs[name] = wrap(fs[name], name);
fs.realpathSync.native = native;
syncBuiltinESMExports();
