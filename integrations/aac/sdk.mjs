// The MCP SDK is a dependency of mcp-demo, not of the library. Load it from there.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(new URL('../../mcp-demo/package.json', import.meta.url));
export const fromDemo = (name) => import(pathToFileURL(require.resolve(name)).href);
