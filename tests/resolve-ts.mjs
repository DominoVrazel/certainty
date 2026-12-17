/**
 * Lets the unit tests load a pure module that imports another one.
 *
 * The app's imports are extensionless (`./password`), which Vite resolves
 * and Node does not; TypeScript 4.9 cannot be told to write `./password.ts`
 * instead. So under `npm run test:unit` a relative import that does not
 * resolve as written is retried with `.ts` on the end.
 */
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (err) {
    if (err?.code === "ERR_MODULE_NOT_FOUND" && /^\\.{1,2}\\//.test(specifier) && !/\\.\\w+$/.test(specifier)) {
      return next(specifier + ".ts", context);
    }
    throw err;
  }
}`),
  import.meta.url
);
